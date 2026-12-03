"use client";

import type { ChatAccess } from "@agentlathe/db/constants";
import Link from "next/link";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { MemoryType } from "@/lib/memory-settings";

export type AgentChatConfig = { access: ChatAccess; groupIds: string[] };

export const EMPTY_CHAT_CONFIG: AgentChatConfig = {
  access: "none",
  groupIds: [],
};

const OPTIONS: { value: ChatAccess; label: string; description: string }[] = [
  {
    value: "none",
    label: "Not in the chat",
    description: "Only editors and admins see it there, to try it out.",
  },
  {
    value: "everyone",
    label: "Everyone",
    description: "Every account with a role can chat with it.",
  },
  {
    value: "groups",
    label: "Some groups",
    description: "Only members of the groups you pick.",
  },
];

export function ChatAccessPicker({
  value,
  onChange,
  groups,
  memoryType,
}: {
  value: AgentChatConfig;
  onChange: (value: AgentChatConfig) => void;
  groups: { id: string; name: string }[];
  memoryType: MemoryType;
}) {
  const published = value.access !== "none";

  function toggleGroup(id: string) {
    onChange({
      ...value,
      groupIds: value.groupIds.includes(id)
        ? value.groupIds.filter((groupId) => groupId !== id)
        : [...value.groupIds, id],
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Who can chat with this agent</legend>
        {OPTIONS.map((option) => (
          <label key={option.value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="chatAccess"
              className="mt-1"
              checked={value.access === option.value}
              onChange={() => onChange({ ...value, access: option.value })}
            />
            <span>
              {option.label}
              <span className="block text-xs text-muted-foreground">
                {option.description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {value.access === "groups" && (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No groups yet. An admin creates them on{" "}
              <Link href="/users" className="text-foreground hover:underline">
                Users
              </Link>
              .
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.id} className="flex items-center gap-2">
                <Checkbox
                  id={`chat-group-${group.id}`}
                  checked={value.groupIds.includes(group.id)}
                  onCheckedChange={() => toggleGroup(group.id)}
                />
                <Label
                  htmlFor={`chat-group-${group.id}`}
                  className="font-normal"
                >
                  {group.name}
                </Label>
              </div>
            ))
          )}
        </div>
      )}

      {published && memoryType === "agent" && (
        <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
          This agent has one memory for all its runs, so what one person tells
          it in the chat can reach someone else. To keep people apart, use a
          memory per subject: in the chat, each person is their own subject. Or
          turn on Require approval, so a person reads every entry first.
        </p>
      )}
      {published && memoryType === "custom" && (
        <p className="text-[12.5px] text-muted-foreground">
          In the chat this agent runs without its memory: the chat sends no
          memory key, and each run says so on its run page.
        </p>
      )}
    </div>
  );
}
