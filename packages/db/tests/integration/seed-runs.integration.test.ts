import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq, getTableColumns, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUN_EVALUATION_STATUSES } from "../../src/constants";
import * as schema from "../../src/schema";
import {
  AGENT_RUN_CALL_KINDS,
  AGENT_RUN_SOURCES,
  AGENT_RUN_STATUSES,
} from "../../src/schema";

const migrationsFolder = fileURLToPath(
  new URL("../../drizzle", import.meta.url),
);
const DAY_MS = 24 * 60 * 60 * 1000;
const SEED_RUN_DAYS = 5;

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;

describe("seedRuns (requires Docker)", () => {
  beforeAll(async () => {
    process.env.SEED_RUN_DAYS = String(SEED_RUN_DAYS);
    process.env.SEED_RUNS_PER_DAY = "20";

    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();

    pool = new Pool({ connectionString: container.getConnectionUri() });
    db = drizzle(pool, { schema });

    await migrate(drizzle(pool), { migrationsFolder });
  }, 60000);

  afterAll(async () => {
    const { closePool } = await import("../../src/client");
    await closePool();
    await pool.end();
    await container.stop();
  });

  it("inserts runs and calls for the demo agents, honoring FKs and the legal enums", async () => {
    const { seedDemo } = await import("../../src/seed-demo");
    await seedDemo();

    const activeAgents = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.isActive, true));
    expect(activeAgents.length).toBeGreaterThan(0);
    const activeAgentIds = new Set(activeAgents.map((row) => row.id));

    const { seedRuns } = await import("../../src/seed-runs");
    await seedRuns();

    const runs = await db.select().from(schema.agentRuns);
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(activeAgentIds.has(run.agentId)).toBe(true);
      expect(AGENT_RUN_SOURCES).toContain(run.source);
      expect(AGENT_RUN_STATUSES).toContain(run.status);
      expect(run.error === null).toBe(run.status === "ok");
      if (run.source === "dashboard") expect(run.subjectId).toBeNull();
      expect(run.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
      expect(run.createdAt.getTime()).toBeGreaterThanOrEqual(
        Date.now() - (SEED_RUN_DAYS + 1) * DAY_MS,
      );
    }

    const runIds = new Set(runs.map((run) => run.id));
    const calls = await db
      .select()
      .from(schema.agentRunCalls)
      .where(inArray(schema.agentRunCalls.runId, [...runIds]));
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(runIds.has(call.runId)).toBe(true);
      expect(AGENT_RUN_CALL_KINDS).toContain(call.kind);
    }
  });

  it("gives Ticket classifier one draft, a history that ends on what is published, and runs with real-looking calls", async () => {
    const { seedDemo } = await import("../../src/seed-demo");
    await seedDemo();

    const agent = await db.query.agents.findFirst({
      where: eq(schema.agents.name, "Ticket classifier"),
      with: { agentTools: true, agentSkills: true },
    });
    if (!agent) throw new Error("Ticket classifier was not seeded");
    const published = {
      model: agent.model,
      systemPrompt: agent.systemPrompt,
      maxSteps: agent.maxSteps,
      skillIds: agent.agentSkills.map((link) => link.skillId),
      toolIds: agent.agentTools.map((link) => link.toolId),
      subAgentIds: [],
      mcpTools: [],
      knowledge: [],
    };
    const history = await db
      .select()
      .from(schema.agentPublications)
      .orderBy(schema.agentPublications.createdAt);
    expect(history).toHaveLength(3);
    expect(history.every((row) => row.agentId === agent.id)).toBe(true);
    expect(history.at(-1)?.build).toEqual(published);
    const drafts = await db.select().from(schema.agentDrafts);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ agentId: agent.id, base: published });
    expect(drafts[0].config).toEqual({
      ...published,
      systemPrompt: expect.stringContaining("priority is always high"),
    });

    const outputs = await db
      .select({ output: schema.runTranscripts.output })
      .from(schema.runTranscripts)
      .innerJoin(
        schema.agentRuns,
        eq(schema.agentRuns.id, schema.runTranscripts.runId),
      )
      .where(eq(schema.agentRuns.agentId, agent.id));
    for (const { output } of outputs)
      expect(JSON.stringify(output)).toMatch(
        /"service":"(checkout-api|login-service)"/,
      );
  });

  it("gives Ticket classifier test cases once, with a result for its draft", async () => {
    const { seedRuns } = await import("../../src/seed-runs");
    const casesOfClassifier = () =>
      db
        .select(getTableColumns(schema.testCases))
        .from(schema.testCases)
        .innerJoin(
          schema.agents,
          eq(schema.agents.id, schema.testCases.agentId),
        )
        .where(eq(schema.agents.name, "Ticket classifier"));
    const before = await casesOfClassifier();
    await seedRuns();
    const cases = await casesOfClassifier();
    expect(before).toHaveLength(6);
    expect(cases.map((row) => row.id).sort()).toEqual(
      before.map((row) => row.id).sort(),
    );
    const written = cases.filter((row) => row.kind === "written");
    expect(written).toHaveLength(2);
    for (const row of written)
      expect(row).toMatchObject({
        sourceRunId: null,
        failureId: null,
        output: null,
        question: expect.any(String),
      });

    const [tool] = await db
      .select({ id: schema.tools.id })
      .from(schema.tools)
      .where(eq(schema.tools.name, "Check service status"));
    const saved = cases.flatMap((row) => row.savedCalls as unknown[]);
    expect(saved.length).toBeGreaterThan(0);
    for (const call of saved)
      expect(call).toMatchObject({ origin: { toolId: tool.id } });

    const [run] = await db.select().from(schema.testRuns);
    const results = await db.select().from(schema.testResults);
    const verdictsOf = (versionId: string | null) =>
      [...cases]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(
          (row) =>
            results.find(
              (result) =>
                result.testCaseId === row.id &&
                result.agentVersionId === versionId,
            )?.status,
        );
    expect(verdictsOf(run.publishedVersionId)).toEqual([
      "fail",
      "fail",
      "pass",
      "pass",
      "pass",
      "pass",
    ]);
    expect(verdictsOf(run.draftVersionId)).toEqual([
      "pass",
      "pass",
      "fail",
      "pass",
      "pass",
      "pass",
    ]);
    for (const result of results) expect(result.costUsd).toBeGreaterThan(0);
    const [draft] = await db.select().from(schema.agentDrafts);
    expect(draft.updatedAt.getTime()).toBeLessThanOrEqual(
      run.startedAt.getTime(),
    );

    for (const failure of await db.select().from(schema.agentFailures)) {
      const notes = await db
        .select({ agentId: schema.agentRuns.agentId })
        .from(schema.fixDrafts)
        .innerJoin(
          schema.agentRuns,
          eq(schema.agentRuns.id, schema.fixDrafts.runId),
        )
        .where(eq(schema.fixDrafts.failureId, failure.id));
      expect(notes.length).toBeGreaterThan(1);
      expect(notes.every((note) => note.agentId === failure.agentId)).toBe(
        true,
      );
    }
  });

  it("gives an agent with no runs written cases, and corrects an MCP description, once", async () => {
    const { seedDemo } = await import("../../src/seed-demo");
    await seedDemo();
    await seedDemo();

    const analyst = await db.query.agents.findFirst({
      where: eq(schema.agents.name, "Repository analyst"),
    });
    if (!analyst) throw new Error("Repository analyst was not seeded");
    const written = await db
      .select()
      .from(schema.testCases)
      .where(eq(schema.testCases.agentId, analyst.id));
    expect(written.map((row) => row.kind)).toEqual([
      "written",
      "written",
      "written",
    ]);
    const runs = await db
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.agentId, analyst.id));
    expect(runs).toEqual([]);
    const results = await db
      .select()
      .from(schema.testResults)
      .where(
        inArray(
          schema.testResults.testCaseId,
          written.map((row) => row.id),
        ),
      );
    expect(results).toEqual([]);

    const marks = await db.select().from(schema.mcpToolMarks);
    expect(marks).toEqual([
      expect.objectContaining({
        toolName: "ask_response-writer",
        readOnly: null,
        description: expect.stringContaining("reply the customer will read"),
      }),
    ]);
  });

  it("gives the demo agents a scripted skill, and their runs transcripts, verdicts and open notes", async () => {
    const { seedDemo } = await import("../../src/seed-demo");
    await seedDemo();
    const [scripted] = await db
      .select({ script: schema.skills.script, agent: schema.agents.name })
      .from(schema.skills)
      .innerJoin(
        schema.agentSkills,
        eq(schema.agentSkills.skillId, schema.skills.id),
      )
      .innerJoin(
        schema.agents,
        eq(schema.agents.id, schema.agentSkills.agentId),
      )
      .where(eq(schema.skills.name, "Refund window"));
    expect(scripted).toMatchObject({ agent: "Support coordinator" });
    expect(scripted.script).toContain("insideWindow");

    await db.delete(schema.agentRuns);
    await db.delete(schema.testCases);
    const { seedRuns } = await import("../../src/seed-runs");
    await seedRuns();

    const runs = await db.select().from(schema.agentRuns);
    const failedRuns = new Set(
      runs.filter((run) => run.status === "error").map((run) => run.id),
    );
    const transcripts = await db.select().from(schema.runTranscripts);
    expect(transcripts).toHaveLength(runs.length - failedRuns.size);
    const delegated = transcripts.filter((row) => row.subAgents !== null);
    expect(JSON.stringify(delegated)).toContain("execution-denied");
    for (const { output, subAgents } of transcripts)
      for (const { toolCallId } of subAgents ?? [])
        expect(JSON.stringify(output)).toContain(`"${toolCallId}"`);

    const criteria = await db.select().from(schema.agentCriteria);
    const judged = new Set(criteria.map((criterion) => criterion.agentId));
    const verdicts = await db.select().from(schema.runEvaluations);
    expect(verdicts).toHaveLength(
      runs
        .filter((run) => run.status === "ok")
        .reduce(
          (total, run) =>
            total +
            criteria.filter((criterion) => criterion.agentId === run.agentId)
              .length,
          0,
        ),
    );
    for (const verdict of verdicts) {
      expect(RUN_EVALUATION_STATUSES).toContain(verdict.status);
      expect(verdict.questionSnapshot).toBe(
        criteria.find((criterion) => criterion.id === verdict.criterionId)
          ?.question,
      );
    }

    const notes = await db.select().from(schema.fixDrafts);
    const transcriptOf = new Map(transcripts.map((row) => [row.runId, row]));
    for (const note of notes) {
      const run = runs.find((candidate) => candidate.id === note.runId);
      expect(judged.has(run?.agentId ?? "")).toBe(true);
      expect(note.status).toBe("open");
      const output = transcriptOf.get(note.runId)?.output as unknown[];
      expect(note.messageId).toBe(`out-${output.length - 1}`);
      expect(
        verdicts.some(
          (verdict) =>
            verdict.runId === note.runId && verdict.status === "fail",
        ),
      ).toBe(true);
    }
  });
});
