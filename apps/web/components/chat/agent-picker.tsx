"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AgentAvatar } from "@/components/agent-avatar";
import { apiRequest } from "@/lib/mutate";

type ChatAgent = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
};

export function AgentPicker({ agents }: { agents: ChatAgent[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);

  async function start(agentId: string) {
    setPending(agentId);
    try {
      const { id } = await apiRequest<{ id: string }>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ agentId }),
      });
      router.push(`/chat/${id}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setPending(null);
    }
  }

  if (agents.length === 0)
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        No agents are available to you yet. Ask the people who run agentlathe to
        publish one for you.
      </p>
    );

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {agents.map((agent) => (
        <li key={agent.id}>
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => start(agent.id)}
            className="flex h-full w-full items-start gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-60"
          >
            <AgentAvatar name={agent.name} seed={agent.slug} size="md" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{agent.name}</span>
              {agent.description && (
                <span className="line-clamp-3 text-[12.5px] text-muted-foreground">
                  {agent.description}
                </span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
