import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let provider: Server;
let dbModule: typeof import("@agentlathe/db");
let suggestRoute: typeof import("../../app/api/agents/[id]/test-cases/suggest/route");
let casesRoute: typeof import("../../app/api/agents/[id]/test-cases/route");
let caseRoute: typeof import("../../app/api/agents/[id]/test-cases/[caseId]/route");
let marksRoute: typeof import("../../app/api/mcp-tool-marks/route");
let queries: typeof import("../../lib/queries");
let answer: unknown;
let calls = 0;
let agentId: string;
let userId: string;

const post = (body: unknown) =>
  new Request("http://test", { method: "POST", body: JSON.stringify(body) });
const withAgent = () => ({ params: Promise.resolve({ id: agentId }) });
const suggest = async (body: unknown = {}) =>
  (await suggestRoute.POST(post(body), withAgent())).json();
const create = (body: unknown) => casesRoute.POST(post(body), withAgent());

type RunOptions = {
  message?: string;
  subjectId?: string;
  threadId?: string;
  input?: unknown;
  output?: unknown;
  memorySeen?: import("@agentlathe/db").MemorySeen[];
};

async function addRun(options: RunOptions = {}) {
  const [run] = await dbModule.db
    .insert(dbModule.agentRuns)
    .values({
      agentId,
      source: "chat",
      durationMs: 1,
      subjectId: options.subjectId,
      threadId: options.threadId,
      memorySeen: options.memorySeen,
    })
    .returning({ id: dbModule.agentRuns.id });
  await dbModule.db.insert(dbModule.runTranscripts).values({
    runId: run.id,
    input: options.input ?? [
      { role: "user", content: options.message ?? "Can I return order 1042?" },
    ],
    output: options.output ?? [{ role: "assistant", content: "No." }],
  });
  return run.id;
}

const rate = (runId: string, rating: "up" | "down", comment?: string) =>
  dbModule.db
    .insert(dbModule.runFeedback)
    .values({ runId, userId, rating, comment });

const allCases = () => dbModule.db.select().from(dbModule.testCases);

describe("test cases (requires Docker)", () => {
  beforeAll(async () => {
    provider = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        calls += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "gen",
            object: "chat.completion",
            created: 1,
            model: "test/model",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: JSON.stringify(answer) },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => provider.listen(0, resolve));
    process.env.PROVIDER_BASE_URL = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    process.env.PROVIDER_API_KEY = "test-key";

    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();
    dbModule = await import("@agentlathe/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });
    suggestRoute = await import(
      "../../app/api/agents/[id]/test-cases/suggest/route"
    );
    casesRoute = await import("../../app/api/agents/[id]/test-cases/route");
    caseRoute = await import(
      "../../app/api/agents/[id]/test-cases/[caseId]/route"
    );
    marksRoute = await import("../../app/api/mcp-tool-marks/route");
    queries = await import("../../lib/queries");
    const [user] = await dbModule.db
      .insert(dbModule.users)
      .values({ name: "Ana", email: "ana@agentlathe.test", role: "user" })
      .returning({ id: dbModule.users.id });
    userId = user.id;
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  });

  beforeEach(async () => {
    calls = 0;
    answer = {};
    await dbModule.db.delete(dbModule.agents);
    await dbModule.db.delete(dbModule.chats);
    await dbModule.setSettings({ builderModel: "test/model" });
    const [agent] = await dbModule.db
      .insert(dbModule.agents)
      .values({ name: "Support", slug: "support", model: "test/model" })
      .returning({ id: dbModule.agents.id });
    agentId = agent.id;
  });

  it("suggests up to three different runs of a criterion with its question", async () => {
    const [criterion] = await dbModule.db
      .insert(dbModule.agentCriteria)
      .values({
        agentId,
        question: "Right order?",
        passDescription: "Yes",
        appliesWhen: "They name an order",
        failBelow: 0.4,
        passAbove: 0.7,
      })
      .returning();
    for (const message of ["one", "ONE", "two", "three", "four"]) {
      const runId = await addRun({ message });
      await dbModule.db.insert(dbModule.runEvaluations).values({
        runId,
        criterionId: criterion.id,
        questionSnapshot: "Right order?",
        status: "fail",
      });
    }
    const found = await suggest({ failureId: criterion.id });
    expect(found.suggestions).toHaveLength(3);
    expect(
      new Set(
        found.suggestions.map((run: { message: string }) =>
          run.message.toLowerCase(),
        ),
      ).size,
    ).toBe(3);
    expect(found.question).toEqual({
      question: "Right order?",
      passDescription: "Yes",
      failDescription: "",
    });
    expect(calls).toBe(0);

    await create({
      kind: "failure",
      failureId: criterion.id,
      runIds: [found.suggestions[0].runId],
      question: "Right order?",
    });
    expect(await allCases()).toMatchObject([
      { appliesWhen: "They name an order", failBelow: 0.4, passAbove: 0.7 },
    ]);
  });

  it("drafts the question of a named failure, and leaves it empty when it cannot", async () => {
    const [failure] = await dbModule.db
      .insert(dbModule.agentFailures)
      .values({ agentId, name: "Wrong order" })
      .returning();
    const runId = await addRun();
    await dbModule.db.insert(dbModule.fixDrafts).values({
      runId,
      messageId: "m1",
      anchor: { type: "turn" },
      category: "prompt",
      rationale: "It read order 1024",
      failureId: failure.id,
    });
    answer = { question: "Right order?", passes: "Yes", fails: "No" };
    const found = await suggest({ failureId: failure.id });
    expect(found.suggestions).toMatchObject([
      {
        runId,
        message: "Can I return order 1042?",
        answer: "No.",
        said: ["It read order 1024"],
      },
    ]);
    expect(found.question.question).toBe("Right order?");

    await dbModule.setSettings({ builderModel: null });
    expect((await suggest({ failureId: failure.id })).question).toBeNull();
  });

  it("makes a run a case of each of its failures, and never offers one a conversation it has", async () => {
    const named = (name: string) =>
      dbModule.db
        .insert(dbModule.agentFailures)
        .values({ agentId, name })
        .returning({ id: dbModule.agentFailures.id })
        .then(([row]) => row.id);
    const [wrong, rude] = [await named("Wrong order"), await named("Rude")];
    const note = (runId: string, failureId: string) =>
      dbModule.db.insert(dbModule.fixDrafts).values({
        runId,
        messageId: "m1",
        anchor: { type: "turn" },
        category: "prompt",
        rationale: "Bad",
        failureId,
      });
    const first = await addRun({ message: "Where is it?" });
    const again = await addRun({ message: "where  is it?" });
    await note(first, wrong);
    await note(again, wrong);
    await note(first, rude);
    const add = (failureId: string, runId: string) =>
      create({
        kind: "failure",
        failureId,
        runIds: [runId],
        question: `About ${failureId}?`,
      });

    expect((await add(wrong, first)).status).toBe(201);
    expect((await add(wrong, first)).status).toBe(409);
    expect((await suggest({ failureId: wrong })).suggestions).toEqual([]);

    calls = 0;
    answer = { question: "Polite?", passes: "Yes", fails: "No" };
    const other = await suggest({ failureId: rude });
    expect(other.suggestions).toMatchObject([{ runId: first }]);
    expect(calls).toBe(1);
    expect((await add(rude, first)).status).toBe(201);
    expect(await allCases()).toHaveLength(2);

    const { getAgentFailures } = await import("../../lib/failures");
    const { failures } = await getAgentFailures(agentId);
    const { coveredFailures } = await import("../../lib/test-cases");
    expect((await coveredFailures(agentId, failures)).sort()).toEqual(
      [wrong, rude].sort(),
    );
    expect(failures.map(({ name, cases }) => [name, cases]).sort()).toEqual([
      ["Rude", 1],
      ["Wrong order", 1],
    ]);

    const fresh = await addRun({ message: "Another one" });
    await note(fresh, wrong);
    expect(
      await coveredFailures(
        agentId,
        (await getAgentFailures(agentId)).failures,
      ),
    ).toEqual([rude]);
    calls = 0;
    const more = await suggest({ failureId: wrong });
    expect(more.suggestions).toMatchObject([{ runId: fresh }]);
    expect(more.question.question).toBe(`About ${wrong}?`);
    expect(calls).toBe(0);
  });

  it("suggests as good only runs someone was happy with and nobody faulted", async () => {
    const liked = await addRun({ message: "liked" });
    await rate(liked, "up");
    const noted = await addRun({ message: "noted" });
    await rate(noted, "up");
    await dbModule.db.insert(dbModule.fixDrafts).values({
      runId: noted,
      messageId: "m1",
      anchor: { type: "turn" },
      category: "prompt",
      rationale: "Too long",
    });
    await rate(await addRun({ message: "disliked" }), "down");
    await addRun({ message: "nobody said anything" });

    const { suggestions } = await suggest();
    expect(suggestions.map((run: { runId: string }) => run.runId)).toEqual([
      liked,
    ]);
    expect((await create({ kind: "good", runIds: [liked] })).status).toBe(201);
    expect((await suggest()).suggestions).toEqual([]);
    expect((await create({ kind: "good", runIds: [liked] })).status).toBe(409);
  });

  it("keeps its own copy: files, memory and conversation outlive the chat and the run", async () => {
    const [chat] = await dbModule.db
      .insert(dbModule.chats)
      .values({ userId, agentId, title: "Returns" })
      .returning({ id: dbModule.chats.id });
    const { saveChatAttachment } = await import("../../lib/attachments");
    const file = await saveChatAttachment(chat.id, {
      filename: "note.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("order 1042"),
    });
    const [store] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        ownerAgentId: agentId,
        scope: "agent_subject",
        name: "History",
        purpose: "What they ordered",
      })
      .returning({ id: dbModule.memoryStores.id });
    await dbModule.applyMemoryOps(
      store.id,
      userId,
      [{ op: "add", content: "Prefers email." }],
      { author: "human" },
    );
    const runId = await addRun({
      threadId: chat.id,
      subjectId: userId,
      memorySeen: [{ storeId: store.id, partitionKey: userId, revision: 1 }],
      input: [
        {
          id: "u1",
          role: "user",
          parts: [
            { type: "text", text: "Can I return this?" },
            {
              type: "file",
              url: file.url,
              mediaType: "text/plain",
              filename: "note.txt",
            },
          ],
        },
      ],
    });
    expect(
      (
        await create({
          kind: "failure",
          failureId: crypto.randomUUID(),
          runIds: [runId],
          question: "Right?",
        })
      ).status,
    ).toBe(201);

    await dbModule.db.delete(dbModule.chats);
    await dbModule.db
      .delete(dbModule.agentRuns)
      .where(eq(dbModule.agentRuns.id, runId));
    await dbModule.deleteUnusedBlobs(-1);

    const [kept] = await allCases();
    const sha = dbModule.sha256Hex(new TextEncoder().encode("order 1042"));
    expect(kept).toMatchObject({
      sourceRunId: null,
      subjectId: userId,
      message: "Can I return this?",
      question: "Right?",
      memory: [{ revision: 1, entries: [{ content: "Prefers email." }] }],
    });
    expect(JSON.stringify(kept.input)).toContain(`/api/attachments/${sha}`);
    expect(JSON.stringify(kept.input)).not.toContain(file.url);
    expect(await dbModule.getBlob(sha)).toBeDefined();

    expect(await dbModule.getSubjectFootprint(userId)).toMatchObject({
      testCases: 1,
      activeAccount: true,
    });
    await dbModule.forgetSubject(userId);
    expect(await allCases()).toEqual([]);
    expect(await dbModule.getBlob(sha)).toBeUndefined();
  });

  it("does not offer a run that stopped at an approval or has no answer", async () => {
    const paused = await addRun({
      output: [
        {
          id: "a1",
          role: "assistant",
          parts: [
            {
              type: "tool-refund",
              toolCallId: "c1",
              state: "approval-requested",
              input: {},
              approval: { id: "p1" },
            },
          ],
        },
      ],
    });
    const silent = await addRun({ output: [] });
    expect(
      (await create({ kind: "good", runIds: [paused, silent] })).status,
    ).toBe(409);
  });

  const written = (message: string, extra: object = {}) => ({
    message,
    question: "Did it say no?",
    ...extra,
  });

  it("writes several cases for an agent without runs, in their order", async () => {
    const created = await create({
      kind: "written",
      cases: [
        written("  Can I return it?  ", {
          passDescription: " It says no. ",
          failDescription: "",
        }),
        written("Where is it?"),
        written("Delete my account"),
      ],
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ created: 3 });
    const stored = await allCases();
    expect(
      stored.find(({ message }) => message === "Can I return it?"),
    ).toMatchObject({
      agentId,
      kind: "written",
      question: "Did it say no?",
      passDescription: "It says no.",
      failDescription: null,
      sourceRunId: null,
      failureId: null,
      subjectId: null,
      input: [{ role: "user", content: "Can I return it?" }],
      output: null,
      memory: [],
    });
    expect(
      stored.find(({ message }) => message === "Where is it?"),
    ).toMatchObject({ passDescription: null, failDescription: null });
    const { getTestCases, getTestCaseDetail } = await import(
      "../../lib/test-runs"
    );
    const { cases, run } = await getTestCases(agentId);
    expect(run).toBeNull();
    expect(
      cases.map(({ message, published, draft }) => [message, published, draft]),
    ).toEqual([
      ["Can I return it?", null, null],
      ["Where is it?", null, null],
      ["Delete my account", null, null],
    ]);
    expect(await getTestCaseDetail(agentId, cases[0].id)).toEqual({
      message: "Can I return it?",
      passDescription: "It says no.",
      failDescription: null,
      original: [],
      published: null,
      draft: null,
    });
    expect(await dbModule.db.select().from(dbModule.agentRuns)).toEqual([]);
  });

  it("writes by hand two questions about the same message", async () => {
    const cases = [
      written("Where is it?"),
      written("Where is it?", { question: "Polite?" }),
    ];
    expect((await create({ kind: "written", cases })).status).toBe(201);
    expect((await create({ kind: "written", cases })).status).toBe(201);
    expect(await allCases()).toHaveLength(4);
  });

  it.each([
    ["no message", written("  "), "message"],
    ["a long message", written("x".repeat(2001)), "message"],
    ["no question", written("Hi", { question: " " }), "question"],
    [
      "a long question",
      written("Hi", { question: "x".repeat(1001) }),
      "question",
    ],
    [
      "a long description",
      written("Hi", { passDescription: "x".repeat(2001) }),
      "passDescription",
    ],
    [
      "another long description",
      written("Hi", { failDescription: "x".repeat(2001) }),
      "failDescription",
    ],
  ])("writes none of the cases when one has %s", async (_, wrong, field) => {
    const refused = await create({
      kind: "written",
      cases: [written("Fine"), wrong],
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).issues).toMatchObject([
      { path: ["cases", 1, field] },
    ]);
    expect(await allCases()).toEqual([]);
  });

  it("writes from one to ten cases, at the limits of each field, for an agent that exists", async () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        written(`${index}`.padEnd(2000, "x"), {
          question: "x".repeat(1000),
          passDescription: "x".repeat(2000),
          failDescription: "x".repeat(2000),
        }),
      );
    for (const cases of [[], many(11), undefined])
      expect((await create({ kind: "written", cases })).status).toBe(400);
    const post10 = (id: string) =>
      casesRoute.POST(post({ kind: "written", cases: many(10) }), {
        params: Promise.resolve({ id }),
      });
    const missing = await post10(crypto.randomUUID());
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Agent not found." });
    expect((await post10("nope")).status).toBe(400);
    expect(await allCases()).toEqual([]);
    expect((await post10(agentId)).status).toBe(201);
    expect(await allCases()).toHaveLength(10);
  });

  it("opens a case of a long conversation with its whole message", async () => {
    const message = `${"word ".repeat(500)}and the end.`;
    const runId = await addRun({ message });
    await create({
      kind: "failure",
      failureId: crypto.randomUUID(),
      runIds: [runId],
      question: "Right?",
      failDescription: "It guesses.",
    });
    const { getTestCaseDetail } = await import("../../lib/test-runs");
    const [stored] = await allCases();
    expect(stored.message).toHaveLength(2000);
    expect(await getTestCaseDetail(agentId, stored.id)).toMatchObject({
      message,
      passDescription: null,
      failDescription: "It guesses.",
    });
  });

  it.each([
    ["a null character", String.raw`a\u0000b`],
    ["half an emoji", String.raw`a\ud83d`],
  ])("refuses %s in a case, a criterion and a description", async (_, text) => {
    const [server] = await dbModule.db
      .insert(dbModule.mcpServers)
      .values({ name: "Orders", serverUrl: "https://example.com/mcp" })
      .returning({ id: dbModule.mcpServers.id });
    const criteria = await import("../../app/api/agents/[id]/criteria/route");
    const raw = (method: string, body: string) =>
      new Request("http://test", { method, body });
    const answers = await Promise.all([
      casesRoute.POST(
        raw(
          "POST",
          `{"kind":"written","cases":[{"message":"${text}","question":"Ok?"}]}`,
        ),
        withAgent(),
      ),
      criteria.POST(raw("POST", `{"question":"${text}"}`), withAgent()),
      marksRoute.PUT(
        raw(
          "PUT",
          `{"serverId":"${server.id}","toolName":"t","description":"${text}"}`,
        ),
      ),
    ]);
    for (const answer of answers) {
      expect(answer.status).toBe(400);
      expect((await answer.json()).error).toMatch(/cannot be saved/);
    }
    expect(await allCases()).toEqual([]);
  });

  it("marks the same tools from two places at once", async () => {
    const [server] = await dbModule.db
      .insert(dbModule.mcpServers)
      .values({ name: "Orders", serverUrl: "https://example.com/mcp" })
      .returning({ id: dbModule.mcpServers.id });
    const names = Array.from({ length: 20 }, (_, index) => `tool_${index}`);
    const mark = (toolNames: string[], readOnly: boolean) =>
      marksRoute.PUT(
        new Request("http://test", {
          method: "PUT",
          body: JSON.stringify({ serverId: server.id, toolNames, readOnly }),
        }),
      );
    expect((await mark(names, true)).status).toBe(204);
    const reversed = [...names].reverse();
    const statuses: number[] = [];
    for (let round = 0; round < 15; round++) {
      const answers = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          mark(index % 2 ? names : reversed, index % 2 === 0),
        ),
      );
      statuses.push(...answers.map(({ status }) => status));
    }
    expect(statuses.filter((status) => status !== 204)).toEqual([]);
  });

  it("still suggests a good run that asks the same as a written case", async () => {
    await create({ kind: "written", cases: [written("Where is it?")] });
    const liked = await addRun({ message: "Where is it?" });
    await rate(liked, "up");
    expect((await suggest()).suggestions).toMatchObject([{ runId: liked }]);
    expect((await create({ kind: "good", runIds: [liked] })).status).toBe(201);
    expect((await suggest()).suggestions).toEqual([]);
    expect((await allCases()).map(({ kind }) => kind).sort()).toEqual([
      "good",
      "written",
    ]);
  });

  it("deletes a case only through its own agent", async () => {
    const runId = await addRun();
    await create({ kind: "good", runIds: [runId] });
    const [{ id }] = await allCases();
    const remove = (agent: string) =>
      caseRoute.DELETE(new Request("http://test", { method: "DELETE" }), {
        params: Promise.resolve({ id: agent, caseId: id }),
      });
    expect((await remove(crypto.randomUUID())).status).toBe(404);
    expect((await remove(agentId)).status).toBe(204);
    expect(await allCases()).toEqual([]);
  });

  it("remembers which MCP tools only read", async () => {
    const [server] = await dbModule.db
      .insert(dbModule.mcpServers)
      .values({ name: "Orders", serverUrl: "https://example.com/mcp" })
      .returning({ id: dbModule.mcpServers.id });
    const mark = (toolNames: string[], readOnly: boolean) =>
      marksRoute.PUT(
        new Request("http://test", {
          method: "PUT",
          body: JSON.stringify({ serverId: server.id, toolNames, readOnly }),
        }),
      );
    expect((await mark(["get_order", "refund"], true)).status).toBe(204);
    expect((await mark(["refund"], false)).status).toBe(204);
    await dbModule.db.insert(dbModule.mcpToolMarks).values({
      serverId: server.id,
      toolName: "list_orders",
      description: "Lists the orders.",
    });
    const { mcpServers } = await queries.getAgentFormCatalogs();
    expect(
      mcpServers.find((row) => row.id === server.id)?.readOnlyTools,
    ).toEqual(["get_order"]);
  });
});
