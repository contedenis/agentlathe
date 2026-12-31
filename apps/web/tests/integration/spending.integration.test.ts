import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const models = vi.hoisted(() => ({
  priced: {
    id: "priced",
    name: "priced",
    contextLength: null,
    promptPrice: 0.01,
    cachedPromptPrice: 0.001,
    completionPrice: 0.02,
  },
}));
vi.mock("@/lib/provider-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/provider-models")>()),
  getProviderModels: async () => [models.priced],
}));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let dbModule: typeof import("@agentlathe/db");
let spending: typeof import("../../lib/spending");
let groups: typeof import("../../lib/queries-groups");
let usersModule: typeof import("../../lib/queries-users");
let emptyStats: import("@agentlathe/runner").AgentRunStats;

let counter = 0;

async function person(monthlyLimitUsd: number | null = null) {
  counter += 1;
  const [user] = await dbModule.db
    .insert(dbModule.users)
    .values({
      name: `person ${counter}`,
      email: `person${counter}@spending.test`,
      role: "user",
      monthlyLimitUsd,
    })
    .returning();
  return { userId: user.id };
}

const spend = (payer: { userId: string }, costUsd: number) =>
  spending.recordSpending(payer, "priced", { ...emptyStats, costUsd });

const listed = async ({ userId }: { userId: string }) =>
  (await usersModule.listUsers()).find((user) => user.id === userId);

describe("monthly spending (requires Docker)", () => {
  beforeAll(async () => {
    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    dbModule = await import("@agentlathe/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });
    spending = await import("../../lib/spending");
    groups = await import("../../lib/queries-groups");
    usersModule = await import("../../lib/queries-users");
    emptyStats = {
      steps: 1,
      toolCalls: 0,
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      costUsd: null,
      approvalsRequested: 0,
      approvalsGranted: 0,
      calls: [],
      mcpFailures: [],
      warnings: [],
      memorySeen: [],
      memoryWrites: [],
      subAgents: [],
    };
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
  });

  it("adds up what runs cost, and stops new ones at the limit", async () => {
    const ana = await person(1);
    await Promise.all([spend(ana, 0.4), spend(ana, 0.5)]);
    expect(await spending.limitReached(ana)).toBeNull();

    await spend(ana, 0.1);
    expect(await spending.limitReached(ana)).toMatch(
      /^You have reached your spending limit for this month \(\$1\.00\)\. It renews on \w+ 1\.$/,
    );
    expect((await listed(ana))?.spentUsd).toBeCloseTo(1);
  });

  it("starts again each month", async () => {
    const ana = await person(1);
    await dbModule.db
      .insert(dbModule.monthlySpending)
      .values({ month: "2020-01-01", userId: ana.userId, costUsd: 50 });
    expect(await spending.limitReached(ana)).toBeNull();
    expect((await listed(ana))?.spentUsd).toBe(0);
  });

  it("estimates a run whose provider reported no cost, and counts apart one without a price", async () => {
    const ana = await person();
    const tokens = {
      ...emptyStats,
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 10,
    };
    await spending.recordSpending(ana, "priced", tokens);
    await spending.recordSpending(ana, "unknown", tokens);
    await spending.recordSpending(ana, "unknown", emptyStats);

    const row = await listed(ana);
    expect(row?.spentUsd).toBeCloseTo(60 * 0.01 + 40 * 0.001 + 10 * 0.02);
    expect(row?.unpricedRuns).toBe(1);
  });

  it("a person's own limit wins, then the highest of their groups, then everyone's", async () => {
    const ana = await person();
    await spend(ana, 5);
    expect(await spending.limitReached(ana)).toBeNull();

    await dbModule.setSettings({ monthlyLimitUsd: 2 });
    expect(await spending.limitReached(ana)).toContain("$2.00");

    await groups.saveGroup({
      name: "low",
      userIds: [ana.userId],
      monthlyLimitUsd: 3,
    });
    await groups.saveGroup({ name: "none", userIds: [ana.userId] });
    expect(await spending.limitReached(ana)).toContain("$3.00");
    const high = await groups.saveGroup({
      name: "high",
      userIds: [ana.userId],
      monthlyLimitUsd: 10,
    });
    expect(await spending.limitReached(ana)).toBeNull();
    expect(await listed(ana)).toMatchObject({
      monthlyLimitUsd: null,
      groupLimitUsd: 10,
      limitGroupName: "high",
      everyoneLimitUsd: 2,
    });

    await usersModule.setUserLimit(ana.userId, 4);
    expect(await spending.limitReached(ana)).toContain("$4.00");

    await usersModule.setUserLimit(ana.userId, null);
    await groups.saveGroup({ id: high?.id, monthlyLimitUsd: null });
    expect(await spending.limitReached(ana)).toContain("$3.00");
    await dbModule.setSettings({ monthlyLimitUsd: null });
  });

  it("a member's spending does not use up another's", async () => {
    const [ana, ben] = [await person(), await person()];
    await groups.saveGroup({
      name: "shared",
      userIds: [ana.userId, ben.userId],
      monthlyLimitUsd: 1,
    });
    await spend(ana, 1);
    expect(await spending.limitReached(ana)).not.toBeNull();
    expect(await spending.limitReached(ben)).toBeNull();
  });

  it("a limit of 0 stops a person who has spent nothing", async () => {
    expect(await spending.limitReached(await person(0))).toContain("$0");
  });

  it("forgets a person's spending with them", async () => {
    const ana = await person();
    await spend(ana, 1);
    await dbModule.forgetSubject(ana.userId);
    expect(
      await dbModule.db
        .select()
        .from(dbModule.monthlySpending)
        .where(eq(dbModule.monthlySpending.userId, ana.userId)),
    ).toEqual([]);
  });
});
