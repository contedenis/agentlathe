import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@agentlathe/runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@agentlathe/runner")>()),
  discoverMcpTools: vi.fn(async () => [
    { name: "search", description: "Search.", inputSchema: { type: "object" } },
    { name: "refund", description: "Refund.", inputSchema: { type: "object" } },
  ]),
}));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let provider: Server;
let proposals: unknown[] = [];
let asked: {
  messages: { role: string; content: unknown }[];
  tools: unknown;
}[] = [];
let dbModule: typeof import("@agentlathe/db");
let review: typeof import("../../lib/builder/review");
let agentContext: typeof import("../../lib/builder/agent-context");
let chatRoute: typeof import("../../app/api/builder/chat/route");

async function makeAgent(name: string) {
  const [agent] = await dbModule.db
    .insert(dbModule.agents)
    .values({ name, slug: dbModule.agentSlug(name), model: "test/model" })
    .returning();
  return agent;
}

async function makeRun(
  agentId: string,
  overrides: Partial<typeof dbModule.agentRuns.$inferInsert> = {},
) {
  const [run] = await dbModule.db
    .insert(dbModule.agentRuns)
    .values({ agentId, source: "dashboard", durationMs: 5, ...overrides })
    .returning();
  return run;
}

async function makeDraft(runId: string, rationale: string, status = "open") {
  const [draft] = await dbModule.db
    .insert(dbModule.fixDrafts)
    .values({
      runId,
      messageId: "msg-1",
      anchor: { type: "turn" },
      category: "prompt",
      rationale,
      status,
    })
    .returning();
  return draft;
}

const chat = (body: unknown) =>
  chatRoute.POST(
    new Request("http://test/api/builder/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const userMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "hello" }],
};

describe("agent builder (requires Docker)", () => {
  beforeAll(async () => {
    provider = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      asked.push(JSON.parse(raw));
      const input = proposals.shift();
      const delta = input
        ? {
            tool_calls: [
              {
                index: 0,
                id: `call-${asked.length}`,
                type: "function",
                function: {
                  name: "propose_test_cases",
                  arguments: JSON.stringify(input),
                },
              },
            ],
          }
        : { content: "Done." };
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const choice of [
        { delta: { role: "assistant", ...delta }, finish_reason: null },
        { delta: {}, finish_reason: input ? "tool_calls" : "stop" },
      ])
        res.write(
          `data: ${JSON.stringify({
            id: "gen",
            object: "chat.completion.chunk",
            created: 1,
            model: "vendor/model",
            choices: [{ index: 0, ...choice }],
          })}\n\n`,
        );
      res.end("data: [DONE]\n\n");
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

    review = await import("../../lib/builder/review");
    agentContext = await import("../../lib/builder/agent-context");
    chatRoute = await import("../../app/api/builder/chat/route");
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  });

  it("gathers an agent's open notes, verdicts to fix and failed runs, and nothing of another agent", async () => {
    const [agent, other] = await Promise.all([
      makeAgent("review subject"),
      makeAgent("review bystander"),
    ]);
    const [noted, dismissed, failed, judged, reviewedOk, otherRun, tried] =
      await Promise.all([
        makeRun(agent.id),
        makeRun(agent.id),
        makeRun(agent.id, { status: "error", error: "provider down" }),
        makeRun(agent.id),
        makeRun(agent.id),
        makeRun(other.id, { status: "error", error: "not mine" }),
        makeRun(agent.id, { source: "draft" }),
      ]);
    const [openNote] = await Promise.all([
      makeDraft(noted.id, "Promised a refund."),
      makeDraft(dismissed.id, "Ignore me.", "dismissed"),
      makeDraft(otherRun.id, "Another agent's note."),
    ]);
    const [active, edited, inactive] = await dbModule.db
      .insert(dbModule.agentCriteria)
      .values([
        { agentId: agent.id, question: "Stayed polite?" },
        { agentId: agent.id, question: "New wording?" },
        { agentId: agent.id, question: "Retired?", isActive: false },
      ])
      .returning();
    await dbModule.db.insert(dbModule.runEvaluations).values([
      {
        runId: judged.id,
        criterionId: active.id,
        questionSnapshot: "Stayed polite?",
        status: "fail",
      },
      {
        runId: reviewedOk.id,
        criterionId: active.id,
        questionSnapshot: "Stayed polite?",
        status: "fail",
        reviewedVerdict: "pass",
      },
      {
        runId: noted.id,
        criterionId: active.id,
        questionSnapshot: "Stayed polite?",
        status: "needs_review",
      },
      {
        runId: tried.id,
        criterionId: active.id,
        questionSnapshot: "Stayed polite?",
        status: "fail",
      },
      {
        runId: judged.id,
        criterionId: edited.id,
        questionSnapshot: "Old wording?",
        status: "fail",
      },
      {
        runId: judged.id,
        criterionId: inactive.id,
        questionSnapshot: "Retired?",
        status: "fail",
      },
    ]);

    const result = await review.loadAgentReview(agent.id);

    expect(result.notes).toEqual([
      {
        id: openNote.id,
        runId: noted.id,
        category: "prompt",
        rationale: "Promised a refund.",
        proposedValue: null,
      },
    ]);
    expect(
      result.verdicts
        .map((verdict) => [verdict.runId, verdict.question, verdict.verdict])
        .sort(),
    ).toEqual(
      [
        [judged.id, "Stayed polite?", "fail"],
        [noted.id, "Stayed polite?", "needs_review"],
      ].sort(),
    );
    expect(result.failedRuns).toEqual([
      { runId: failed.id, error: "provider down" },
    ]);
  });

  it("renders a run of the agent as text, and refuses a run of another agent or without a transcript", async () => {
    const [agent, other] = await Promise.all([
      makeAgent("transcript subject"),
      makeAgent("transcript bystander"),
    ]);
    const [run, bare, foreign] = await Promise.all([
      makeRun(agent.id),
      makeRun(agent.id),
      makeRun(other.id),
    ]);
    const transcript = {
      input: [{ role: "user", content: "Where is my order?" }],
      output: [{ role: "assistant", content: "It ships tomorrow." }],
    };
    await dbModule.db.insert(dbModule.runTranscripts).values([
      { runId: run.id, ...transcript },
      { runId: foreign.id, ...transcript },
    ]);

    const text = await review.loadRunTranscript(agent.id, run.id);

    expect(text).toContain("USER: Where is my order?");
    expect(text).toContain("ASSISTANT: It ships tomorrow.");
    for (const runId of [bare.id, foreign.id, randomUUID()])
      await expect(review.loadRunTranscript(agent.id, runId)).rejects.toThrow(
        "no stored transcript",
      );
    await expect(
      review.loadRunTranscript(agent.id, "not-a-run"),
    ).rejects.toThrow("runId must be a run id");
  });

  it("describes the agent being improved without nulls the model would copy", async () => {
    const agent = await makeAgent("context subject");

    const context = await agentContext.loadAgentContext(agent.id);

    expect(context).toMatchObject({
      id: agent.id,
      name: "context subject",
      slug: "context-subject",
      description: "",
      systemPrompt: "",
      skillIds: [],
      mcpTools: [],
      memory: { type: "none" },
      schedules: [],
      criteria: [],
      writtenTestCases: [],
    });
    await expect(
      agentContext.loadAgentContext(randomUUID()),
    ).resolves.toBeNull();
  });

  it("tells the builder only the written test cases of this agent, up to a limit", async () => {
    const [agent, other] = await Promise.all([
      makeAgent("cases subject"),
      makeAgent("cases bystander"),
    ]);
    const base = {
      agentId: agent.id,
      kind: "written",
      message: "Hi",
      question: "Polite?",
      input: [{ role: "user", content: "Hi" }],
      memory: [],
    };
    const output = [{ role: "assistant", content: "Real answer" }];
    await dbModule.db.insert(dbModule.testCases).values([
      ...Array.from({ length: 31 }, (_, index) => ({
        ...base,
        message: `${index} ${"m".repeat(400)}`,
        question: `${index} ${"q".repeat(400)}`,
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)),
      })),
      { ...base, kind: "good", question: null, message: "Real one", output },
      {
        ...base,
        kind: "failure",
        failureId: randomUUID(),
        message: "Real two",
        output,
      },
      { ...base, agentId: other.id, message: "Not mine" },
    ]);

    const context = await agentContext.loadAgentContext(agent.id);

    const sent = context?.writtenTestCases ?? [];
    expect(sent).toHaveLength(30);
    expect(sent[0]).toEqual({
      message: `30 ${"m".repeat(297)}`,
      question: `30 ${"q".repeat(297)}`,
    });
    expect(sent.at(-1)?.message).toMatch(/^1 m/);
    const { builderInstructions } = await import(
      "../../lib/builder/instructions"
    );
    const { loadBuilderCatalog } = await import("../../lib/builder/catalog");
    const instructions = builderInstructions(
      await loadBuilderCatalog(agent.id),
      context,
    );
    expect(instructions).toContain(sent[0].message);
    expect(instructions).not.toMatch(/Real one|Real two|Real answer|Not mine/);
  });

  it("presents test cases for an agent without runs, refuses invalid ones and saves neither", async () => {
    const agent = await makeAgent("cases proposal");
    const [{ buildBuilderTools }, { loadBuilderCatalog }, context] =
      await Promise.all([
        import("../../lib/builder/tools"),
        import("../../lib/builder/catalog"),
        agentContext.loadAgentContext(agent.id),
      ]);
    const catalog = await loadBuilderCatalog(agent.id);
    expect(buildBuilderTools(catalog)).not.toHaveProperty("propose_test_cases");
    const tools = buildBuilderTools(catalog, context);
    if (!("propose_test_cases" in tools)) throw new Error("no tool");
    type Proposed = {
      message: string;
      question: string;
      passDescription: string;
      failDescription: string;
    };
    const propose = async (cases: Proposed[]) =>
      tools.propose_test_cases.execute?.(
        { cases, rationale: "The main rule." },
        { toolCallId: "c1", messages: [], context: {} },
      );
    const one = {
      message: "Can I return it?",
      question: "Did it say no?",
      passDescription: "It says returns are closed.",
      failDescription: "It accepts the return.",
    };
    const before = await dbModule.db.select().from(dbModule.testCases);

    await expect(
      propose([one, { ...one, message: "Where is it?" }]),
    ).resolves.toEqual({ presented: true });
    await expect(propose([])).rejects.toThrow("cases: Write at least one case");
    await expect(propose(Array(11).fill(one))).rejects.toThrow(
      "cases: Save at most 10 cases",
    );
    await expect(
      propose([one, { ...one, message: "x".repeat(2001), question: " " }]),
    ).rejects.toThrow(
      /cases\.1\.message: The message takes at most 2,000 characters\.\n- cases\.1\.question: Write the question/,
    );
    const { passDescription: _, ...withoutPass } = one;
    for (const incomplete of [
      { ...one, passDescription: "" },
      { ...one, passDescription: "  \n " },
      withoutPass as Proposed,
    ])
      await expect(propose([one, incomplete])).rejects.toThrow(
        "cases.1.passDescription: Say what an answer that deserves a yes does.",
      );
    await expect(
      propose([{ ...one, failDescription: " " }, one]),
    ).rejects.toThrow(
      "cases.0.failDescription: Say what an answer that deserves a no does.",
    );
    await expect(
      propose([{ ...one, failDescription: "x".repeat(2001) }]),
    ).rejects.toThrow(
      "cases.0.failDescription: “Fails when” takes at most 2,000 characters.",
    );
    expect(await dbModule.db.select().from(dbModule.testCases)).toEqual(before);
  });

  it("refuses a message the agent already has in any test case, without showing it", async () => {
    const [agent, other] = await Promise.all([
      makeAgent("cases repeated"),
      makeAgent("cases repeated elsewhere"),
    ]);
    const [{ buildBuilderTools }, { loadBuilderCatalog }, context] =
      await Promise.all([
        import("../../lib/builder/tools"),
        import("../../lib/builder/catalog"),
        agentContext.loadAgentContext(agent.id),
      ]);
    const tools = buildBuilderTools(
      await loadBuilderCatalog(agent.id),
      context,
    );
    if (!("propose_test_cases" in tools)) throw new Error("no tool");
    const refusalOf = async (...messages: string[]) => {
      try {
        await tools.propose_test_cases.execute?.(
          {
            cases: messages.map((message) => ({
              message,
              question: "Polite?",
              passDescription: "It greets.",
              failDescription: "It does not.",
            })),
            rationale: "",
          },
          { toolCallId: "c1", messages: [], context: {} },
        );
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    };
    const stored = (message: string, createdAt = new Date()) => ({
      agentId: agent.id,
      message,
      input: [{ role: "user", content: message }],
      memory: [],
      createdAt,
    });
    const output = [{ role: "assistant", content: "Real answer" }];
    await dbModule.db.insert(dbModule.testCases).values([
      {
        ...stored("The oldest one", new Date(0)),
        kind: "written",
        question: "Polite?",
      },
      ...Array.from({ length: 31 }, (_, index) => ({
        ...stored(`Filler ${index}`),
        kind: "written",
        question: "Polite?",
      })),
      { ...stored("Where is Ana's order?"), kind: "good", output },
      {
        ...stored("Ana wants a refund"),
        kind: "failure",
        failureId: randomUUID(),
        question: "Polite?",
        output,
      },
      {
        ...stored("Only elsewhere"),
        agentId: other.id,
        kind: "written",
        question: "Polite?",
      },
    ]);

    const used =
      "message: A test case of this agent already has this message. Write another one or leave the case out.";
    for (const message of [
      "Filler 30",
      "The oldest one",
      "Ana wants a refund",
      "  where is\n\nANA'S   order? \n",
    ]) {
      const refusal = await refusalOf("Something new", message);
      expect(refusal).toBe(`The proposal cannot be loaded:\n- cases.1.${used}`);
    }
    expect(await refusalOf("Hi there", "Else", " hi\nTHERE", "Filler 1")).toBe(
      `The proposal cannot be loaded:\n- cases.2.message: It repeats the message of cases.0. Write another one or leave the case out.\n- cases.3.${used}`,
    );
    expect(await refusalOf("Only elsewhere", "Where is the order?")).toBeNull();
  });

  it("has the model correct test cases that come without a description, and presents only the complete ones", async () => {
    await dbModule.setSettings({ builderModel: "vendor/model" });
    const agent = await makeAgent("cases correction");
    const one = {
      message: "Can I return it?",
      question: "Did it say no?",
      passDescription: "It says returns are closed.",
      failDescription: "It accepts the return.",
    };
    const { failDescription: _, ...missing } = one;
    const proposing = (item: object) => ({ cases: [one, item], rationale: "" });
    proposals = [
      proposing(missing),
      proposing({ ...one, failDescription: " " }),
      proposing({ ...one, message: "Where is it?" }),
    ];
    asked = [];
    const res = await chat({ messages: [userMessage], agentId: agent.id });
    const chunks = (await res.text())
      .split("\n\n")
      .filter((frame) => frame.startsWith("data: {"))
      .map((frame) => JSON.parse(frame.slice(6)));

    expect(asked).toHaveLength(4);
    expect(asked[0].tools).toContainEqual(
      expect.objectContaining({
        function: expect.objectContaining({
          name: "propose_test_cases",
          parameters: expect.objectContaining({
            properties: expect.objectContaining({
              cases: expect.objectContaining({
                items: expect.objectContaining({
                  required: [
                    "message",
                    "question",
                    "passDescription",
                    "failDescription",
                  ],
                }),
              }),
            }),
          }),
        }),
      }),
    );
    const corrections = asked[3].messages
      .filter(({ role }) => role === "tool")
      .map(({ content }) => String(content));
    expect(corrections[0]).toMatch(/"cases",\s*1,\s*"failDescription"/);
    expect(corrections[1]).toContain("cases.1.failDescription: Say what");
    const presented = chunks.filter(
      ({ type }) => type === "tool-output-available",
    );
    expect(presented).toMatchObject([
      { toolCallId: "call-3", output: { presented: true } },
    ]);
    expect(chunks.filter(({ type }) => type === "error")).toEqual([]);

    const rejected = chunks.find(({ type }) => type === "tool-input-error");
    expect(rejected).toMatchObject({ toolCallId: "call-1" });
    const next = await chat({
      messages: [
        userMessage,
        {
          id: "a1",
          role: "assistant",
          parts: [
            {
              type: "tool-propose_test_cases",
              toolCallId: rejected.toolCallId,
              state: "output-error",
              rawInput: rejected.input,
              errorText: rejected.errorText,
            },
          ],
        },
        { ...userMessage, id: "u2" },
      ],
      agentId: agent.id,
    });
    expect(await next.text()).toContain("Done.");
    await dbModule.setSettings({ builderModel: null });
  });

  it("works on the draft when the agent has one", async () => {
    const agent = await makeAgent("context draft");
    const base = {
      model: agent.model,
      systemPrompt: agent.systemPrompt,
      maxSteps: agent.maxSteps,
      skillIds: [],
      toolIds: [],
      subAgentIds: [],
      mcpTools: [],
      knowledge: [],
    };
    await dbModule.db.insert(dbModule.agentDrafts).values({
      agentId: agent.id,
      base,
      config: { ...base, systemPrompt: "From the draft." },
    });

    expect(await agentContext.loadAgentContext(agent.id)).toMatchObject({
      systemPrompt: "From the draft.",
    });
  });

  it("reads the corrected description of an MCP tool, the one the agent gets", async () => {
    const { db, mcpServers, mcpToolMarks } = dbModule;
    const [server] = await db
      .insert(mcpServers)
      .values({ name: "Orders", serverUrl: "https://example.com/mcp" })
      .returning();
    await db.insert(mcpToolMarks).values([
      {
        serverId: server.id,
        toolName: "search",
        description: "Finds an order by its number.",
      },
      { serverId: server.id, toolName: "refund", readOnly: false },
    ]);
    const { listMcpServerTools } = await import("../../lib/builder/catalog");

    expect(await listMcpServerTools(server.id)).toEqual([
      { name: "search", description: "Finds an order by its number." },
      { name: "refund", description: "Refund." },
    ]);
  });

  it("refuses to chat without a builder model, and for an agent that does not exist", async () => {
    const off = await chat({ messages: [userMessage] });
    expect(off.status).toBe(409);
    expect(await off.json()).toEqual({
      error: "Choose a builder model in Settings first.",
    });

    await dbModule.setSettings({ builderModel: "vendor/model" });
    const missing = await chat({
      messages: [userMessage],
      agentId: randomUUID(),
    });
    expect(missing.status).toBe(404);

    const invalid = await chat({ messages: [userMessage], agentId: "nope" });
    expect(invalid.status).toBe(400);
  });

  it("accepts a conversation with an answer that never started", async () => {
    await dbModule.setSettings({ builderModel: "vendor/model" });
    const res = await chat({
      messages: [
        userMessage,
        { id: "a1", role: "assistant", parts: [] },
        { ...userMessage, id: "u2" },
      ],
      agentId: randomUUID(),
    });
    expect(res.status).toBe(404);

    const empty = await chat({
      messages: [{ id: "u1", role: "user", parts: [] }],
    });
    expect(empty.status).toBe(400);
  });
});
