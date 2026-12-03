"use client";

import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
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
import { apiRequest } from "@/lib/mutate";
import type { GroupRow } from "@/lib/queries-groups";

type UserOption = { id: string; name: string; email: string };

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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    setMemberIds((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const body = JSON.stringify({ name, userIds: memberIds });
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
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit group" : "New group"}</DialogTitle>
            <DialogDescription>
              Agents can be published to the chat for some groups only.
            </DialogDescription>
          </DialogHeader>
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
            <span className="text-sm font-medium">Members</span>
            <div className="flex max-h-56 flex-col gap-2 overflow-auto rounded-lg border p-3">
              {users.map((user) => (
                <div key={user.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`group-member-${user.id}`}
                    checked={memberIds.includes(user.id)}
                    onCheckedChange={() => toggle(user.id)}
                  />
                  <Label
                    htmlFor={`group-member-${user.id}`}
                    className="font-normal"
                  >
                    {user.name || user.email}
                    <span className="text-muted-foreground">{user.email}</span>
                  </Label>
                </div>
              ))}
            </div>
          </div>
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
            Decide which agents each person sees in the chat. Editors and admins
            see every agent.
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
                <p className="font-medium">{group.name}</p>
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
