import {
  agentRuns,
  chatMessages,
  db,
  type RunFeedbackRating,
  runFeedback,
  users,
} from "@agentlathe/db";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export type ChatFeedback = {
  rating: RunFeedbackRating | null;
  comment: string | null;
};

// One answer per run carries the buttons: the last assistant message the run wrote.
export async function listChatFeedback(
  chatId: string,
): Promise<Record<string, ChatFeedback>> {
  const rows = await db
    .selectDistinctOn([chatMessages.runId], {
      messageId: chatMessages.id,
      rating: runFeedback.rating,
      comment: runFeedback.comment,
    })
    .from(chatMessages)
    .innerJoin(agentRuns, eq(agentRuns.id, chatMessages.runId))
    .leftJoin(runFeedback, eq(runFeedback.runId, chatMessages.runId))
    .where(
      and(
        eq(chatMessages.chatId, chatId),
        eq(chatMessages.role, "assistant"),
        isNotNull(chatMessages.runId),
      ),
    )
    .orderBy(chatMessages.runId, desc(chatMessages.seq));
  return Object.fromEntries(
    rows.map((row) => [
      row.messageId,
      {
        rating: row.rating as RunFeedbackRating | null,
        comment: row.comment,
      },
    ]),
  );
}

async function runOfAnswer(chatId: string, messageId: string) {
  const [message] = await db
    .select({ runId: chatMessages.runId })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.chatId, chatId),
        eq(chatMessages.id, messageId),
        eq(chatMessages.role, "assistant"),
      ),
    )
    .limit(1);
  if (!message?.runId) return null;
  const answers = await listChatFeedback(chatId);
  return messageId in answers ? message.runId : null;
}

export async function setChatFeedback(
  chatId: string,
  messageId: string,
  userId: string,
  feedback: { rating: RunFeedbackRating; comment: string | null },
): Promise<boolean> {
  const runId = await runOfAnswer(chatId, messageId);
  if (!runId) return false;
  const comment = feedback.rating === "down" ? feedback.comment : null;
  await db
    .insert(runFeedback)
    .values({ runId, userId, rating: feedback.rating, comment })
    .onConflictDoUpdate({
      target: runFeedback.runId,
      set: {
        userId,
        rating: feedback.rating,
        comment,
        updatedAt: sql`now()`,
        reviewedAt: null,
        reviewedByUserId: null,
        failureId: sql`case when ${runFeedback.comment} is not distinct from ${comment}::text then ${runFeedback.failureId} end`,
      },
    });
  return true;
}

export async function clearChatFeedback(
  chatId: string,
  messageId: string,
): Promise<boolean> {
  const runId = await runOfAnswer(chatId, messageId);
  if (!runId) return false;
  await db.delete(runFeedback).where(eq(runFeedback.runId, runId));
  return true;
}

export async function markFeedbackReviewed(
  runId: string,
  reviewerId: string,
  reviewed: boolean,
): Promise<boolean> {
  const updated = await db
    .update(runFeedback)
    .set(
      reviewed
        ? { reviewedAt: sql`now()`, reviewedByUserId: reviewerId }
        : { reviewedAt: null, reviewedByUserId: null },
    )
    .where(eq(runFeedback.runId, runId))
    .returning({ runId: runFeedback.runId });
  return updated.length > 0;
}

const reviewers = alias(users, "reviewers");

export async function getRunFeedback(runId: string) {
  const [row] = await db
    .select({
      rating: runFeedback.rating,
      comment: runFeedback.comment,
      updatedAt: runFeedback.updatedAt,
      reviewedAt: runFeedback.reviewedAt,
      authorName: sql<string>`coalesce(nullif(${users.name}, ''), ${users.email})`,
      reviewerName: sql<
        string | null
      >`coalesce(nullif(${reviewers.name}, ''), ${reviewers.email})`,
    })
    .from(runFeedback)
    .innerJoin(users, eq(users.id, runFeedback.userId))
    .leftJoin(reviewers, eq(reviewers.id, runFeedback.reviewedByUserId))
    .where(eq(runFeedback.runId, runId))
    .limit(1);
  return row ? { ...row, rating: row.rating as RunFeedbackRating } : null;
}

export type RunFeedbackView = NonNullable<
  Awaited<ReturnType<typeof getRunFeedback>>
>;
