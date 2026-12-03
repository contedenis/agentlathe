import { getInputModalities } from "@agentlathe/runner";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatHeader } from "@/components/chat/chat-header";
import { isUuid } from "@/lib/api-helpers";
import { getSessionUser } from "@/lib/auth";
import { messagesForClient } from "@/lib/chat-activity";
import { isChatRunning } from "@/lib/chat-runs";
import { chatToolDescriber } from "@/lib/chat-tools";
import { getChat, listChatMessages, listFolders } from "@/lib/chats";
import { chatAgentIdsFor } from "@/lib/queries-groups";
import { listChatFeedback } from "@/lib/run-feedback";

export default async function ChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getSessionUser(await headers());
  if (!user) redirect("/login");
  if (!isUuid(id)) notFound();

  const chat = await getChat(user.id, id);
  if (!chat) notFound();
  const [messages, feedback, visible, folders, modalities, describe] =
    await Promise.all([
      listChatMessages(chat.id),
      listChatFeedback(chat.id),
      chatAgentIdsFor(user),
      listFolders(user.id),
      chat.agentModel ? getInputModalities(chat.agentModel) : null,
      chatToolDescriber(chat.agentId),
    ]);
  const agent =
    chat.agentName && chat.agentSlug
      ? {
          name: chat.agentName,
          slug: chat.agentSlug,
          description: chat.agentDescription,
        }
      : null;

  return (
    <>
      <ChatHeader
        chat={{
          id: chat.id,
          title: chat.title,
          pinned: chat.pinned,
          folderId: chat.folderId,
        }}
        agent={agent}
        folders={folders}
      />
      <ChatConversation
        key={chat.id}
        chatId={chat.id}
        agent={agent}
        initialMessages={messagesForClient(messages, describe, {
          reasoning: chat.agentShowReasoning === true,
        })}
        available={!!chat.agentId && visible.includes(chat.agentId)}
        running={isChatRunning(chat.id)}
        acceptsImages={modalities === null || modalities.includes("image")}
        feedback={feedback}
      />
    </>
  );
}
