import {
  chatAttachments,
  db,
  getBlob,
  getBlobs,
  sha256Hex,
  storeBlobs,
} from "@agentlathe/db";
import type { UIMessage } from "@agentlathe/runner";
import { and, eq, inArray } from "drizzle-orm";
import {
  type AttachmentKind,
  attachedText,
  attachmentIdFrom,
  attachmentUrl,
  blobShaFrom,
  deliveryFor,
  kindOf,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  sniffAttachment,
} from "@/lib/attachment-policy";
import { extractDocument } from "@/lib/knowledge/extract";

export type AttachmentFile = {
  filename: string;
  mediaType: string;
  bytes: Uint8Array;
};

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const FILENAME_MAX_LENGTH = 255;
export const TOO_LARGE = `Files can be at most ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`;

const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });

export function cleanFilename(name: string): string {
  return (
    (name.split(/[\\/]/).pop() ?? "").trim().slice(0, FILENAME_MAX_LENGTH) ||
    "file"
  );
}

export async function readUpload(
  req: Request,
): Promise<
  | { file: AttachmentFile; kind: AttachmentKind; form: FormData }
  | { error: Response }
> {
  if (
    Number(req.headers.get("content-length") ?? 0) >
    MAX_ATTACHMENT_BYTES + MULTIPART_OVERHEAD_BYTES
  )
    return { error: fail(TOO_LARGE, 413) };

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return {
      error: fail("Send the file as multipart/form-data in a file field."),
    };
  }
  const file = form.get("file");
  if (!(file instanceof File))
    return {
      error: fail("Send the file as multipart/form-data in a file field."),
    };
  if (file.size === 0) return { error: fail("The file is empty.") };
  if (file.size > MAX_ATTACHMENT_BYTES) return { error: fail(TOO_LARGE, 413) };

  const filename = cleanFilename(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = sniffAttachment(filename, bytes);
  if ("error" in detected) return { error: fail(detected.error, 415) };
  return {
    file: { filename, mediaType: detected.mediaType, bytes },
    kind: detected.kind,
    form,
  };
}

export function fileResponse(file: {
  mediaType: string;
  bytes: Uint8Array;
  filename?: string;
}): Response {
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": file.mediaType,
      ...(file.filename && {
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      }),
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

export async function saveBlob(file: AttachmentFile): Promise<string> {
  const sha256 = sha256Hex(file.bytes);
  await storeBlobs([{ sha256, mediaType: file.mediaType, bytes: file.bytes }]);
  return sha256;
}

export async function saveChatAttachment(chatId: string, file: AttachmentFile) {
  const sha256 = sha256Hex(file.bytes);
  return db.transaction(async (tx) => {
    await storeBlobs(
      [{ sha256, mediaType: file.mediaType, bytes: file.bytes }],
      tx,
    );
    const [row] = await tx
      .insert(chatAttachments)
      .values({
        chatId,
        sha256,
        filename: file.filename,
        mediaType: file.mediaType,
        sizeBytes: file.bytes.byteLength,
      })
      .returning({ id: chatAttachments.id });
    return {
      id: row.id,
      url: attachmentUrl(chatId, row.id),
      filename: file.filename,
      mediaType: file.mediaType,
    };
  });
}

export async function getChatAttachment(chatId: string, attachmentId: string) {
  const [row] = await db
    .select({
      filename: chatAttachments.filename,
      sha256: chatAttachments.sha256,
    })
    .from(chatAttachments)
    .where(
      and(
        eq(chatAttachments.id, attachmentId),
        eq(chatAttachments.chatId, chatId),
      ),
    )
    .limit(1);
  const blob = row ? await getBlob(row.sha256) : undefined;
  return row && blob ? { filename: row.filename, ...blob } : undefined;
}

type FilePart = Extract<UIMessage["parts"][number], { type: "file" }>;

export function fileParts(messages: UIMessage[]): FilePart[] {
  return messages.flatMap((message) =>
    message.parts.filter((part): part is FilePart => part.type === "file"),
  );
}

export async function attachmentsBelongToChat(
  chatId: string,
  message: UIMessage,
): Promise<boolean> {
  const ids = fileParts([message]).map((part) =>
    attachmentIdFrom(chatId, part.url),
  );
  if (ids.length > MAX_ATTACHMENTS_PER_MESSAGE) return false;
  if (ids.some((id) => id === null)) return false;
  if (ids.length === 0) return true;
  const unique = [...new Set(ids as string[])];
  const rows = await db
    .select({ id: chatAttachments.id })
    .from(chatAttachments)
    .where(
      and(
        eq(chatAttachments.chatId, chatId),
        inArray(chatAttachments.id, unique),
      ),
    );
  return rows.length === unique.length;
}

export type Delivered =
  | { type: "file"; mediaType: string; filename: string; bytes: Uint8Array }
  | { type: "text"; text: string };

async function textOf(file: AttachmentFile): Promise<string> {
  const { text } = await extractDocument(
    file.bytes,
    file.mediaType === "application/pdf"
      ? "application/pdf"
      : file.mediaType === "text/markdown"
        ? "text/markdown"
        : "text/plain",
  );
  return text;
}

const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

export async function deliveryNotice(
  file: AttachmentFile,
  modalities: string[] | null,
): Promise<string | undefined> {
  if (deliveryFor(kindOf(file.mediaType), modalities) !== "text") return;
  try {
    const { length } = await textOf(file);
    if (length <= MAX_ATTACHMENT_TEXT_CHARS) return;
    const share = Math.floor((100 * MAX_ATTACHMENT_TEXT_CHARS) / length);
    return `Too long: the agent gets only the first ${share || "<1"}% of its text.`;
  } catch (err) {
    return `The agent cannot read it: ${messageOf(err)}`;
  }
}

export async function deliver(
  file: AttachmentFile,
  modalities: string[] | null,
): Promise<Delivered> {
  const delivery = deliveryFor(kindOf(file.mediaType), modalities);
  if (delivery === "image" || delivery === "file")
    return { type: "file", ...file };
  if (delivery === "unsupported")
    return {
      type: "text",
      text: `[The person attached the image "${file.filename}", but this model cannot read images.]`,
    };
  try {
    return {
      type: "text",
      text: attachedText(file.filename, await textOf(file)),
    };
  } catch (err) {
    return {
      type: "text",
      text: `[Attached file "${file.filename}" could not be read: ${messageOf(err)}]`,
    };
  }
}

const missing = (name: string): UIMessage["parts"][number] => ({
  type: "text",
  text: `[Attached file "${name}" is no longer available.]`,
});

function toUIPart(delivered: Delivered): UIMessage["parts"][number] {
  if (delivered.type === "text") return delivered;
  return {
    type: "file",
    mediaType: delivered.mediaType,
    filename: delivered.filename,
    url: `data:${delivered.mediaType};base64,${Buffer.from(delivered.bytes).toString("base64")}`,
  };
}

function mapFileParts(
  messages: UIMessage[],
  keyOf: (part: FilePart) => string | null,
  load: (part: FilePart) => Promise<UIMessage["parts"][number]>,
): Promise<UIMessage[]> {
  const loaded = new Map<string, Promise<UIMessage["parts"][number]>>();
  const resolve = (part: FilePart) => {
    const key = keyOf(part);
    if (key === null) return Promise.resolve(missing(part.filename ?? "file"));
    const known = loaded.get(key);
    if (known) return known;
    const next = load(part);
    loaded.set(key, next);
    return next;
  };
  return Promise.all(
    messages.map(async (message) =>
      message.parts.some((part) => part.type === "file")
        ? {
            ...message,
            parts: await Promise.all(
              message.parts.map((part) =>
                part.type === "file" ? resolve(part) : part,
              ),
            ),
          }
        : message,
    ),
  );
}

export function resolveChatAttachments(
  chatId: string,
  messages: UIMessage[],
  modalities: string[] | null,
): Promise<UIMessage[]> {
  const idOf = (part: FilePart) => attachmentIdFrom(chatId, part.url);
  return mapFileParts(messages, idOf, async (part) => {
    const id = idOf(part);
    const attachment = id ? await getChatAttachment(chatId, id) : undefined;
    const name = part.filename ?? attachment?.filename ?? "file";
    if (!attachment) return missing(name);
    return toUIPart(
      await deliver({ ...attachment, filename: name }, modalities),
    );
  });
}

const isRemoteImage = (part: FilePart) =>
  part.url.startsWith("https://") && part.mediaType.startsWith("image/");

export async function resolveBlobAttachments(
  messages: UIMessage[],
  modalities: string[] | null,
  { remoteImages = false } = {},
): Promise<UIMessage[]> {
  const blobs = await getBlobs(
    fileParts(messages).flatMap((part) => blobShaFrom(part.url) ?? []),
  );
  return mapFileParts(
    messages,
    (part) =>
      remoteImages && isRemoteImage(part) ? part.url : blobShaFrom(part.url),
    async (part) => {
      const sha = blobShaFrom(part.url);
      if (!sha) return part;
      const blob = blobs.get(sha);
      const name = part.filename ?? "file";
      if (!blob) return missing(name);
      return toUIPart(await deliver({ filename: name, ...blob }, modalities));
    },
  );
}
