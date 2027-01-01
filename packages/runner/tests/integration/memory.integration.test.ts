import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const migrationsFolder = fileURLToPath(
  new URL("../../../db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let pool: Pool;
let dbModule: typeof import("@agentlathe/db");
let emptyMemoryCopy: typeof import("../../src/memory").emptyMemoryCopy;

describe("emptyMemoryCopy (requires Docker)", () => {
  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    pool = new Pool({ connectionString: container.getConnectionUri() });
    await migrate(drizzle(pool), { migrationsFolder });

    dbModule = await import("@agentlathe/db");
    ({ emptyMemoryCopy } = await import("../../src/memory"));
  }, 60000);

  afterAll(async () => {
    await dbModule?.closePool();
    await pool?.end();
    await container?.stop();
  });

  async function makeAgent(name: string) {
    const [agent] = await dbModule.db
      .insert(dbModule.agents)
      .values({ name, slug: dbModule.agentSlug(name), model: "test/model" })
      .returning();
    return agent;
  }

  async function makeStore(
    ownerAgentId: string,
    overrides: Partial<typeof dbModule.memoryStores.$inferInsert>,
  ) {
    const [store] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        ownerAgentId,
        name: "Memory",
        scope: "agent",
        purpose: "Remember useful facts.",
        charLimit: 4000,
        isActive: true,
        ...overrides,
      })
      .returning();
    return store;
  }

  it("returns an empty list when the agent has no active memory", async () => {
    const withoutMemory = await makeAgent("No memory");
    const withInactive = await makeAgent("Inactive memory");
    await makeStore(withInactive.id, { isActive: false });

    expect(await emptyMemoryCopy(withoutMemory.id, "person-1")).toEqual([]);
    expect(await emptyMemoryCopy(withInactive.id, "person-1")).toEqual([]);
  });

  it("returns an empty copy for shared agent memory", async () => {
    const agent = await makeAgent("Shared memory");
    const store = await makeStore(agent.id, { scope: "agent" });

    expect(await emptyMemoryCopy(agent.id, "person-1")).toEqual([
      { storeId: store.id, partitionKey: agent.id, revision: 0, entries: [] },
    ]);
  });

  it("returns an empty copy for per-subject memory under the given subject", async () => {
    const agent = await makeAgent("Subject memory");
    const store = await makeStore(agent.id, { scope: "agent_subject" });

    expect(await emptyMemoryCopy(agent.id, "person-1")).toEqual([
      { storeId: store.id, partitionKey: "person-1", revision: 0, entries: [] },
    ]);
  });

  it("returns an empty copy for keyed memory using the store key", async () => {
    const agent = await makeAgent("Keyed memory");
    const store = await makeStore(agent.id, {
      scope: "custom",
      memoryKey: "team-ops",
    });

    const copy = [
      { storeId: store.id, partitionKey: "team-ops", revision: 0, entries: [] },
    ];
    expect(await emptyMemoryCopy(agent.id, "person-1")).toEqual(copy);
  });
});
