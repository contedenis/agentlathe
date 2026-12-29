import { and, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { deleteBlobsIfUnused } from "./attachments";
import { db } from "./client";
import { deleteObjects } from "./object-storage";
import {
  agentDrafts,
  agentFailures,
  agentPublications,
  agentRuns,
  apiKeys,
  chatAttachments,
  chatFolders,
  chats,
  fixDrafts,
  memoryPartitions,
  memoryStores,
  runAttachments,
  runFeedback,
  runTranscripts,
  schedules,
  testCaseAttachments,
  testCases,
} from "./schema";

export type SubjectFootprint = {
  memories: number;
  runs: number;
  transcripts: number;
  chats: number;
  schedules: Array<{ id: string; name: string }>;
};

function subjectPartitions(subjectId: string) {
  return and(
    eq(memoryPartitions.partitionKey, subjectId),
    inArray(
      memoryPartitions.storeId,
      db
        .select({ id: memoryStores.id })
        .from(memoryStores)
        .where(eq(memoryStores.scope, "agent_subject")),
    ),
  );
}

function subjectChats(subjectId: string) {
  return sql`${chats.userId}::text = ${subjectId}`;
}

function subjectRuns(subjectId: string) {
  return db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(eq(agentRuns.subjectId, subjectId));
}

export async function getSubjectFootprint(
  subjectId: string,
): Promise<SubjectFootprint> {
  const [[memories], [runs], [transcripts], [chatCount], scheduleRows] =
    await Promise.all([
      db
        .select({ value: count() })
        .from(memoryPartitions)
        .where(subjectPartitions(subjectId)),
      db
        .select({ value: count() })
        .from(agentRuns)
        .where(eq(agentRuns.subjectId, subjectId)),
      db
        .select({ value: count() })
        .from(runTranscripts)
        .where(inArray(runTranscripts.runId, subjectRuns(subjectId))),
      db.select({ value: count() }).from(chats).where(subjectChats(subjectId)),
      db
        .select({ id: schedules.id, name: schedules.name })
        .from(schedules)
        .where(eq(schedules.subjectId, subjectId))
        .orderBy(schedules.name),
    ]);
  return {
    memories: memories.value,
    runs: runs.value,
    transcripts: transcripts.value,
    chats: chatCount.value,
    schedules: scheduleRows,
  };
}

export async function forgetSubject(
  subjectId: string,
): Promise<Omit<SubjectFootprint, "schedules"> & { schedules: number }> {
  const { footprint, storageKeys } = await db.transaction(async (tx) => {
    const [caseBlobs, runBlobs, chatBlobs] = [
      await tx
        .select({ sha256: testCaseAttachments.sha256 })
        .from(testCaseAttachments)
        .innerJoin(testCases, eq(testCases.id, testCaseAttachments.testCaseId))
        .where(eq(testCases.subjectId, subjectId)),
      await tx
        .select({ sha256: runAttachments.sha256 })
        .from(runAttachments)
        .where(inArray(runAttachments.runId, subjectRuns(subjectId))),
      await tx
        .select({ sha256: chatAttachments.sha256 })
        .from(chatAttachments)
        .where(
          inArray(
            chatAttachments.chatId,
            db
              .select({ id: chats.id })
              .from(chats)
              .where(subjectChats(subjectId)),
          ),
        ),
    ];
    const memories = await tx
      .delete(memoryPartitions)
      .where(subjectPartitions(subjectId))
      .returning({ storeId: memoryPartitions.storeId });
    const transcripts = await tx
      .delete(runTranscripts)
      .where(inArray(runTranscripts.runId, subjectRuns(subjectId)))
      .returning({ runId: runTranscripts.runId });
    await tx.delete(testCases).where(eq(testCases.subjectId, subjectId));
    await tx.delete(agentFailures).where(
      and(
        isNotNull(agentFailures.name),
        or(
          inArray(
            agentFailures.id,
            db
              .select({ id: fixDrafts.failureId })
              .from(fixDrafts)
              .where(
                and(
                  inArray(fixDrafts.runId, subjectRuns(subjectId)),
                  isNotNull(fixDrafts.failureId),
                ),
              ),
          ),
          inArray(
            agentFailures.id,
            db
              .select({ id: runFeedback.failureId })
              .from(runFeedback)
              .where(
                and(
                  inArray(runFeedback.runId, subjectRuns(subjectId)),
                  isNotNull(runFeedback.failureId),
                ),
              ),
          ),
        ),
      ),
    );
    await tx
      .delete(fixDrafts)
      .where(inArray(fixDrafts.runId, subjectRuns(subjectId)));
    await tx
      .delete(runFeedback)
      .where(inArray(runFeedback.runId, subjectRuns(subjectId)));
    const removedChats = await tx
      .delete(chats)
      .where(subjectChats(subjectId))
      .returning({ id: chats.id });
    await tx
      .delete(chatFolders)
      .where(sql`${chatFolders.userId}::text = ${subjectId}`);
    const removedSchedules = await tx
      .delete(schedules)
      .where(eq(schedules.subjectId, subjectId))
      .returning({ id: schedules.id });
    const runs = await tx
      .update(agentRuns)
      .set({ subjectId: null, memorySeen: null })
      .where(eq(agentRuns.subjectId, subjectId))
      .returning({ id: agentRuns.id });
    await tx
      .update(agentRuns)
      .set({ userId: null })
      .where(sql`${agentRuns.userId}::text = ${subjectId}`);
    await tx
      .update(agentRuns)
      .set({ apiKeyId: null })
      .where(
        inArray(
          agentRuns.apiKeyId,
          db
            .select({ id: apiKeys.id })
            .from(apiKeys)
            .where(sql`${apiKeys.ownerUserId}::text = ${subjectId}`),
        ),
      );
    await tx
      .update(runFeedback)
      .set({ reviewedByUserId: null })
      .where(sql`${runFeedback.reviewedByUserId}::text = ${subjectId}`);
    await tx
      .update(agentDrafts)
      .set({ updatedBy: null })
      .where(sql`${agentDrafts.updatedBy}::text = ${subjectId}`);
    await tx
      .update(agentPublications)
      .set({ publishedBy: null })
      .where(sql`${agentPublications.publishedBy}::text = ${subjectId}`);
    const storageKeys = await deleteBlobsIfUnused(
      [...caseBlobs, ...runBlobs, ...chatBlobs].map((row) => row.sha256),
      tx,
    );
    return {
      storageKeys,
      footprint: {
        memories: memories.length,
        runs: runs.length,
        transcripts: transcripts.length,
        chats: removedChats.length,
        schedules: removedSchedules.length,
      },
    };
  });
  await deleteObjects(storageKeys);
  return footprint;
}
