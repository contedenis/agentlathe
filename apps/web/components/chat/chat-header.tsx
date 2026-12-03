"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { ChatMenu } from "@/components/chat/chat-sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { FolderRow } from "@/lib/chats";

export function ChatTopBar({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
      <SidebarTrigger />
      {children}
    </header>
  );
}

export function ChatHeader({
  chat,
  agent,
  folders,
}: {
  chat: { id: string; title: string; pinned: boolean; folderId: string | null };
  agent: { name: string; slug: string } | null;
  folders: FolderRow[];
}) {
  const router = useRouter();
  return (
    <ChatTopBar>
      {agent && <AgentAvatar name={agent.name} seed={agent.slug} />}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 text-[14px] font-medium">
          {agent?.name ?? "Agent removed"}
        </span>
        <span className="truncate text-[13px] text-muted-foreground">
          {chat.title}
        </span>
      </div>
      <ChatMenu
        chat={chat}
        folders={folders}
        onChanged={() => router.refresh()}
        onDeleted={() => {
          router.push("/chat");
          router.refresh();
        }}
        triggerClassName="p-1.5 opacity-100"
      />
    </ChatTopBar>
  );
}
