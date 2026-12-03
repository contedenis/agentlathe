import { agents, chatFolders, chatMessages, chats, db } from "@agentlathe/db";
import type { UIMessage } from "@agentlathe/runner/chat-ui";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";

export const DEFAULT_CHAT_TITLE = "New chat";
const TITLE_LENGTH = 60;

export function titleFrom(message: UIMessage): string | null {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > TITLE_LENGTH
    ? `${text.slice(0, TITLE_LENGTH - 1).trimEnd()}…`
    : text;
}

export async function createChat(userId: string, agentId: string) {
  const [created] = await db
    .insert(chats)
    .values({ userId, agentId })
    .returning({ id: chats.id });
  return created;
}

export async function listChats(userId: string) {
  return db
    .select({
      id: chats.id,
      title: chats.title,
      agentName: agents.name,
      folderId: chats.folderId,
      pinned: chats.pinned,
      updatedAt: chats.updatedAt,
    })
    .from(chats)
    .leftJoin(agents, eq(agents.id, chats.agentId))
    .where(eq(chats.userId, userId))
    .orderBy(desc(chats.updatedAt));
}

export async function listFolders(userId: string) {
  return db
    .select({ id: chatFolders.id, name: chatFolders.name })
    .from(chatFolders)
    .where(eq(chatFolders.userId, userId))
    .orderBy(asc(chatFolders.name));
}

export type FolderRow = Awaited<ReturnType<typeof listFolders>>[number];

async function ownsFolder(userId: string, folderId: string) {
  const [row] = await db
    .select({ id: chatFolders.id })
    .from(chatFolders)
    .where(and(eq(chatFolders.id, folderId), eq(chatFolders.userId, userId)))
    .limit(1);
  return !!row;
}

export async function updateChat(
  userId: string,
  chatId: string,
  changes: { title?: string; pinned?: boolean; folderId?: string | null },
): Promise<"ok" | "not-found" | "bad-folder"> {
  if (changes.folderId && !(await ownsFolder(userId, changes.folderId)))
    return "bad-folder";
  const updated = await db
    .update(chats)
    .set(changes)
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    .returning({ id: chats.id });
  return updated.length > 0 ? "ok" : "not-found";
}

export async function deleteChat(userId: string, chatId: string) {
  const deleted = await db
    .delete(chats)
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    .returning({ id: chats.id });
  return deleted.length > 0;
}

export async function createFolder(userId: string, name: string) {
  const [created] = await db
    .insert(chatFolders)
    .values({ userId, name })
    .returning({ id: chatFolders.id });
  return created;
}

export async function renameFolder(
  userId: string,
  folderId: string,
  name: string,
) {
  const updated = await db
    .update(chatFolders)
    .set({ name })
    .where(and(eq(chatFolders.id, folderId), eq(chatFolders.userId, userId)))
    .returning({ id: chatFolders.id });
  return updated.length > 0;
}

export async function deleteFolder(userId: string, folderId: string) {
  const deleted = await db
    .delete(chatFolders)
    .where(and(eq(chatFolders.id, folderId), eq(chatFolders.userId, userId)))
    .returning({ id: chatFolders.id });
  return deleted.length > 0;
}

export async function deleteMessagesFrom(chatId: string, messageId: string) {
  const [from] = await db
    .select({ seq: chatMessages.seq })
    .from(chatMessages)
    .where(
      and(eq(chatMessages.chatId, chatId), eq(chatMessages.id, messageId)),
    );
  if (!from) return;
  await db
    .delete(chatMessages)
    .where(
      and(eq(chatMessages.chatId, chatId), gte(chatMessages.seq, from.seq)),
    );
}

export type ChatListRow = Awaited<ReturnType<typeof listChats>>[number];

export async function getChat(userId: string, chatId: string) {
  const [row] = await db
    .select({
      id: chats.id,
      title: chats.title,
      agentId: chats.agentId,
      agentName: agents.name,
      agentSlug: agents.slug,
      agentDescription: agents.description,
      agentModel: agents.model,
      agentShowReasoning: agents.showReasoning,
      pinned: chats.pinned,
      folderId: chats.folderId,
    })
    .from(chats)
    .leftJoin(agents, eq(agents.id, chats.agentId))
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    .limit(1);
  return row;
}

export async function listChatMessages(chatId: string): Promise<UIMessage[]> {
  const rows = await db
    .select({
      id: chatMessages.id,
      role: chatMessages.role,
      parts: chatMessages.parts,
    })
    .from(chatMessages)
    .where(eq(chatMessages.chatId, chatId))
    .orderBy(asc(chatMessages.seq));
  return rows as UIMessage[];
}

export async function saveChatMessages(
  chatId: string,
  messages: UIMessage[],
  runId: string | null = null,
): Promise<void> {
  if (messages.length === 0) return;
  await db.transaction(async (tx) => {
    for (const message of messages)
      await tx
        .insert(chatMessages)
        .values({
          chatId,
          id: message.id,
          role: message.role,
          parts: message.parts,
          runId,
        })
        .onConflictDoUpdate({
          target: [chatMessages.chatId, chatMessages.id],
          set: {
            parts: message.parts,
            runId: sql`coalesce(excluded.run_id, ${chatMessages.runId})`,
          },
        });
    await tx
      .update(chats)
      .set({ updatedAt: new Date() })
      .where(eq(chats.id, chatId));
  });
}

export async function setTitleIfDefault(chatId: string, title: string) {
  await db
    .update(chats)
    .set({ title })
    .where(and(eq(chats.id, chatId), eq(chats.title, DEFAULT_CHAT_TITLE)));
}
