import {
  type AgentRow,
  type AgentRunStats,
  createRunRecorder,
  type RunRecorder,
  type RunRecorderOptions,
} from "@agentlathe/runner";
import { after } from "next/server";
import { evaluateRun, hasActiveCriteria } from "./evaluations";
import { createLimiter } from "./limiter";
import { scheduleCompaction } from "./memory-compaction";
import {
  costOf,
  knownCost,
  payerOf,
  recordSpending,
  tokenTotals,
} from "./spending";

const backgroundLimit = createLimiter(3);

export function scheduleRunEvaluation(
  runId: string,
  agent: Pick<AgentRow, "id" | "autoEvaluate">,
): void {
  if (!agent.autoEvaluate) return;
  const evaluation = Promise.resolve()
    .then(() => hasActiveCriteria(agent.id))
    .then((active) =>
      active ? backgroundLimit(() => evaluateRun(runId)) : undefined,
    )
    .then(
      () => {},
      (err) => console.error("automatic evaluation failed", err),
    );
  // A promise, not a callback: after(fn) waits for the response's close event, which a
  // streamed transport may already have emitted, and then never runs fn.
  try {
    after(evaluation);
  } catch {}
}

const leftToEstimate = (
  model: string,
  { costUsd, unreported }: AgentRunStats,
) =>
  costUsd === null &&
  unreported.every((step) => step.tokens !== null && step.model === model);

export function createRecorder(
  options: Omit<RunRecorderOptions, "onTranscriptSaved" | "onMemoryCommitted">,
): RunRecorder {
  const recorder = createRunRecorder({
    ...options,
    onTranscriptSaved: (runId) => {
      if (options.source !== "draft")
        scheduleRunEvaluation(runId, options.agent);
    },
    onMemoryCommitted: scheduleCompaction,
  });
  const payer = payerOf(options);
  return {
    ...recorder,
    record: async ({ stats, ...outcome }) => {
      const cost = stats
        ? await costOf(stats).catch((err) => {
            console.error("costOf failed", err);
            return null;
          })
        : null;
      const [runId] = await Promise.all([
        recorder.record({
          ...outcome,
          stats: stats && {
            ...stats,
            ...tokenTotals(stats),
            costUsd: leftToEstimate(options.agent.model, stats)
              ? null
              : knownCost(cost),
          },
        }),
        payer && recordSpending(payer, cost),
      ]);
      return runId;
    },
  };
}
