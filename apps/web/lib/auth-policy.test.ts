import { describe, expect, it } from "vitest";
import {
  canAccess,
  homePath,
  initialRole,
  parseAllowedDomains,
  requiredAccess,
} from "./auth-policy";

describe("requiredAccess", () => {
  it.each([
    ["/login", "public"],
    ["/api/auth/callback/oidc", "public"],
    ["/api/health", "public"],
    ["/v1/chat/completions", "public"],
    ["/mcp/agents/support", "public"],
    ["/no-access", "signed-in"],
    ["/chat", "user"],
    ["/chat/abc", "user"],
    ["/api/chats/abc/messages", "user"],
    ["/api/chat-folders/abc", "user"],
    ["/settings", "admin"],
    ["/api/settings", "admin"],
    ["/mcp-servers", "admin"],
    ["/api/mcp-servers/abc", "admin"],
    ["/api/mcp-servers/test", "admin"],
    ["/users", "admin"],
    ["/api/users/abc", "admin"],
    ["/api/groups/abc", "admin"],
    ["/api/skills/test-run", "admin"],
    ["/api/subjects/forget", "admin"],
    ["/api/mcp-servers/abc/tools", "editor"],
    ["/", "editor"],
    ["/agents/abc/edit", "editor"],
    ["/api/skills/abc", "editor"],
    ["/runs", "editor"],
    ["/api-keys", "editor"],
    ["/api/api-keys/abc", "editor"],
  ])("%s needs %s", (pathname, access) => {
    expect(requiredAccess(pathname)).toBe(access);
  });

  it("matches whole segments, not string prefixes", () => {
    expect(requiredAccess("/loginx")).toBe("editor");
    expect(requiredAccess("/settings-old")).toBe("editor");
    expect(requiredAccess("/v12")).toBe("editor");
  });
});

describe("canAccess", () => {
  it("lets an admin in everywhere", () => {
    expect(canAccess("admin", "/settings")).toBe(true);
    expect(canAccess("admin", "/agents")).toBe(true);
  });

  it("keeps an editor out of admin pages only", () => {
    expect(canAccess("editor", "/agents")).toBe(true);
    expect(canAccess("editor", "/settings")).toBe(false);
    expect(canAccess("editor", "/api/mcp-servers/abc/tools")).toBe(true);
  });

  it("lets users into the chat, and keeps pending accounts out of it", () => {
    expect(canAccess("user", "/chat")).toBe(true);
    expect(canAccess("editor", "/chat/abc")).toBe(true);
    expect(canAccess("pending", "/chat")).toBe(false);
  });

  it("keeps users and pending accounts out of the dashboard", () => {
    for (const role of ["user", "pending"] as const) {
      expect(canAccess(role, "/")).toBe(false);
      expect(canAccess(role, "/agents")).toBe(false);
      expect(canAccess(role, "/no-access")).toBe(true);
    }
  });
});

describe("homePath", () => {
  it("sends each role to its own start page", () => {
    expect(homePath("admin", true)).toBe("/");
    expect(homePath("editor", true)).toBe("/");
    expect(homePath("user", true)).toBe("/chat");
    expect(homePath("pending", true)).toBe("/no-access");
  });

  it("sends everyone to the chat when the dashboard is off", () => {
    expect(homePath("admin", false)).toBe("/chat");
    expect(homePath("pending", false)).toBe("/no-access");
  });
});

describe("initialRole", () => {
  const bootstrap = { adminEmail: "Admin@Example.com", allowedDomains: [] };

  it("makes the verified ADMIN_EMAIL an admin, case-insensitively", () => {
    expect(
      initialRole(
        { email: "admin@example.com", emailVerified: true },
        bootstrap,
      ),
    ).toBe("admin");
  });

  it("never trusts an unverified ADMIN_EMAIL", () => {
    expect(
      initialRole(
        { email: "admin@example.com", emailVerified: false },
        bootstrap,
      ),
    ).toBe("pending");
  });

  it("leaves everyone else pending", () => {
    expect(
      initialRole({ email: "ana@example.com", emailVerified: true }, bootstrap),
    ).toBe("pending");
    expect(
      initialRole(
        { email: "admin@example.com", emailVerified: true },
        { allowedDomains: [] },
      ),
    ).toBe("pending");
  });

  it("lets verified accounts in as users when new accounts are admitted, and no one higher", () => {
    const open = { ...bootstrap, admitNewUsers: true };
    expect(
      initialRole({ email: "ana@example.com", emailVerified: true }, open),
    ).toBe("user");
    expect(
      initialRole({ email: "ana@example.com", emailVerified: false }, open),
    ).toBe("pending");
    expect(
      initialRole({ email: "admin@example.com", emailVerified: false }, open),
    ).toBe("pending");
    expect(
      initialRole(
        { email: "ana@other.com", emailVerified: true },
        { ...open, allowedDomains: ["example.com"] },
      ),
    ).toBeNull();
  });

  it("refuses sign-ups outside the allowed domains", () => {
    const restricted = { allowedDomains: ["example.com"] };
    expect(
      initialRole(
        { email: "ana@example.com", emailVerified: true },
        restricted,
      ),
    ).toBe("pending");
    expect(
      initialRole({ email: "ana@other.com", emailVerified: true }, restricted),
    ).toBeNull();
    expect(
      initialRole(
        { email: "ana@example.com", emailVerified: false },
        restricted,
      ),
    ).toBeNull();
  });

  it("lets the bootstrap admin in even outside the allowed domains", () => {
    expect(
      initialRole(
        { email: "admin@example.com", emailVerified: true },
        { adminEmail: "admin@example.com", allowedDomains: ["corp.com"] },
      ),
    ).toBe("admin");
  });
});

describe("parseAllowedDomains", () => {
  it("normalizes a comma-separated list", () => {
    expect(parseAllowedDomains(" Example.com, @corp.io ,,")).toEqual([
      "example.com",
      "corp.io",
    ]);
    expect(parseAllowedDomains(undefined)).toEqual([]);
  });
});
