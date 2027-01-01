import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const migrationsFolder = fileURLToPath(
  new URL("../../../db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let pool: Pool;
let dbModule: typeof import("@agentlathe/db");
let resolveAgentVersion: typeof import("../../src/versions").resolveAgentVersion;
let createRunRecorder: typeof import("../../src/recording").createRunRecorder;

describe("resolveAgentVersion (requires Docker)", () => {
  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    pool = new Pool({ connectionString: container.getConnectionUri() });
    await migrate(drizzle(pool), { migrationsFolder });

    dbModule = await import("@agentlathe/db");
    ({ resolveAgentVersion } = await import("../../src/versions"));
    ({ createRunRecorder } = await import("../../src/recording"));
  }, 60000);

  afterAll(async () => {
    await dbModule?.closePool();
    await pool?.end();
    await container?.stop();
  });

  async function makeAgent(name: string) {
    const { db, agents, agentSlug } = dbModule;
    const [agent] = await db
      .insert(agents)
      .values({ name, slug: agentSlug(name), model: "test/model" })
      .returning();
    return agent;
  }

  async function makeSkill(name: string, content: string) {
    const { db, skills } = dbModule;
    const [skill] = await db
      .insert(skills)
      .values({ name, description: `${name} skill`, content })
      .returning();
    return skill;
  }

  async function linkSkill(agentId: string, skillId: string) {
    const { db, agentSkills } = dbModule;
    await db.insert(agentSkills).values({ agentId, skillId });
  }

  async function linkChild(parentId: string, childId: string) {
    const { db, agentSubAgents } = dbModule;
    await db.insert(agentSubAgents).values({ parentId, childId });
  }

  async function versionRows(agentId: string) {
    const { db, agentVersions } = dbModule;
    return db
      .select()
      .from(agentVersions)
      .where(eq(agentVersions.agentId, agentId));
  }

  it("the same config resolves to the same version, stored once", async () => {
    const agent = await makeAgent("stable agent");
    const skill = await makeSkill("stable", "Say hi.");
    await linkSkill(agent.id, skill.id);

    const [first, second] = await Promise.all([
      resolveAgentVersion(agent.id),
      resolveAgentVersion(agent.id),
    ]);
    const third = await resolveAgentVersion(agent.id);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(await versionRows(agent.id)).toHaveLength(1);
  });

  it("a draft's selection resolves to its own version, and to the published one when it is the same", async () => {
    const { db, agentKnowledge, knowledgeCollections, mcpServers, tools } =
      dbModule;
    const agent = await makeAgent("drafted agent");
    const child = await makeAgent("drafted child");
    const [kept, tried] = await Promise.all([
      makeSkill("kept", "Published."),
      makeSkill("tried", "Only in the draft."),
    ]);
    await linkSkill(agent.id, kept.id);
    const [[tool], [server], [collection]] = await Promise.all([
      db
        .insert(tools)
        .values({
          name: "drafted tool",
          description: "A tool.",
          endpoint: "https://example.com",
          inputSchema: { type: "object" },
        })
        .returning(),
      db
        .insert(mcpServers)
        .values({ name: "drafted server", serverUrl: "https://example.com" })
        .returning(),
      db
        .insert(knowledgeCollections)
        .values({ name: "drafted docs", description: "Docs." })
        .returning(),
    ]);
    await db
      .insert(agentKnowledge)
      .values({ agentId: agent.id, collectionId: collection.id });
    const none = {
      skillIds: [kept.id],
      toolIds: [],
      subAgentIds: [],
      mcpTools: [],
      knowledge: [{ collectionId: collection.id, mode: "search" as const }],
    };

    const published = await resolveAgentVersion(agent.id);
    expect(await resolveAgentVersion(agent.id, { ...agent, links: none })).toBe(
      published,
    );

    const draft = await resolveAgentVersion(agent.id, {
      ...agent,
      links: {
        skillIds: [tried.id],
        toolIds: [tool.id],
        subAgentIds: [child.id],
        mcpTools: [
          { serverId: server.id, toolName: "read", needsApproval: false },
          { serverId: server.id, toolName: "send", needsApproval: true },
        ],
        knowledge: [{ collectionId: collection.id, mode: "always" as const }],
      },
    });
    const row = (await versionRows(agent.id)).find(({ id }) => id === draft);
    expect(row?.snapshot).toMatchObject({
      skills: [{ name: "tried" }],
      httpTools: [{ name: "drafted tool" }],
      subAgents: [{ slug: child.slug }],
      mcpServers: [
        {
          name: "drafted server",
          toolNames: ["read", "send"],
          approvalToolNames: ["send"],
        },
      ],
      knowledge: [{ name: "drafted docs", mode: "always" }],
      descendants: [{ slug: child.slug }],
    });
    expect(await resolveAgentVersion(agent.id)).toBe(published);
  });

  it("editing a skill shared by two agents gives both a new version", async () => {
    const { db, skills } = dbModule;
    const [a, b] = await Promise.all([
      makeAgent("shared a"),
      makeAgent("shared b"),
    ]);
    const skill = await makeSkill("shared", "Version one.");
    await Promise.all([linkSkill(a.id, skill.id), linkSkill(b.id, skill.id)]);
    const [beforeA, beforeB] = await Promise.all([
      resolveAgentVersion(a.id),
      resolveAgentVersion(b.id),
    ]);

    await db
      .update(skills)
      .set({ content: "Version two." })
      .where(eq(skills.id, skill.id));
    const [afterA, afterB] = await Promise.all([
      resolveAgentVersion(a.id),
      resolveAgentVersion(b.id),
    ]);

    expect(afterA).not.toBe(beforeA);
    expect(afterB).not.toBe(beforeB);
  });

  it("editing a child agent gives its parent a new version", async () => {
    const { db, agents } = dbModule;
    const parent = await makeAgent("versioned parent");
    const child = await makeAgent("versioned child");
    await linkChild(parent.id, child.id);
    const before = await resolveAgentVersion(parent.id);

    await db
      .update(agents)
      .set({ systemPrompt: "Answer in French." })
      .where(eq(agents.id, child.id));

    expect(await resolveAgentVersion(parent.id)).not.toBe(before);
  });

  it("a parent-child cycle terminates and stays deterministic", async () => {
    const a = await makeAgent("cycle a");
    const b = await makeAgent("cycle b");
    await Promise.all([linkChild(a.id, b.id), linkChild(b.id, a.id)]);

    const first = await resolveAgentVersion(a.id);
    expect(await resolveAgentVersion(a.id)).toBe(first);
    expect(await resolveAgentVersion(b.id)).toEqual(expect.any(String));
  });

  it("never stores an MCP server's auth config or URL credentials", async () => {
    const { db, mcpServers, agentMcpTools } = dbModule;
    const agent = await makeAgent("mcp agent");
    const [server] = await db
      .insert(mcpServers)
      .values({
        name: "Secret server",
        serverUrl: "http://localhost:9/mcp?token=literal-url-secret",
        authConfig: { Authorization: "Bearer literal-secret-value" },
      })
      .returning();
    await db
      .insert(agentMcpTools)
      .values({ agentId: agent.id, serverId: server.id, toolName: "search" });

    await resolveAgentVersion(agent.id);

    const [row] = await versionRows(agent.id);
    const stored = JSON.stringify(row.snapshot);
    expect(stored).not.toContain("literal-secret-value");
    expect(stored).not.toContain("literal-url-secret");
  });

  it("correcting a selected MCP tool's description gives a new version, and removing it the old one", async () => {
    const { db, mcpServers, agentMcpTools, mcpToolMarks } = dbModule;
    const [parent, agent] = await Promise.all([
      makeAgent("corrected parent"),
      makeAgent("corrected agent"),
    ]);
    await linkChild(parent.id, agent.id);
    const [server] = await db
      .insert(mcpServers)
      .values({ name: "Orders", serverUrl: "http://localhost:9/mcp" })
      .returning();
    const selection = { serverId: server.id, toolName: "search" };
    await db.insert(agentMcpTools).values({ agentId: agent.id, ...selection });
    const versions = () =>
      Promise.all([
        resolveAgentVersion(agent.id),
        resolveAgentVersion(parent.id),
      ]);
    const before = await versions();

    await db.insert(mcpToolMarks).values([
      { ...selection, readOnly: true },
      {
        serverId: server.id,
        toolName: "not selected",
        description: "Whatever.",
      },
    ]);
    expect(await versions()).toEqual(before);

    const ofSearch = eq(mcpToolMarks.toolName, "search");
    await db
      .update(mcpToolMarks)
      .set({ description: "Finds an order." })
      .where(ofSearch);
    const corrected = await versions();
    expect(corrected[0]).not.toBe(before[0]);
    expect(corrected[1]).not.toBe(before[1]);
    const row = (await versionRows(agent.id)).find(
      ({ id }) => id === corrected[0],
    );
    expect(row?.snapshot).toMatchObject({
      mcpServers: [{ toolDescriptions: { search: "Finds an order." } }],
    });
    expect(JSON.stringify(row?.snapshot)).not.toContain("Whatever.");

    const draft = {
      ...agent,
      links: {
        skillIds: [],
        toolIds: [],
        subAgentIds: [],
        mcpTools: [{ ...selection, needsApproval: false }],
        knowledge: [],
      },
    };
    expect(await resolveAgentVersion(agent.id, draft)).toBe(corrected[0]);

    await db.update(mcpToolMarks).set({ description: null }).where(ofSearch);
    expect(await versions()).toEqual(before);
  });

  it("a run recorded through the recorder carries its agent version", async () => {
    const { db, agentRuns, setSettings } = dbModule;
    await setSettings({ trackV1Runs: true });
    const agent = await makeAgent("recorded agent");

    const recorder = createRunRecorder({ agent, source: "v1" });
    const runId = await recorder.record({});

    const [run] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, runId as string));
    expect(run.agentVersionId).toBe(await resolveAgentVersion(agent.id));
  });

  it("an untracked source resolves no version and stores none", async () => {
    const { setSettings } = dbModule;
    await setSettings({ trackMcpRuns: false });
    const agent = await makeAgent("untracked agent");

    const recorder = createRunRecorder({ agent, source: "mcp" });
    const runId = await recorder.record({});

    expect(runId).toBeNull();
    expect(await versionRows(agent.id)).toHaveLength(0);
  });

  it("a failed version resolution still records the run, without a version", async () => {
    const { db, agentRuns, setSettings } = dbModule;
    await setSettings({ trackV1Runs: true });
    const agent = await makeAgent("unversioned agent");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await pool.query("ALTER TABLE agent_versions RENAME TO agent_versions_off");
    let runId: string | null;
    try {
      const recorder = createRunRecorder({ agent, source: "v1" });
      runId = await recorder.record({});
    } finally {
      await pool.query(
        "ALTER TABLE agent_versions_off RENAME TO agent_versions",
      );
      consoleError.mockRestore();
    }

    expect(runId).not.toBeNull();
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, runId as string));
    expect(run.agentVersionId).toBeNull();
  });
});
