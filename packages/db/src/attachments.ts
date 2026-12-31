import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, lt, notExists, type SQL, sql } from "drizzle-orm";
import { db } from "./client";
import { deleteObjects, objectStorage } from "./object-storage";
import {
  attachmentBlobs,
  chatAttachments,
  runAttachments,
  testCaseAttachments,
} from "./schema";

export type AttachmentBlob = {
  sha256: string;
  mediaType: string;
  bytes: Uint8Array;
};

export type RunAttachmentRef = {
  sha256: string;
  mediaType?: string;
  bytes?: Uint8Array;
};

type Executor = Pick<typeof db, "select" | "insert" | "update" | "delete">;

export const BLOB_GRACE_HOURS = 24;
const BLOB_BATCH = 200;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function storeBlobs(
  blobs: AttachmentBlob[],
  executor: Executor = db,
): Promise<void> {
  const unique = [
    ...new Map(blobs.map((blob) => [blob.sha256, blob])).values(),
  ];
  if (unique.length === 0) return;
  const known = await executor
    .select({ sha256: attachmentBlobs.sha256 })
    .from(attachmentBlobs)
    .where(
      inArray(
        attachmentBlobs.sha256,
        unique.map((blob) => blob.sha256),
      ),
    );
  const knownShas = new Set(known.map((row) => row.sha256));
  if (knownShas.size > 0)
    await executor
      .update(attachmentBlobs)
      .set({ lastUsedAt: sql`now()` })
      .where(inArray(attachmentBlobs.sha256, [...knownShas]));
  const missing = unique.filter((blob) => !knownShas.has(blob.sha256));
  if (missing.length === 0) return;

  const storage = objectStorage();
  const written: string[] = [];
  const settled = await Promise.allSettled(
    missing.map(async (blob) => {
      const row = {
        sha256: blob.sha256,
        mediaType: blob.mediaType,
        sizeBytes: blob.bytes.byteLength,
      };
      if (!storage)
        return { ...row, bytes: Buffer.from(blob.bytes), storageKey: null };
      const storageKey = `attachments/${blob.sha256}/${randomUUID()}`;
      written.push(storageKey);
      await storage.put(storageKey, blob.bytes, blob.mediaType);
      return { ...row, bytes: null, storageKey };
    }),
  );
  let kept: Set<string | null>;
  try {
    const rows = settled.map((outcome) => {
      if (outcome.status === "rejected") throw outcome.reason;
      return outcome.value;
    });
    const inserted = await executor
      .insert(attachmentBlobs)
      .values(rows)
      .onConflictDoUpdate({
        target: attachmentBlobs.sha256,
        set: { lastUsedAt: sql`now()` },
      })
      .returning({ storageKey: attachmentBlobs.storageKey });
    kept = new Set(inserted.map((row) => row.storageKey));
  } catch (err) {
    await deleteObjects(written);
    throw err;
  }
  await deleteObjects(written.filter((key) => !kept.has(key)));
}

async function readBytes(row: {
  bytes: Buffer | null;
  storageKey: string | null;
}): Promise<Uint8Array | null> {
  if (row.bytes) return new Uint8Array(row.bytes);
  if (!row.storageKey) return null;
  const storage = objectStorage();
  if (!storage)
    throw new Error(
      "This attachment is stored in S3, but S3_BUCKET is not set.",
    );
  return storage.get(row.storageKey);
}

export async function getBlob(
  sha256: string,
): Promise<{ mediaType: string; bytes: Uint8Array } | undefined> {
  const [row] = await db
    .select({
      mediaType: attachmentBlobs.mediaType,
      bytes: attachmentBlobs.bytes,
      storageKey: attachmentBlobs.storageKey,
    })
    .from(attachmentBlobs)
    .where(eq(attachmentBlobs.sha256, sha256))
    .limit(1);
  const bytes = row ? await readBytes(row) : null;
  return row && bytes ? { mediaType: row.mediaType, bytes } : undefined;
}

export async function getBlobs(shas: string[]) {
  const found = new Map<string, { mediaType: string; bytes: Uint8Array }>();
  if (shas.length === 0) return found;
  const rows = await db
    .select({
      sha256: attachmentBlobs.sha256,
      mediaType: attachmentBlobs.mediaType,
      bytes: attachmentBlobs.bytes,
      storageKey: attachmentBlobs.storageKey,
    })
    .from(attachmentBlobs)
    .where(inArray(attachmentBlobs.sha256, [...new Set(shas)]));
  await Promise.all(
    rows.map(async (row) => {
      const bytes = await readBytes(row);
      if (bytes) found.set(row.sha256, { mediaType: row.mediaType, bytes });
    }),
  );
  return found;
}

export async function saveRunAttachments(
  runId: string,
  refs: RunAttachmentRef[],
): Promise<void> {
  if (refs.length === 0) return;
  try {
    await db.transaction(async (tx) => {
      await storeBlobs(
        refs.flatMap((ref) =>
          ref.bytes && ref.mediaType
            ? [
                {
                  sha256: ref.sha256,
                  mediaType: ref.mediaType,
                  bytes: ref.bytes,
                },
              ]
            : [],
        ),
        tx,
      );
      const shas = [...new Set(refs.map((ref) => ref.sha256))];
      await tx.execute(sql`
        INSERT INTO ${runAttachments} (run_id, sha256)
        SELECT ${runId}::uuid, ${attachmentBlobs.sha256} FROM ${attachmentBlobs}
        WHERE ${inArray(attachmentBlobs.sha256, shas)}
        ON CONFLICT DO NOTHING
      `);
    });
  } catch (err) {
    console.error("saveRunAttachments failed", err);
  }
}

function unreferenced(): SQL | undefined {
  return and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(chatAttachments)
        .where(eq(chatAttachments.sha256, attachmentBlobs.sha256)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(runAttachments)
        .where(eq(runAttachments.sha256, attachmentBlobs.sha256)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(testCaseAttachments)
        .where(eq(testCaseAttachments.sha256, attachmentBlobs.sha256)),
    ),
  );
}

export async function deleteBlobsIfUnused(
  shas: string[],
  executor: Executor = db,
): Promise<string[]> {
  if (shas.length === 0) return [];
  const deleted = await executor
    .delete(attachmentBlobs)
    .where(
      and(inArray(attachmentBlobs.sha256, [...new Set(shas)]), unreferenced()),
    )
    .returning({ storageKey: attachmentBlobs.storageKey });
  return deleted.flatMap((row) => (row.storageKey ? [row.storageKey] : []));
}

export async function deleteUnusedBlobs(
  graceHours = BLOB_GRACE_HOURS,
): Promise<void> {
  const cutoff = new Date(Date.now() - graceHours * 60 * 60 * 1000);
  for (;;) {
    const deleted = await db
      .delete(attachmentBlobs)
      .where(
        and(
          lt(attachmentBlobs.lastUsedAt, cutoff),
          inArray(
            attachmentBlobs.sha256,
            db
              .select({ sha256: attachmentBlobs.sha256 })
              .from(attachmentBlobs)
              .where(
                and(lt(attachmentBlobs.lastUsedAt, cutoff), unreferenced()),
              )
              .limit(BLOB_BATCH)
              .for("update", { skipLocked: true }),
          ),
        ),
      )
      .returning({ storageKey: attachmentBlobs.storageKey });
    await deleteObjects(
      deleted.flatMap((row) => (row.storageKey ? [row.storageKey] : [])),
    );
    if (deleted.length < BLOB_BATCH) return;
  }
}
