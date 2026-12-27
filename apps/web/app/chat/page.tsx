import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AgentPicker } from "@/components/chat/agent-picker";
import { ChatTopBar } from "@/components/chat/chat-header";
import { getSessionUser } from "@/lib/auth";
import { listChatAgents } from "@/lib/queries-groups";

export default async function NewChatPage() {
  const user = await getSessionUser(await headers());
  if (!user) redirect("/login");
  const agents = await listChatAgents(user);

  return (
    <>
      <ChatTopBar>
        <span className="text-[14px] font-medium">New chat</span>
      </ChatTopBar>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center-safe gap-6 overflow-y-auto px-4 py-8">
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight">
            Who do you want to talk to?
          </h1>
          <p className="mt-1.5 text-[13.5px] text-muted-foreground">
            Pick an agent to start a chat.
          </p>
        </div>
        <AgentPicker agents={agents} />
      </div>
    </>
  );
}
