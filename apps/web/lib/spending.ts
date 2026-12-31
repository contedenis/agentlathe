import {
  apiKeys,
  db,
  monthlySpending,
  settings,
  userGroupMembers,
  userGroups,
  users,
} from "@agentlathe/db";
import type { AgentRunStats } from "@agentlathe/runner";
import { and, eq, sql } from "drizzle-orm";
import { formatCost } from "./format";
import { estimateCostUsd, getProviderModels } from "./provider-models";

type Payer = { userId: string } | { apiKeyId: string };

type RunCaller = { userId?: string | null; apiKeyId?: string | null };

const CURRENT_MONTH = sql<string>`date_trunc('month', now() at time zone 'utc')::date`;

export const groupLimitUsd = sql<
  number | null
>`(select max(${userGroups.monthlyLimitUsd}) from ${userGroupMembers} join ${userGroups} on ${userGroups.id} = ${userGroupMembers.groupId} where ${userGroupMembers.userId} = ${users.id})`;

export const limitGroupName = sql<
  string | null
>`(select ${userGroups.name} from ${userGroupMembers} join ${userGroups} on ${userGroups.id} = ${userGroupMembers.groupId} where ${userGroupMembers.userId} = ${users.id} and ${userGroups.monthlyLimitUsd} is not null order by ${userGroups.monthlyLimitUsd} desc, ${userGroups.name} limit 1)`;

export const everyoneLimitUsd = sql<
  number | null
>`(select ${settings.monthlyLimitUsd} from ${settings})`;

export const spentUsd = sql<number>`coalesce(${monthlySpending.costUsd}, 0)`;

export const unpricedRuns = sql<number>`coalesce(${monthlySpending.unpricedRuns}, 0)`;

export const thisMonthOfUser = and(
  eq(monthlySpending.userId, users.id),
  eq(monthlySpending.month, CURRENT_MONTH),
);

export const thisMonthOfKey = and(
  eq(monthlySpending.apiKeyId, apiKeys.id),
  eq(monthlySpending.month, CURRENT_MONTH),
);

export function payerOf({ userId, apiKeyId }: RunCaller): Payer | null {
  if (userId) return { userId };
  return apiKeyId ? { apiKeyId } : null;
}

function renewalDay(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  ).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export async function limitReached(caller: RunCaller): Promise<string | null> {
  const payer = payerOf(caller);
  if (!payer) return null;
  const [row] =
    "userId" in payer
      ? await db
          .select({
            limitUsd: sql<
              number | null
            >`coalesce(${users.monthlyLimitUsd}, ${groupLimitUsd}, ${everyoneLimitUsd})`,
            spentUsd,
          })
          .from(users)
          .leftJoin(monthlySpending, thisMonthOfUser)
          .where(eq(users.id, payer.userId))
      : await db
          .select({ limitUsd: apiKeys.monthlyLimitUsd, spentUsd })
          .from(apiKeys)
          .leftJoin(monthlySpending, thisMonthOfKey)
          .where(eq(apiKeys.id, payer.apiKeyId));
  if (!row || row.limitUsd === null || row.spentUsd < row.limitUsd) return null;
  const who =
    "userId" in payer
      ? "You have reached your spending limit"
      : "This API key has reached its spending limit";
  return `${who} for this month (${formatCost(row.limitUsd)}). It renews on ${renewalDay()}.`;
}

async function costOf(
  model: string,
  stats: AgentRunStats,
): Promise<{ costUsd: number; unpricedRuns: number } | null> {
  if (stats.costUsd !== null)
    return { costUsd: stats.costUsd, unpricedRuns: 0 };
  if (stats.inputTokens === null && stats.outputTokens === null) return null;
  const estimate = estimateCostUsd(await getProviderModels(), model, {
    inputTokens: stats.inputTokens ?? 0,
    cachedInputTokens: stats.cachedInputTokens ?? 0,
    outputTokens: stats.outputTokens ?? 0,
  });
  return estimate === null
    ? { costUsd: 0, unpricedRuns: 1 }
    : { costUsd: estimate, unpricedRuns: 0 };
}

export async function recordSpending(
  payer: Payer,
  model: string,
  stats: AgentRunStats | undefined,
): Promise<void> {
  try {
    const cost = stats && (await costOf(model, stats));
    if (!cost) return;
    await db
      .insert(monthlySpending)
      .values({ month: CURRENT_MONTH, ...payer, ...cost })
      .onConflictDoUpdate({
        target: [
          "userId" in payer ? monthlySpending.userId : monthlySpending.apiKeyId,
          monthlySpending.month,
        ],
        set: {
          costUsd: sql`${monthlySpending.costUsd} + excluded.cost_usd`,
          unpricedRuns: sql`${monthlySpending.unpricedRuns} + excluded.unpriced_runs`,
        },
      });
  } catch (err) {
    console.error("recordSpending failed", err);
  }
}
