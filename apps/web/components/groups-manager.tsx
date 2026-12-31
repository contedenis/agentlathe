"use client";

import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { SearchInput } from "@/components/list-search";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCost } from "@/lib/format";
import { apiRequest } from "@/lib/mutate";
import type { GroupRow } from "@/lib/queries-groups";
import { useListFilter } from "@/lib/use-list-filter";

type UserOption = { id: string; name: string; email: string };

function MemberPicker({
  users,
  selected,
  onChange,
}: {
  users: UserOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [membersFirst] = useState(() => [
    ...users.filter((user) => selected.includes(user.id)),
    ...users.filter((user) => !selected.includes(user.id)),
  ]);
  const { query, setQuery, filtered } = useListFilter(
    membersFirst,
    (user) => `${user.name} ${user.email}`,
  );

  function toggle(id: string) {
    onChange(
      selected.includes(id)
        ? selected.filter((value) => value !== id)
        : [...selected, id],
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <p className="shrink-0 text-sm font-medium">
          Members
          <span className="ml-2 font-mono text-[11px] font-normal text-muted-foreground">
            {selected.length} of {users.length}
          </span>
        </p>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search by name or email"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
        <Table
          containerClassName="h-64 overflow-y-auto [&_thead_th]:sticky [&_thead_th]:-top-px [&_thead_th]:z-10 [&_thead_th]:bg-card [&_thead_th]:shadow-[inset_0_-1px_0_var(--border)]"
          className="min-w-0 table-fixed"
        >
          <TableHeader className="[&_tr]:border-0">
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-11">
                <span className="sr-only">Member</span>
              </TableHead>
              <TableHead className="w-2/5">Name</TableHead>
              <TableHead>Email</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((user) => (
              <TableRow
                key={user.id}
                className="cursor-pointer"
                onClick={() => toggle(user.id)}
              >
                <TableCell onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    checked={selected.includes(user.id)}
                    onCheckedChange={() => toggle(user.id)}
                    aria-label={user.name || user.email}
                  />
                </TableCell>
                <TableCell
                  title={user.name || undefined}
                  className="truncate font-medium"
                >
                  {user.name || <span className="text-faint">No name</span>}
                </TableCell>
                <TableCell
                  title={user.email}
                  className="truncate text-muted-foreground"
                >
                  {user.email}
                </TableCell>
              </TableRow>
            ))}
            {filtered.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={3}
                  className="py-8 text-center text-muted-foreground"
                >
                  No one matches “{query.trim()}”.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function GroupDialog({
  group,
  users,
  onClose,
}: {
  group: GroupRow | "new" | null;
  users: UserOption[];
  onClose: (saved: boolean) => void;
}) {
  const editing = group !== null && group !== "new" ? group : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(
    editing?.memberIds ?? [],
  );
  const [limit, setLimit] = useState(
    editing?.monthlyLimitUsd?.toString() ?? "",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const body = JSON.stringify({
        name,
        userIds: memberIds,
        monthlyLimitUsd: limit.trim() === "" ? null : Number(limit),
      });
      if (editing)
        await apiRequest(`/api/groups/${editing.id}`, {
          method: "PATCH",
          body,
        });
      else await apiRequest("/api/groups", { method: "POST", body });
      toast.success(editing ? "Group updated." : "Group created.");
      onClose(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={group !== null}
      onOpenChange={(open) => !open && onClose(false)}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit group" : "New group"}</DialogTitle>
            <DialogDescription>
              Agents can be published to the chat for some groups only, and a
              group can have its own spending limit.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_15rem]">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="group-name">Name</Label>
              <Input
                id="group-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="group-limit">
                Monthly limit per member (USD)
              </Label>
              <Input
                id="group-limit"
                type="number"
                min={0}
                step="any"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="Everyone's limit"
              />
              <span className="text-xs text-muted-foreground">
                In several groups, the highest applies.
              </span>
            </div>
          </div>
          <MemberPicker
            users={users}
            selected={memberIds}
            onChange={setMemberIds}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onClose(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : editing ? "Save" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GroupsManager({
  groups,
  users,
}: {
  groups: GroupRow[];
  users: UserOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<GroupRow | "new" | null>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const names = new Map(
    users.map((user) => [user.id, user.name || user.email]),
  );

  function show(group: GroupRow | "new") {
    setDialogKey((key) => key + 1);
    setOpen(group);
  }

  async function remove(group: GroupRow) {
    if (
      !window.confirm(
        `Delete "${group.name}"? Agents published only to it leave its members' chat.`,
      )
    )
      return;
    try {
      await apiRequest(`/api/groups/${group.id}`, { method: "DELETE" });
      toast.success("Group deleted.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
            Groups
          </h2>
          <p className="text-[12.5px] text-muted-foreground">
            Decide which agents each person sees in the chat, and how much each
            can spend in a month. Editors and admins see every agent.
          </p>
        </div>
        <Button variant="outline" onClick={() => show("new")}>
          <PlusIcon />
          New group
        </Button>
      </div>
      {groups.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No groups yet. Without them, an agent can be in the chat for everyone
          or for nobody.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {groups.map((group) => (
            <li
              key={group.id}
              className="flex items-center justify-between gap-4 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {group.name}
                  {group.monthlyLimitUsd !== null && (
                    <span className="ml-2 text-[12.5px] font-normal text-muted-foreground">
                      {formatCost(group.monthlyLimitUsd)} a month for each
                      member
                    </span>
                  )}
                </p>
                <p className="truncate text-[12.5px] text-muted-foreground">
                  {group.memberIds.length === 0
                    ? "No members"
                    : group.memberIds
                        .map((id) => names.get(id) ?? "unknown")
                        .join(", ")}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button variant="ghost" size="sm" onClick={() => show(group)}>
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => remove(group)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <GroupDialog
        key={dialogKey}
        group={open}
        users={users}
        onClose={(saved) => {
          setOpen(null);
          if (saved) router.refresh();
        }}
      />
    </section>
  );
}
