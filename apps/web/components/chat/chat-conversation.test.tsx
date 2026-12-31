import type { UIMessage } from "@agentlathe/runner/chat-ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ChatConversation } from "./chat-conversation";

const question = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Clean it" }],
} as UIMessage;

const answer = (parts: unknown[]) =>
  ({ id: "a1", role: "assistant", parts }) as UIMessage;

const activity = (state: string) => ({
  type: "data-activity",
  id: "c1",
  data: { kind: "tool", name: "Clean", state },
});

function show(messages: UIMessage[], running = false) {
  render(
    <ChatConversation
      chatId="chat-1"
      agent={{ name: "Cleaner", slug: "cleaner", description: null }}
      initialMessages={messages}
      available
      running={running}
      acceptsImages={false}
      feedback={{}}
    />,
  );
}

const tryAgain = () => screen.queryByRole("button", { name: "Try again" });

afterEach(() => vi.unstubAllGlobals());

describe("an answer that was cut off", () => {
  it("says a restart cut it, names what may be repeated, and asks again with the last message", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    show([
      question,
      answer([
        activity("interrupted"),
        { type: "data-interrupted", data: { cause: "restart" } },
      ]),
    ]);

    expect(
      screen.getByText(/cut off by a restart. It had already used Clean/),
    ).toBeInTheDocument();
    await userEvent.click(tryAgain() as HTMLElement);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(JSON.parse(init.body).message.id).toBe("u1");
  });

  it("shows why the server refused a message, and not that it may have acted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "You have reached your limit." },
          { status: 429 },
        ),
      ),
    );
    show([question]);
    await userEvent.click(tryAgain() as HTMLElement);

    expect(
      await screen.findByText("You have reached your limit."),
    ).toBeInTheDocument();
    expect(tryAgain()).toBeNull();
  });

  it("keeps what was edited when the server refuses it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "You have reached your limit." },
          { status: 429 },
        ),
      ),
    );
    show([question, answer([{ type: "text", text: "Ok" }])]);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const editor = screen.getByLabelText("Edit your message");
    await userEvent.clear(editor);
    await userEvent.type(editor, "A better question");
    const send = screen
      .getAllByRole("button", { name: "Send" })
      .find((button) => !button.hasAttribute("disabled"));
    await userEvent.click(send as HTMLElement);

    expect(await screen.findByDisplayValue("A better question")).toBeVisible();
    expect(screen.getByText("Ok")).toBeInTheDocument();
  });

  it("does not refresh while the server is down, and does once it is back", async () => {
    vi.useFakeTimers();
    try {
      let up = false;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          if (!up) throw new TypeError("fetch failed");
          return new Response("ok");
        }),
      );
      refresh.mockClear();
      show([question], true);
      await vi.advanceTimersByTimeAsync(7000);
      expect(refresh).not.toHaveBeenCalled();
      up = true;
      await vi.advanceTimersByTimeAsync(3000);
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers to try again a message that got no answer", () => {
    show([question]);
    expect(screen.getByText(/got no answer/)).toBeInTheDocument();
    expect(tryAgain()).toBeInTheDocument();
  });

  it("says nothing while the agent still answers, or after a whole answer", () => {
    show([question, answer([activity("running")])], true);
    expect(tryAgain()).toBeNull();
    show([question, answer([activity("done"), { type: "text", text: "Ok" }])]);
    expect(tryAgain()).toBeNull();
  });
});
