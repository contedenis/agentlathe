import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  AGENT_RUN_CALL_KINDS,
  AGENT_RUN_CALL_STATUSES,
  AGENT_RUN_SOURCES,
  AGENT_RUN_STATUSES,
  type AgentBuild,
  API_KEY_KINDS,
  CHAT_ACCESS,
  DEFAULT_AGENT_RUN_TTL_DAYS,
  DEFAULT_CRITERION_FAIL_BELOW,
  DEFAULT_CRITERION_PASS_ABOVE,
  DEFAULT_JUDGE_MODEL,
  DEFAULT_MEMORY_CHAR_LIMIT,
  DEFAULT_TRACK_CHAT_RUNS,
  DEFAULT_TRACK_DASHBOARD_RUNS,
  DEFAULT_TRACK_MCP_RUNS,
  DEFAULT_TRACK_SCHEDULE_RUNS,
  DEFAULT_TRACK_V1_RUNS,
  DEFAULT_TRANSCRIPT_TTL_DAYS,
  FIX_DRAFT_CATEGORIES,
  FIX_DRAFT_STATUSES,
  KNOWLEDGE_DOCUMENT_STATUSES,
  KNOWLEDGE_MEDIA_TYPES,
  KNOWLEDGE_MODES,
  MAX_MEMORY_CHAR_LIMIT,
  MEMORY_AUTHORS,
  MEMORY_COMPACTION_STATUSES,
  MEMORY_ENTRY_OPS,
  MEMORY_PROPOSAL_OPS,
  MEMORY_PROPOSAL_STATUSES,
  MEMORY_SCOPES,
  type MemorySeen,
  REVIEWED_VERDICTS,
  RUN_EVALUATION_SKIP_REASONS,
  RUN_EVALUATION_STATUSES,
  RUN_FEEDBACK_RATINGS,
  type RunWarning,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_OCCURRENCE_STATUSES,
  type SubAgentRun,
  TEST_CASE_KINDS,
  TEST_RESULT_STATUSES,
  USER_ROLES,
} from "./constants";

export * from "./constants";

function sqlInList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(","));
}

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    model: text("model").notNull(),
    systemPrompt: text("system_prompt"),
    maxSteps: integer("max_steps").notNull().default(20),
    isActive: boolean("is_active").notNull().default(true),
    recordTraffic: boolean("record_traffic").notNull().default(false),
    autoEvaluate: boolean("auto_evaluate").notNull().default(true),
    chatAccess: text("chat_access").notNull().default("none"),
    showReasoning: boolean("show_reasoning").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "agents_chat_access_check",
      sql`${table.chatAccess} in (${sqlInList(CHAT_ACCESS)})`,
    ),
  ],
);

export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  content: text("content").notNull(),
  script: text("script"),
  inputSchema: jsonb("input_schema"),
  needsApproval: boolean("needs_approval").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tools = pgTable("tools", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  endpoint: text("endpoint").notNull(),
  inputSchema: jsonb("input_schema").notNull(),
  needsApproval: boolean("needs_approval").notNull().default(false),
  readOnly: boolean("read_only"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const mcpServers = pgTable("mcp_servers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  serverUrl: text("server_url").notNull(),
  authConfig: jsonb("auth_config"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const agentVersions = pgTable(
  "agent_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("agent_versions_agent_id_hash_unique").on(table.agentId, table.hash),
  ],
);

export const agentPublications = pgTable(
  "agent_publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    build: jsonb("build").$type<AgentBuild>().notNull(),
    names: jsonb("names").$type<Record<string, string>>().notNull(),
    publishedBy: uuid("published_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("agent_publications_agent_id_created_at_idx").on(
      table.agentId,
      table.createdAt,
    ),
  ],
);

export const agentDrafts = pgTable("agent_drafts", {
  agentId: uuid("agent_id")
    .primaryKey()
    .references(() => agents.id, { onDelete: "cascade" }),
  config: jsonb("config").$type<AgentBuild>().notNull(),
  base: jsonb("base").$type<AgentBuild>().notNull(),
  revision: integer("revision").notNull().default(1),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const schedules = pgTable(
  "schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    frequency: text("frequency").notNull(),
    timeOfDay: text("time_of_day").notNull(),
    weekday: integer("weekday"),
    startDate: date("start_date"),
    timezone: text("timezone").notNull(),
    input: text("input").notNull(),
    subjectId: text("subject_id"),
    memoryKey: text("memory_key"),
    isActive: boolean("is_active").notNull().default(true),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    failingSince: timestamp("failing_since", { withTimezone: true }),
    pausedReason: text("paused_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("schedules_agent_id_idx").on(table.agentId),
    index("schedules_next_run_at_idx")
      .on(table.nextRunAt)
      .where(sql`${table.isActive}`),
    check(
      "schedules_frequency_check",
      sql`${table.frequency} in (${sqlInList(SCHEDULE_FREQUENCIES)})`,
    ),
    check(
      "schedules_time_of_day_check",
      sql`${table.timeOfDay} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "schedules_weekday_check",
      sql`(${table.frequency} = 'weekly') = (${table.weekday} is not null) and (${table.weekday} is null or ${table.weekday} between 0 and 6)`,
    ),
    check(
      "schedules_start_date_check",
      sql`${table.frequency} <> 'monthly' or ${table.startDate} is not null`,
    ),
    check(
      "schedules_consecutive_failures_check",
      sql`${table.consecutiveFailures} >= 0`,
    ),
  ],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    agentVersionId: uuid("agent_version_id").references(
      () => agentVersions.id,
      { onDelete: "set null" },
    ),
    scheduleId: uuid("schedule_id").references(() => schedules.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    apiKeyId: uuid("api_key_id").references((): AnyPgColumn => apiKeys.id, {
      onDelete: "set null",
    }),
    replayOfRunId: uuid("replay_of_run_id").references(
      (): AnyPgColumn => agentRuns.id,
      { onDelete: "set null" },
    ),
    source: text("source").notNull(),
    threadId: text("thread_id"),
    subjectId: text("subject_id"),
    status: text("status").notNull().default("ok"),
    model: text("model"),
    durationMs: integer("duration_ms").notNull(),
    steps: integer("steps").notNull().default(0),
    toolCalls: integer("tool_calls").notNull().default(0),
    inputTokens: integer("input_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd"),
    approvalsRequested: integer("approvals_requested").notNull().default(0),
    approvalsGranted: integer("approvals_granted").notNull().default(0),
    mcpFailures: jsonb("mcp_failures").$type<string[]>(),
    warnings: jsonb("warnings").$type<RunWarning[]>(),
    memorySeen: jsonb("memory_seen").$type<MemorySeen[]>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("agent_runs_agent_id_idx").on(table.agentId),
    index("agent_runs_created_at_idx").on(table.createdAt),
    index("agent_runs_source_idx").on(table.source),
    index("agent_runs_thread_id_idx").on(table.threadId),
    index("agent_runs_subject_id_idx").on(table.subjectId),
    index("agent_runs_agent_version_id_idx").on(table.agentVersionId),
    index("agent_runs_schedule_id_idx").on(table.scheduleId),
    index("agent_runs_user_id_idx").on(table.userId),
    index("agent_runs_api_key_id_idx").on(table.apiKeyId),
    index("agent_runs_replay_of_run_id_idx").on(table.replayOfRunId),
    check(
      "agent_runs_source_check",
      sql`${table.source} in (${sqlInList(AGENT_RUN_SOURCES)})`,
    ),
    check(
      "agent_runs_status_check",
      sql`${table.status} in (${sqlInList(AGENT_RUN_STATUSES)})`,
    ),
  ],
);

export const settings = pgTable(
  "settings",
  {
    id: text("id").primaryKey().default("singleton"),
    trackDashboardRuns: boolean("track_dashboard_runs")
      .notNull()
      .default(DEFAULT_TRACK_DASHBOARD_RUNS),
    trackV1Runs: boolean("track_v1_runs")
      .notNull()
      .default(DEFAULT_TRACK_V1_RUNS),
    trackMcpRuns: boolean("track_mcp_runs")
      .notNull()
      .default(DEFAULT_TRACK_MCP_RUNS),
    trackScheduleRuns: boolean("track_schedule_runs")
      .notNull()
      .default(DEFAULT_TRACK_SCHEDULE_RUNS),
    trackChatRuns: boolean("track_chat_runs")
      .notNull()
      .default(DEFAULT_TRACK_CHAT_RUNS),
    schedulerHeartbeatAt: timestamp("scheduler_heartbeat_at", {
      withTimezone: true,
    }),
    agentRunTtlDays: integer("agent_run_ttl_days")
      .notNull()
      .default(DEFAULT_AGENT_RUN_TTL_DAYS),
    transcriptTtlDays: integer("transcript_ttl_days")
      .notNull()
      .default(DEFAULT_TRANSCRIPT_TTL_DAYS),
    judgeModel: text("judge_model").notNull().default(DEFAULT_JUDGE_MODEL),
    builderModel: text("builder_model"),
    admitNewUsers: boolean("admit_new_users").notNull().default(false),
    monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("settings_monthly_limit_check", sql`${table.monthlyLimitUsd} >= 0`),
    check("settings_ttl_check", sql`${table.agentRunTtlDays} >= 0`),
    check(
      "settings_transcript_ttl_check",
      sql`${table.transcriptTtlDays} >= 0`,
    ),
  ],
);

export const scheduleOccurrences = pgTable(
  "schedule_occurrences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scheduleId: uuid("schedule_id")
      .notNull()
      .references(() => schedules.id, { onDelete: "cascade" }),
    nominalAt: timestamp("nominal_at", { withTimezone: true }).notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    runId: uuid("run_id").references(() => agentRuns.id, {
      onDelete: "set null",
    }),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    unique("schedule_occurrences_schedule_id_nominal_at_unique").on(
      table.scheduleId,
      table.nominalAt,
    ),
    index("schedule_occurrences_run_id_idx").on(table.runId),
    check(
      "schedule_occurrences_status_check",
      sql`${table.status} in (${sqlInList(SCHEDULE_OCCURRENCE_STATUSES)})`,
    ),
  ],
);

export const agentRunCalls = pgTable(
  "agent_run_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    durationMs: integer("duration_ms"),
    status: text("status").notNull().default("ok"),
  },
  (table) => [
    index("agent_run_calls_run_id_idx").on(table.runId),
    index("agent_run_calls_name_idx").on(table.name),
    check(
      "agent_run_calls_kind_check",
      sql`${table.kind} in (${sqlInList(AGENT_RUN_CALL_KINDS)})`,
    ),
    check(
      "agent_run_calls_status_check",
      sql`${table.status} in (${sqlInList(AGENT_RUN_CALL_STATUSES)})`,
    ),
  ],
);

export const runTranscripts = pgTable(
  "run_transcripts",
  {
    runId: uuid("run_id")
      .primaryKey()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    input: jsonb("input").notNull(),
    output: jsonb("output").notNull(),
    subAgents: jsonb("sub_agents").$type<SubAgentRun[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("run_transcripts_created_at_idx").on(table.createdAt)],
);

export const runFeedback = pgTable(
  "run_feedback",
  {
    runId: uuid("run_id")
      .primaryKey()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rating: text("rating").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    failureId: uuid("failure_id").references(
      (): AnyPgColumn => agentFailures.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("run_feedback_user_id_idx").on(table.userId),
    index("run_feedback_failure_id_idx").on(table.failureId),
    check(
      "run_feedback_rating_check",
      sql`${table.rating} in (${sqlInList(RUN_FEEDBACK_RATINGS)})`,
    ),
  ],
);

export const fixDrafts = pgTable(
  "fix_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    anchor: jsonb("anchor").notNull(),
    category: text("category").notNull(),
    rationale: text("rationale").notNull(),
    proposedValue: text("proposed_value"),
    status: text("status").notNull().default("open"),
    failureId: uuid("failure_id").references(
      (): AnyPgColumn => agentFailures.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("fix_drafts_run_id_idx").on(table.runId),
    index("fix_drafts_failure_id_idx").on(table.failureId),
    index("fix_drafts_status_idx").on(table.status),
    check(
      "fix_drafts_category_check",
      sql`${table.category} in (${sqlInList(FIX_DRAFT_CATEGORIES)})`,
    ),
    check(
      "fix_drafts_status_check",
      sql`${table.status} in (${sqlInList(FIX_DRAFT_STATUSES)})`,
    ),
  ],
);

export const agentCriteria = pgTable(
  "agent_criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    passDescription: text("pass_description"),
    failDescription: text("fail_description"),
    appliesWhen: text("applies_when"),
    failBelow: real("fail_below")
      .notNull()
      .default(DEFAULT_CRITERION_FAIL_BELOW),
    passAbove: real("pass_above")
      .notNull()
      .default(DEFAULT_CRITERION_PASS_ABOVE),
    isActive: boolean("is_active").notNull().default(true),
    sourceFixDraftId: uuid("source_fix_draft_id").references(
      () => fixDrafts.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("agent_criteria_agent_id_idx").on(table.agentId),
    check(
      "agent_criteria_thresholds_check",
      sql`0 <= ${table.failBelow} and ${table.failBelow} <= ${table.passAbove} and ${table.passAbove} <= 1`,
    ),
  ],
);

export type TestCaseMemory = {
  storeId: string;
  partitionKey: string;
  revision: number;
  entries: {
    shortId: string;
    content: string;
    pinned: boolean;
    updatedAt: string;
  }[];
};

export const testCases = pgTable(
  "test_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    sourceRunId: uuid("source_run_id").references(() => agentRuns.id, {
      onDelete: "set null",
    }),
    failureId: uuid("failure_id"),
    subjectId: text("subject_id"),
    kind: text("kind").notNull(),
    question: text("question"),
    passDescription: text("pass_description"),
    failDescription: text("fail_description"),
    appliesWhen: text("applies_when"),
    failBelow: real("fail_below"),
    passAbove: real("pass_above"),
    message: text("message").notNull(),
    input: jsonb("input").notNull(),
    output: jsonb("output"),
    memory: jsonb("memory").$type<TestCaseMemory[]>().notNull(),
    savedCalls: jsonb("saved_calls").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("test_cases_agent_id_idx").on(table.agentId),
    index("test_cases_subject_id_idx").on(table.subjectId),
    uniqueIndex("test_cases_source_run_id_failure_id_idx").on(
      table.sourceRunId,
      table.failureId,
    ),
    uniqueIndex("test_cases_good_source_run_id_idx")
      .on(table.sourceRunId)
      .where(sql`${table.failureId} is null`),
    check(
      "test_cases_kind_check",
      sql`${table.kind} in (${sqlInList(TEST_CASE_KINDS)})`,
    ),
    check(
      "test_cases_question_check",
      sql`(${table.kind} = 'good') = (${table.question} is null)`,
    ),
    check(
      "test_cases_output_check",
      sql`(${table.kind} = 'written') = (${table.output} is null)`,
    ),
  ],
);

export const testResults = pgTable(
  "test_results",
  {
    testCaseId: uuid("test_case_id")
      .notNull()
      .references(() => testCases.id, { onDelete: "cascade" }),
    agentVersionId: uuid("agent_version_id")
      .notNull()
      .references(() => agentVersions.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    pPass: real("p_pass"),
    reviewedVerdict: text("reviewed_verdict"),
    output: jsonb("output").notNull(),
    calls: jsonb("calls").notNull(),
    error: text("error"),
    durationMs: integer("duration_ms").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.testCaseId, table.agentVersionId] }),
    index("test_results_agent_version_id_idx").on(table.agentVersionId),
    check(
      "test_results_status_check",
      sql`${table.status} in (${sqlInList(TEST_RESULT_STATUSES)})`,
    ),
    check(
      "test_results_reviewed_verdict_check",
      sql`${table.reviewedVerdict} in (${sqlInList(REVIEWED_VERDICTS)})`,
    ),
  ],
);

export const testRuns = pgTable("test_runs", {
  agentId: uuid("agent_id")
    .primaryKey()
    .references(() => agents.id, { onDelete: "cascade" }),
  claimId: uuid("claim_id"),
  publishedVersionId: uuid("published_version_id")
    .notNull()
    .references(() => agentVersions.id, { onDelete: "cascade" }),
  draftVersionId: uuid("draft_version_id").references(() => agentVersions.id, {
    onDelete: "cascade",
  }),
  total: integer("total").notNull(),
  done: integer("done").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const agentFailures = pgTable(
  "agent_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    criterionId: uuid("criterion_id")
      .unique()
      .references(() => agentCriteria.id, { onDelete: "cascade" }),
    name: text("name"),
    fixedAt: timestamp("fixed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("agent_failures_agent_id_idx").on(table.agentId),
    check(
      "agent_failures_name_check",
      sql`num_nonnulls(${table.criterionId}, ${table.name}) = 1`,
    ),
  ],
);

export const runEvaluations = pgTable(
  "run_evaluations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    criterionId: uuid("criterion_id")
      .notNull()
      .references(() => agentCriteria.id, { onDelete: "cascade" }),
    questionSnapshot: text("question_snapshot").notNull(),
    pPass: real("p_pass"),
    pApplies: real("p_applies"),
    status: text("status").notNull(),
    skipReason: text("skip_reason"),
    error: text("error"),
    judgeModel: text("judge_model"),
    reviewedVerdict: text("reviewed_verdict"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("run_evaluations_run_id_criterion_id_unique").on(
      table.runId,
      table.criterionId,
    ),
    index("run_evaluations_criterion_id_idx").on(table.criterionId),
    check(
      "run_evaluations_status_check",
      sql`${table.status} in (${sqlInList(RUN_EVALUATION_STATUSES)})`,
    ),
    check(
      "run_evaluations_skip_reason_check",
      sql`${table.skipReason} in (${sqlInList(RUN_EVALUATION_SKIP_REASONS)})`,
    ),
    check(
      "run_evaluations_reviewed_verdict_check",
      sql`${table.reviewedVerdict} in (${sqlInList(REVIEWED_VERDICTS)})`,
    ),
  ],
);

export const agentSkills = pgTable(
  "agent_skills",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.skillId] }),
    index("agent_skills_skill_id_idx").on(table.skillId),
  ],
);

export const agentTools = pgTable(
  "agent_tools",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    toolId: uuid("tool_id")
      .notNull()
      .references(() => tools.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.toolId] }),
    index("agent_tools_tool_id_idx").on(table.toolId),
  ],
);

export const agentSubAgents = pgTable(
  "agent_sub_agents",
  {
    parentId: uuid("parent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    childId: uuid("child_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.parentId, table.childId] }),
    index("agent_sub_agents_child_id_idx").on(table.childId),
    check(
      "agent_sub_agents_parent_child_check",
      sql`${table.parentId} <> ${table.childId}`,
    ),
  ],
);

export const agentMcpTools = pgTable(
  "agent_mcp_tools",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    serverId: uuid("server_id")
      .notNull()
      .references(() => mcpServers.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    needsApproval: boolean("needs_approval").notNull().default(false),
  },
  (table) => [
    primaryKey({
      columns: [table.agentId, table.serverId, table.toolName],
    }),
    index("agent_mcp_tools_server_id_idx").on(table.serverId),
  ],
);

export const mcpToolMarks = pgTable(
  "mcp_tool_marks",
  {
    serverId: uuid("server_id")
      .notNull()
      .references(() => mcpServers.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    readOnly: boolean("read_only"),
    description: text("description"),
  },
  (table) => [
    primaryKey({ columns: [table.serverId, table.toolName] }),
    check(
      "mcp_tool_marks_value_check",
      sql`${table.readOnly} is not null or ${table.description} is not null`,
    ),
  ],
);

export const memoryStores = pgTable(
  "memory_stores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    scope: text("scope").notNull(),
    ownerAgentId: uuid("owner_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    memoryKey: text("memory_key"),
    purpose: text("purpose").notNull(),
    charLimit: integer("char_limit")
      .notNull()
      .default(DEFAULT_MEMORY_CHAR_LIMIT),
    requireApproval: boolean("require_approval").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("memory_stores_owner_agent_id_scope_unique").on(
      table.ownerAgentId,
      table.scope,
    ),
    check(
      "memory_stores_scope_check",
      sql`${table.scope} in (${sqlInList(MEMORY_SCOPES)})`,
    ),
    check(
      "memory_stores_memory_key_check",
      sql`(${table.scope} = 'custom') = (${table.memoryKey} is not null)`,
    ),
    check(
      "memory_stores_char_limit_check",
      sql`${table.charLimit} between 1 and ${sql.raw(String(MAX_MEMORY_CHAR_LIMIT))}`,
    ),
  ],
);

export const memoryPartitions = pgTable(
  "memory_partitions",
  {
    storeId: uuid("store_id")
      .notNull()
      .references(() => memoryStores.id, { onDelete: "cascade" }),
    partitionKey: text("partition_key").notNull(),
    revision: integer("revision").notNull().default(0),
    chars: integer("chars").notNull().default(0),
    nextEntryNumber: integer("next_entry_number").notNull().default(1),
    compactedAt: timestamp("compacted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.storeId, table.partitionKey] })],
);

export const memoryEntries = pgTable(
  "memory_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    partitionKey: text("partition_key").notNull(),
    shortId: text("short_id").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.partitionKey],
      foreignColumns: [memoryPartitions.storeId, memoryPartitions.partitionKey],
      name: "memory_entries_partition_fk",
    }).onDelete("cascade"),
    unique("memory_entries_store_id_partition_key_short_id_unique").on(
      table.storeId,
      table.partitionKey,
      table.shortId,
    ),
  ],
);

export const memoryEntryVersions = pgTable(
  "memory_entry_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => memoryEntries.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    op: text("op").notNull(),
    content: text("content"),
    runId: uuid("run_id").references(() => agentRuns.id, {
      onDelete: "set null",
    }),
    author: text("author").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("memory_entry_versions_entry_id_revision_idx").on(
      table.entryId,
      table.revision,
    ),
    index("memory_entry_versions_run_id_idx").on(table.runId),
    check(
      "memory_entry_versions_op_check",
      sql`${table.op} in (${sqlInList(MEMORY_ENTRY_OPS)})`,
    ),
    check(
      "memory_entry_versions_author_check",
      sql`${table.author} in (${sqlInList(MEMORY_AUTHORS)})`,
    ),
  ],
);

export const memoryProposals = pgTable(
  "memory_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    partitionKey: text("partition_key").notNull(),
    op: text("op").notNull(),
    entryId: uuid("entry_id").references(() => memoryEntries.id, {
      onDelete: "cascade",
    }),
    content: text("content"),
    baseRevision: integer("base_revision").notNull(),
    runId: uuid("run_id").references(() => agentRuns.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("pending"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.partitionKey],
      foreignColumns: [memoryPartitions.storeId, memoryPartitions.partitionKey],
      name: "memory_proposals_partition_fk",
    }).onDelete("cascade"),
    index("memory_proposals_run_id_idx").on(table.runId),
    check(
      "memory_proposals_op_check",
      sql`${table.op} in (${sqlInList(MEMORY_PROPOSAL_OPS)})`,
    ),
    check(
      "memory_proposals_status_check",
      sql`${table.status} in (${sqlInList(MEMORY_PROPOSAL_STATUSES)})`,
    ),
  ],
);

export const memoryCompactions = pgTable(
  "memory_compactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    partitionKey: text("partition_key").notNull(),
    fromRevision: integer("from_revision").notNull(),
    toRevision: integer("to_revision"),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    operations: jsonb("operations"),
    status: text("status").notNull(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.partitionKey],
      foreignColumns: [memoryPartitions.storeId, memoryPartitions.partitionKey],
      name: "memory_compactions_partition_fk",
    }).onDelete("cascade"),
    check(
      "memory_compactions_status_check",
      sql`${table.status} in (${sqlInList(MEMORY_COMPACTION_STATUSES)})`,
    ),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const knowledgeCollections = pgTable("knowledge_collections", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => knowledgeCollections.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    mediaType: text("media_type").notNull(),
    size: integer("size").notNull(),
    text: text("text"),
    pages: integer("pages"),
    chars: integer("chars"),
    status: text("status").notNull().default("pending"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    claimId: uuid("claim_id"),
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("knowledge_documents_collection_id_idx").on(table.collectionId),
    index("knowledge_documents_waiting_idx")
      .on(table.createdAt)
      .where(sql`${table.status} in ('pending','processing')`),
    check(
      "knowledge_documents_media_type_check",
      sql`${table.mediaType} in (${sqlInList(KNOWLEDGE_MEDIA_TYPES)})`,
    ),
    check(
      "knowledge_documents_status_check",
      sql`${table.status} in (${sqlInList(KNOWLEDGE_DOCUMENT_STATUSES)})`,
    ),
  ],
);

export const knowledgeFiles = pgTable("knowledge_files", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  bytes: bytea("bytes").notNull(),
});

export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    page: integer("page"),
    content: text("content").notNull(),
    embedding: real("embedding").array().notNull(),
    embeddingModel: text("embedding_model").notNull(),
  },
  (table) => [
    unique("knowledge_chunks_document_id_position_unique").on(
      table.documentId,
      table.position,
    ),
  ],
);

export const agentKnowledge = pgTable(
  "agent_knowledge",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => knowledgeCollections.id, { onDelete: "cascade" }),
    mode: text("mode").notNull().default("search"),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.collectionId] }),
    index("agent_knowledge_collection_id_idx").on(table.collectionId),
    check(
      "agent_knowledge_mode_check",
      sql`${table.mode} in (${sqlInList(KNOWLEDGE_MODES)})`,
    ),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    role: text("role").notNull().default("pending"),
    disabled: boolean("disabled").notNull().default(false),
    monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("users_role_check", sql`${table.role} in (${sqlInList(USER_ROLES)})`),
    check("users_monthly_limit_check", sql`${table.monthlyLimitUsd} >= 0`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("accounts_user_id_idx").on(table.userId),
    unique("accounts_provider_account_unique").on(
      table.providerId,
      table.accountId,
    ),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

export const userGroups = pgTable(
  "user_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "user_groups_monthly_limit_check",
      sql`${table.monthlyLimitUsd} >= 0`,
    ),
  ],
);

export const userGroupMembers = pgTable(
  "user_group_members",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => userGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.userId] }),
    index("user_group_members_user_id_idx").on(table.userId),
  ],
);

export const agentChatGroups = pgTable(
  "agent_chat_groups",
  {
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => userGroups.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.groupId] }),
    index("agent_chat_groups_group_id_idx").on(table.groupId),
  ],
);

export const chatFolders = pgTable(
  "chat_folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("chat_folders_user_id_idx").on(table.userId)],
);

export const chats = pgTable(
  "chats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agents.id, {
      onDelete: "set null",
    }),
    folderId: uuid("folder_id").references(() => chatFolders.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull().default("New chat"),
    pinned: boolean("pinned").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("chats_user_id_updated_at_idx").on(table.userId, table.updatedAt),
    index("chats_agent_id_idx").on(table.agentId),
    index("chats_folder_id_idx").on(table.folderId),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    role: text("role").notNull(),
    parts: jsonb("parts").$type<unknown[]>().notNull(),
    runId: uuid("run_id").references(() => agentRuns.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.id] }),
    index("chat_messages_chat_id_seq_idx").on(table.chatId, table.seq),
    index("chat_messages_run_id_idx").on(table.runId),
    check(
      "chat_messages_role_check",
      sql`${table.role} in ('user','assistant','system')`,
    ),
  ],
);

export const attachmentBlobs = pgTable(
  "attachment_blobs",
  {
    sha256: text("sha256").primaryKey(),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    bytes: bytea("bytes"),
    storageKey: text("storage_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("attachment_blobs_last_used_at_idx").on(table.lastUsedAt),
    check(
      "attachment_blobs_stored_check",
      sql`(${table.bytes} is null) <> (${table.storageKey} is null)`,
    ),
  ],
);

export const runAttachments = pgTable(
  "run_attachments",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => runTranscripts.runId, { onDelete: "cascade" }),
    sha256: text("sha256")
      .notNull()
      .references(() => attachmentBlobs.sha256, { onDelete: "restrict" }),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.sha256] }),
    index("run_attachments_sha256_idx").on(table.sha256),
  ],
);

export const testCaseAttachments = pgTable(
  "test_case_attachments",
  {
    testCaseId: uuid("test_case_id")
      .notNull()
      .references(() => testCases.id, { onDelete: "cascade" }),
    sha256: text("sha256")
      .notNull()
      .references(() => attachmentBlobs.sha256, { onDelete: "restrict" }),
  },
  (table) => [
    primaryKey({ columns: [table.testCaseId, table.sha256] }),
    index("test_case_attachments_sha256_idx").on(table.sha256),
  ],
);

export const chatAttachments = pgTable(
  "chat_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    sha256: text("sha256")
      .notNull()
      .references(() => attachmentBlobs.sha256, { onDelete: "restrict" }),
    filename: text("filename").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("chat_attachments_chat_id_idx").on(table.chatId),
    index("chat_attachments_sha256_idx").on(table.sha256),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    tokenHash: text("token_hash").notNull().unique(),
    tokenPrefix: text("token_prefix").notNull(),
    allAgents: boolean("all_agents").notNull().default(false),
    monthlyLimitUsd: doublePrecision("monthly_limit_usd"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("api_keys_owner_user_id_idx").on(table.ownerUserId),
    check(
      "api_keys_kind_check",
      sql`${table.kind} in (${sqlInList(API_KEY_KINDS)})`,
    ),
    check(
      "api_keys_owner_check",
      sql`(${table.kind} = 'personal') = (${table.ownerUserId} is not null)`,
    ),
    check(
      "api_keys_service_scope_check",
      sql`${table.kind} = 'personal' or not ${table.allAgents}`,
    ),
    check(
      "api_keys_monthly_limit_check",
      sql`${table.monthlyLimitUsd} is null or (${table.kind} = 'service' and ${table.monthlyLimitUsd} >= 0)`,
    ),
  ],
);

export const monthlySpending = pgTable(
  "monthly_spending",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    month: date("month").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, {
      onDelete: "cascade",
    }),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    unpricedRuns: integer("unpriced_runs").notNull().default(0),
  },
  (table) => [
    unique("monthly_spending_user_id_month_unique").on(
      table.userId,
      table.month,
    ),
    unique("monthly_spending_api_key_id_month_unique").on(
      table.apiKeyId,
      table.month,
    ),
    check(
      "monthly_spending_payer_check",
      sql`(${table.userId} is null) <> (${table.apiKeyId} is null)`,
    ),
  ],
);

export const apiKeyAgents = pgTable(
  "api_key_agents",
  {
    apiKeyId: uuid("api_key_id")
      .notNull()
      .references(() => apiKeys.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.apiKeyId, table.agentId] }),
    index("api_key_agents_agent_id_idx").on(table.agentId),
  ],
);

export const agentsRelations = relations(agents, ({ many, one }) => ({
  agentSkills: many(agentSkills),
  agentTools: many(agentTools),
  agentMcpTools: many(agentMcpTools),
  subAgents: many(agentSubAgents, { relationName: "parent" }),
  parentAgents: many(agentSubAgents, { relationName: "child" }),
  agentRuns: many(agentRuns),
  versions: many(agentVersions),
  draft: one(agentDrafts),
  criteria: many(agentCriteria),
  schedules: many(schedules),
  memoryStores: many(memoryStores),
  knowledge: many(agentKnowledge),
}));

export const agentDraftsRelations = relations(agentDrafts, ({ one }) => ({
  agent: one(agents, {
    fields: [agentDrafts.agentId],
    references: [agents.id],
  }),
  author: one(users, {
    fields: [agentDrafts.updatedBy],
    references: [users.id],
  }),
}));

export const agentVersionsRelations = relations(
  agentVersions,
  ({ one, many }) => ({
    agent: one(agents, {
      fields: [agentVersions.agentId],
      references: [agents.id],
    }),
    runs: many(agentRuns),
  }),
);

export const skillsRelations = relations(skills, ({ many }) => ({
  agentSkills: many(agentSkills),
}));

export const toolsRelations = relations(tools, ({ many }) => ({
  agentTools: many(agentTools),
}));

export const mcpServersRelations = relations(mcpServers, ({ many }) => ({
  agentMcpTools: many(agentMcpTools),
}));

export const agentRunsRelations = relations(agentRuns, ({ one, many }) => ({
  agent: one(agents, { fields: [agentRuns.agentId], references: [agents.id] }),
  version: one(agentVersions, {
    fields: [agentRuns.agentVersionId],
    references: [agentVersions.id],
  }),
  schedule: one(schedules, {
    fields: [agentRuns.scheduleId],
    references: [schedules.id],
  }),
  transcript: one(runTranscripts, {
    fields: [agentRuns.id],
    references: [runTranscripts.runId],
  }),
  calls: many(agentRunCalls),
  fixDrafts: many(fixDrafts),
  evaluations: many(runEvaluations),
}));

export const schedulesRelations = relations(schedules, ({ one, many }) => ({
  agent: one(agents, { fields: [schedules.agentId], references: [agents.id] }),
  occurrences: many(scheduleOccurrences),
  runs: many(agentRuns),
}));

export const scheduleOccurrencesRelations = relations(
  scheduleOccurrences,
  ({ one }) => ({
    schedule: one(schedules, {
      fields: [scheduleOccurrences.scheduleId],
      references: [schedules.id],
    }),
    run: one(agentRuns, {
      fields: [scheduleOccurrences.runId],
      references: [agentRuns.id],
    }),
  }),
);

export const runTranscriptsRelations = relations(runTranscripts, ({ one }) => ({
  run: one(agentRuns, {
    fields: [runTranscripts.runId],
    references: [agentRuns.id],
  }),
}));

export const agentRunCallsRelations = relations(agentRunCalls, ({ one }) => ({
  run: one(agentRuns, {
    fields: [agentRunCalls.runId],
    references: [agentRuns.id],
  }),
}));

export const fixDraftsRelations = relations(fixDrafts, ({ one, many }) => ({
  run: one(agentRuns, {
    fields: [fixDrafts.runId],
    references: [agentRuns.id],
  }),
  criteria: many(agentCriteria),
}));

export const agentCriteriaRelations = relations(
  agentCriteria,
  ({ one, many }) => ({
    agent: one(agents, {
      fields: [agentCriteria.agentId],
      references: [agents.id],
    }),
    sourceFixDraft: one(fixDrafts, {
      fields: [agentCriteria.sourceFixDraftId],
      references: [fixDrafts.id],
    }),
    evaluations: many(runEvaluations),
  }),
);

export const runEvaluationsRelations = relations(runEvaluations, ({ one }) => ({
  run: one(agentRuns, {
    fields: [runEvaluations.runId],
    references: [agentRuns.id],
  }),
  criterion: one(agentCriteria, {
    fields: [runEvaluations.criterionId],
    references: [agentCriteria.id],
  }),
}));

export const agentSkillsRelations = relations(agentSkills, ({ one }) => ({
  agent: one(agents, {
    fields: [agentSkills.agentId],
    references: [agents.id],
  }),
  skill: one(skills, {
    fields: [agentSkills.skillId],
    references: [skills.id],
  }),
}));

export const agentToolsRelations = relations(agentTools, ({ one }) => ({
  agent: one(agents, { fields: [agentTools.agentId], references: [agents.id] }),
  tool: one(tools, { fields: [agentTools.toolId], references: [tools.id] }),
}));

export const agentSubAgentsRelations = relations(agentSubAgents, ({ one }) => ({
  parent: one(agents, {
    fields: [agentSubAgents.parentId],
    references: [agents.id],
    relationName: "parent",
  }),
  child: one(agents, {
    fields: [agentSubAgents.childId],
    references: [agents.id],
    relationName: "child",
  }),
}));

export const agentMcpToolsRelations = relations(agentMcpTools, ({ one }) => ({
  agent: one(agents, {
    fields: [agentMcpTools.agentId],
    references: [agents.id],
  }),
  server: one(mcpServers, {
    fields: [agentMcpTools.serverId],
    references: [mcpServers.id],
  }),
}));

export const memoryStoresRelations = relations(memoryStores, ({ one }) => ({
  owner: one(agents, {
    fields: [memoryStores.ownerAgentId],
    references: [agents.id],
  }),
}));

export const knowledgeCollectionsRelations = relations(
  knowledgeCollections,
  ({ many }) => ({
    documents: many(knowledgeDocuments),
    agents: many(agentKnowledge),
  }),
);

export const knowledgeDocumentsRelations = relations(
  knowledgeDocuments,
  ({ one, many }) => ({
    collection: one(knowledgeCollections, {
      fields: [knowledgeDocuments.collectionId],
      references: [knowledgeCollections.id],
    }),
    file: one(knowledgeFiles),
    chunks: many(knowledgeChunks),
  }),
);

export const knowledgeChunksRelations = relations(
  knowledgeChunks,
  ({ one }) => ({
    document: one(knowledgeDocuments, {
      fields: [knowledgeChunks.documentId],
      references: [knowledgeDocuments.id],
    }),
  }),
);

export const agentKnowledgeRelations = relations(agentKnowledge, ({ one }) => ({
  agent: one(agents, {
    fields: [agentKnowledge.agentId],
    references: [agents.id],
  }),
  collection: one(knowledgeCollections, {
    fields: [agentKnowledge.collectionId],
    references: [knowledgeCollections.id],
  }),
}));

export const knowledgeFilesRelations = relations(knowledgeFiles, ({ one }) => ({
  document: one(knowledgeDocuments, {
    fields: [knowledgeFiles.documentId],
    references: [knowledgeDocuments.id],
  }),
}));
