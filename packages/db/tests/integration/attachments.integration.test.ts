import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { AwsClient } from "aws4fetch";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import {
  GenericContainer,
  type StartedTestContainer,
  Wait,
} from "testcontainers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const migrationsFolder = fileURLToPath(
  new URL("../../drizzle", import.meta.url),
);
const BUCKET = "agentlathe-test";

let postgres: StartedPostgreSqlContainer;
let s3: StartedTestContainer;
let endpoint: string;
let dbModule: typeof import("../../src");
const s3Client = new AwsClient({
  accessKeyId: "test",
  secretAccessKey: "test-secret",
  region: "us-east-1",
  service: "s3",
});

const objectStatus = async (key: string) =>
  (await s3Client.fetch(`${endpoint}/${BUCKET}/${key}`)).status;

const png = (n: number) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, n, n]);

describe("attachment blobs (requires Docker)", () => {
  beforeAll(async () => {
    [postgres, s3] = await Promise.all([
      new PostgreSqlContainer("pgvector/pgvector:0.8.6-pg16-trixie").start(),
      new GenericContainer("chrislusf/seaweedfs:4.55")
        .withCommand(["server", "-s3", "-dir=/data"])
        .withExposedPorts(8333)
        .withWaitStrategy(
          Wait.forHttp("/", 8333).forStatusCodeMatching(() => true),
        )
        .start(),
    ]);
    endpoint = `http://${s3.getHost()}:${s3.getMappedPort(8333)}`;
    expect(
      (await s3Client.fetch(`${endpoint}/${BUCKET}`, { method: "PUT" })).ok,
    ).toBe(true);

    process.env.DATABASE_URL = postgres.getConnectionUri();
    dbModule = await import("../../src");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });
  }, 120000);

  afterAll(async () => {
    await dbModule.closePool();
    await Promise.all([postgres.stop(), s3.stop()]);
  });

  function useS3(on: boolean) {
    if (on) {
      process.env.S3_BUCKET = BUCKET;
      process.env.S3_ENDPOINT = endpoint;
      process.env.S3_ACCESS_KEY_ID = "test";
      process.env.S3_SECRET_ACCESS_KEY = "test-secret";
    } else delete process.env.S3_BUCKET;
  }

  async function rowOf(sha256: string) {
    const [row] = await dbModule.db
      .select()
      .from(dbModule.attachmentBlobs)
      .where(eq(dbModule.attachmentBlobs.sha256, sha256));
    return row;
  }

  it("keeps bytes in Postgres without S3, and in the bucket with it", async () => {
    useS3(false);
    const local = png(1);
    const localSha = dbModule.sha256Hex(local);
    await dbModule.storeBlobs([
      { sha256: localSha, mediaType: "image/png", bytes: local },
    ]);
    expect((await rowOf(localSha)).storageKey).toBeNull();

    useS3(true);
    const remote = png(2);
    const remoteSha = dbModule.sha256Hex(remote);
    await dbModule.storeBlobs([
      { sha256: remoteSha, mediaType: "image/png", bytes: remote },
    ]);
    const row = await rowOf(remoteSha);
    expect(row.bytes).toBeNull();
    expect(row.storageKey).toMatch(new RegExp(`^attachments/${remoteSha}/`));
    expect(await objectStatus(row.storageKey as string)).toBe(200);

    expect((await dbModule.getBlob(remoteSha))?.bytes).toEqual(remote);
    expect((await dbModule.getBlob(localSha))?.bytes).toEqual(local);
    const both = await dbModule.getBlobs([localSha, remoteSha]);
    expect(both.get(remoteSha)?.bytes).toEqual(remote);
  });

  it("writes the same file once, and drops the object a racing writer left behind", async () => {
    useS3(true);
    const bytes = png(3);
    const sha256 = dbModule.sha256Hex(bytes);
    await Promise.all([
      dbModule.storeBlobs([{ sha256, mediaType: "image/png", bytes }]),
      dbModule.storeBlobs([{ sha256, mediaType: "image/png", bytes }]),
    ]);
    const row = await rowOf(sha256);
    expect(await objectStatus(row.storageKey as string)).toBe(200);
    const listing = await (
      await s3Client.fetch(
        `${endpoint}/${BUCKET}?list-type=2&prefix=attachments/${sha256}/`,
      )
    ).text();
    expect(listing.match(/<Key>/g)).toHaveLength(1);
  });

  it("leaves no object behind when one of several uploads fails", async () => {
    useS3(true);
    const blobs = [png(5), png(6)].map((bytes) => ({
      sha256: dbModule.sha256Hex(bytes),
      mediaType: "image/png",
      bytes,
    }));
    const [uploaded, refused] = blobs;
    const realFetch = globalThis.fetch;
    const uploads: Promise<Response>[] = [];
    vi.stubGlobal("fetch", async (request: Request) => {
      if (request.method !== "PUT") return realFetch(request);
      if (request.url.includes(refused.sha256))
        return new Response("no", { status: 400 });
      const upload = realFetch(request);
      uploads.push(upload);
      return upload;
    });
    try {
      await expect(dbModule.storeBlobs(blobs)).rejects.toThrow("S3 PUT");
    } finally {
      vi.unstubAllGlobals();
    }

    expect((await Promise.all(uploads)).map((res) => res.ok)).toEqual([true]);
    expect(await rowOf(uploaded.sha256)).toBeUndefined();
    const listing = await (
      await s3Client.fetch(
        `${endpoint}/${BUCKET}?list-type=2&prefix=attachments/${uploaded.sha256}/`,
      )
    ).text();
    expect(listing).not.toContain("<Key>");
  });

  it("deletes the object with its row once nothing refers to it", async () => {
    useS3(true);
    const bytes = png(4);
    const sha256 = dbModule.sha256Hex(bytes);
    await dbModule.storeBlobs([{ sha256, mediaType: "image/png", bytes }]);
    const { storageKey } = await rowOf(sha256);

    await dbModule.deleteUnusedBlobs(1);
    expect(await rowOf(sha256)).toBeDefined();
    await dbModule.deleteUnusedBlobs(-1);
    expect(await rowOf(sha256)).toBeUndefined();
    expect(await objectStatus(storageKey as string)).toBe(404);
  });
});
