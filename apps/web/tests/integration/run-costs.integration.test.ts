import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { subAgentToolName } from "@agentlathe/db/naming";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ApiCaller } from "../../lib/api-key-policy";
import type { ModelOption } from "../../lib/provider-models";

vi.mock("next/server", () => ({ after: vi.fn() }));
const fake = vi.hoisted(() => ({
  caller: null as ApiCaller | null,
  models: [] as ModelOption[],
}));
vi.mock("@/lib/api-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api-keys")>()),
  authenticateApiKey: async () => fake.caller,
}));
vi.mock("@/lib/provider-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/provider-models")>()),
  getProviderModels: async () => fake.models,
}));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

const PARENT = "test/parent";
const CHILD = "test/child";
const DRAFT = "test/draft";

const priced = (id: string, price: number): ModelOption => ({
  id,
  name: id,
  contextLength: null,
  promptPrice: price,
  cachedPromptPrice: price / 10,
  completionPrice: price * 2,
});

type Usage = string | null;
const used = (input: number, output: number, rest = ""): Usage =>
  `{"prompt_tokens":${input},"completion_tokens":${output},"total_tokens":${input + output}${rest}}`;
const costing = (cost: string) => used(10, 5, `,"cost":${cost}`);

let container: StartedPostgreSqlContainer;
let provider: Server;
let dbModule: typeof import("@agentlathe/db");
let chatRoute: typeof import("../../app/v1/chat/completions/route");
let testRuns: typeof import("../../lib/test-runs");
let agentId: string;
let childId: string;
let usages: Record<string, Usage[]> = {};
let answered: string[] = [];

function replyTo(body: {
  model: string;
  messages: { role: string }[];
  tools?: { function: { name: string } }[];
}): string {
  answered.push(body.model);
  const queue = usages[body.model] ?? [];
  const usage = queue.length > 1 ? queue.shift() : queue[0];
  const delegates =
    body.model !== CHILD &&
    queue.length > 0 &&
    body.messages.at(-1)?.role !== "tool" &&
    body.tools?.some(
      ({ function: { name } }) => name === subAgentToolName("helper"),
    );
  const message = delegates
    ? {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `call-${answered.length}`,
            type: "function",
            function: {
              name: subAgentToolName("helper"),
              arguments: JSON.stringify({ task: "help" }),
            },
          },
        ],
      }
    : { role: "assistant", content: "Done." };
  return `{"id":"gen","object":"chat.completion","created":1,"model":"m","choices":[${JSON.stringify(
    {
      index: 0,
      message,
      finish_reason: delegates ? "tool_calls" : "stop",
    },
  )}]${usage ? `,"usage":${usage}` : ""}}`;
}

const callV1 = () =>
  chatRoute.POST(
    new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "costly",
        messages: [{ role: "user", content: "hi" }],
      }),
    }),
  );

async function runCases() {
  expect(await testRuns.startTestRun(agentId)).toBe("started");
  await vi.waitFor(
    async () => {
      const { run } = await testRuns.getTestCases(agentId);
      expect(run?.running).toBe(false);
    },
    { timeout: 15_000, interval: 50 },
  );
  return (await testRuns.getTestCases(agentId)).cases[0];
}

async function writeCase() {
  const { createWrittenCases } = await import("../../lib/test-cases");
  await createWrittenCases(agentId, [
    {
      message: "hi",
      question: "Polite?",
      passDescription: null,
      failDescription: null,
    },
  ]);
}

describe("what a run costs (requires Docker)", () => {
  beforeAll(async () => {
    provider = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/judge")
        return res.end(
          JSON.stringify({
            model: "judge",
            answers: Object.fromEntries(
              Object.keys(JSON.parse(raw).questions).map((id) => [
                id,
                { type: "noul", noul: 0.95 },
              ]),
            ),
          }),
        );
      res.end(
        req.url?.endsWith("/chat/completions")
          ? replyTo(JSON.parse(raw))
          : '{"data":[]}',
      );
    });
    await new Promise<void>((resolve) => provider.listen(0, resolve));
    const origin = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    process.env.PROVIDER_BASE_URL = origin;
    process.env.PROVIDER_API_KEY = "test-key";
    process.env.JUDGE_URL = `${origin}/judge`;
    process.env.JUDGE_API_KEY = "judge-key";

    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    dbModule = await import("@agentlathe/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });
    await dbModule.setSettings({ trackV1Runs: true });
    const [key] = await dbModule.db
      .insert(dbModule.apiKeys)
      .values({
        name: "test",
        kind: "service",
        tokenHash: "hash",
        tokenPrefix: "alk_test",
      })
      .returning();
    fake.caller = {
      apiKeyId: key.id,
      kind: "service",
      userId: null,
      allAgents: true,
      agentIds: [],
    };
    chatRoute = await import("../../app/v1/chat/completions/route");
    testRuns = await import("../../lib/test-runs");
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    delete process.env.JUDGE_URL;
    delete process.env.JUDGE_API_KEY;
  });

  beforeEach(async () => {
    answered = [];
    usages = {};
    fake.models = [priced(PARENT, 0.001), priced(CHILD, 0.01)];
    const { db } = dbModule;
    await db.delete(dbModule.agents);
    await db.delete(dbModule.monthlySpending);
    await db.update(dbModule.apiKeys).set({ monthlyLimitUsd: null });
    const [parent, child] = await db
      .insert(dbModule.agents)
      .values([
        { name: "Costly", slug: "costly", model: PARENT },
        {
          name: "Helper",
          slug: "helper",
          description: "Helps.",
          model: CHILD,
        },
      ])
      .returning({ id: dbModule.agents.id });
    agentId = parent.id;
    childId = child.id;
    await db
      .insert(dbModule.agentSubAgents)
      .values({ parentId: agentId, childId });
  });

  type Expected = {
    run: number | null;
    spent: number;
    unpriced?: number;
    answer?: number | null;
  };
  const CASES: [string, Usage[], Usage[], Expected][] = [
    [
      "every step reported its cost",
      [costing("0.25"), costing("0.5")],
      [costing("1")],
      { run: 1.75, spent: 1.75 },
    ],
    [
      "one step did not",
      [costing("0.25"), used(1000, 500)],
      [costing("1")],
      { run: 3.25, spent: 3.25 },
    ],
    [
      "only the sub-agent did",
      [used(100, 50), used(1000, 500)],
      [costing("1")],
      { run: 3.2, spent: 3.2 },
    ],
    [
      "only the parent did, and the sub-agent has a price of its own",
      [costing("0.25"), costing("0.5")],
      [used(1000, 500)],
      { run: 20.75, spent: 20.75 },
    ],
    [
      "none did, with two models",
      [used(100, 50), used(100, 50)],
      [used(1000, 500)],
      { run: 20.4, spent: 20.4 },
    ],
    [
      "a step came without usage",
      [costing("0.25"), null],
      [costing("1")],
      { run: null, spent: 1.25, unpriced: 1 },
    ],
    [
      "a step came without usage and the rest can only be estimated",
      [null, used(1000, 500)],
      [used(100, 50)],
      { run: null, spent: 4, unpriced: 1 },
    ],
    [
      "the reported cost is negative",
      [costing("-3"), costing("0.5")],
      [costing("1")],
      { run: 1.52, spent: 1.52 },
    ],
    [
      "the reported cost is not finite",
      [costing("1e999"), costing("0.5")],
      [costing("1")],
      { run: 1.52, spent: 1.52 },
    ],
    [
      "more input came from the cache than there was",
      [
        used(100, 50, ',"prompt_tokens_details":{"cached_tokens":5000}'),
        costing("0.5"),
      ],
      [costing("1")],
      { run: 1.61, spent: 1.61 },
    ],
  ];

  it.each(CASES)(
    "adds up what was reported and estimates the rest when %s",
    async (_, parent, child, { run, spent, unpriced = 0 }) => {
      usages = { [PARENT]: [...parent], [CHILD]: [...child] };
      expect((await callV1()).status).toBe(200);
      expect(answered).toEqual([PARENT, CHILD, PARENT]);
      const [row] = await dbModule.db.select().from(dbModule.agentRuns);
      if (run === null) expect(row.costUsd).toBeNull();
      else expect(row.costUsd).toBeCloseTo(run, 6);
      const [month] = await dbModule.db.select().from(dbModule.monthlySpending);
      expect(month.costUsd).toBeCloseTo(spent, 6);
      expect(month.unpricedRuns).toBe(unpriced);

      usages = { [PARENT]: [...parent], [CHILD]: [...child] };
      await writeCase();
      const { published } = await runCases();
      expect(published?.status).toBe("pass");
      if (run === null) expect(published?.costUsd).toBeNull();
      else expect(published?.costUsd).toBeCloseTo(run, 6);
    },
  );

  it("does not know the cost when a model that reported none has no price", async () => {
    fake.models = [priced(PARENT, 0.001)];
    usages = {
      [PARENT]: [costing("0.25"), costing("0.5")],
      [CHILD]: [used(1000, 500)],
    };
    await callV1();
    const [row] = await dbModule.db.select().from(dbModule.agentRuns);
    expect(row.costUsd).toBeNull();
    const [month] = await dbModule.db.select().from(dbModule.monthlySpending);
    expect(month).toMatchObject({ costUsd: 0.75, unpricedRuns: 1 });
  });

  const shownOnMetrics = async () => {
    const [{ getMetricsData }, { costUsd }] = await Promise.all([
      import("../../lib/queries-metrics"),
      import("../../lib/provider-models"),
    ]);
    const now = Date.now();
    const { byAgent } = await getMetricsData({
      since: new Date(now - 60_000),
      until: new Date(now + 60_000),
      days: [],
      from: "",
      to: "",
      preset: null,
    });
    const row = byAgent.find((agent) => agent.agentId === agentId);
    return row && costUsd(fake.models, row.model, row);
  };

  it("leaves a run of one model without a reported cost for Metrics to estimate", async () => {
    await dbModule.db.delete(dbModule.agentSubAgents);
    usages = { [PARENT]: [used(1000, 500)] };
    await callV1();
    const [row] = await dbModule.db.select().from(dbModule.agentRuns);
    expect(row).toMatchObject({ costUsd: null, inputTokens: 1000 });
    expect(await shownOnMetrics()).toBeCloseTo(2);
  });

  it("does not let Metrics take part of the usage for all of it", async () => {
    usages = {
      [PARENT]: [null, used(1000, 500)],
      [CHILD]: [used(100, 50)],
    };
    await callV1();
    const [row] = await dbModule.db.select().from(dbModule.agentRuns);
    expect(row).toMatchObject({ inputTokens: null, outputTokens: null });
    expect(await shownOnMetrics()).toBeNull();
  });

  it("counts towards the limit what it used to leave out", async () => {
    await dbModule.db.update(dbModule.apiKeys).set({ monthlyLimitUsd: 2 });
    usages = {
      [PARENT]: [costing("0.25"), used(1000, 500)],
      [CHILD]: [costing("0.1")],
    };
    expect((await callV1()).status).toBe(200);
    expect((await callV1()).status).toBe(429);
  });

  describe("a published answer kept without a cost", () => {
    const withDraft = async () => {
      const build = {
        model: PARENT,
        systemPrompt: null,
        maxSteps: 20,
        skillIds: [],
        toolIds: [],
        subAgentIds: [childId],
        mcpTools: [],
        knowledge: [],
      };
      await dbModule.db.insert(dbModule.agentDrafts).values({
        agentId,
        base: build,
        config: { ...build, model: DRAFT },
        revision: 1,
      });
    };
    const answersOfPublished = async () => {
      answered = [];
      const { published } = await runCases();
      return [
        answered.filter((model) => model === PARENT).length,
        published?.costUsd ?? null,
      ];
    };
    const DRAFT_PRICE = priced(DRAFT, 0.002);

    beforeEach(async () => {
      usages = {
        [PARENT]: [used(100, 50)],
        [CHILD]: [used(100, 50)],
        [DRAFT]: [used(100, 50)],
      };
      fake.models = [];
      await writeCase();
      expect((await runCases()).published).toMatchObject({
        status: "pass",
        costUsd: null,
      });
      await withDraft();
    });

    it("is answered again once its models have a price, and only once", async () => {
      fake.models = [priced(PARENT, 0.001), priced(CHILD, 0.01), DRAFT_PRICE];
      expect(await answersOfPublished()).toEqual([2, expect.any(Number)]);
      expect((await answersOfPublished())[0]).toBe(0);
    });

    it("is not answered again while a model of it has no price", async () => {
      fake.models = [DRAFT_PRICE];
      expect(await answersOfPublished()).toEqual([0, null]);
      fake.models = [priced(PARENT, 0.001), DRAFT_PRICE];
      expect(await answersOfPublished()).toEqual([0, null]);
    });

    it("is not answered again for usage its provider does not give", async () => {
      fake.models = [priced(PARENT, 0.001), priced(CHILD, 0.01), DRAFT_PRICE];
      usages[CHILD] = [null];
      expect(await answersOfPublished()).toEqual([2, null]);
      expect(await answersOfPublished()).toEqual([0, null]);
      expect(await answersOfPublished()).toEqual([0, null]);
    });
  });
});
