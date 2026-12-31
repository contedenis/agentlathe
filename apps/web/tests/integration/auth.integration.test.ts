import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { makeSignature } from "better-auth/crypto";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

const SECRET = "integration-test-secret-integration-test-secret";
const ADMIN_EMAIL = "admin@agentlathe.test";

let container: StartedPostgreSqlContainer;
let dbModule: typeof import("@agentlathe/db");
let authModule: typeof import("@/lib/auth");
let proxyModule: typeof import("../../proxy");
let usersRoute: typeof import("../../app/api/users/[id]/route");
let keysRoute: typeof import("../../app/api/api-keys/route");
let keyRoute: typeof import("../../app/api/api-keys/[id]/route");
let mcpRoute: typeof import("../../app/mcp/agents/[id]/route");
let apiKeysModule: typeof import("../../lib/api-keys");
let usersModule: typeof import("../../lib/queries-users");
let mcpToolsRoute: typeof import("../../app/api/mcp-servers/[id]/tools/route");

let counter = 0;

async function createUser(
  email: string,
  { emailVerified = true }: { emailVerified?: boolean } = {},
) {
  const ctx = await authModule.getAuth().$context;
  counter += 1;
  const { user } = await ctx.internalAdapter.createOAuthUser(
    { email, name: email.split("@")[0], emailVerified },
    {
      providerId: "oidc",
      accountId: `sub-${counter}`,
      accessToken: "provider-access-token",
      idToken: "provider-id-token",
    },
  );
  return user as typeof user & { role: string; disabled: boolean };
}

async function signIn(userId: string): Promise<string> {
  const ctx = await authModule.getAuth().$context;
  const session = await ctx.internalAdapter.createSession(userId);
  const signature = await makeSignature(session.token, SECRET);
  return `better-auth.session_token=${encodeURIComponent(`${session.token}.${signature}`)}`;
}

async function setRole(userId: string, role: "admin" | "editor" | "user") {
  await dbModule.db
    .update(dbModule.users)
    .set({ role })
    .where(eq(dbModule.users.id, userId));
}

function page(path: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

describe("auth (requires Docker)", () => {
  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    process.env.AUTH_SECRET = SECRET;
    process.env.APP_URL = "http://localhost:3000";
    process.env.ADMIN_EMAIL = ADMIN_EMAIL;

    dbModule = await import("@agentlathe/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });

    authModule = await import("@/lib/auth");
    proxyModule = await import("../../proxy");
    usersRoute = await import("../../app/api/users/[id]/route");
    keysRoute = await import("../../app/api/api-keys/route");
    keyRoute = await import("../../app/api/api-keys/[id]/route");
    mcpRoute = await import("../../app/mcp/agents/[id]/route");
    apiKeysModule = await import("../../lib/api-keys");
    usersModule = await import("../../lib/queries-users");
    mcpToolsRoute = await import("../../app/api/mcp-servers/[id]/tools/route");
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
  });

  describe("new accounts", () => {
    it("makes the verified ADMIN_EMAIL an admin and leaves others pending", async () => {
      const admin = await createUser(ADMIN_EMAIL);
      const other = await createUser("ana@agentlathe.test");
      expect(admin.role).toBe("admin");
      expect(other.role).toBe("pending");
    });

    it("lets a new account in as a user while the setting is on, leaving those already waiting", async () => {
      const waiting = await createUser("queued@agentlathe.test");
      await dbModule.setSettings({ admitNewUsers: true });
      const admitted = await createUser("admitted@agentlathe.test");
      await dbModule.setSettings({ admitNewUsers: false });

      expect(admitted.role).toBe("user");
      const [still] = await dbModule.db
        .select({ role: dbModule.users.role })
        .from(dbModule.users)
        .where(eq(dbModule.users.id, waiting.id));
      expect(still.role).toBe("pending");
    });

    it("never promotes an unverified ADMIN_EMAIL", async () => {
      await dbModule.db
        .delete(dbModule.users)
        .where(eq(dbModule.users.email, ADMIN_EMAIL));
      const impostor = await createUser(ADMIN_EMAIL, { emailVerified: false });
      expect(impostor.role).toBe("pending");
      await dbModule.db
        .delete(dbModule.users)
        .where(eq(dbModule.users.id, impostor.id));
    });

    it("keeps no provider tokens", async () => {
      const user = await createUser("tokens@agentlathe.test");
      const [account] = await dbModule.db
        .select()
        .from(dbModule.accounts)
        .where(eq(dbModule.accounts.userId, user.id));
      expect(account.accessToken).toBeNull();
      expect(account.refreshToken).toBeNull();
      expect(account.idToken).toBeNull();
    });

    it("keeps no provider tokens when an account is linked again", async () => {
      const user = await createUser("relink@agentlathe.test");
      const ctx = await authModule.getAuth().$context;
      const [linked] = await dbModule.db
        .select()
        .from(dbModule.accounts)
        .where(eq(dbModule.accounts.userId, user.id));
      await ctx.internalAdapter.updateAccount(linked.id, {
        accessToken: "new-access-token",
        refreshToken: "new-refresh-token",
        idToken: "new-id-token",
      });
      const [account] = await dbModule.db
        .select()
        .from(dbModule.accounts)
        .where(eq(dbModule.accounts.id, linked.id));
      expect(account.accessToken).toBeNull();
      expect(account.refreshToken).toBeNull();
      expect(account.idToken).toBeNull();
    });

    it("refuses a session to a disabled account", async () => {
      const user = await createUser("off@agentlathe.test");
      await dbModule.db
        .update(dbModule.users)
        .set({ disabled: true })
        .where(eq(dbModule.users.id, user.id));
      await expect(signIn(user.id)).rejects.toThrow();
    });
  });

  describe("proxy", () => {
    it("sends anonymous page views to the login, keeping where they were going", async () => {
      const res = await proxyModule.proxy(page("/agents?tab=1"));
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location") as string);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("next")).toBe("/agents?tab=1");
    });

    it("answers anonymous API calls with 401", async () => {
      const res = await proxyModule.proxy(page("/api/agents"));
      expect(res.status).toBe(401);
    });

    it("lets public paths through without a session", async () => {
      for (const path of ["/login", "/api/health", "/v1/models"]) {
        const res = await proxyModule.proxy(page(path));
        expect(res.headers.get("x-middleware-next")).toBe("1");
      }
    });

    it("keeps an editor out of admin pages only", async () => {
      const editor = await createUser("editor@agentlathe.test");
      await setRole(editor.id, "editor");
      const cookie = await signIn(editor.id);

      const agents = await proxyModule.proxy(page("/agents", cookie));
      expect(agents.headers.get("x-middleware-next")).toBe("1");

      const settings = await proxyModule.proxy(page("/settings", cookie));
      expect(new URL(settings.headers.get("location") as string).pathname).toBe(
        "/",
      );

      const api = await proxyModule.proxy(page("/api/settings", cookie));
      expect(api.status).toBe(403);
    });

    it("keeps pending accounts and users out of the dashboard", async () => {
      const pending = await createUser("waiting@agentlathe.test");
      const cookie = await signIn(pending.id);

      const home = await proxyModule.proxy(page("/", cookie));
      expect(new URL(home.headers.get("location") as string).pathname).toBe(
        "/no-access",
      );
      const noAccess = await proxyModule.proxy(page("/no-access", cookie));
      expect(noAccess.headers.get("x-middleware-next")).toBe("1");
      const chat = await proxyModule.proxy(page("/chat", cookie));
      expect(new URL(chat.headers.get("location") as string).pathname).toBe(
        "/no-access",
      );
    });

    it("sends a user to the chat, and lets them in", async () => {
      const user = await createUser("chatter@agentlathe.test");
      await setRole(user.id, "user");
      const cookie = await signIn(user.id);

      const home = await proxyModule.proxy(page("/", cookie));
      expect(new URL(home.headers.get("location") as string).pathname).toBe(
        "/chat",
      );
      const chat = await proxyModule.proxy(page("/chat/abc", cookie));
      expect(chat.headers.get("x-middleware-next")).toBe("1");
      const api = await proxyModule.proxy(page("/api/chats", cookie));
      expect(api.headers.get("x-middleware-next")).toBe("1");
    });

    it("lets an account in as soon as its role allows, despite a stale cookie cache", async () => {
      const user = await createUser("stale@agentlathe.test");
      const session = await signIn(user.id);
      const first = await proxyModule.proxy(page("/no-access", session));
      const cache = first.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .find((cookie) => cookie.startsWith("better-auth.session_data="));
      expect(cache).toBeTruthy();

      await setRole(user.id, "editor");
      const res = await proxyModule.proxy(
        page("/agents", `${session}; ${cache}`),
      );
      expect(res.headers.get("x-middleware-next")).toBe("1");
    });

    it("serves only the chat when the dashboard is turned off", async () => {
      const editor = await createUser("chat-only@agentlathe.test");
      await setRole(editor.id, "editor");
      const cookie = await signIn(editor.id);
      process.env.DASHBOARD_ENABLED = "false";
      try {
        const agents = await proxyModule.proxy(page("/agents", cookie));
        expect(agents.status).toBe(404);
        const anonymous = await proxyModule.proxy(page("/settings"));
        expect(anonymous.status).toBe(404);
        const home = await proxyModule.proxy(page("/", cookie));
        expect(new URL(home.headers.get("location") as string).pathname).toBe(
          "/chat",
        );
        const chat = await proxyModule.proxy(page("/chat", cookie));
        expect(chat.headers.get("x-middleware-next")).toBe("1");
      } finally {
        delete process.env.DASHBOARD_ENABLED;
      }
    });
  });

  describe("requireRole", () => {
    it("reads the role from the database, not the cookie cache", async () => {
      const user = await createUser("promoted@agentlathe.test");
      await setRole(user.id, "editor");
      const cookie = await signIn(user.id);
      const req = () => new Request("http://test/", { headers: { cookie } });

      const before = await authModule.requireRole(req(), "admin");
      expect("error" in before && before.error.status).toBe(403);

      await setRole(user.id, "admin");
      const after = await authModule.requireRole(req(), "admin");
      expect("user" in after && after.user.id).toBe(user.id);
    });

    it("answers 401 without a session", async () => {
      const result = await authModule.requireRole(
        new Request("http://test/"),
        "editor",
      );
      expect("error" in result && result.error.status).toBe(401);
    });
  });

  describe("PATCH /api/users/[id]", () => {
    function patch(id: string, cookie: string, body: unknown) {
      return usersRoute.PATCH(
        new Request(`http://test/api/users/${id}`, {
          method: "PATCH",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id }) },
      );
    }

    it("lets an admin approve someone, and signs that person out", async () => {
      const admin = await createUser("boss@agentlathe.test");
      await setRole(admin.id, "admin");
      const adminCookie = await signIn(admin.id);
      const ana = await createUser("ana2@agentlathe.test");
      await signIn(ana.id);

      const res = await patch(ana.id, adminCookie, { role: "editor" });
      expect(res.status).toBe(200);
      expect((await res.json()).role).toBe("editor");

      const sessions = await dbModule.db
        .select()
        .from(dbModule.sessions)
        .where(eq(dbModule.sessions.userId, ana.id));
      expect(sessions).toHaveLength(0);
    });

    it("refuses changes to yourself", async () => {
      const admin = await createUser("self@agentlathe.test");
      await setRole(admin.id, "admin");
      const cookie = await signIn(admin.id);
      const res = await patch(admin.id, cookie, { disabled: true });
      expect(res.status).toBe(400);
    });

    it("lets an admin set their own spending limit, and signs nobody out", async () => {
      const admin = await createUser("limit-admin@agentlathe.test");
      await setRole(admin.id, "admin");
      const cookie = await signIn(admin.id);

      const res = await patch(admin.id, cookie, { monthlyLimitUsd: 20 });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        role: "admin",
        monthlyLimitUsd: 20,
      });
      expect(
        (await patch(admin.id, cookie, { monthlyLimitUsd: -1 })).status,
      ).toBe(400);
    });

    it("refuses an editor", async () => {
      const editor = await createUser("editor2@agentlathe.test");
      await setRole(editor.id, "editor");
      const cookie = await signIn(editor.id);
      const target = await createUser("target@agentlathe.test");
      const res = await patch(target.id, cookie, { role: "admin" });
      expect(res.status).toBe(403);
    });

    it("leaves signed in someone whose role did not change", async () => {
      const admin = await createUser("noop-admin@agentlathe.test");
      await setRole(admin.id, "admin");
      const adminCookie = await signIn(admin.id);
      const ana = await createUser("noop@agentlathe.test");
      await setRole(ana.id, "editor");
      await signIn(ana.id);

      const res = await patch(ana.id, adminCookie, {
        role: "editor",
        disabled: false,
      });
      expect(res.status).toBe(200);
      const sessions = await dbModule.db
        .select()
        .from(dbModule.sessions)
        .where(eq(dbModule.sessions.userId, ana.id));
      expect(sessions).toHaveLength(1);
    });

    it("never leaves the instance without an active admin", async () => {
      const first = await createUser("first-admin@agentlathe.test");
      const second = await createUser("second-admin@agentlathe.test");
      await setRole(first.id, "admin");
      await setRole(second.id, "admin");
      const pair = [first.id, second.id];
      const others = await dbModule.db
        .update(dbModule.users)
        .set({ disabled: true })
        .where(
          and(
            eq(dbModule.users.role, "admin"),
            eq(dbModule.users.disabled, false),
            notInArray(dbModule.users.id, pair),
          ),
        )
        .returning({ id: dbModule.users.id });
      try {
        const [firstCookie, secondCookie] = await Promise.all([
          signIn(first.id),
          signIn(second.id),
        ]);
        const statuses = (
          await Promise.all([
            patch(second.id, firstCookie, { role: "editor" }),
            patch(first.id, secondCookie, { role: "editor" }),
          ])
        )
          .map((res) => res.status)
          .sort();
        expect(statuses[0]).toBe(200);
        expect([401, 403, 409]).toContain(statuses[1]);

        const admins = await dbModule.db
          .select({ id: dbModule.users.id })
          .from(dbModule.users)
          .where(
            and(
              eq(dbModule.users.role, "admin"),
              eq(dbModule.users.disabled, false),
              inArray(dbModule.users.id, pair),
            ),
          );
        expect(admins).toHaveLength(1);
        expect(
          await usersModule.updateUser(admins[0].id, { disabled: true }),
        ).toBe("last_admin");
      } finally {
        if (others.length > 0)
          await dbModule.db
            .update(dbModule.users)
            .set({ disabled: false })
            .where(
              inArray(
                dbModule.users.id,
                others.map((row) => row.id),
              ),
            );
      }
    });
  });

  describe("MCP tool discovery", () => {
    it("tests another URL with the saved credentials only for an admin", async () => {
      const [server] = await dbModule.db
        .insert(dbModule.mcpServers)
        .values({ name: "Secret", serverUrl: "http://127.0.0.1:1/mcp" })
        .returning();
      const editor = await createUser("mcp-editor@agentlathe.test");
      await setRole(editor.id, "editor");
      const admin = await createUser("mcp-admin@agentlathe.test");
      await setRole(admin.id, "admin");
      const [editorCookie, adminCookie] = await Promise.all([
        signIn(editor.id),
        signIn(admin.id),
      ]);
      const discover = (cookie: string, body?: unknown) =>
        mcpToolsRoute.POST(
          new Request(`http://test/api/mcp-servers/${server.id}/tools`, {
            method: "POST",
            headers: { cookie, "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
          { params: Promise.resolve({ id: server.id }) },
        );

      expect(
        (await discover(editorCookie, { serverUrl: "https://elsewhere.test/" }))
          .status,
      ).toBe(403);
      expect((await discover(editorCookie)).status).not.toBe(403);
      expect(
        (await discover(adminCookie, { serverUrl: "http://127.0.0.1:2/mcp" }))
          .status,
      ).not.toBe(403);
    });
  });

  describe("API keys", () => {
    let agentId: string;
    let editorCookie: string;
    let adminCookie: string;

    function create(cookie: string, body: unknown) {
      return keysRoute.POST(
        new Request("http://test/api/api-keys", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    }

    function revoke(cookie: string, id: string) {
      return keyRoute.DELETE(
        new Request(`http://test/api/api-keys/${id}`, {
          method: "DELETE",
          headers: { cookie },
        }),
        { params: Promise.resolve({ id }) },
      );
    }

    function mcp(slug: string, token?: string) {
      return mcpRoute.POST(
        new Request(`http://test/mcp/agents/${slug}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        }),
        { params: Promise.resolve({ id: slug }) },
      );
    }

    beforeAll(async () => {
      const [agent] = await dbModule.db
        .insert(dbModule.agents)
        .values({ name: "Keyed", slug: "keyed", model: "test/model" })
        .returning();
      agentId = agent.id;
      await dbModule.db
        .insert(dbModule.agents)
        .values({ name: "Other", slug: "other", model: "test/model" });

      const editor = await createUser("keys-editor@agentlathe.test");
      await setRole(editor.id, "editor");
      editorCookie = await signIn(editor.id);
      const admin = await createUser("keys-admin@agentlathe.test");
      await setRole(admin.id, "admin");
      adminCookie = await signIn(admin.id);
    });

    it("lets an editor create a personal key that authenticates as them", async () => {
      const res = await create(editorCookie, {
        name: "laptop",
        kind: "personal",
      });
      expect(res.status).toBe(201);
      const { token } = await res.json();

      const caller = await apiKeysModule.authenticateApiKey(
        new Headers({ authorization: `Bearer ${token}` }),
      );
      expect(caller).toMatchObject({ kind: "personal", allAgents: true });
      expect(caller?.userId).not.toBeNull();
    });

    it("keeps service keys for admins, and never without agents", async () => {
      const byEditor = await create(editorCookie, {
        name: "widget",
        kind: "service",
        agentIds: [agentId],
      });
      expect(byEditor.status).toBe(403);

      const unscoped = await create(adminCookie, {
        name: "widget",
        kind: "service",
      });
      expect(unscoped.status).toBe(400);

      const scoped = await create(adminCookie, {
        name: "widget",
        kind: "service",
        agentIds: [agentId],
      });
      expect(scoped.status).toBe(201);
    });

    it("lets only the owner or an admin revoke a personal key", async () => {
      const { id } = await (
        await create(adminCookie, { name: "admin-own", kind: "personal" })
      ).json();
      expect((await revoke(editorCookie, id)).status).toBe(404);
      expect((await revoke(adminCookie, id)).status).toBe(204);
    });

    it("lets only an admin limit a key, and only a service one", async () => {
      const limit = (cookie: string, id: string) =>
        keyRoute.PATCH(
          new Request(`http://test/api/api-keys/${id}`, {
            method: "PATCH",
            headers: { cookie, "content-type": "application/json" },
            body: JSON.stringify({ monthlyLimitUsd: 5 }),
          }),
          { params: Promise.resolve({ id }) },
        );
      const service = await (
        await create(adminCookie, {
          name: "limited",
          kind: "service",
          agentIds: [agentId],
        })
      ).json();
      const personal = await (
        await create(editorCookie, { name: "own", kind: "personal" })
      ).json();

      const born = await create(adminCookie, {
        name: "born limited",
        kind: "service",
        agentIds: [agentId],
        monthlyLimitUsd: 7,
      });
      const [row] = await dbModule.db
        .select({ limit: dbModule.apiKeys.monthlyLimitUsd })
        .from(dbModule.apiKeys)
        .where(eq(dbModule.apiKeys.id, (await born.json()).id));
      expect(row.limit).toBe(7);
      const personalWithLimit = await create(adminCookie, {
        name: "own",
        kind: "personal",
        monthlyLimitUsd: 7,
      });
      expect(personalWithLimit.status).toBe(400);

      expect((await limit(editorCookie, service.id)).status).toBe(403);
      expect((await limit(adminCookie, service.id)).status).toBe(200);
      expect((await limit(adminCookie, personal.id)).status).toBe(404);
    });

    it("guards the MCP endpoint with the key and its agents", async () => {
      expect((await mcp("keyed")).status).toBe(401);

      const { token } = await (
        await create(adminCookie, {
          name: "mcp",
          kind: "service",
          agentIds: [agentId],
        })
      ).json();
      expect((await mcp("keyed", token)).status).toBe(200);
      expect((await mcp("other", token)).status).toBe(404);
    });
  });

  describe("chat groups", () => {
    let groupsRoute: typeof import("../../app/api/groups/route");
    let groupRoute: typeof import("../../app/api/groups/[id]/route");
    let agentRoute: typeof import("../../app/api/agents/[id]/route");
    let groupsModule: typeof import("../../lib/queries-groups");
    let adminCookie: string;
    let ana: { id: string };
    let juan: { id: string };
    const agentIds: Record<string, string> = {};

    function json(url: string, method: string, cookie: string, body?: unknown) {
      return new Request(url, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }

    async function publish(name: string, chat: unknown) {
      const res = await agentRoute.PATCH(
        json(`http://test/api/agents/${agentIds[name]}`, "PATCH", adminCookie, {
          chat,
        }),
        { params: Promise.resolve({ id: agentIds[name] }) },
      );
      expect(res.status).toBe(200);
    }

    beforeAll(async () => {
      groupsRoute = await import("../../app/api/groups/route");
      groupRoute = await import("../../app/api/groups/[id]/route");
      agentRoute = await import("../../app/api/agents/[id]/route");
      groupsModule = await import("../../lib/queries-groups");

      for (const name of ["Support", "HR", "Draft"]) {
        const [agent] = await dbModule.db
          .insert(dbModule.agents)
          .values({
            name: `chat-${name}`,
            slug: `chat-${name.toLowerCase()}`,
            model: "test/model",
          })
          .returning();
        agentIds[name] = agent.id;
      }
      const admin = await createUser("groups-admin@agentlathe.test");
      await setRole(admin.id, "admin");
      adminCookie = await signIn(admin.id);
      ana = await createUser("ana-chat@agentlathe.test");
      await setRole(ana.id, "user");
      juan = await createUser("juan-chat@agentlathe.test");
      await setRole(juan.id, "user");
    });

    it("lets only admins manage groups", async () => {
      const editor = await createUser("groups-editor@agentlathe.test");
      await setRole(editor.id, "editor");
      const res = await groupsRoute.POST(
        json("http://test/api/groups", "POST", await signIn(editor.id), {
          name: "Nope",
        }),
      );
      expect(res.status).toBe(403);
    });

    it("shows each user the agents published for everyone or for their groups", async () => {
      const created = await groupsRoute.POST(
        json("http://test/api/groups", "POST", adminCookie, {
          name: "Human resources",
          userIds: [ana.id],
        }),
      );
      expect(created.status).toBe(201);
      const { id: hrGroup } = await created.json();

      const duplicate = await groupsRoute.POST(
        json("http://test/api/groups", "POST", adminCookie, {
          name: "Human resources",
        }),
      );
      expect(duplicate.status).toBe(400);

      await publish("Support", { access: "everyone" });
      await publish("HR", { access: "groups", groupIds: [hrGroup] });

      const anaSees = await groupsModule.chatAgentIdsFor({
        id: ana.id,
        role: "user",
      });
      const juanSees = await groupsModule.chatAgentIdsFor({
        id: juan.id,
        role: "user",
      });
      expect(anaSees).toEqual(
        expect.arrayContaining([agentIds.Support, agentIds.HR]),
      );
      expect(anaSees).not.toContain(agentIds.Draft);
      expect(juanSees).toContain(agentIds.Support);
      expect(juanSees).not.toContain(agentIds.HR);

      const editorSees = await groupsModule.chatAgentIdsFor({
        id: juan.id,
        role: "editor",
      });
      expect(editorSees).toEqual(
        expect.arrayContaining([agentIds.Support, agentIds.HR, agentIds.Draft]),
      );
    });

    it("limits a user's personal key to what they see, and follows their groups", async () => {
      const { token } = await apiKeysModule.createApiKey({
        name: "ana",
        kind: "personal",
        ownerUserId: ana.id,
        createdByUserId: ana.id,
        agentIds: null,
      });
      const authenticate = () =>
        apiKeysModule.authenticateApiKey(
          new Headers({ authorization: `Bearer ${token}` }),
        );

      const before = await authenticate();
      expect(before?.allAgents).toBe(false);
      expect(before?.agentIds).toContain(agentIds.HR);
      expect(before?.agentIds).not.toContain(agentIds.Draft);

      const [group] = await groupsModule.listGroups();
      const res = await groupRoute.PATCH(
        json(`http://test/api/groups/${group.id}`, "PATCH", adminCookie, {
          userIds: [],
        }),
        { params: Promise.resolve({ id: group.id }) },
      );
      expect(res.status).toBe(200);

      const after = await authenticate();
      expect(after?.agentIds).not.toContain(agentIds.HR);
      expect(after?.agentIds).toContain(agentIds.Support);
    });

    it("takes an agent out of the chat when its only group is deleted", async () => {
      const [group] = await groupsModule.listGroups();
      await groupsModule.saveGroup({ id: group.id, userIds: [juan.id] });
      expect(
        await groupsModule.chatAgentIdsFor({ id: juan.id, role: "user" }),
      ).toContain(agentIds.HR);

      const res = await groupRoute.DELETE(
        json(`http://test/api/groups/${group.id}`, "DELETE", adminCookie),
        { params: Promise.resolve({ id: group.id }) },
      );
      expect(res.status).toBe(204);
      expect(
        await groupsModule.chatAgentIdsFor({ id: juan.id, role: "user" }),
      ).not.toContain(agentIds.HR);
    });
  });
});
