import {
  type ApiKeyKind,
  agents,
  apiKeyAgents,
  apiKeys,
  db,
  generateApiKeyToken,
  hashApiKeyToken,
  monthlySpending,
  users,
} from "@agentlathe/db";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  type ApiCaller,
  limitToAgents,
  readBearerToken,
} from "@/lib/api-key-policy";
import { chatAgentIdsFor } from "@/lib/queries-groups";
import { spentUsd, thisMonthOfKey, unpricedRuns } from "@/lib/spending";

const LAST_USED_RESOLUTION_MS = 60_000;

export async function authenticateApiKey(
  headers: Headers,
): Promise<ApiCaller | null> {
  const token = readBearerToken(headers);
  if (!token) return null;

  const [row] = await db
    .select({
      id: apiKeys.id,
      kind: apiKeys.kind,
      ownerUserId: apiKeys.ownerUserId,
      allAgents: apiKeys.allAgents,
      ownerRole: users.role,
      ownerDisabled: users.disabled,
      agentIds: sql<
        string[]
      >`coalesce(array(select ${apiKeyAgents.agentId}::text from ${apiKeyAgents} where ${apiKeyAgents.apiKeyId} = ${apiKeys.id}), '{}')`,
    })
    .from(apiKeys)
    .leftJoin(users, eq(users.id, apiKeys.ownerUserId))
    .where(
      and(
        eq(apiKeys.tokenHash, hashApiKeyToken(token)),
        isNull(apiKeys.revokedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  if (
    row.kind === "personal" &&
    (row.ownerDisabled !== false ||
      !row.ownerRole ||
      row.ownerRole === "pending")
  )
    return null;

  const now = new Date();
  db.update(apiKeys)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(apiKeys.id, row.id),
        or(
          isNull(apiKeys.lastUsedAt),
          lt(
            apiKeys.lastUsedAt,
            new Date(now.getTime() - LAST_USED_RESOLUTION_MS),
          ),
        ),
      ),
    )
    .catch((err) => console.error("api key last_used_at update failed", err));

  const caller: ApiCaller = {
    apiKeyId: row.id,
    kind: row.kind as ApiKeyKind,
    userId: row.ownerUserId,
    allAgents: row.allAgents,
    agentIds: row.agentIds,
  };
  if (row.kind === "personal" && row.ownerUserId && row.ownerRole === "user")
    return limitToAgents(
      caller,
      await chatAgentIdsFor({ id: row.ownerUserId, role: "user" }),
    );
  return caller;
}

export async function createApiKey({
  name,
  kind,
  ownerUserId,
  createdByUserId,
  agentIds,
  monthlyLimitUsd = null,
}: {
  name: string;
  kind: ApiKeyKind;
  ownerUserId: string | null;
  createdByUserId: string | null;
  agentIds: string[] | null;
  monthlyLimitUsd?: number | null;
}) {
  const { token, tokenHash, tokenPrefix } = generateApiKeyToken();
  const key = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(apiKeys)
      .values({
        name,
        kind,
        ownerUserId,
        createdByUserId,
        tokenHash,
        tokenPrefix,
        allAgents: agentIds === null,
        monthlyLimitUsd,
      })
      .returning({ id: apiKeys.id });
    if (agentIds?.length)
      await tx
        .insert(apiKeyAgents)
        .values(
          agentIds.map((agentId) => ({ apiKeyId: inserted.id, agentId })),
        );
    return inserted;
  });
  return { id: key.id, token };
}

const creators = alias(users, "creators");

export async function listApiKeys({ ownerUserId }: { ownerUserId?: string }) {
  const rows = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      kind: apiKeys.kind,
      tokenPrefix: apiKeys.tokenPrefix,
      allAgents: apiKeys.allAgents,
      ownerUserId: apiKeys.ownerUserId,
      ownerEmail: users.email,
      creatorEmail: creators.email,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
      createdAt: apiKeys.createdAt,
      monthlyLimitUsd: apiKeys.monthlyLimitUsd,
      spentUsd,
      unpricedRuns,
      agentNames: sql<
        string[]
      >`coalesce(array(select ${agents.name} from ${apiKeyAgents} join ${agents} on ${agents.id} = ${apiKeyAgents.agentId} where ${apiKeyAgents.apiKeyId} = ${apiKeys.id} order by ${agents.name}), '{}')`,
    })
    .from(apiKeys)
    .leftJoin(users, eq(users.id, apiKeys.ownerUserId))
    .leftJoin(creators, eq(creators.id, apiKeys.createdByUserId))
    .leftJoin(monthlySpending, thisMonthOfKey)
    .where(ownerUserId ? eq(apiKeys.ownerUserId, ownerUserId) : undefined)
    .orderBy(sql`${apiKeys.revokedAt} is not null`, desc(apiKeys.createdAt));
  return rows.map((row) => ({ ...row, kind: row.kind as ApiKeyKind }));
}

export type ApiKeyRow = Awaited<ReturnType<typeof listApiKeys>>[number];

export async function getApiKeyOwner(id: string) {
  const [row] = await db
    .select({ kind: apiKeys.kind, ownerUserId: apiKeys.ownerUserId })
    .from(apiKeys)
    .where(eq(apiKeys.id, id))
    .limit(1);
  return row;
}

export async function setServiceKeyLimit(
  id: string,
  monthlyLimitUsd: number | null,
): Promise<boolean> {
  const updated = await db
    .update(apiKeys)
    .set({ monthlyLimitUsd })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.kind, "service")))
    .returning({ id: apiKeys.id });
  return updated.length > 0;
}

export async function revokeApiKey(id: string): Promise<boolean> {
  const updated = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id });
  return updated.length > 0;
}

export async function existingAgentIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: agents.id })
    .from(agents)
    .where(inArray(agents.id, ids));
  return rows.map((row) => row.id);
}

export function openAIKeyError(): Response {
  return Response.json(
    {
      error: {
        message:
          "Invalid or missing API key. Create one under API keys in agentlathe and send it as 'Authorization: Bearer <key>'.",
        type: "invalid_request_error",
        code: "invalid_api_key",
      },
    },
    { status: 401 },
  );
}
