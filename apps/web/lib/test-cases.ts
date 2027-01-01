import {
  agentCriteria,
  agentFailures,
  agentRuns,
  agents,
  attachmentBlobs,
  chatAttachments,
  db,
  fixDrafts,
  readPartitionAt,
  runAttachments,
  runEvaluations,
  runFeedback,
  runTranscripts,
  testCaseAttachments,
  testCases,
} from "@agentlathe/db";
import { draftTestQuestion, type TestQuestion } from "@agentlathe/runner";
import type { UIMessage } from "@agentlathe/runner/chat-ui";
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  MESSAGE_CHARS,
  type WrittenCase,
} from "@/app/api/agents/[id]/test-cases/schema";
import { attachmentIdFrom, blobUrl } from "@/lib/attachment-policy";
import { evaluationInput } from "@/lib/evaluation-input";
import { type AgentFailure, signalsOf } from "@/lib/failures";
import { notDraftRun } from "@/lib/queries-metrics";
import { recordedTurn } from "@/lib/run-replay";

const CANDIDATES = 20;
const SUGGESTED = 3;
const QUESTION_TIMEOUT_MS = 60 * 1000;

export type TestCaseSuggestion = {
  runId: string;
  createdAt: string;
  message: string;
  answer: string;
  said: string[];
};

export type TestCaseSuggestions = {
  suggestions: TestCaseSuggestion[];
  question: TestQuestion | null;
};

const casesOf = (failureId: string | null) =>
  failureId === null
    ? and(eq(testCases.kind, "good"), isNull(testCases.failureId))
    : eq(testCases.failureId, failureId);

const usableRun = (agentId: string, failureId: string | null) =>
  and(
    eq(agentRuns.agentId, agentId),
    eq(agentRuns.status, "ok"),
    isNull(agentRuns.replayOfRunId),
    notExists(
      db
        .select({ one: sql`1` })
        .from(testCases)
        .where(
          and(eq(testCases.sourceRunId, agentRuns.id), casesOf(failureId)),
        ),
    ),
  );

export function textOf(messages: (UIMessage | undefined)[]): string {
  const parts = messages.flatMap((message) => message?.parts ?? []);
  const text = parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
  if (text) return text;
  return parts
    .flatMap((part) =>
      part.type === "file" ? [`[${part.filename ?? "file"}]`] : [],
    )
    .join(" ");
}

function readTurn(input: unknown, output: unknown) {
  if ("awaitingApproval" in evaluationInput(input, output)) return null;
  const turn = recordedTurn(input, output);
  const message = textOf([turn?.conversation.at(-1)]).slice(0, MESSAGE_CHARS);
  const answer = textOf(turn?.answer ?? []);
  return message && answer ? { message, answer } : null;
}

const existingCases = (agentId: string, failureId: string | null) =>
  db
    .select({
      message: testCases.message,
      question: testCases.question,
      passDescription: testCases.passDescription,
      failDescription: testCases.failDescription,
    })
    .from(testCases)
    .where(and(eq(testCases.agentId, agentId), casesOf(failureId)))
    .orderBy(desc(testCases.createdAt));

const sameMessage = (message: string) =>
  message.trim().toLowerCase().replace(/\s+/g, " ");

type RepeatedMessage = { index: number; firstIndex: number | null };

export async function repeatedMessages(
  agentId: string,
  messages: string[],
): Promise<RepeatedMessage[]> {
  const stored = await db
    .select({ message: testCases.message })
    .from(testCases)
    .where(eq(testCases.agentId, agentId));
  const used = new Set(stored.map(({ message }) => sameMessage(message)));
  const keys = messages.map(sameMessage);
  return keys.flatMap<RepeatedMessage>((key, index) => {
    if (used.has(key)) return [{ index, firstIndex: null }];
    const firstIndex = keys.indexOf(key);
    return firstIndex < index ? [{ index, firstIndex }] : [];
  });
}

const transcriptsOf = (runIds: string[]) =>
  db
    .select({
      runId: agentRuns.id,
      createdAt: agentRuns.createdAt,
      input: runTranscripts.input,
      output: runTranscripts.output,
    })
    .from(agentRuns)
    .innerJoin(runTranscripts, eq(runTranscripts.runId, agentRuns.id))
    .where(inArray(agentRuns.id, runIds));

async function pick(
  candidates: { runId: string; said: string[] }[],
  existing: { message: string }[],
): Promise<TestCaseSuggestion[]> {
  if (candidates.length === 0) return [];
  const rows = await transcriptsOf(candidates.map(({ runId }) => runId));
  const byId = new Map(rows.map((row) => [row.runId, row]));
  const seen = new Set(existing.map(({ message }) => sameMessage(message)));
  const picked: TestCaseSuggestion[] = [];
  for (const { runId, said } of candidates) {
    const row = byId.get(runId);
    const turn = row && readTurn(row.input, row.output);
    if (!row || !turn) continue;
    const key = sameMessage(turn.message);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({
      runId,
      createdAt: row.createdAt.toISOString(),
      said,
      ...turn,
    });
    if (picked.length === SUGGESTED) break;
  }
  return picked;
}

async function questionFor(
  agentId: string,
  failureId: string,
  texts: string[],
  asked: Awaited<ReturnType<typeof existingCases>>[number] | undefined,
  model: string | null,
  abortSignal: AbortSignal,
): Promise<TestQuestion | null> {
  const [[criterion], [failure]] = await Promise.all([
    db
      .select()
      .from(agentCriteria)
      .where(
        and(
          eq(agentCriteria.id, failureId),
          eq(agentCriteria.agentId, agentId),
        ),
      ),
    db
      .select({ name: agentFailures.name })
      .from(agentFailures)
      .where(
        and(
          eq(agentFailures.id, failureId),
          eq(agentFailures.agentId, agentId),
        ),
      ),
  ]);
  const known = criterion ?? asked;
  if (known?.question)
    return {
      question: known.question,
      passDescription: known.passDescription ?? "",
      failDescription: known.failDescription ?? "",
    };
  if (!failure?.name || !model) return null;
  try {
    return await draftTestQuestion({
      model,
      failure: failure.name,
      texts,
      abortSignal: AbortSignal.any([
        abortSignal,
        AbortSignal.timeout(QUESTION_TIMEOUT_MS),
      ]),
    });
  } catch (err) {
    console.error("drafting a test question failed", err);
    return null;
  }
}

async function newRunsOf(agentId: string, failureId: string) {
  const [{ rows }, existing] = await Promise.all([
    db.execute<{ runId: string; said: string[] }>(sql`
      with signals as (${signalsOf(agentId)})
      select run_id as "runId",
        coalesce(array_agg(distinct text) filter (where text is not null), '{}') as said
      from signals
      where failure_id = ${failureId}
        and exists (
          select 1 from ${agentRuns}
          where ${and(sql`${agentRuns.id} = run_id`, usableRun(agentId, failureId))}
        )
      group by run_id
      order by max(run_at) desc
      limit ${CANDIDATES}
    `),
    existingCases(agentId, failureId),
  ]);
  return { rows, existing, suggestions: await pick(rows, existing) };
}

export async function coveredFailures(
  agentId: string,
  failures: AgentFailure[],
): Promise<string[]> {
  const checked = await Promise.all(
    failures
      .filter((failure) => failure.cases > 0)
      .map(async ({ id }) => {
        const { suggestions } = await newRunsOf(agentId, id);
        return suggestions.length === 0 ? [id] : [];
      }),
  );
  return checked.flat();
}

export async function suggestFailureCases(
  agentId: string,
  failureId: string,
  model: string | null,
  abortSignal: AbortSignal,
): Promise<TestCaseSuggestions> {
  const { rows, existing, suggestions } = await newRunsOf(agentId, failureId);
  if (suggestions.length === 0) return { suggestions, question: null };
  return {
    suggestions,
    question: await questionFor(
      agentId,
      failureId,
      rows.flatMap((row) => row.said),
      existing[0],
      model,
      abortSignal,
    ),
  };
}

const existsOn = (
  table: typeof runFeedback | typeof runEvaluations | typeof fixDrafts,
  condition: SQL | undefined,
) =>
  sql`exists (select 1 from ${table} where ${and(eq(table.runId, agentRuns.id), condition)})`;

export async function suggestGoodCases(
  agentId: string,
): Promise<TestCaseSuggestions> {
  const candidates = db
    .select({ runId: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        usableRun(agentId, null),
        notDraftRun,
        or(
          existsOn(runFeedback, eq(runFeedback.rating, "up")),
          existsOn(runEvaluations, eq(runEvaluations.reviewedVerdict, "pass")),
        ),
        sql`not ${existsOn(runFeedback, eq(runFeedback.rating, "down"))}`,
        sql`not ${existsOn(fixDrafts, eq(fixDrafts.status, "open"))}`,
        sql`not ${existsOn(
          runEvaluations,
          sql`coalesce(${runEvaluations.reviewedVerdict}, ${runEvaluations.status}) = 'fail'`,
        )}`,
      ),
    )
    .orderBy(desc(agentRuns.createdAt))
    .limit(CANDIDATES);
  const [rows, existing] = await Promise.all([
    candidates,
    existingCases(agentId, null),
  ]);
  return {
    suggestions: await pick(
      rows.map((row) => ({ ...row, said: [] })),
      existing,
    ),
    question: null,
  };
}

async function copyOfRun(run: {
  id: string;
  source: string;
  threadId: string | null;
  input: unknown;
  output: unknown;
}) {
  const refs = await db
    .select({ sha256: runAttachments.sha256 })
    .from(runAttachments)
    .where(eq(runAttachments.runId, run.id));
  const shas = refs.map((ref) => ref.sha256);
  let input = JSON.stringify(run.input);
  if (run.source === "chat" && run.threadId) {
    const chatId = run.threadId;
    const urls = new Set(
      input.match(/\/api\/chats\/[0-9a-f-]+\/attachments\/[0-9a-f-]+/gi),
    );
    const ids = [...urls].flatMap((url) => attachmentIdFrom(chatId, url) ?? []);
    const files =
      ids.length === 0
        ? []
        : await db
            .select({ id: chatAttachments.id, sha256: chatAttachments.sha256 })
            .from(chatAttachments)
            .where(
              and(
                eq(chatAttachments.chatId, chatId),
                inArray(chatAttachments.id, ids),
              ),
            );
    for (const url of urls) {
      const id = attachmentIdFrom(chatId, url);
      const file = files.find((row) => row.id === id);
      if (!file) continue;
      input = input.replaceAll(url, blobUrl(file.sha256));
      shas.push(file.sha256);
    }
  }
  return { input: JSON.parse(input), shas: [...new Set(shas)] };
}

export type NewTestCases = { runIds: string[] } & (
  | { kind: "good" }
  | ({ kind: "failure"; failureId: string; question: string } & Partial<
      Record<"passDescription" | "failDescription", string | null>
    >)
);

export async function createTestCases(
  agentId: string,
  { runIds, ...judged }: NewTestCases,
): Promise<{ created: number }> {
  const failureId = judged.kind === "failure" ? judged.failureId : null;
  const [criterion] = failureId
    ? await db
        .select({
          appliesWhen: agentCriteria.appliesWhen,
          failBelow: agentCriteria.failBelow,
          passAbove: agentCriteria.passAbove,
        })
        .from(agentCriteria)
        .where(
          and(
            eq(agentCriteria.id, failureId),
            eq(agentCriteria.agentId, agentId),
          ),
        )
    : [];
  const runs = await db
    .select({
      id: agentRuns.id,
      source: agentRuns.source,
      threadId: agentRuns.threadId,
      subjectId: agentRuns.subjectId,
      memorySeen: agentRuns.memorySeen,
      input: runTranscripts.input,
      output: runTranscripts.output,
    })
    .from(agentRuns)
    .innerJoin(runTranscripts, eq(runTranscripts.runId, agentRuns.id))
    .where(and(usableRun(agentId, failureId), inArray(agentRuns.id, runIds)));

  const copies = await Promise.all(
    runs.map(async (run) => {
      const turn = readTurn(run.input, run.output);
      if (!turn) return [];
      const [{ input, shas }, memory] = await Promise.all([
        copyOfRun(run),
        Promise.all(
          (run.memorySeen ?? []).map(async (seen) => ({
            ...seen,
            entries: (
              await readPartitionAt(
                seen.storeId,
                seen.partitionKey,
                seen.revision,
              )
            ).map(({ shortId, content, pinned, updatedAt }) => ({
              shortId,
              content,
              pinned,
              updatedAt: updatedAt.toISOString(),
            })),
          })),
        ),
      ]);
      return [
        {
          shas,
          row: {
            id: crypto.randomUUID(),
            agentId,
            sourceRunId: run.id,
            subjectId: run.subjectId,
            message: turn.message,
            input,
            output: run.output,
            memory,
            ...criterion,
            ...judged,
          },
        },
      ];
    }),
  ).then((rows) => rows.flat());
  if (copies.length === 0) return { created: 0 };

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(testCases)
      .values(copies.map(({ row }) => row))
      .onConflictDoNothing()
      .returning({ id: testCases.id });
    const created = new Set(inserted.map((row) => row.id));
    const files = copies.flatMap(({ row, shas }) =>
      created.has(row.id)
        ? shas.map((sha256) => ({ test_case_id: row.id, sha256 }))
        : [],
    );
    if (files.length > 0)
      await tx.execute(sql`
        insert into ${testCaseAttachments} (test_case_id, sha256)
        select file.test_case_id, ${attachmentBlobs.sha256}
        from jsonb_to_recordset(${JSON.stringify(files)}::jsonb) as file(test_case_id uuid, sha256 text)
        join ${attachmentBlobs} on ${attachmentBlobs.sha256} = file.sha256
      `);
    return { created: created.size };
  });
}

export async function createWrittenCases(
  agentId: string,
  cases: WrittenCase[],
): Promise<{ created: number } | null> {
  const [agent] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(eq(agents.id, agentId));
  if (!agent) return null;
  const now = Date.now();
  const inserted = await db
    .insert(testCases)
    .values(
      cases.map((written, index) => ({
        ...written,
        agentId,
        kind: "written",
        input: [{ role: "user", content: written.message }],
        memory: [],
        createdAt: new Date(now - index),
      })),
    )
    .returning({ id: testCases.id });
  return { created: inserted.length };
}

export async function deleteTestCase(
  agentId: string,
  id: string,
): Promise<boolean> {
  const deleted = await db
    .delete(testCases)
    .where(and(eq(testCases.id, id), eq(testCases.agentId, agentId)))
    .returning({ id: testCases.id });
  return deleted.length > 0;
}
