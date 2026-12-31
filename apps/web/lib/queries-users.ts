import {
  db,
  monthlySpending,
  sessions,
  type UserRole,
  users,
} from "@agentlathe/db";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  everyoneLimitUsd,
  groupLimitUsd,
  limitGroupName,
  spentUsd,
  thisMonthOfUser,
  unpricedRuns,
} from "./spending";

const userColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  disabled: users.disabled,
  createdAt: users.createdAt,
};

export async function listUsers() {
  return db
    .select({
      ...userColumns,
      monthlyLimitUsd: users.monthlyLimitUsd,
      groupLimitUsd,
      limitGroupName,
      everyoneLimitUsd,
      spentUsd,
      unpricedRuns,
    })
    .from(users)
    .leftJoin(monthlySpending, thisMonthOfUser)
    .orderBy(
      sql`case when ${users.role} = 'pending' and not ${users.disabled} then 0 else 1 end`,
      asc(users.email),
    );
}

export type UserRow = Awaited<ReturnType<typeof listUsers>>[number];

type UserAccount = Pick<UserRow, keyof typeof userColumns>;

export async function setUserLimit(
  id: string,
  monthlyLimitUsd: number | null,
): Promise<boolean> {
  const updated = await db
    .update(users)
    .set({ monthlyLimitUsd, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning({ id: users.id });
  return updated.length > 0;
}

export async function updateUser(
  id: string,
  changes: { role?: UserRole; disabled?: boolean },
): Promise<UserAccount | "not_found" | "last_admin"> {
  return db.transaction(async (tx) => {
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.disabled, false)))
      .orderBy(asc(users.id))
      .for("update");
    const [current] = await tx
      .select(userColumns)
      .from(users)
      .where(eq(users.id, id))
      .for("update");
    if (!current) return "not_found";

    const role = changes.role ?? current.role;
    const disabled = changes.disabled ?? current.disabled;
    if (role === current.role && disabled === current.disabled) return current;

    const wasAdmin = admins.some((admin) => admin.id === id);
    if (wasAdmin && (role !== "admin" || disabled) && admins.length === 1)
      return "last_admin";

    const [updated] = await tx
      .update(users)
      .set({ role, disabled, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning(userColumns);
    await tx.delete(sessions).where(eq(sessions.userId, id));
    return updated;
  });
}
