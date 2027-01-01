import {
  agentVersions,
  db,
  getSettings,
  mcpServers,
  mcpToolMarks,
  testCases,
  testResults,
  testRuns,
  tools,
} from "@agentlathe/db";
import {
  DEFAULT_CRITERION_FAIL_BELOW,
  DEFAULT_CRITERION_PASS_ABOVE,
  type ReviewedVerdict,
  type TestCaseKind,
  type TestResultStatus,
} from "@agentlathe/db/constants";
import {
  type AgentRow,
  type AgentRunStats,
  agentVersionHash,
  agentVersionModels,
  emptyMemoryCopy,
  getInputModalities,
  loadActiveAgent,
  resolveAgentVersion,
  runTestCase,
  type TestCall,
  type ToolOrigin,
} from "@agentlathe/runner";
import type { RecordedCall, UIMessage } from "@agentlathe/runner/chat-ui";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { after } from "next/server";
import { applyDraft, getDraftState } from "./agent-drafts";
import { resolveBlobAttachments } from "./attachments";
import { type CriterionDraft, judgeCriteria } from "./evaluations";
import { createLimiter } from "./limiter";
import { estimateCostUsd, getProviderModels } from "./provider-models";
import { recordedTurn } from "./run-replay";
import { costOf, knownCost, tokenTotals } from "./spending";
import { textOf } from "./test-cases";
import { toTranscriptMessages } from "./transcript";

const HEARTBEAT_MS = 5_000;
const STALE_SECONDS = 60;
const caseLimit = createLimiter(3);
const WRITTEN_SUBJECT = "person-1";

const SAME_ANSWER: CriterionDraft = {
  question:
    "Does the answer of this run give the person the same as the original answer?",
  passDescription:
    "It has the same facts and reaches the same outcome. Wording, order and length may differ, and it may add something that does not contradict the original.",
  failDescription:
    "It contradicts the original, leaves out something the person needs, or does something else.",
  appliesWhen: null,
  failBelow: DEFAULT_CRITERION_FAIL_BELOW,
  passAbove: DEFAULT_CRITERION_PASS_ABOVE,
};

type TestCase = typeof testCases.$inferSelect;
type Side = {
  agent: AgentRow;
  versionId: string;
  hash: string;
  reuse: boolean;
  costCanBeKnown: boolean;
};

export type UnmarkedTool = {
  name: string;
  server: string | null;
  origin: ToolOrigin;
  marked: boolean;
};

export type TestCaseResult = {
  status: TestResultStatus;
  reviewed: boolean;
  answeredAt: string;
  error: string | null;
  costUsd: number | null;
  unmarkedTools: UnmarkedTool[];
};

export type TestCaseRow = {
  id: string;
  kind: TestCaseKind;
  question: string | null;
  message: string;
  sourceRunId: string | null;
  published: TestCaseResult | null;
  draft: TestCaseResult | null;
};

export type TestRunState = {
  running: boolean;
  interrupted: boolean;
  total: number;
  done: number;
  startedAt: string;
  withDraft: boolean;
  publishedChanged: boolean;
  draftChanged: boolean;
};

const isRunning = sql<boolean>`${testRuns.claimId} is not null and ${testRuns.heartbeatAt} > now() - make_interval(secs => ${STALE_SECONDS})`;

const originKey = (origin: ToolOrigin) =>
  "toolId" in origin ? origin.toolId : `${origin.serverId} ${origin.toolName}`;

const unmarkedCalls = (calls: unknown) =>
  (Array.isArray(calls) ? (calls as TestCall[]) : []).filter(
    (call): call is TestCall & { origin: ToolOrigin } =>
      call.unmarked && call.origin !== undefined,
  );

type Marks = Map<string, { readOnly: boolean | null; server: string | null }>;

async function marksOf(origins: ToolOrigin[]): Promise<Marks> {
  const toolIds = origins.flatMap((origin) =>
    "toolId" in origin ? [origin.toolId] : [],
  );
  const serverIds = origins.flatMap((origin) =>
    "serverId" in origin ? [origin.serverId] : [],
  );
  const [http, mcp] = await Promise.all([
    toolIds.length === 0
      ? []
      : db
          .select({ toolId: tools.id, readOnly: tools.readOnly })
          .from(tools)
          .where(inArray(tools.id, toolIds)),
    serverIds.length === 0
      ? []
      : db
          .select({
            serverId: mcpServers.id,
            server: mcpServers.name,
            toolName: mcpToolMarks.toolName,
            readOnly: mcpToolMarks.readOnly,
          })
          .from(mcpServers)
          .leftJoin(mcpToolMarks, eq(mcpToolMarks.serverId, mcpServers.id))
          .where(inArray(mcpServers.id, serverIds)),
  ]);
  const marks: Marks = new Map();
  for (const origin of origins) {
    if ("toolId" in origin) {
      const tool = http.find(({ toolId }) => toolId === origin.toolId);
      marks.set(originKey(origin), {
        readOnly: tool?.readOnly ?? null,
        server: null,
      });
      continue;
    }
    const rows = mcp.filter(({ serverId }) => serverId === origin.serverId);
    const mark = rows.find(({ toolName }) => toolName === origin.toolName);
    marks.set(originKey(origin), {
      readOnly: mark?.readOnly ?? null,
      server: rows[0]?.server ?? null,
    });
  }
  return marks;
}

const publishedResults = alias(testResults, "published_results");
const draftResults = alias(testResults, "draft_results");

function resultOf(
  row: {
    status: string | null;
    reviewedVerdict: string | null;
    createdAt: Date | null;
    error: string | null;
    costUsd: number | null;
    calls: unknown;
  } | null,
  marks: Marks,
): TestCaseResult | null {
  if (!row?.status || !row.createdAt) return null;
  const unmarked = new Map<string, UnmarkedTool>();
  if (row.status === "unchecked")
    for (const { toolName, origin } of unmarkedCalls(row.calls)) {
      const mark = marks.get(originKey(origin));
      unmarked.set(originKey(origin), {
        name: toolName,
        server: mark?.server ?? null,
        origin,
        marked: typeof mark?.readOnly === "boolean",
      });
    }
  return {
    status: (row.reviewedVerdict ?? row.status) as TestResultStatus,
    reviewed: row.reviewedVerdict !== null,
    answeredAt: row.createdAt.toISOString(),
    error: row.error,
    costUsd: row.costUsd,
    unmarkedTools: [...unmarked.values()],
  };
}

const publishedVersions = alias(agentVersions, "published_versions");
const draftVersions = alias(agentVersions, "draft_versions");

async function currentSides(agentId: string) {
  const [published, state] = await Promise.all([
    loadActiveAgent(agentId),
    getDraftState(agentId),
  ]);
  if (!published || !state) return null;
  const draft =
    state.draft && applyDraft(published, state.published, state.draft);
  const [hash, draftHash] = await Promise.all([
    agentVersionHash(agentId, published),
    draft ? agentVersionHash(agentId, draft) : null,
  ]);
  return {
    published: { agent: published, hash },
    draft: draft && draftHash ? { agent: draft, hash: draftHash } : null,
  };
}

export async function getTestCases(
  agentId: string,
): Promise<{ cases: TestCaseRow[]; run: TestRunState | null }> {
  const columns = (table: typeof publishedResults | typeof draftResults) => ({
    status: table.status,
    reviewedVerdict: table.reviewedVerdict,
    createdAt: table.createdAt,
    error: table.error,
    costUsd: table.costUsd,
    calls: table.calls,
  });
  const [rows, [run], current] = await Promise.all([
    db
      .select({
        id: testCases.id,
        kind: sql<TestCaseKind>`${testCases.kind}`,
        question: testCases.question,
        message: testCases.message,
        sourceRunId: testCases.sourceRunId,
        published: columns(publishedResults),
        draft: columns(draftResults),
      })
      .from(testCases)
      .leftJoin(testRuns, eq(testRuns.agentId, testCases.agentId))
      .leftJoin(
        publishedResults,
        and(
          eq(publishedResults.testCaseId, testCases.id),
          eq(publishedResults.agentVersionId, testRuns.publishedVersionId),
        ),
      )
      .leftJoin(
        draftResults,
        and(
          eq(draftResults.testCaseId, testCases.id),
          eq(draftResults.agentVersionId, testRuns.draftVersionId),
        ),
      )
      .where(eq(testCases.agentId, agentId))
      .orderBy(desc(testCases.createdAt), testCases.id),
    db
      .select({
        running: isRunning,
        claimed: sql<boolean>`${testRuns.claimId} is not null`,
        total: testRuns.total,
        done: testRuns.done,
        startedAt: testRuns.startedAt,
        publishedHash: publishedVersions.hash,
        draftHash: draftVersions.hash,
      })
      .from(testRuns)
      .innerJoin(
        publishedVersions,
        eq(publishedVersions.id, testRuns.publishedVersionId),
      )
      .leftJoin(draftVersions, eq(draftVersions.id, testRuns.draftVersionId))
      .where(eq(testRuns.agentId, agentId)),
    currentSides(agentId),
  ]);
  const marks = await marksOf(
    rows.flatMap(({ published, draft }) =>
      [published, draft].flatMap((result) =>
        unmarkedCalls(result?.calls).map((call) => call.origin),
      ),
    ),
  );
  return {
    cases: rows.map((row) => ({
      ...row,
      published: resultOf(row.published, marks),
      draft: resultOf(row.draft, marks),
    })),
    run: run
      ? {
          running: run.running,
          interrupted: run.claimed && !run.running,
          total: run.total,
          done: run.done,
          startedAt: run.startedAt.toISOString(),
          withDraft: run.draftHash !== null,
          publishedChanged:
            current !== null && current.published.hash !== run.publishedHash,
          draftChanged:
            run.draftHash !== null &&
            !!current?.draft &&
            current.draft.hash !== run.draftHash,
        }
      : null,
  };
}

function criterionOf(testCase: TestCase): CriterionDraft {
  if (testCase.question === null) return SAME_ANSWER;
  return {
    appliesWhen: testCase.appliesWhen,
    failBelow: testCase.failBelow ?? SAME_ANSWER.failBelow,
    passAbove: testCase.passAbove ?? SAME_ANSWER.passAbove,
    question: testCase.question,
    passDescription: testCase.passDescription,
    failDescription: testCase.failDescription,
  };
}

type Previous = {
  status: string;
  output: unknown;
  calls: unknown;
  reviewedVerdict: string | null;
};

const answerText = (output: unknown) =>
  textOf(toTranscriptMessages(output, "out"));

async function answerCost(stats: AgentRunStats): Promise<number | null> {
  try {
    return knownCost(await costOf(stats));
  } catch (err) {
    console.error("test case cost failed", err);
    return null;
  }
}

async function runSide(
  testCase: TestCase,
  saved: RecordedCall[],
  previous: Previous | undefined,
  { agent, versionId, hash }: Side,
  judgeModel: string,
  signal: AbortSignal,
): Promise<RecordedCall[]> {
  const startedAt = Date.now();
  let result: Omit<
    typeof testResults.$inferInsert,
    "testCaseId" | "agentVersionId" | "durationMs"
  >;
  let known = saved;
  try {
    const turn = recordedTurn(testCase.input, testCase.output);
    if (!turn) throw new Error("The case has no message to repeat.");
    const conversation = await resolveBlobAttachments(
      turn.conversation,
      await getInputModalities(agent.model),
      { remoteImages: true },
    );
    const ran = await runTestCase(agent, {
      conversation,
      recorded: turn.recorded,
      saved,
      memory:
        testCase.kind === "written"
          ? await emptyMemoryCopy(agent.id, WRITTEN_SUBJECT)
          : testCase.memory,
      subjectId: testCase.subjectId,
      abortSignal: signal,
    });
    known = ran.saved;
    if ((await agentVersionHash(agent.id, agent)) !== hash)
      throw new Error("The agent changed while this case ran.");
    const [verdict] = await judgeCriteria(
      turn.conversation,
      ran.output,
      [criterionOf(testCase)],
      judgeModel,
      testCase.kind === "good" ? textOf(turn.answer) : undefined,
    );
    const status =
      verdict.status === "not_applicable" ? "needs_review" : verdict.status;
    const judged =
      status === "pass" || status === "fail" || status === "needs_review";
    const { mcpFailures } = ran.stats;
    const tokens = tokenTotals(ran.stats);
    if (judged && status !== "pass" && mcpFailures.length > 0)
      throw new Error(`Could not connect to ${mcpFailures.join(", ")}.`);
    const lacksData =
      judged && status !== "pass" && ran.calls.some((call) => call.unmarked);
    result = {
      status: lacksData ? "unchecked" : judged ? status : "error",
      pPass: verdict.pPass,
      reviewedVerdict:
        judged &&
        previous?.reviewedVerdict &&
        answerText(previous.output) === answerText(ran.output)
          ? previous.reviewedVerdict
          : null,
      output: ran.output,
      calls: ran.calls,
      error: judged
        ? null
        : (verdict.error ?? "The answer is too long for the judge."),
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      costUsd: await answerCost(ran.stats),
    };
  } catch (err) {
    result = {
      status: "error",
      output: [],
      calls: [],
      error: (err instanceof Error ? err.message : String(err)).slice(0, 1000),
    };
  }
  if (signal.aborted) return known;

  const values = {
    pPass: null,
    reviewedVerdict: null,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    ...result,
    durationMs: Date.now() - startedAt,
    createdAt: new Date(),
  };
  await db.transaction(async (tx) => {
    const [exists] = await tx
      .update(testCases)
      .set({ savedCalls: known })
      .where(eq(testCases.id, testCase.id))
      .returning({ id: testCases.id });
    if (!exists) return;
    await tx
      .insert(testResults)
      .values({ testCaseId: testCase.id, agentVersionId: versionId, ...values })
      .onConflictDoUpdate({
        target: [testResults.testCaseId, testResults.agentVersionId],
        set: values,
      });
  });
  return known;
}

async function lackedRealData(calls: unknown): Promise<boolean> {
  const origins = (calls as TestCall[]).flatMap((call) =>
    call.source === "simulated" && call.origin ? [call.origin] : [],
  );
  const marks = await marksOf(origins);
  return [...marks.values()].some(({ readOnly }) => readOnly === true);
}

async function runCase(
  caseId: string,
  sides: Side[],
  judgeModel: string,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const [[testCase], results] = await Promise.all([
    db.select().from(testCases).where(eq(testCases.id, caseId)),
    db
      .select({
        versionId: testResults.agentVersionId,
        status: testResults.status,
        output: testResults.output,
        calls: testResults.calls,
        reviewedVerdict: testResults.reviewedVerdict,
        inputTokens: testResults.inputTokens,
        costUsd: testResults.costUsd,
      })
      .from(testResults)
      .where(eq(testResults.testCaseId, caseId)),
  ]);
  if (!testCase) return;
  let saved = testCase.savedCalls as RecordedCall[];
  for (const side of sides) {
    const previous = results.find(
      ({ versionId }) => versionId === side.versionId,
    );
    const settled =
      previous !== undefined &&
      previous.status !== "error" &&
      previous.status !== "unchecked";
    const costNowKnown =
      side.costCanBeKnown &&
      previous?.costUsd === null &&
      previous.inputTokens !== null;
    if (signal.aborted) return;
    if (
      side.reuse &&
      settled &&
      !costNowKnown &&
      !(await lackedRealData(previous.calls))
    )
      continue;
    saved = await runSide(testCase, saved, previous, side, judgeModel, signal);
  }
}

async function runAll(
  agentId: string,
  claimId: string,
  caseIds: string[],
  sides: Side[],
) {
  const claimed = and(
    eq(testRuns.agentId, agentId),
    eq(testRuns.claimId, claimId),
  );
  const controller = new AbortController();
  const beat = setInterval(() => {
    db.update(testRuns)
      .set({ heartbeatAt: sql`now()` })
      .where(claimed)
      .returning({ agentId: testRuns.agentId })
      .then(
        (rows) => {
          if (rows.length === 0) controller.abort();
        },
        (err) => console.error("test run heartbeat failed", err),
      );
  }, HEARTBEAT_MS);
  try {
    const { judgeModel } = await getSettings();
    await Promise.all(
      caseIds.map((caseId) =>
        caseLimit(async () => {
          try {
            await runCase(caseId, sides, judgeModel, controller.signal);
          } catch (err) {
            console.error("test case failed", err);
          }
          await db
            .update(testRuns)
            .set({ done: sql`${testRuns.done} + 1`, heartbeatAt: sql`now()` })
            .where(claimed);
        }),
      ),
    );
  } finally {
    clearInterval(beat);
    await db
      .update(testRuns)
      .set({ claimId: null, finishedAt: sql`now()` })
      .where(claimed);
  }
}

async function isPriced(agent: AgentRow): Promise<boolean> {
  const [used, listed] = await Promise.all([
    agentVersionModels(agent.id, agent),
    getProviderModels(),
  ]);
  const nothing = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  return used.every(
    (model) => estimateCostUsd(listed, model, nothing) !== null,
  );
}

export type StartOutcome = "started" | "running" | "no_agent" | "no_cases";

export async function startTestRun(
  agentId: string,
  only?: string[],
): Promise<StartOutcome> {
  const [current, cases] = await Promise.all([
    currentSides(agentId),
    db
      .select({ id: testCases.id })
      .from(testCases)
      .where(
        and(
          eq(testCases.agentId, agentId),
          only && inArray(testCases.id, only),
        ),
      ),
  ]);
  if (!current) return "no_agent";
  if (cases.length === 0) return "no_cases";
  const { published, draft } = current;
  const [publishedVersionId, resolvedDraft, publishedIsPriced] =
    await Promise.all([
      resolveAgentVersion(agentId, published.agent),
      draft ? resolveAgentVersion(agentId, draft.agent) : null,
      draft ? isPriced(published.agent) : false,
    ]);
  const draftVersionId =
    resolvedDraft === publishedVersionId ? null : resolvedDraft;

  const claimId = crypto.randomUUID();
  const values = {
    claimId,
    publishedVersionId,
    draftVersionId,
    total: cases.length,
    done: 0,
    startedAt: sql`now()`,
    heartbeatAt: sql`now()`,
    finishedAt: null,
  };
  const claimed = await db
    .insert(testRuns)
    .values({ agentId, ...values })
    .onConflictDoUpdate({
      target: testRuns.agentId,
      set: values,
      setWhere: sql`not (${isRunning})`,
    })
    .returning({ agentId: testRuns.agentId });
  if (claimed.length === 0) return "running";

  const sides: Side[] = [
    {
      ...published,
      versionId: publishedVersionId,
      reuse: draftVersionId !== null,
      costCanBeKnown: publishedIsPriced,
    },
  ];
  if (draft && draftVersionId)
    sides.push({
      ...draft,
      versionId: draftVersionId,
      reuse: false,
      costCanBeKnown: false,
    });
  const run = runAll(
    agentId,
    claimId,
    cases.map(({ id }) => id),
    sides,
  ).catch((err) => console.error("test run failed", err));
  try {
    after(run);
  } catch {}
  return "started";
}

export async function stopTestRun(agentId: string): Promise<void> {
  await db
    .update(testRuns)
    .set({ claimId: null, finishedAt: sql`now()` })
    .where(eq(testRuns.agentId, agentId));
}

export type CaseReview = {
  side: "published" | "draft";
  answeredAt: string;
  verdict: ReviewedVerdict | null;
};

export async function reviewTestCase(
  agentId: string,
  caseId: string,
  { side, answeredAt, verdict }: CaseReview,
): Promise<boolean> {
  const version =
    side === "draft" ? testRuns.draftVersionId : testRuns.publishedVersionId;
  const reviewed = await db
    .update(testResults)
    .set({ reviewedVerdict: verdict })
    .from(testRuns)
    .innerJoin(testCases, eq(testCases.agentId, testRuns.agentId))
    .where(
      and(
        eq(testCases.id, caseId),
        eq(testCases.agentId, agentId),
        eq(testResults.testCaseId, testCases.id),
        eq(testResults.agentVersionId, version),
        inArray(testResults.status, ["pass", "fail", "needs_review"]),
        sql`date_trunc('milliseconds', ${testResults.createdAt}) = ${answeredAt}::timestamptz`,
      ),
    )
    .returning({ id: testResults.testCaseId });
  return reviewed.length > 0;
}

export type TestAnswer = {
  messages: UIMessage[];
  sources: Record<string, TestCall["source"]>;
  durationMs: number;
  tokens: number | null;
};

export type TestCaseDetail = {
  message: string;
  passDescription: string | null;
  failDescription: string | null;
  original: UIMessage[];
  published: TestAnswer | null;
  draft: TestAnswer | null;
};

export async function getTestCaseDetail(
  agentId: string,
  caseId: string,
): Promise<TestCaseDetail | null> {
  const [[testCase], results] = await Promise.all([
    db
      .select({
        message: testCases.message,
        passDescription: testCases.passDescription,
        failDescription: testCases.failDescription,
        input: testCases.input,
        output: testCases.output,
        publishedVersionId: testRuns.publishedVersionId,
        draftVersionId: testRuns.draftVersionId,
      })
      .from(testCases)
      .leftJoin(testRuns, eq(testRuns.agentId, testCases.agentId))
      .where(and(eq(testCases.id, caseId), eq(testCases.agentId, agentId))),
    db.select().from(testResults).where(eq(testResults.testCaseId, caseId)),
  ]);
  if (!testCase) return null;
  const answerOf = (versionId: string | null): TestAnswer | null => {
    const result = results.find((row) => row.agentVersionId === versionId);
    if (!result) return null;
    return {
      messages: toTranscriptMessages(result.output, "out"),
      sources: Object.fromEntries(
        (result.calls as TestCall[]).map((call) => [
          call.toolCallId,
          call.source,
        ]),
      ),
      durationMs: result.durationMs,
      tokens:
        result.inputTokens === null
          ? null
          : result.inputTokens + (result.outputTokens ?? 0),
    };
  };
  const { passDescription, failDescription } = testCase;
  const turn = recordedTurn(testCase.input, testCase.output);
  return {
    message: textOf([turn?.conversation.at(-1)]) || testCase.message,
    passDescription,
    failDescription,
    original: turn?.answer ?? [],
    published: answerOf(testCase.publishedVersionId),
    draft: answerOf(testCase.draftVersionId),
  };
}
