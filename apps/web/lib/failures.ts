import {
  agentCriteria,
  agentFailures,
  agentRuns,
  agents,
  db,
  fixDrafts,
  runEvaluations,
  runFeedback,
  testCases,
} from "@agentlathe/db";
import { planFailureGroups } from "@agentlathe/runner";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { isUuid } from "@/lib/api-helpers";
import { notDraftRun } from "@/lib/queries-metrics";

const VERDICT_DAYS = 30;
const LISTED_FAILURES = 100;
const LISTED_SIGNALS = 10;
const BATCH = 100;
const KNOWN_FAILURES = 100;
const GROUPING_TIMEOUT_MS = 2 * 60 * 1000;

export type FailureSignal = {
  runId: string;
  runAt: string;
  kind: "verdict" | "note" | "feedback";
  text: string | null;
};

export type AgentFailure = {
  id: string;
  name: string;
  runs: number;
  verdicts: number;
  notes: number;
  feedback: number;
  cases: number;
  cameBack: boolean;
  latest: FailureSignal[];
};

export type AgentFailures = {
  failures: AgentFailure[];
  ungrouped: number;
  withoutComment: number;
};

const openDown = and(
  eq(runFeedback.rating, "down"),
  isNull(runFeedback.reviewedAt),
);
const hasComment = sql`trim(coalesce(${runFeedback.comment}, '')) <> ''`;

export const signalsOf = (agentId: string) => sql`
  select ${runEvaluations.criterionId} as failure_id, ${agentRuns.id} as run_id,
    ${agentRuns.createdAt} as run_at, 'verdict' as kind, null::text as text
  from ${runEvaluations}
  join ${agentRuns} on ${agentRuns.id} = ${runEvaluations.runId}
  join ${agentCriteria} on ${agentCriteria.id} = ${runEvaluations.criterionId}
  left join ${agentFailures} on ${agentFailures.criterionId} = ${agentCriteria.id}
  where ${and(
    eq(agentCriteria.agentId, agentId),
    eq(agentCriteria.isActive, true),
    eq(runEvaluations.questionSnapshot, agentCriteria.question),
    sql`coalesce(${runEvaluations.reviewedVerdict}, ${runEvaluations.status}) = 'fail'`,
    notDraftRun,
    sql`${agentRuns.createdAt} >= now() - make_interval(days => ${VERDICT_DAYS})`,
    or(
      isNull(agentFailures.fixedAt),
      gt(agentRuns.createdAt, agentFailures.fixedAt),
    ),
  )}
  union all
  select coalesce(${agentFailures.criterionId}, ${agentFailures.id}), ${agentRuns.id},
    ${agentRuns.createdAt}, 'note', ${fixDrafts.rationale}
  from ${fixDrafts}
  join ${agentRuns} on ${agentRuns.id} = ${fixDrafts.runId}
  join ${agentFailures} on ${agentFailures.id} = ${fixDrafts.failureId}
  where ${and(eq(agentRuns.agentId, agentId), eq(fixDrafts.status, "open"))}
  union all
  select coalesce(${agentFailures.criterionId}, ${agentFailures.id}), ${agentRuns.id},
    ${agentRuns.createdAt}, 'feedback', ${runFeedback.comment}
  from ${runFeedback}
  join ${agentRuns} on ${agentRuns.id} = ${runFeedback.runId}
  join ${agentFailures} on ${agentFailures.id} = ${runFeedback.failureId}
  where ${and(eq(agentRuns.agentId, agentId), openDown)}
`;

export async function getAgentFailures(
  agentId: string,
): Promise<AgentFailures> {
  if (!isUuid(agentId))
    return { failures: [], ungrouped: 0, withoutComment: 0 };
  const [{ rows }, [notes], [feedback]] = await Promise.all([
    db.execute<AgentFailure>(sql`
      with signals as (${signalsOf(agentId)}),
      ranked as (
        select *, row_number() over (
          partition by failure_id order by run_at desc, run_id, kind
        ) as position
        from signals
      )
      select failure_id as id,
        coalesce(
          (select question from ${agentCriteria} where id = failure_id),
          (select name from ${agentFailures} where id = failure_id)
        ) as name,
        count(distinct run_id)::int as runs,
        (count(*) filter (where kind = 'verdict'))::int as verdicts,
        (count(*) filter (where kind = 'note'))::int as notes,
        (count(*) filter (where kind = 'feedback'))::int as feedback,
        (
          select count(*)::int from ${testCases}
          where ${and(
            eq(testCases.agentId, agentId),
            sql`${testCases.failureId} = ranked.failure_id`,
          )}
        ) as cases,
        exists (
          select 1 from ${agentFailures}
          where ${isNotNull(agentFailures.fixedAt)}
            and coalesce(${agentFailures.criterionId}, ${agentFailures.id}) = ranked.failure_id
        ) as "cameBack",
        json_agg(
          json_build_object('runId', run_id, 'runAt', run_at, 'kind', kind, 'text', text)
          order by position
        ) filter (where position <= ${LISTED_SIGNALS}) as latest
      from ranked
      group by failure_id
      order by runs desc, max(run_at) desc
      limit ${LISTED_FAILURES}
    `),
    db
      .select({ ungrouped: sql<number>`count(*)::int` })
      .from(fixDrafts)
      .innerJoin(agentRuns, eq(agentRuns.id, fixDrafts.runId))
      .where(
        and(
          eq(agentRuns.agentId, agentId),
          eq(fixDrafts.status, "open"),
          isNull(fixDrafts.failureId),
        ),
      ),
    db
      .select({
        ungrouped: sql<number>`(count(*) filter (where ${hasComment} and ${runFeedback.failureId} is null))::int`,
        withoutComment: sql<number>`(count(*) filter (where not ${hasComment}))::int`,
      })
      .from(runFeedback)
      .innerJoin(agentRuns, eq(agentRuns.id, runFeedback.runId))
      .where(and(eq(agentRuns.agentId, agentId), openDown)),
  ]);
  return {
    failures: rows,
    ungrouped: notes.ungrouped + feedback.ungrouped,
    withoutComment: feedback.withoutComment,
  };
}

export async function markFailureFixed(
  agentId: string,
  failureId: string,
  userId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.id, agentId))
      .for("update");
    const [criterion] = await tx
      .select({ id: agentCriteria.id })
      .from(agentCriteria)
      .where(
        and(
          eq(agentCriteria.id, failureId),
          eq(agentCriteria.agentId, agentId),
        ),
      );
    const fixed = { fixedAt: sql`now()` };
    const [failure] = criterion
      ? await tx
          .insert(agentFailures)
          .values({ agentId, criterionId: criterion.id, ...fixed })
          .onConflictDoUpdate({
            target: agentFailures.criterionId,
            set: fixed,
          })
          .returning({ id: agentFailures.id })
      : await tx
          .update(agentFailures)
          .set(fixed)
          .where(
            and(
              eq(agentFailures.id, failureId),
              eq(agentFailures.agentId, agentId),
              isNotNull(agentFailures.name),
            ),
          )
          .returning({ id: agentFailures.id });
    if (!failure) return false;
    await tx
      .update(fixDrafts)
      .set({ status: "applied" })
      .where(
        and(eq(fixDrafts.failureId, failure.id), eq(fixDrafts.status, "open")),
      );
    await tx
      .update(runFeedback)
      .set({ reviewedAt: sql`now()`, reviewedByUserId: userId })
      .where(and(eq(runFeedback.failureId, failure.id), openDown));
    return true;
  });
}

function ungroupedNotes(agentId: string, executor: Pick<typeof db, "select">) {
  return executor
    .select({
      id: fixDrafts.id,
      text: fixDrafts.rationale,
      createdAt: fixDrafts.createdAt,
    })
    .from(fixDrafts)
    .innerJoin(agentRuns, eq(agentRuns.id, fixDrafts.runId))
    .where(
      and(
        eq(agentRuns.agentId, agentId),
        eq(fixDrafts.status, "open"),
        isNull(fixDrafts.failureId),
      ),
    )
    .orderBy(desc(fixDrafts.createdAt))
    .limit(BATCH);
}

function ungroupedComments(
  agentId: string,
  executor: Pick<typeof db, "select">,
) {
  return executor
    .select({
      id: runFeedback.runId,
      text: sql<string>`${runFeedback.comment}`,
      createdAt: runFeedback.createdAt,
    })
    .from(runFeedback)
    .innerJoin(agentRuns, eq(agentRuns.id, runFeedback.runId))
    .where(
      and(
        eq(agentRuns.agentId, agentId),
        openDown,
        hasComment,
        isNull(runFeedback.failureId),
      ),
    )
    .orderBy(desc(runFeedback.createdAt))
    .limit(BATCH);
}

export async function groupAgentFailures(
  agentId: string,
  model: string,
  abortSignal: AbortSignal,
): Promise<{ grouped: number }> {
  const [notes, comments, criteria, named] = await Promise.all([
    ungroupedNotes(agentId, db),
    ungroupedComments(agentId, db),
    db
      .select({ id: agentCriteria.id, text: agentCriteria.question })
      .from(agentCriteria)
      .where(
        and(
          eq(agentCriteria.agentId, agentId),
          eq(agentCriteria.isActive, true),
        ),
      )
      .orderBy(asc(agentCriteria.createdAt)),
    db
      .select({
        id: agentFailures.id,
        text: sql<string>`${agentFailures.name}`,
      })
      .from(agentFailures)
      .where(
        and(eq(agentFailures.agentId, agentId), isNotNull(agentFailures.name)),
      )
      .orderBy(desc(agentFailures.createdAt))
      .limit(KNOWN_FAILURES),
  ]);
  const items = [
    ...notes.map((note) => ({ ...note, kind: "note" as const })),
    ...comments.map((comment) => ({ ...comment, kind: "feedback" as const })),
  ]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, BATCH);
  if (items.length === 0) return { grouped: 0 };

  const known = [
    ...criteria.map((row) => ({ ...row, kind: "criterion" as const })),
    ...named.map((row) => ({ ...row, kind: "named" as const })),
  ];
  const plan = await planFailureGroups({
    model,
    known: known.map((row) => row.text),
    items: items.map((item) => item.text),
    abortSignal: AbortSignal.any([
      abortSignal,
      AbortSignal.timeout(GROUPING_TIMEOUT_MS),
    ]),
  });

  return db.transaction(async (tx) => {
    await tx
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.id, agentId))
      .for("update");
    const stillOpen = new Set(
      [
        ...(await ungroupedNotes(agentId, tx)),
        ...(await ungroupedComments(agentId, tx)),
      ].map((row) => `${row.id} ${row.text}`),
    );
    const linked = await tx
      .select({ id: agentFailures.id, criterionId: agentFailures.criterionId })
      .from(agentFailures)
      .where(eq(agentFailures.agentId, agentId));
    const failureOfCriterion = new Map(
      linked.map((row) => [row.criterionId, row.id]),
    );

    const created: (typeof agentFailures.$inferInsert)[] = [];
    const assigned: { kind: string; id: string; failure_id: string }[] = [];
    for (const group of plan) {
      const members = group.items
        .map((index) => items[index])
        .filter((item) => stillOpen.has(`${item.id} ${item.text}`));
      if (members.length === 0) continue;
      const target = group.known === null ? null : known[group.known];
      let failureId =
        target?.kind === "named"
          ? linked.find((row) => row.id === target.id)?.id
          : failureOfCriterion.get(target?.id ?? "");
      if (!failureId) {
        failureId = crypto.randomUUID();
        created.push({
          id: failureId,
          agentId,
          ...(target?.kind === "criterion"
            ? { criterionId: target.id }
            : { name: target?.text ?? group.name }),
        });
      }
      for (const { kind, id } of members)
        assigned.push({ kind, id, failure_id: failureId });
    }
    if (assigned.length === 0) return { grouped: 0 };

    if (created.length > 0) await tx.insert(agentFailures).values(created);
    const assignments = sql`jsonb_to_recordset(${JSON.stringify(assigned)}::jsonb) as assigned(kind text, id uuid, failure_id uuid)`;
    await tx.execute(sql`
      update ${fixDrafts} set failure_id = assigned.failure_id from ${assignments}
      where assigned.kind = 'note' and ${fixDrafts.id} = assigned.id
    `);
    await tx.execute(sql`
      update ${runFeedback} set failure_id = assigned.failure_id from ${assignments}
      where assigned.kind = 'feedback' and ${runFeedback.runId} = assigned.id
    `);
    await tx
      .delete(agentFailures)
      .where(
        and(
          eq(agentFailures.agentId, agentId),
          isNotNull(agentFailures.name),
          sql`not exists (select 1 from ${fixDrafts} where ${fixDrafts.failureId} = ${agentFailures.id})`,
          sql`not exists (select 1 from ${runFeedback} where ${runFeedback.failureId} = ${agentFailures.id})`,
        ),
      );
    return { grouped: assigned.length };
  });
}
