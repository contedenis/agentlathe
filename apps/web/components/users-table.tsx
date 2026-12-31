"use client";

import { USER_ROLES, type UserRole } from "@agentlathe/db/constants";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { MonthlyLimit, SpentThisMonth } from "@/components/monthly-limit";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiRequest } from "@/lib/mutate";
import type { UserRow } from "@/lib/queries-users";

const ROLE_LABEL: Record<UserRole, string> = {
  admin: "Admin",
  editor: "Editor",
  user: "User",
  pending: "Pending",
};

export function UsersTable({
  users,
  currentUserId,
}: {
  users: UserRow[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function save(
    id: string,
    changes: { role?: UserRole; disabled?: boolean },
  ) {
    setBusy(id);
    try {
      await apiRequest(`/api/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>User</TableHead>
            <TableHead className="w-44">Role</TableHead>
            <TableHead className="w-28">Active</TableHead>
            <TableHead className="w-32">Spent this month</TableHead>
            <TableHead className="w-48">Monthly limit</TableHead>
            <TableHead className="w-32">Joined</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => {
            const self = user.id === currentUserId;
            const locked = self || busy === user.id;
            const inheritedUsd = user.groupLimitUsd ?? user.everyoneLimitUsd;
            return (
              <TableRow key={user.id}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span
                      title={user.name}
                      className="max-w-72 truncate font-medium"
                    >
                      {user.name || user.email}
                    </span>
                    {self && <Badge variant="secondary">you</Badge>}
                    {user.role === "pending" && !user.disabled && (
                      <Badge variant="outline">awaiting approval</Badge>
                    )}
                  </div>
                  <p
                    title={user.email}
                    className="max-w-72 truncate text-[12px] text-muted-foreground"
                  >
                    {user.email}
                  </p>
                </TableCell>
                <TableCell>
                  <Select
                    value={user.role}
                    disabled={locked}
                    items={USER_ROLES.map((role) => ({
                      value: role,
                      label: ROLE_LABEL[role],
                    }))}
                    onValueChange={(next) =>
                      save(user.id, { role: next as UserRole })
                    }
                  >
                    <SelectTrigger
                      className="w-36"
                      aria-label={`Role of ${user.email}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {USER_ROLES.map((role) => (
                        <SelectItem key={role} value={role}>
                          {ROLE_LABEL[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={!user.disabled}
                    disabled={locked}
                    aria-label={`${user.email} can sign in`}
                    onCheckedChange={(active) =>
                      save(user.id, { disabled: !active })
                    }
                  />
                </TableCell>
                <TableCell>
                  <SpentThisMonth
                    spentUsd={user.spentUsd}
                    unpricedRuns={user.unpricedRuns}
                    limitUsd={user.monthlyLimitUsd ?? inheritedUsd}
                  />
                </TableCell>
                <TableCell>
                  <MonthlyLimit
                    endpoint={`/api/users/${user.id}`}
                    label={`Monthly limit of ${user.email}`}
                    limitUsd={user.monthlyLimitUsd}
                    inherited={
                      inheritedUsd === null
                        ? undefined
                        : {
                            limitUsd: inheritedUsd,
                            from:
                              user.limitGroupName === null
                                ? "Everyone's limit"
                                : `From ${user.limitGroupName}`,
                          }
                    }
                  />
                </TableCell>
                <TableCell className="text-[12.5px] text-muted-foreground">
                  {new Date(user.createdAt).toLocaleDateString("en-US")}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
