import { MAX_DOCUMENT_BYTES } from "@agentlathe/db";
import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_V1_REQUEST_BYTES,
} from "./lib/attachment-policy";
import nextConfig from "./next.config";

const limit = String(nextConfig.experimental?.proxyClientMaxBodySize);
const [, megabytes] = limit.match(/^(\d+)mb$/) ?? [];
const proxyLimit = Number(megabytes) * 1024 * 1024;

describe("next.config", () => {
  it("lets a document of the maximum size through proxy.ts whole", () => {
    expect(proxyLimit).toBeGreaterThan(MAX_DOCUMENT_BYTES + 64 * 1024);
  });

  it("lets every request /v1 accepts through whole, a file of the maximum size in base64 included", () => {
    expect(proxyLimit).toBe(MAX_V1_REQUEST_BYTES);
    expect(MAX_V1_REQUEST_BYTES).toBeGreaterThan(
      Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4,
    );
  });
});
