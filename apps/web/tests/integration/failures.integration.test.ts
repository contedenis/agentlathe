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

const reviewer = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth", () => ({
  requireRole: async () => ({ user: reviewer }),
}));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

let container: StartedPostgreSqlContainer;
let provider: Server;
let dbModule: typeof import("@agentlathe/db");
let failuresModule: typeof import("../../lib/failures");
let groupRoute: typeof import("../../app/api/agents/[id]/failures/group/route");
let criterionRoute: typeof import("../../app/api/agents/[id]/criteria/[criterionId]/route");
let fixedRoute: typeof import("../../app/api/agents/[id]/failures/[failureId]/fixed/route");
let noteRoute: typeof import("../../app/api/runs/[id]/fix-drafts/[draftId]/route");
let answer: (prompt: string) => unknown;
let prompts: string[] = [];
let agentId: string;
let criterionId: string;
let userId: string;

const QUESTION = "Did it look up the order they asked for?";

function group() {
  return groupRoute.POST(new Request("http://test", { method: "POST" }), {
    params: Promise.resolve({ id: agentId }),
  });
}

async function addRun(values: { subjectId?: string; daysAgo?: number } = {}) {
  const [run] = await dbModule.db
    .insert(dbModule.agentRuns)
    .values({
      agentId,
      source: "chat",
      durationMs: 1,
      subjectId: values.subjectId,
      createdAt: new Date(Date.now() - (values.daysAgo ?? 0) * 86_400_000),
    })
    .returning({ id: dbModule.agentRuns.id });
  return run.id;
}

async function addNote(runId: string, rationale: string, status = "open") {
  const [note] = await dbModule.db
    .insert(dbModule.fixDrafts)
    .values({
      runId,
      messageId: "m1",
      anchor: { type: "turn" },
      category: "prompt",
      rationale,
      status,
    })
    .returning({ id: dbModule.fixDrafts.id });
  return note.id;
}

const addDown = (runId: string, comment: string | null) =>
  dbModule.db
    .insert(dbModule.runFeedback)
    .values({ runId, userId, rating: "down", comment });

const addFailedVerdict = (runId: string, questionSnapshot = QUESTION) =>
  dbModule.db.insert(dbModule.runEvaluations).values({
    runId,
    criterionId,
    questionSnapshot,
    status: "fail",
    pPass: 0.1,
  });

function numberOf(prompt: string, text: string): number {
  const texts = prompt.slice(prompt.indexOf("The texts."));
  const line = texts.split("\n").find((entry) => entry.endsWith(`. ${text}`));
  return Number(line?.split(".")[0]);
}

describe("agent failures (requires Docker)", () => {
  beforeAll(async () => {
    provider = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { messages } = JSON.parse(body) as {
        messages: { content: string | { text: string }[] }[];
      };
      const content = messages.at(-1)?.content ?? "";
      const prompt =
        typeof content === "string"
          ? content
          : content.map((part) => part.text).join("");
      prompts.push(prompt);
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
              message: {
                role: "assistant",
                content: JSON.stringify(answer(prompt)),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        }),
      );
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
    failuresModule = await import("../../lib/failures");
    groupRoute = await import("../../app/api/agents/[id]/failures/group/route");
    criterionRoute = await import(
      "../../app/api/agents/[id]/criteria/[criterionId]/route"
    );
    fixedRoute = await import(
      "../../app/api/agents/[id]/failures/[failureId]/fixed/route"
    );
    noteRoute = await import(
      "../../app/api/runs/[id]/fix-drafts/[draftId]/route"
    );
    const [user] = await dbModule.db
      .insert(dbModule.users)
      .values({ name: "Ana", email: "ana@agentlathe.test", role: "user" })
      .returning({ id: dbModule.users.id });
    userId = user.id;
    reviewer.id = userId;
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  });

  beforeEach(async () => {
    prompts = [];
    answer = () => ({ groups: [] });
    await dbModule.db.delete(dbModule.agents);
    await dbModule.setSettings({ builderModel: "test/model" });
    const [agent] = await dbModule.db
      .insert(dbModule.agents)
      .values({ name: "Support", slug: "support", model: "test/model" })
      .returning({ id: dbModule.agents.id });
    agentId = agent.id;
    const [criterion] = await dbModule.db
      .insert(dbModule.agentCriteria)
      .values({ agentId, question: QUESTION })
      .returning({ id: dbModule.agentCriteria.id });
    criterionId = criterion.id;
  });

  it("groups failed verdicts by criterion, without a model call", async () => {
    await addFailedVerdict(await addRun());
    await addFailedVerdict(await addRun({ daysAgo: 1 }));
    await addFailedVerdict(await addRun({ daysAgo: 40 }));
    await addFailedVerdict(await addRun(), "An earlier wording?");

    const { failures } = await failuresModule.getAgentFailures(agentId);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      id: criterionId,
      name: QUESTION,
      runs: 2,
      verdicts: 2,
      notes: 0,
      feedback: 0,
    });
    expect(prompts).toHaveLength(0);
  });

  it("joins notes and comments, and counts a run once", async () => {
    const run = await addRun();
    await addFailedVerdict(run);
    await addNote(run, "Read another order");
    await addNote(await addRun(), "No return limit");
    await addDown(await addRun(), "It never told me about the limit");
    await addDown(await addRun(), null);
    await addNote(await addRun(), "Already fixed", "applied");

    expect(await failuresModule.getAgentFailures(agentId)).toMatchObject({
      ungrouped: 3,
      withoutComment: 1,
    });

    answer = (prompt) => ({
      groups: [
        {
          known: 1,
          name: null,
          items: [numberOf(prompt, "Read another order")],
        },
        {
          known: null,
          name: "Does not mention the limit",
          items: [
            numberOf(prompt, "No return limit"),
            numberOf(prompt, "It never told me about the limit"),
          ],
        },
      ],
    });
    const res = await group();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ grouped: 3 });
    expect(prompts[0]).toContain(QUESTION);
    expect(prompts[0]).not.toContain("Already fixed");

    const { failures, ungrouped } =
      await failuresModule.getAgentFailures(agentId);
    expect(ungrouped).toBe(0);
    expect(failures.map(({ name, runs }) => [name, runs])).toEqual([
      ["Does not mention the limit", 2],
      [QUESTION, 1],
    ]);
    expect(failures[0]).toMatchObject({ notes: 1, feedback: 1, verdicts: 0 });
    expect(failures[1]).toMatchObject({ notes: 1, verdicts: 1 });
  });

  it("adds a later note to a group that exists, and drops it when it is applied", async () => {
    await addNote(await addRun(), "No return limit");
    answer = () => ({
      groups: [{ known: null, name: "Omits the limit", items: [1] }],
    });
    await group();

    const run = await addRun();
    const note = await addNote(run, "Forgot the limit again");
    answer = () => ({ groups: [{ known: 2, name: null, items: [1] }] });
    await group();
    expect(prompts[1]).toContain("2. Omits the limit");
    expect(
      (await failuresModule.getAgentFailures(agentId)).failures,
    ).toMatchObject([{ name: "Omits the limit", runs: 2 }]);

    await noteRoute.PATCH(
      new Request("http://test", {
        method: "PATCH",
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: run, draftId: note }) },
    );
    expect(
      (await failuresModule.getAgentFailures(agentId)).failures,
    ).toMatchObject([{ name: "Omits the limit", runs: 1 }]);
  });

  it("takes a note out of its group only when its text changes", async () => {
    const run = await addRun();
    const note = await addNote(run, "No return limit");
    answer = () => ({
      groups: [{ known: null, name: "Omits the limit", items: [1] }],
    });
    await group();
    const edit = (rationale: string) =>
      noteRoute.PATCH(
        new Request("http://test", {
          method: "PATCH",
          body: JSON.stringify({ rationale }),
        }),
        { params: Promise.resolve({ id: run, draftId: note }) },
      );

    await edit("No return limit");
    expect((await failuresModule.getAgentFailures(agentId)).ungrouped).toBe(0);
    await edit("Was rude");
    expect((await failuresModule.getAgentFailures(agentId)).ungrouped).toBe(1);
  });

  it("keeps a failure and the other people's notes in it when a subject is forgotten", async () => {
    await addNote(await addRun({ subjectId: "customer-1" }), "No return limit");
    const other = await addNote(await addRun(), "Forgot the limit");
    answer = () => ({
      groups: [{ known: null, name: "Omits the limit", items: [1, 2] }],
    });
    await group();
    await dbModule.forgetSubject("customer-1");

    expect(
      await dbModule.db
        .select()
        .from(dbModule.agentFailures)
        .where(eq(dbModule.agentFailures.agentId, agentId)),
    ).toMatchObject([{ name: "Omits the limit" }]);
    const [kept] = await dbModule.db
      .select()
      .from(dbModule.fixDrafts)
      .where(eq(dbModule.fixDrafts.id, other));
    expect(kept.failureId).not.toBeNull();
    expect(
      (await failuresModule.getAgentFailures(agentId)).failures,
    ).toMatchObject([{ name: "Omits the limit", runs: 1 }]);
  });

  it("ungroups the notes of a criterion when its question changes", async () => {
    await addNote(await addRun(), "Read another order");
    answer = () => ({ groups: [{ known: 1, name: null, items: [1] }] });
    await group();
    const edit = async (changes: object) =>
      (
        await criterionRoute.PATCH(
          new Request("http://test", {
            method: "PATCH",
            body: JSON.stringify(changes),
          }),
          { params: Promise.resolve({ id: agentId, criterionId }) },
        )
      ).status;
    expect(await edit({ question: QUESTION, passAbove: 0.9 })).toBe(200);
    expect((await failuresModule.getAgentFailures(agentId)).ungrouped).toBe(0);
    expect(await edit({ question: "Was it polite?" })).toBe(200);
    expect(await failuresModule.getAgentFailures(agentId)).toMatchObject({
      failures: [],
      ungrouped: 1,
    });
  });

  it("marks a failure as fixed: it leaves the list until a new run has it", async () => {
    const fixed = async (failureId: string, agent = agentId) =>
      (
        await fixedRoute.POST(new Request("http://test", { method: "POST" }), {
          params: Promise.resolve({ id: agent, failureId }),
        })
      ).status;
    const listed = async () =>
      (await failuresModule.getAgentFailures(agentId)).failures.map(
        ({ name, runs }) => [name, runs],
      );
    const cameBack = async () =>
      (await failuresModule.getAgentFailures(agentId)).failures.map(
        (failure) => failure.cameBack,
      );
    const old = await addRun({ daysAgo: 1 });
    await addFailedVerdict(old);
    const note = await addNote(old, "No return limit");
    await addDown(await addRun({ daysAgo: 1 }), "What about the limit?");
    answer = () => ({
      groups: [{ known: null, name: "Omits the limit", items: [1, 2] }],
    });
    await group();
    const { failures } = await failuresModule.getAgentFailures(agentId);
    expect(failures).toHaveLength(2);
    expect(await cameBack()).toEqual([false, false]);
    const named = failures.find(({ name }) => name === "Omits the limit");

    expect(await fixed(named?.id ?? "", crypto.randomUUID())).toBe(404);
    expect(await fixed(named?.id ?? "")).toBe(204);
    expect(await listed()).toEqual([[QUESTION, 1]]);
    expect(await fixed(criterionId)).toBe(204);
    expect(await listed()).toEqual([]);
    const [closed] = await dbModule.db
      .select({ status: dbModule.fixDrafts.status })
      .from(dbModule.fixDrafts)
      .where(eq(dbModule.fixDrafts.id, note));
    expect(closed.status).toBe("applied");
    const [reviewed] = await dbModule.db
      .select({ by: dbModule.runFeedback.reviewedByUserId })
      .from(dbModule.runFeedback);
    expect(reviewed.by).toBe(userId);

    await dbModule.db
      .update(dbModule.agentFailures)
      .set({ fixedAt: new Date(Date.now() - 3_600_000) });
    const later = await addRun();
    await addFailedVerdict(later);
    await addNote(later, "No limit again");
    answer = (prompt) => ({
      groups: [
        {
          known: Number(/(\d+)\. Omits the limit/.exec(prompt)?.[1]),
          name: null,
          items: [1],
        },
      ],
    });
    await group();
    expect((await listed()).sort()).toEqual(
      [
        [QUESTION, 1],
        ["Omits the limit", 1],
      ].sort(),
    );
    expect(await cameBack()).toEqual([true, true]);
    expect(await fixed(criterionId)).toBe(204);
    expect(await listed()).toEqual([["Omits the limit", 1]]);
  });

  it("answers 409 without a builder model and 502 when the answer is unusable", async () => {
    await addNote(await addRun(), "No return limit");
    const unusable = await group();
    expect(unusable.status).toBe(502);
    expect((await failuresModule.getAgentFailures(agentId)).ungrouped).toBe(1);

    await dbModule.setSettings({ builderModel: null });
    expect((await group()).status).toBe(409);
  });
});
