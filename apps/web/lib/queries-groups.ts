import {
  agentChatGroups,
  agents,
  db,
  type UserRole,
  userGroupMembers,
  userGroups,
  users,
} from "@agentlathe/db";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

export async function listGroups() {
  return db
    .select({
      id: userGroups.id,
      name: userGroups.name,
      monthlyLimitUsd: userGroups.monthlyLimitUsd,
      memberIds: sql<
        string[]
      >`coalesce(array(select ${userGroupMembers.userId}::text from ${userGroupMembers} where ${userGroupMembers.groupId} = ${userGroups.id}), '{}')`,
    })
    .from(userGroups)
    .orderBy(asc(userGroups.name));
}

export type GroupRow = Awaited<ReturnType<typeof listGroups>>[number];

export async function listGroupOptions() {
  return db
    .select({ id: userGroups.id, name: userGroups.name })
    .from(userGroups)
    .orderBy(asc(userGroups.name));
}

export async function existingUserIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, ids));
  return rows.map((row) => row.id);
}

export async function saveGroup({
  id,
  name,
  userIds,
  monthlyLimitUsd,
}: {
  id?: string;
  name?: string;
  userIds?: string[];
  monthlyLimitUsd?: number | null;
}): Promise<{ id: string } | null> {
  return db.transaction(async (tx) => {
    let groupId = id;
    if (!groupId) {
      const [created] = await tx
        .insert(userGroups)
        .values({ name: name as string, monthlyLimitUsd })
        .returning({ id: userGroups.id });
      groupId = created.id;
    } else {
      const [found] =
        name !== undefined || monthlyLimitUsd !== undefined
          ? await tx
              .update(userGroups)
              .set({ name, monthlyLimitUsd })
              .where(eq(userGroups.id, groupId))
              .returning({ id: userGroups.id })
          : await tx
              .select({ id: userGroups.id })
              .from(userGroups)
              .where(eq(userGroups.id, groupId));
      if (!found) return null;
    }
    if (userIds) {
      await tx
        .delete(userGroupMembers)
        .where(eq(userGroupMembers.groupId, groupId));
      if (userIds.length > 0)
        await tx
          .insert(userGroupMembers)
          .values(userIds.map((userId) => ({ groupId, userId })));
    }
    return { id: groupId };
  });
}

export async function deleteGroup(id: string): Promise<boolean> {
  const deleted = await db
    .delete(userGroups)
    .where(eq(userGroups.id, id))
    .returning({ id: userGroups.id });
  return deleted.length > 0;
}

export async function listAgentChatGroupIds(agentId: string) {
  const rows = await db
    .select({ groupId: agentChatGroups.groupId })
    .from(agentChatGroups)
    .where(eq(agentChatGroups.agentId, agentId));
  return rows.map((row) => row.groupId);
}

export async function listChatAgents(user: { id: string; role: UserRole }) {
  const ids = await chatAgentIdsFor(user);
  if (ids.length === 0) return [];
  return db
    .select({
      id: agents.id,
      name: agents.name,
      slug: agents.slug,
      description: agents.description,
    })
    .from(agents)
    .where(inArray(agents.id, ids))
    .orderBy(asc(agents.name));
}

export async function chatAgentIdsFor(user: {
  id: string;
  role: UserRole;
}): Promise<string[]> {
  const visible =
    user.role === "admin" || user.role === "editor"
      ? undefined
      : or(
          eq(agents.chatAccess, "everyone"),
          and(
            eq(agents.chatAccess, "groups"),
            sql`exists (select 1 from ${agentChatGroups} join ${userGroupMembers} on ${userGroupMembers.groupId} = ${agentChatGroups.groupId} where ${agentChatGroups.agentId} = ${agents.id} and ${userGroupMembers.userId} = ${user.id})`,
          ),
        );
  const rows = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.isActive, true), visible));
  return rows.map((row) => row.id);
}
