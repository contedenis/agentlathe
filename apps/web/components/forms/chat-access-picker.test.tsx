import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { MemoryType } from "@/lib/memory-settings";
import {
  type AgentChatConfig,
  ChatAccessPicker,
  EMPTY_CHAT_CONFIG,
} from "./chat-access-picker";

const GROUPS = [
  { id: "g1", name: "Support" },
  { id: "g2", name: "Human resources" },
];

function Harness({
  memoryType,
  start = EMPTY_CHAT_CONFIG,
}: {
  memoryType: MemoryType;
  start?: AgentChatConfig;
}) {
  const [value, setValue] = useState(start);
  return (
    <>
      <ChatAccessPicker
        value={value}
        onChange={setValue}
        groups={GROUPS}
        memoryType={memoryType}
      />
      <output>{JSON.stringify(value)}</output>
    </>
  );
}

describe("ChatAccessPicker", () => {
  it("lists the groups only when publishing to some of them", async () => {
    const user = userEvent.setup();
    render(<Harness memoryType="none" />);

    expect(screen.queryByRole("checkbox", { name: "Support" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: /Some groups/ }));
    await user.click(screen.getByRole("checkbox", { name: "Human resources" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      '{"access":"groups","groupIds":["g2"]}',
    );
  });

  it("warns that a shared memory crosses people once the agent is in the chat", async () => {
    const user = userEvent.setup();
    render(<Harness memoryType="agent" />);

    expect(screen.queryByText(/can reach someone else/)).toBeNull();
    await user.click(screen.getByRole("radio", { name: /Everyone/ }));
    expect(screen.getByText(/can reach someone else/)).toBeInTheDocument();
  });

  it("says a custom-key memory is not used in the chat", () => {
    render(
      <Harness
        memoryType="custom"
        start={{ access: "everyone", groupIds: [] }}
      />,
    );
    expect(screen.getByText(/runs without its memory/)).toBeInTheDocument();
  });
});
