import { describe, expect, it } from "vitest";
import { chatDateGroup, groupChatsByDate } from "./chat-groups";

const now = new Date(2026, 10, 29, 9, 30);
const at = (month: number, day: number, hour = 12) =>
  new Date(2026, month, day, hour);

describe("chatDateGroup", () => {
  it("counts calendar days, not 24-hour spans", () => {
    expect(chatDateGroup(at(10, 29, 0), now)).toBe("Today");
    expect(chatDateGroup(at(10, 28, 23), now)).toBe("Yesterday");
    expect(chatDateGroup(at(10, 23), now)).toBe("Previous 7 days");
    expect(chatDateGroup(at(10, 22), now)).toBe("Previous 30 days");
    expect(chatDateGroup(at(9, 31), now)).toBe("Previous 30 days");
    expect(chatDateGroup(at(9, 30), now)).toBe("Older");
  });

  it("puts a date from the future, a skewed clock, in today", () => {
    expect(chatDateGroup(at(10, 30), now)).toBe("Today");
  });
});

describe("groupChatsByDate", () => {
  it("keeps the order inside each group and skips empty groups", () => {
    const chats = [
      { id: "a", updatedAt: at(10, 29) },
      { id: "b", updatedAt: at(10, 20) },
      { id: "c", updatedAt: at(10, 29, 1) },
      { id: "d", updatedAt: at(1, 1) },
    ];
    expect(
      groupChatsByDate(chats, now).map((group) => [
        group.label,
        group.chats.map((chat) => chat.id),
      ]),
    ).toEqual([
      ["Today", ["a", "c"]],
      ["Previous 30 days", ["b"]],
      ["Older", ["d"]],
    ]);
  });
});
