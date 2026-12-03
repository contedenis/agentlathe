import { AwsClient } from "aws4fetch";

export type ObjectStorage = {
  put: (key: string, bytes: Uint8Array, mediaType: string) => Promise<void>;
  get: (key: string) => Promise<Uint8Array | null>;
  delete: (key: string) => Promise<void>;
};

let cached: { config: string; storage: ObjectStorage | null } | undefined;

function configKey(): string {
  return [
    process.env.S3_BUCKET,
    process.env.S3_ENDPOINT,
    process.env.S3_REGION,
    process.env.S3_ACCESS_KEY_ID,
  ].join("\n");
}

function build(): ObjectStorage | null {
  const bucket = process.env.S3_BUCKET?.trim();
  if (!bucket) return null;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey)
    throw new Error(
      "S3_BUCKET is set but S3_ACCESS_KEY_ID or S3_SECRET_ACCESS_KEY is missing.",
    );
  const region = process.env.S3_REGION?.trim() || "us-east-1";
  const endpoint = process.env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    region,
    service: "s3",
  });
  const urlOf = (key: string) => {
    const path = key.split("/").map(encodeURIComponent).join("/");
    return endpoint
      ? `${endpoint}/${encodeURIComponent(bucket)}/${path}`
      : `https://${bucket}.s3.${region}.amazonaws.com/${path}`;
  };
  const fail = async (action: string, key: string, res: Response) => {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(
      `S3 ${action} ${key} failed: ${res.status} ${detail}`.trim(),
    );
  };

  return {
    put: async (key, bytes, mediaType) => {
      const res = await client.fetch(urlOf(key), {
        method: "PUT",
        body: bytes as Uint8Array<ArrayBuffer>,
        headers: { "content-type": mediaType },
      });
      if (!res.ok) await fail("PUT", key, res);
    },
    get: async (key) => {
      const res = await client.fetch(urlOf(key));
      if (res.status === 404) return null;
      if (!res.ok) await fail("GET", key, res);
      return new Uint8Array(await res.arrayBuffer());
    },
    delete: async (key) => {
      const res = await client.fetch(urlOf(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) await fail("DELETE", key, res);
    },
  };
}

export function objectStorage(): ObjectStorage | null {
  const config = configKey();
  if (cached?.config !== config) cached = { config, storage: build() };
  return cached.storage;
}

export async function deleteObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const storage = objectStorage();
  if (!storage) {
    console.error(
      `${keys.length} attachment objects stay in S3: S3_BUCKET is no longer set.`,
    );
    return;
  }
  const results = await Promise.allSettled(
    keys.map((key) => storage.delete(key)),
  );
  for (const result of results)
    if (result.status === "rejected")
      console.error("Deleting an attachment object failed", result.reason);
}
