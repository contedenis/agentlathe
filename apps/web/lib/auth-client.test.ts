import { describe, expect, it } from "vitest";
import { safeNext } from "./auth-client";

describe("safeNext", () => {
  it("keeps a path on this site", () => {
    expect(safeNext("/agents?tab=1")).toBe("/agents?tab=1");
    expect(safeNext("/chat/abc")).toBe("/chat/abc");
  });

  it("falls back to the home page for anything that could leave the site", () => {
    for (const next of [
      undefined,
      "",
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      "/\t/evil.test",
      "/\n/evil.test",
      "/\r/evil.test",
      "/a\\b",
    ])
      expect(safeNext(next)).toBe("/");
  });
});
