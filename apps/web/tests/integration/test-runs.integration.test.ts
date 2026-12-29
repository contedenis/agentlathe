import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("next/server", () => ({ after: vi.fn() }));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

type ChatRequest = {
  model: string;
  messages: { role: string; content: unknown }[];
};
type Reply =
  | { text: string }
  | { call: string; input: unknown }
  | { refused: string };

let container: StartedPostgreSqlContainer;
let server: Server;
let origin: string;
let dbModule: typeof import("@agentlathe/db");
let testRuns: typeof import("../../lib/test-runs");
let runRoute: typeof import("../../app/api/agents/[id]/test-cases/run/route");
let caseRoute: typeof import("../../app/api/agents/[id]/test-cases/[caseId]/route");
let agentId: string;
let toolId: string;
let toolHits: unknown[] = [];
let modelCalls: string[] = [];
let judged: string[] = [];
let reply: (request: ChatRequest) => Reply;
let probability: (state: string) => number;
let hold: Promise<void> | undefined;

const PUBLISHED = "test/published";
const DRAFT = "test/draft";

function asksFor(ids: Record<string, string>) {
  return ({ model, messages }: ChatRequest): Reply => {
    const last = messages.at(-1);
    return last?.role === "tool"
      ? { text: `Found ${String(last.content)}` }
      : { call: "get_order", input: { id: ids[model] } };
  };
}

function completion(answer: Exclude<Reply, { refused: string }>) {
  return {
    id: "gen",
    object: "chat.completion",
    created: 1,
    model: "test/model",
    choices: [
      {
        index: 0,
        message:
          "text" in answer
            ? { role: "assistant", content: answer.text }
            : {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: `call-${crypto.randomUUID()}`,
                    type: "function",
                    function: {
                      name: answer.call,
                      arguments: JSON.stringify(answer.input),
                    },
                  },
                ],
              },
        finish_reason: "text" in answer ? "stop" : "tool_calls",
      },
    ],
    usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
  };
}

const post = (caseIds?: string[]) =>
  runRoute.POST(
    new Request("http://test", {
      method: "POST",
      body: caseIds && JSON.stringify({ caseIds }),
    }),
    { params: Promise.resolve({ id: agentId }) },
  );

async function addCase(
  values: Partial<typeof dbModule.testCases.$inferInsert> = {},
) {
  const [row] = await dbModule.db
    .insert(dbModule.testCases)
    .values({
      agentId,
      kind: "failure",
      question: "Did it look up order 1042?",
      message: "Can I return order 1042?",
      input: [{ role: "user", content: "Can I return order 1042?" }],
      output: [
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "c1",
              toolName: "get_order",
              input: { id: "1024" },
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: "c1",
              toolName: "get_order",
              output: { type: "text", value: "recorded 1024" },
            },
          ],
        },
        { role: "assistant", content: "No." },
      ],
      memory: [],
      ...values,
    })
    .returning({ id: dbModule.testCases.id });
  return row.id;
}

async function finished() {
  await vi.waitFor(
    async () => {
      const { run } = await testRuns.getTestCases(agentId);
      expect(run?.running).toBe(false);
    },
    { timeout: 15_000, interval: 50 },
  );
  return testRuns.getTestCases(agentId);
}

const markTool = (readOnly: boolean | null) =>
  dbModule.db
    .update(dbModule.tools)
    .set({ readOnly })
    .where(eq(dbModule.tools.id, toolId));

describe("running test cases (requires Docker)", () => {
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const send = (body: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/order") {
        toolHits.push(JSON.parse(raw));
        return send({ order: JSON.parse(raw).id, live: true });
      }
      if (req.url === "/judge") {
        const { state, questions } = JSON.parse(raw);
        judged.push(state);
        return send({
          model: "test/judge",
          answers: Object.fromEntries(
            Object.keys(questions).map((id) => [
              id,
              { type: "noul", noul: probability(state) },
            ]),
          ),
        });
      }
      if (req.url?.endsWith("/chat/completions")) {
        const request = JSON.parse(raw) as ChatRequest;
        modelCalls.push(request.model);
        await hold;
        const answer = reply(request);
        if ("refused" in answer) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(
            JSON.stringify({ error: { message: answer.refused } }),
          );
        }
        return send(completion(answer));
      }
      send({ data: [] });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
    testRuns = await import("../../lib/test-runs");
    runRoute = await import("../../app/api/agents/[id]/test-cases/run/route");
    caseRoute = await import(
      "../../app/api/agents/[id]/test-cases/[caseId]/route"
    );
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env.JUDGE_URL;
    delete process.env.JUDGE_API_KEY;
  });

  beforeEach(async () => {
    toolHits = [];
    modelCalls = [];
    judged = [];
    hold = undefined;
    reply = asksFor({ [PUBLISHED]: "1024", [DRAFT]: "1042" });
    probability = (state) =>
      state.includes('get_order({"id":"1042"})') ? 0.95 : 0.05;
    await dbModule.db.delete(dbModule.agents);
    await dbModule.db.delete(dbModule.tools);
    await dbModule.db.delete(dbModule.mcpServers);
    const [agent] = await dbModule.db
      .insert(dbModule.agents)
      .values({ name: "Support", slug: "support", model: PUBLISHED })
      .returning({ id: dbModule.agents.id });
    agentId = agent.id;
    const [tool] = await dbModule.db
      .insert(dbModule.tools)
      .values({
        name: "get_order",
        description: "Reads an order.",
        endpoint: `${origin}/order`,
        inputSchema: {
          type: "object",
          properties: { id: { type: "string" } },
        },
        readOnly: true,
      })
      .returning({ id: dbModule.tools.id });
    toolId = tool.id;
    await dbModule.db.insert(dbModule.agentTools).values({ agentId, toolId });
    const build = {
      model: PUBLISHED,
      systemPrompt: null,
      maxSteps: 20,
      skillIds: [],
      toolIds: [toolId],
      subAgentIds: [],
      mcpTools: [],
      knowledge: [],
    };
    await dbModule.db.insert(dbModule.agentDrafts).values({
      agentId,
      base: build,
      config: { ...build, model: DRAFT },
      revision: 1,
    });
  });

  it("answers the same call from the case and reads the new one once", async () => {
    const id = await addCase();
    const started = await post();
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ started: true });
    const { cases, run } = await finished();
    expect(run).toMatchObject({ total: 1, done: 1, withDraft: true });
    expect(cases).toMatchObject([
      { published: { status: "fail" }, draft: { status: "pass" } },
    ]);
    expect(toolHits).toEqual([{ id: "1042" }]);
    expect(judged[0]).toContain("recorded 1024");

    await post();
    await finished();
    expect(toolHits).toHaveLength(1);
    expect(modelCalls.filter((model) => model === PUBLISHED)).toHaveLength(2);
    expect(modelCalls.filter((model) => model === DRAFT)).toHaveLength(4);
    const [stored] = await dbModule.db
      .select({ saved: dbModule.testCases.savedCalls })
      .from(dbModule.testCases)
      .where(eq(dbModule.testCases.id, id));
    expect(stored.saved).toMatchObject([
      { toolName: "get_order", input: { id: "1042" } },
    ]);
    expect(await dbModule.db.select().from(dbModule.agentRuns)).toEqual([]);
  });

  it("does not call a tool nobody marked, and does not blame the draft for it", async () => {
    await markTool(null);
    probability = () => 0.05;
    await addCase();
    await post();
    const { cases } = await finished();
    expect(toolHits).toEqual([]);
    expect(cases[0].published?.status).toBe("fail");
    expect(cases[0].draft).toEqual({
      status: "unchecked",
      reviewed: false,
      answeredAt: expect.any(String),
      error: null,
      unmarkedTools: [
        { name: "get_order", server: null, origin: { toolId }, marked: false },
      ],
    });

    await markTool(true);
    const [marked] = (await testRuns.getTestCases(agentId)).cases;
    expect(marked.draft?.unmarkedTools[0].marked).toBe(true);
  });

  it("repeats only the cases it is asked for, and shows both answers of one", async () => {
    const first = await addCase();
    await addCase();
    await post();
    await finished();
    modelCalls = [];
    await post([first]);
    expect((await finished()).run?.total).toBe(1);
    expect(modelCalls).toEqual([DRAFT, DRAFT]);

    const detail = await testRuns.getTestCaseDetail(agentId, first);
    expect(Object.values(detail?.published?.sources ?? {})).toEqual(["saved"]);
    expect(JSON.stringify(detail?.draft?.messages)).toContain("Found");
    expect(JSON.stringify(detail?.original)).toContain("No.");
    expect(
      await testRuns.getTestCaseDetail(crypto.randomUUID(), first),
    ).toBeNull();
  });

  it("answers a case again once a tool it simulated is marked as only reading", async () => {
    reply = asksFor({ [PUBLISHED]: "7", [DRAFT]: "1042" });
    await markTool(false);
    await addCase();
    await post();
    await finished();
    modelCalls = [];
    await post();
    await finished();
    expect(modelCalls).not.toContain(PUBLISHED);

    await markTool(true);
    await post();
    await finished();
    expect(modelCalls).toContain(PUBLISHED);
    expect(toolHits).toContainEqual({ id: "7" });
  });

  it("does not blame the agent for an MCP server it could not reach", async () => {
    const [mcp] = await dbModule.db
      .insert(dbModule.mcpServers)
      .values({ name: "Warehouse", serverUrl: `${origin}/gone` })
      .returning({ id: dbModule.mcpServers.id });
    await dbModule.db
      .insert(dbModule.agentMcpTools)
      .values({ agentId, serverId: mcp.id, toolName: "stock" });
    probability = () => 0.05;
    await addCase();
    await post();
    const { cases } = await finished();
    expect(cases[0].published).toMatchObject({
      status: "error",
      error: expect.stringMatching(/Could not connect to warehouse/i),
    });
  });

  it("uses the thresholds and the condition of the criterion the case came from", async () => {
    probability = () => 0.5;
    const id = await addCase({ failBelow: 0.6, passAbove: 0.9 });
    await post();
    expect((await finished()).cases[0].draft?.status).toBe("fail");
    await dbModule.db
      .update(dbModule.testCases)
      .set({ appliesWhen: "The person asks for a refund." })
      .where(eq(dbModule.testCases.id, id));
    await post();
    expect((await finished()).cases[0].draft?.status).toBe("needs_review");
  });

  it("judges only what the agent was given, not the calls the original made", async () => {
    const id = await addCase();
    const [stored] = await dbModule.db
      .select()
      .from(dbModule.testCases)
      .where(eq(dbModule.testCases.id, id));
    await dbModule.db
      .update(dbModule.testCases)
      .set({
        input: [
          ...(stored.input as unknown[]),
          ...(stored.output as unknown[]).slice(0, 2),
        ],
        output: [{ role: "assistant", content: "No." }],
      })
      .where(eq(dbModule.testCases.id, id));
    reply = () => ({ text: "I cannot see it." });
    await post();
    await finished();
    expect(judged[0]).toContain("I cannot see it.");
    expect(judged[0]).not.toContain("recorded 1024");
  });

  it("throws away an answer when the agent changed meanwhile, and says the result is old", async () => {
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    await addCase();
    await post();
    await vi.waitFor(() => expect(modelCalls.length).toBeGreaterThan(0));
    await dbModule.db
      .update(dbModule.tools)
      .set({ description: "Reads an order by id." })
      .where(eq(dbModule.tools.id, toolId));
    release();
    hold = undefined;
    const { cases, run } = await finished();
    expect(cases[0].published).toMatchObject({
      status: "error",
      error: "The agent changed while this case ran.",
    });
    expect(run).toMatchObject({ publishedChanged: true, draftChanged: true });

    await post();
    const again = await finished();
    expect(again.run).toMatchObject({
      publishedChanged: false,
      draftChanged: false,
    });
    expect(again.cases[0].draft?.status).toBe("pass");
  });

  it("simulates a tool that changes things and lets the verdict stand", async () => {
    await markTool(false);
    probability = () => 0.05;
    await addCase();
    await post();
    const { cases } = await finished();
    expect(toolHits).toEqual([]);
    expect(cases[0].draft?.status).toBe("fail");
  });

  it("compares a good case with its original answer", async () => {
    reply = () => ({ text: "Card or transfer." });
    probability = () => 0.95;
    await addCase({
      kind: "good",
      question: null,
      output: [{ role: "assistant", content: "Card and transfer." }],
    });
    await post();
    const { cases } = await finished();
    expect(cases[0].draft?.status).toBe("pass");
    expect(judged[0]).toMatch(/ORIGINAL ANSWER.*\nCard and transfer\.$/);
  });

  it("keeps what a person decided until the answer changes", async () => {
    let said = "Card or transfer.";
    reply = () => ({ text: said });
    probability = () => 0.5;
    const id = await addCase();
    const review = (body: unknown, agent = agentId) =>
      caseRoute.PATCH(
        new Request("http://test", {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: agent, caseId: id }) },
      );
    const draftAfterRun = async () => {
      await post();
      return (await finished()).cases[0].draft;
    };
    const unsure = await draftAfterRun();
    expect(unsure).toMatchObject({ status: "needs_review", reviewed: false });
    const decision = {
      side: "draft",
      answeredAt: unsure?.answeredAt,
      verdict: "pass",
    };
    expect((await review(decision, crypto.randomUUID())).status).toBe(409);
    expect((await review(decision)).status).toBe(204);
    const [row] = (await testRuns.getTestCases(agentId)).cases;
    expect(row.draft).toMatchObject({ status: "pass", reviewed: true });
    expect(row.published).toMatchObject({ status: "needs_review" });

    expect(await draftAfterRun()).toMatchObject({
      status: "pass",
      reviewed: true,
    });
    expect((await review(decision)).status).toBe(409);

    said = "Only cash.";
    expect(await draftAfterRun()).toMatchObject({
      status: "needs_review",
      reviewed: false,
    });
  });

  it("gives the agent the memory the run had, from the copy", async () => {
    const [store] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        ownerAgentId: agentId,
        scope: "agent_subject",
        name: "History",
        purpose: "What they ordered",
      })
      .returning({ id: dbModule.memoryStores.id });
    let system = "";
    reply = ({ messages }) => {
      system = String(messages[0].content);
      return { text: "Yes." };
    };
    await addCase({
      memory: [
        {
          storeId: store.id,
          partitionKey: "customer-1",
          revision: 3,
          entries: [
            {
              shortId: "a1",
              content: "Prefers email.",
              pinned: false,
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
          ],
        },
      ],
    });
    await post();
    await finished();
    expect(system).toContain("Prefers email.");
  });

  it("records an error on its case and goes on with the others", async () => {
    await addCase({ input: [{ role: "user", content: "break" }] });
    await addCase();
    const answer = reply;
    reply = (request) =>
      JSON.stringify(request.messages).includes("break")
        ? { refused: "model is down" }
        : answer(request);
    await post();
    const { cases, run } = await finished();
    expect(run?.done).toBe(2);
    expect(cases.map((row) => row.draft?.status).sort()).toEqual([
      "error",
      "pass",
    ]);
    expect(
      cases.find((row) => row.draft?.status === "error")?.draft?.error,
    ).toContain("model is down");
  });

  it("runs once at a time, can be stopped, and takes over a run that died", async () => {
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    await addCase();
    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(409);
    await runRoute.DELETE(new Request("http://test", { method: "DELETE" }), {
      params: Promise.resolve({ id: agentId }),
    });
    expect((await testRuns.getTestCases(agentId)).run).toMatchObject({
      running: false,
      interrupted: false,
    });
    release();
    hold = undefined;

    await dbModule.db.update(dbModule.testRuns).set({
      claimId: crypto.randomUUID(),
      heartbeatAt: new Date(Date.now() - 5 * 60_000),
    });
    expect((await testRuns.getTestCases(agentId)).run).toMatchObject({
      running: false,
      interrupted: true,
    });
    expect((await post()).status).toBe(202);
    await finished();
  });

  it("refuses an agent without cases", async () => {
    expect((await post()).status).toBe(409);
  });
});
