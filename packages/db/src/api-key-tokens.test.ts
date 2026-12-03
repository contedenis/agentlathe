import { describe, expect, it } from "vitest";
import { generateApiKeyToken, hashApiKeyToken } from "./api-key-tokens";

describe("generateApiKeyToken", () => {
  it("returns a fresh token, its hash and a short prefix to show", () => {
    const a = generateApiKeyToken();
    const b = generateApiKeyToken();
    expect(a.token).toMatch(/^alk_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashApiKeyToken(a.token));
    expect(a.tokenPrefix).toBe(a.token.slice(0, 10));
  });
});
