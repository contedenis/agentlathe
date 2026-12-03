export const CHAT_DATE_GROUPS = [
  "Today",
  "Yesterday",
  "Previous 7 days",
  "Previous 30 days",
  "Older",
] as const;

export type ChatDateGroup = (typeof CHAT_DATE_GROUPS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

export function chatDateGroup(updatedAt: Date, now: Date): ChatDateGroup {
  const days = Math.round((startOfDay(now) - startOfDay(updatedAt)) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  if (days < 30) return "Previous 30 days";
  return "Older";
}

export function groupChatsByDate<T extends { updatedAt: Date }>(
  chats: T[],
  now: Date,
): { label: ChatDateGroup; chats: T[] }[] {
  const groups = new Map<ChatDateGroup, T[]>();
  for (const chat of chats) {
    const label = chatDateGroup(new Date(chat.updatedAt), now);
    groups.set(label, [...(groups.get(label) ?? []), chat]);
  }
  return CHAT_DATE_GROUPS.flatMap((label) => {
    const inGroup = groups.get(label);
    return inGroup ? [{ label, chats: inGroup }] : [];
  });
}
