import {
  type AppSettings,
  deleteExpiredAgentRuns,
  deleteExpiredSessions,
  deleteExpiredTranscripts,
  deleteUnusedBlobs,
} from "@agentlathe/db";
import { after } from "next/server";

export async function runRetentionSweep(settings: AppSettings): Promise<void> {
  const [runs, transcripts, sessions, blobs] = await Promise.allSettled([
    deleteExpiredAgentRuns(settings.agentRunTtlDays),
    deleteExpiredTranscripts(settings.transcriptTtlDays),
    deleteExpiredSessions(),
    deleteUnusedBlobs(),
  ]);
  if (runs.status === "rejected")
    console.error("deleteExpiredAgentRuns failed", runs.reason);
  if (transcripts.status === "rejected")
    console.error("deleteExpiredTranscripts failed", transcripts.reason);
  if (sessions.status === "rejected")
    console.error("deleteExpiredSessions failed", sessions.reason);
  if (blobs.status === "rejected")
    console.error("deleteUnusedBlobs failed", blobs.reason);
}

// TTL enforcement rides page views and the scheduler's tick: call it explicitly, never from a read.
export function scheduleRetentionSweep(settings: AppSettings): void {
  after(() => runRetentionSweep(settings));
}
