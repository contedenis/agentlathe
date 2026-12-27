import { agentRuns, db } from "@agentlathe/db";
import { and, desc, eq, sum } from "drizzle-orm";
import { getRunForReview } from "./queries";

export async function getLatestTry(runId: string) {
  const [latest] = await db
    .select({ id: agentRuns.id, threadId: agentRuns.threadId })
    .from(agentRuns)
    .where(eq(agentRuns.replayOfRunId, runId))
    .orderBy(desc(agentRuns.createdAt))
    .limit(1);
  if (!latest?.threadId) return null;
  const [run, [totals]] = await Promise.all([
    getRunForReview(latest.id),
    db
      .select({
        durationMs: sum(agentRuns.durationMs).mapWith(Number),
        inputTokens: sum(agentRuns.inputTokens).mapWith(Number),
        outputTokens: sum(agentRuns.outputTokens).mapWith(Number),
      })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.replayOfRunId, runId),
          eq(agentRuns.threadId, latest.threadId),
        ),
      ),
  ]);
  return run ? { ...run, ...totals } : null;
}
