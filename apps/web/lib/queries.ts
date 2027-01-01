import {
  agentCriteria,
  agentDrafts,
  agentMcpTools,
  agentRuns,
  agentSkills,
  agentSubAgents,
  agents,
  agentTools,
  agentVersions,
  apiKeys,
  db,
  fixDrafts,
  isUuid,
  mcpServers,
  mcpToolMarks,
  memoryEntries,
  memoryEntryVersions,
  memoryStores,
  type ReviewedVerdict,
  type RunEvaluationSkipReason,
  type RunEvaluationStatus,
  runEvaluations,
  runFeedback,
  runTranscripts,
  SECRET_ENV_PREFIX,
  scheduleOccurrences,
  schedules,
  skills,
  tools,
  users,
} from "@agentlathe/db";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { listAgentMemoryStores } from "./queries-memory";
import { notDraftRun, runDay } from "./queries-metrics";
import type { EvaluationFilter } from "./run-evaluation-filter";
import type { RunsFilter } from "./runs-filter";
import { foldText } from "./search-text";

export function listAgents() {
  return db.select().from(agents).orderBy(desc(agents.createdAt));
}

export function listActiveAgentOptions() {
  return db
    .select({ id: agents.id, name: agents.name, slug: agents.slug })
    .from(agents)
    .where(eq(agents.isActive, true))
    .orderBy(agents.name);
}

export function listTools() {
  return db.select().from(tools).orderBy(desc(tools.createdAt));
}

export function listSkills() {
  return db.select().from(skills).orderBy(desc(skills.createdAt));
}

const mcpServerSafeColumns = {
  id: mcpServers.id,
  name: mcpServers.name,
  serverUrl: mcpServers.serverUrl,
  isActive: mcpServers.isActive,
  createdAt: mcpServers.createdAt,
  updatedAt: mcpServers.updatedAt,
  hasAuth: sql<boolean>`${mcpServers.authConfig} is not null`,
};

// Selected only to feed redactMcpServer — never returned to a client as-is.
export const mcpServerReturningColumns = {
  ...mcpServerSafeColumns,
  authConfig: mcpServers.authConfig,
};

function mcpServerAuthRefs(authConfig: unknown): Record<string, string> | null {
  if (!authConfig || typeof authConfig !== "object") return null;
  const headers = (authConfig as { headers?: unknown }).headers;
  if (!headers || typeof headers !== "object") return null;
  const refs = Object.entries(headers as Record<string, unknown>).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1].startsWith(SECRET_ENV_PREFIX),
  );
  return refs.length > 0 ? Object.fromEntries(refs) : null;
}

// References are env var names, not secrets: they survive redaction. Literals never leave.
export function redactMcpServer<T extends { authConfig: unknown }>(row: T) {
  const { authConfig, ...safe } = row;
  return { ...safe, authRefs: mcpServerAuthRefs(authConfig) };
}

export async function listMcpServers() {
  const rows = await db
    .select(mcpServerReturningColumns)
    .from(mcpServers)
    .orderBy(desc(mcpServers.createdAt));
  return rows.map(redactMcpServer);
}

export async function getMcpServer(id: string) {
  const [row] = await db
    .select(mcpServerReturningColumns)
    .from(mcpServers)
    .where(eq(mcpServers.id, id))
    .limit(1);
  return row ? redactMcpServer(row) : undefined;
}

const openDraftCount = sql<number>`(
  select count(*) from ${fixDrafts}
  where ${fixDrafts.runId} = ${agentRuns.id} and ${fixDrafts.status} = 'open'
)::int`;

const effectiveVerdict = sql`coalesce(${runEvaluations.reviewedVerdict}, ${runEvaluations.status})`;
const unreviewedNeedsReview = sql`${runEvaluations.status} = 'needs_review' and ${runEvaluations.reviewedVerdict} is null`;

const countedVerdict = sql`${agentCriteria.isActive} and ${runEvaluations.questionSnapshot} = ${agentCriteria.question}`;

function evaluationCount(condition?: SQL) {
  return sql<number>`(
    select count(*) from ${runEvaluations}
    join ${agentCriteria} on ${agentCriteria.id} = ${runEvaluations.criterionId}
    where ${runEvaluations.runId} = ${agentRuns.id} and ${countedVerdict}${condition ? sql` and ${condition}` : sql``}
  )::int`;
}

function hasCountedEvaluation(condition: SQL) {
  return sql`exists (
    select 1 from ${runEvaluations}
    join ${agentCriteria} on ${agentCriteria.id} = ${runEvaluations.criterionId}
    where ${runEvaluations.runId} = ${agentRuns.id} and ${countedVerdict} and ${condition}
  )`;
}

const evaluationFilterCondition: Record<EvaluationFilter, SQL> = {
  needs_review: sql`${notDraftRun} and ${hasCountedEvaluation(unreviewedNeedsReview)}`,
  failed: hasCountedEvaluation(sql`${effectiveVerdict} = 'fail'`),
  not_evaluated: sql`${notDraftRun} and ${agentRuns.status} <> 'interrupted' and exists (
    select 1 from ${runTranscripts} where ${runTranscripts.runId} = ${agentRuns.id}
  ) and exists (
    select 1 from ${agentCriteria}
    where ${agentCriteria.agentId} = ${agentRuns.agentId} and ${agentCriteria.isActive}
  ) and not exists (
    select 1 from ${runEvaluations}
    join ${agentCriteria} on ${agentCriteria.id} = ${runEvaluations.criterionId}
    where ${runEvaluations.runId} = ${agentRuns.id} and ${countedVerdict}
  )`,
};

// Needs attention = failed outside a draft, carrying an open note, or rated down and not reviewed yet.
const needsAttentionFilter = or(
  and(eq(agentRuns.status, "error"), notDraftRun),
  sql`exists (
    select 1 from ${fixDrafts}
    where ${fixDrafts.runId} = ${agentRuns.id} and ${fixDrafts.status} = 'open'
  )`,
  sql`exists (
    select 1 from ${runFeedback}
    where ${runFeedback.runId} = ${agentRuns.id} and ${runFeedback.rating} = 'down' and ${runFeedback.reviewedAt} is null
  )`,
);

const foldedAgentName = sql`regexp_replace(normalize(${agents.name}, NFD), '[\\u0300-\\u036f]', '', 'g')`;

function runsWhere(filter: RunsFilter) {
  const query = foldText(filter.q.slice(0, 100));
  const escaped = query.replace(/[\\%_]/g, "\\$&");
  const baseFilter = and(
    query ? ilike(foldedAgentName, `%${escaped}%`) : undefined,
    filter.source ? eq(agentRuns.source, filter.source) : undefined,
    filter.subject ? eq(agentRuns.subjectId, filter.subject) : undefined,
    filter.agent ? eq(agentRuns.agentId, filter.agent) : undefined,
    filter.attention ? needsAttentionFilter : undefined,
    filter.feedback
      ? sql`exists (
          select 1 from ${runFeedback}
          where ${runFeedback.runId} = ${agentRuns.id} and ${runFeedback.rating} = ${filter.feedback}
        )`
      : undefined,
  );
  return {
    baseFilter,
    filter: and(
      baseFilter,
      filter.evaluation
        ? evaluationFilterCondition[filter.evaluation]
        : undefined,
    ),
  };
}

export async function getRunNeighbors(id: string, runsFilter: RunsFilter) {
  const { filter } = runsWhere(runsFilter);
  const createdAt = sql`(select created_at from agent_runs where id = ${id})`;
  const pick = (side: SQL, order: SQL) =>
    db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .innerJoin(agents, eq(agentRuns.agentId, agents.id))
      .where(and(filter, side))
      .orderBy(order)
      .limit(1);
  const [[newer], [older]] = await Promise.all([
    pick(sql`${agentRuns.createdAt} > ${createdAt}`, asc(agentRuns.createdAt)),
    pick(sql`${agentRuns.createdAt} < ${createdAt}`, desc(agentRuns.createdAt)),
  ]);
  return { newerId: newer?.id ?? null, olderId: older?.id ?? null };
}

export async function listRunsPage({
  limit,
  offset,
  ...runsFilter
}: Partial<Omit<RunsFilter, "evaluation">> & {
  evaluation?: EvaluationFilter | "";
  limit: number;
  offset: number;
}) {
  const { baseFilter, filter } = runsWhere({
    q: "",
    source: "",
    subject: "",
    evaluation: "",
    agent: "",
    attention: false,
    feedback: "",
    ...runsFilter,
  });

  const [rows, totals, [needsReview]] = await Promise.all([
    db
      .select({
        id: agentRuns.id,
        source: agentRuns.source,
        status: agentRuns.status,
        durationMs: agentRuns.durationMs,
        createdAt: agentRuns.createdAt,
        subjectId: agentRuns.subjectId,
        agentId: agents.id,
        agentName: agents.name,
        openDrafts: openDraftCount,
        feedbackRating: runFeedback.rating,
        feedbackReviewed: sql<boolean>`${runFeedback.reviewedAt} is not null`,
        evaluationTotal: evaluationCount(),
        evaluationFailed: evaluationCount(sql`${effectiveVerdict} = 'fail'`),
        evaluationNeedsReview: evaluationCount(unreviewedNeedsReview),
        evaluationClear: evaluationCount(
          sql`${effectiveVerdict} in ('pass', 'not_applicable')`,
        ),
        evaluationPassed: evaluationCount(sql`${effectiveVerdict} = 'pass'`),
        evaluationErrors: evaluationCount(
          sql`${runEvaluations.status} = 'error'`,
        ),
        evaluationSkipped: evaluationCount(
          sql`${runEvaluations.status} = 'skipped'`,
        ),
      })
      .from(agentRuns)
      .innerJoin(agents, eq(agentRuns.agentId, agents.id))
      .leftJoin(runFeedback, eq(runFeedback.runId, agentRuns.id))
      .where(filter)
      .orderBy(desc(agentRuns.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ value: count() })
      .from(agentRuns)
      .innerJoin(agents, eq(agentRuns.agentId, agents.id))
      .where(filter),
    db
      .select({ value: count() })
      .from(agentRuns)
      .innerJoin(agents, eq(agentRuns.agentId, agents.id))
      .where(and(baseFilter, evaluationFilterCondition.needs_review)),
  ]);

  return {
    rows,
    total: totals[0]?.value ?? 0,
    needsReviewTotal: needsReview?.value ?? 0,
  };
}

export type RunEvaluationView = {
  id: string;
  criterionId: string;
  questionSnapshot: string;
  currentQuestion: string;
  criterionActive: boolean;
  status: RunEvaluationStatus;
  pPass: number | null;
  skipReason: RunEvaluationSkipReason | null;
  error: string | null;
  reviewedVerdict: ReviewedVerdict | null;
};

export async function getRunForReview(id: string) {
  if (!isUuid(id)) return undefined;
  const [row] = await db
    .select({
      id: agentRuns.id,
      source: agentRuns.source,
      status: agentRuns.status,
      model: agentRuns.model,
      threadId: agentRuns.threadId,
      subjectId: agentRuns.subjectId,
      userId: agentRuns.userId,
      durationMs: agentRuns.durationMs,
      steps: agentRuns.steps,
      toolCalls: agentRuns.toolCalls,
      inputTokens: agentRuns.inputTokens,
      outputTokens: agentRuns.outputTokens,
      mcpFailures: agentRuns.mcpFailures,
      warnings: agentRuns.warnings,
      memorySeen: agentRuns.memorySeen,
      error: agentRuns.error,
      createdAt: agentRuns.createdAt,
      agentId: agents.id,
      agentName: agents.name,
      agentActive: agents.isActive,
      draftSavedAt: agentDrafts.updatedAt,
      replayOfRunId: agentRuns.replayOfRunId,
      versionHash: agentVersions.hash,
      versionSnapshot: agentVersions.snapshot,
      scheduleId: agentRuns.scheduleId,
      scheduleName: schedules.name,
      scheduleTimezone: schedules.timezone,
      scheduledFor: scheduleOccurrences.nominalAt,
      scheduleStartedAt: scheduleOccurrences.startedAt,
      callerName: sql<
        string | null
      >`coalesce(nullif(${users.name}, ''), ${users.email})`,
      apiKeyName: apiKeys.name,
      input: runTranscripts.input,
      output: runTranscripts.output,
      subAgents: runTranscripts.subAgents,
      hasTranscript: sql<boolean>`${runTranscripts.runId} is not null`,
    })
    .from(agentRuns)
    .innerJoin(agents, eq(agentRuns.agentId, agents.id))
    .leftJoin(agentDrafts, eq(agentDrafts.agentId, agents.id))
    .leftJoin(agentVersions, eq(agentRuns.agentVersionId, agentVersions.id))
    .leftJoin(runTranscripts, eq(runTranscripts.runId, agentRuns.id))
    .leftJoin(schedules, eq(schedules.id, agentRuns.scheduleId))
    .leftJoin(scheduleOccurrences, eq(scheduleOccurrences.runId, agentRuns.id))
    .leftJoin(users, eq(users.id, agentRuns.userId))
    .leftJoin(apiKeys, eq(apiKeys.id, agentRuns.apiKeyId))
    .where(eq(agentRuns.id, id))
    .limit(1);
  if (!row) return undefined;

  const [drafts, evaluationRows, [activeCriterion]] = await Promise.all([
    db
      .select()
      .from(fixDrafts)
      .where(eq(fixDrafts.runId, id))
      .orderBy(fixDrafts.createdAt),
    db
      .select({
        id: runEvaluations.id,
        criterionId: runEvaluations.criterionId,
        questionSnapshot: runEvaluations.questionSnapshot,
        currentQuestion: agentCriteria.question,
        criterionActive: agentCriteria.isActive,
        status: runEvaluations.status,
        pPass: runEvaluations.pPass,
        skipReason: runEvaluations.skipReason,
        error: runEvaluations.error,
        reviewedVerdict: runEvaluations.reviewedVerdict,
      })
      .from(runEvaluations)
      .innerJoin(
        agentCriteria,
        eq(agentCriteria.id, runEvaluations.criterionId),
      )
      .where(eq(runEvaluations.runId, id))
      .orderBy(asc(agentCriteria.createdAt), asc(agentCriteria.id)),
    db
      .select({ id: agentCriteria.id })
      .from(agentCriteria)
      .where(
        and(
          eq(agentCriteria.agentId, row.agentId),
          eq(agentCriteria.isActive, true),
        ),
      )
      .limit(1),
  ]);

  return {
    ...row,
    drafts,
    evaluations: evaluationRows as RunEvaluationView[],
    hasActiveCriteria: Boolean(activeCriterion),
  };
}

type Warning = {
  type: "skill" | "tool" | "mcp_server" | "sub_agent";
  id: string;
  name: string;
};

type McpRefGroup = {
  serverId: string;
  serverName: string;
  status: "ok" | "inactive";
  tools: Array<{ name: string; needsApproval: boolean }>;
};

export async function getAgentName(id: string): Promise<string | null> {
  const [row] = await db
    .select({ name: agents.name })
    .from(agents)
    .where(eq(agents.id, id))
    .limit(1);
  return row?.name ?? null;
}

const realRun = notInArray(agentRuns.source, ["dashboard", "draft"]);

export async function agentWasUsed(id: string): Promise<boolean> {
  const [runs, memories] = await Promise.all([
    db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.agentId, id), realRun))
      .limit(1),
    db
      .select({ id: memoryEntryVersions.id })
      .from(memoryEntryVersions)
      .innerJoin(
        memoryEntries,
        eq(memoryEntries.id, memoryEntryVersions.entryId),
      )
      .innerJoin(memoryStores, eq(memoryStores.id, memoryEntries.storeId))
      .leftJoin(agentRuns, eq(agentRuns.id, memoryEntryVersions.runId))
      .where(
        and(
          eq(memoryStores.ownerAgentId, id),
          eq(memoryEntryVersions.author, "agent"),
          or(isNull(memoryEntryVersions.runId), realRun),
        ),
      )
      .limit(1),
  ]);
  return runs.length > 0 || memories.length > 0;
}

export async function getAgentDetail(id: string) {
  if (!isUuid(id)) return null;
  const [agentRow, skillRows, toolRows, mcpRows, subAgentRows, memoryRows] =
    await Promise.all([
      db
        .select()
        .from(agents)
        .where(eq(agents.id, id))
        .limit(1)
        .then((rows) => rows[0]),
      db
        .select({ id: skills.id, name: skills.name, isActive: skills.isActive })
        .from(agentSkills)
        .innerJoin(skills, eq(agentSkills.skillId, skills.id))
        .where(eq(agentSkills.agentId, id)),
      db
        .select({ id: tools.id, name: tools.name, isActive: tools.isActive })
        .from(agentTools)
        .innerJoin(tools, eq(agentTools.toolId, tools.id))
        .where(eq(agentTools.agentId, id)),
      db
        .select({
          serverId: mcpServers.id,
          serverName: mcpServers.name,
          serverIsActive: mcpServers.isActive,
          toolName: agentMcpTools.toolName,
          needsApproval: agentMcpTools.needsApproval,
        })
        .from(agentMcpTools)
        .innerJoin(mcpServers, eq(agentMcpTools.serverId, mcpServers.id))
        .where(eq(agentMcpTools.agentId, id)),
      db
        .select({ id: agents.id, name: agents.name, isActive: agents.isActive })
        .from(agentSubAgents)
        .innerJoin(agents, eq(agentSubAgents.childId, agents.id))
        .where(eq(agentSubAgents.parentId, id)),
      listAgentMemoryStores(id),
    ]);

  if (!agentRow) return null;

  const mcpByServer = new Map<string, McpRefGroup>();
  for (const row of mcpRows) {
    let group = mcpByServer.get(row.serverId);
    if (!group) {
      group = {
        serverId: row.serverId,
        serverName: row.serverName,
        status: row.serverIsActive ? "ok" : "inactive",
        tools: [],
      };
      mcpByServer.set(row.serverId, group);
    }
    group.tools.push({ name: row.toolName, needsApproval: row.needsApproval });
  }
  const mcpToolGroups = [...mcpByServer.values()];

  const warnings: Warning[] = [
    ...skillRows
      .filter((row) => !row.isActive)
      .map((row) => ({ type: "skill" as const, id: row.id, name: row.name })),
    ...toolRows
      .filter((row) => !row.isActive)
      .map((row) => ({ type: "tool" as const, id: row.id, name: row.name })),
    ...mcpToolGroups
      .filter((group) => group.status === "inactive")
      .map((group) => ({
        type: "mcp_server" as const,
        id: group.serverId,
        name: group.serverName,
      })),
    ...subAgentRows
      .filter((row) => !row.isActive)
      .map((row) => ({
        type: "sub_agent" as const,
        id: row.id,
        name: row.name,
      })),
  ];

  return {
    ...agentRow,
    skills: skillRows,
    tools: toolRows,
    mcpTools: mcpToolGroups,
    subAgents: subAgentRows,
    memoryStores: memoryRows,
    warnings,
  };
}

export async function getAgentFormCatalogs(excludeAgentId?: string) {
  const [skillRows, toolRows, mcpRows, agentRows, marks] = await Promise.all([
    db.select().from(skills).where(eq(skills.isActive, true)),
    db.select().from(tools).where(eq(tools.isActive, true)),
    db
      .select({ id: mcpServers.id, name: mcpServers.name })
      .from(mcpServers)
      .where(eq(mcpServers.isActive, true)),
    db.select().from(agents).where(eq(agents.isActive, true)),
    db.select().from(mcpToolMarks),
  ]);

  return {
    skills: skillRows,
    tools: toolRows,
    mcpServers: mcpRows.map((server) => {
      const serverMarks = marks.filter((mark) => mark.serverId === server.id);
      return {
        ...server,
        readOnlyTools: serverMarks
          .filter((mark) => mark.readOnly)
          .map((mark) => mark.toolName),
        toolDescriptions: new Map(
          serverMarks.flatMap(({ toolName, description }) =>
            description === null ? [] : [[toolName, description] as const],
          ),
        ),
      };
    }),
    subAgentCandidates: excludeAgentId
      ? agentRows.filter((agent) => agent.id !== excludeAgentId)
      : agentRows,
  };
}

async function getAgentsNeedingAttention() {
  const [badSkills, badTools, badMcp, badSubs] = await Promise.all([
    db
      .select({ agentId: agentSkills.agentId })
      .from(agentSkills)
      .innerJoin(skills, eq(agentSkills.skillId, skills.id))
      .where(eq(skills.isActive, false)),
    db
      .select({ agentId: agentTools.agentId })
      .from(agentTools)
      .innerJoin(tools, eq(agentTools.toolId, tools.id))
      .where(eq(tools.isActive, false)),
    db
      .select({ agentId: agentMcpTools.agentId })
      .from(agentMcpTools)
      .innerJoin(mcpServers, eq(agentMcpTools.serverId, mcpServers.id))
      .where(eq(mcpServers.isActive, false)),
    db
      .select({ agentId: agentSubAgents.parentId })
      .from(agentSubAgents)
      .innerJoin(agents, eq(agentSubAgents.childId, agents.id))
      .where(eq(agents.isActive, false)),
  ]);

  const brokenByAgent = new Map<string, number>();
  for (const rows of [badSkills, badTools, badMcp, badSubs]) {
    for (const row of rows) {
      brokenByAgent.set(row.agentId, (brokenByAgent.get(row.agentId) ?? 0) + 1);
    }
  }
  if (brokenByAgent.size === 0) return [];

  const named = await db
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(inArray(agents.id, [...brokenByAgent.keys()]));

  return named
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      brokenRefs: brokenByAgent.get(agent.id) ?? 0,
    }))
    .sort((a, b) => b.brokenRefs - a.brokenRefs);
}

export async function getDashboardData() {
  const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    agentTotal,
    agentActive,
    toolCount,
    skillCount,
    mcpCount,
    runCount,
    needsAttentionCount,
    needsAttention,
    agentIssues,
    activityDaily,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(agents)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(agents)
      .where(eq(agents.isActive, true))
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(tools)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(skills)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(mcpServers)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(agentRuns)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({ value: count() })
      .from(agentRuns)
      .where(needsAttentionFilter)
      .then((rows) => rows[0]?.value ?? 0),
    db
      .select({
        id: agentRuns.id,
        source: agentRuns.source,
        status: agentRuns.status,
        createdAt: agentRuns.createdAt,
        agentName: agents.name,
        openDrafts: openDraftCount,
        ratedDown: sql<boolean>`${runFeedback.rating} = 'down' and ${runFeedback.reviewedAt} is null`,
      })
      .from(agentRuns)
      .innerJoin(agents, eq(agentRuns.agentId, agents.id))
      .leftJoin(runFeedback, eq(runFeedback.runId, agentRuns.id))
      .where(needsAttentionFilter)
      .orderBy(desc(agentRuns.createdAt))
      .limit(6),
    getAgentsNeedingAttention(),
    db
      .select({
        day: runDay,
        runs: sql<number>`count(*)::int`,
        errors: sql<number>`(count(*) filter (where ${agentRuns.status} = 'error'))::int`,
      })
      .from(agentRuns)
      .where(and(notDraftRun, gte(agentRuns.createdAt, since7d)))
      .groupBy(sql`1`)
      .orderBy(sql`1`),
  ]);

  const activityRuns = activityDaily.reduce((sum, row) => sum + row.runs, 0);
  const activityErrors = activityDaily.reduce(
    (sum, row) => sum + row.errors,
    0,
  );

  return {
    counts: {
      agents: agentTotal,
      activeAgents: agentActive,
      runs: runCount,
      tools: toolCount,
      skills: skillCount,
      mcp: mcpCount,
    },
    needsAttention,
    needsAttentionCount,
    agentIssues,
    activity: {
      runs: activityRuns,
      errors: activityErrors,
      daily: activityDaily,
    },
  };
}

const CRITERIA_STATS_DAYS = 30;

export type AgentCriterion = {
  id: string;
  question: string;
  passDescription: string | null;
  failDescription: string | null;
  appliesWhen: string | null;
  failBelow: number;
  passAbove: number;
  isActive: boolean;
  sourceFixDraftId: string | null;
  sourceRunId: string | null;
  stats: {
    pass: number;
    fail: number;
    needsReview: number;
    passRate: number | null;
  };
};

export type AgentCriteriaData = {
  criteria: AgentCriterion[];
  lastEvaluationError: { message: string; at: Date } | null;
};

export async function getAgentCriteria(
  agentId: string,
): Promise<AgentCriteriaData> {
  if (!isUuid(agentId)) return { criteria: [], lastEvaluationError: null };
  const since = new Date(
    Date.now() - CRITERIA_STATS_DAYS * 24 * 60 * 60 * 1000,
  );
  const judged = sql`coalesce(${runEvaluations.reviewedVerdict}, ${runEvaluations.status})`;

  const [rows, statRows, [latest]] = await Promise.all([
    db
      .select({
        id: agentCriteria.id,
        question: agentCriteria.question,
        passDescription: agentCriteria.passDescription,
        failDescription: agentCriteria.failDescription,
        appliesWhen: agentCriteria.appliesWhen,
        failBelow: agentCriteria.failBelow,
        passAbove: agentCriteria.passAbove,
        isActive: agentCriteria.isActive,
        sourceFixDraftId: agentCriteria.sourceFixDraftId,
        sourceRunId: fixDrafts.runId,
      })
      .from(agentCriteria)
      .leftJoin(fixDrafts, eq(fixDrafts.id, agentCriteria.sourceFixDraftId))
      .where(eq(agentCriteria.agentId, agentId))
      .orderBy(asc(agentCriteria.createdAt)),
    db
      .select({
        criterionId: runEvaluations.criterionId,
        pass: sql<number>`(count(*) filter (where ${judged} = 'pass'))::int`,
        fail: sql<number>`(count(*) filter (where ${judged} = 'fail'))::int`,
        needsReview: sql<number>`(count(*) filter (where ${runEvaluations.status} = 'needs_review' and ${runEvaluations.reviewedVerdict} is null))::int`,
      })
      .from(runEvaluations)
      .innerJoin(
        agentCriteria,
        eq(agentCriteria.id, runEvaluations.criterionId),
      )
      .innerJoin(agentRuns, eq(agentRuns.id, runEvaluations.runId))
      .where(
        and(
          eq(agentCriteria.agentId, agentId),
          eq(runEvaluations.questionSnapshot, agentCriteria.question),
          notDraftRun,
          gte(agentRuns.createdAt, since),
        ),
      )
      .groupBy(runEvaluations.criterionId),
    db
      .select({
        status: runEvaluations.status,
        error: runEvaluations.error,
        createdAt: runEvaluations.createdAt,
      })
      .from(runEvaluations)
      .innerJoin(
        agentCriteria,
        eq(agentCriteria.id, runEvaluations.criterionId),
      )
      .where(
        and(
          eq(agentCriteria.agentId, agentId),
          eq(agentCriteria.isActive, true),
        ),
      )
      .orderBy(desc(runEvaluations.createdAt))
      .limit(1),
  ]);

  const statsById = new Map(statRows.map((row) => [row.criterionId, row]));
  return {
    criteria: rows.map((row) => {
      const stats = statsById.get(row.id);
      const pass = stats?.pass ?? 0;
      const fail = stats?.fail ?? 0;
      return {
        ...row,
        stats: {
          pass,
          fail,
          needsReview: stats?.needsReview ?? 0,
          passRate: pass + fail > 0 ? pass / (pass + fail) : null,
        },
      };
    }),
    lastEvaluationError:
      latest?.status === "error"
        ? { message: latest.error ?? "Unknown error.", at: latest.createdAt }
        : null,
  };
}

export type CriteriaCopySource = {
  agentId: string;
  agentName: string;
  criteria: Pick<
    AgentCriterion,
    | "id"
    | "question"
    | "passDescription"
    | "failDescription"
    | "appliesWhen"
    | "failBelow"
    | "passAbove"
  >[];
};

export async function getCriteriaCopySources(
  excludeAgentId: string,
): Promise<CriteriaCopySource[]> {
  if (!isUuid(excludeAgentId)) return [];
  const rows = await db
    .select({
      agentId: agents.id,
      agentName: agents.name,
      id: agentCriteria.id,
      question: agentCriteria.question,
      passDescription: agentCriteria.passDescription,
      failDescription: agentCriteria.failDescription,
      appliesWhen: agentCriteria.appliesWhen,
      failBelow: agentCriteria.failBelow,
      passAbove: agentCriteria.passAbove,
    })
    .from(agentCriteria)
    .innerJoin(agents, eq(agents.id, agentCriteria.agentId))
    .where(
      and(
        ne(agentCriteria.agentId, excludeAgentId),
        eq(agentCriteria.isActive, true),
      ),
    )
    .orderBy(asc(agents.name), asc(agentCriteria.createdAt));

  const byAgent = new Map<string, CriteriaCopySource>();
  for (const { agentId, agentName, ...criterion } of rows) {
    const source = byAgent.get(agentId) ?? { agentId, agentName, criteria: [] };
    source.criteria.push(criterion);
    byAgent.set(agentId, source);
  }
  return [...byAgent.values()];
}
