import type { UIMessage } from "@agentlathe/runner/chat-ui";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunEvaluationView } from "@/lib/queries";
import { RunTry } from "./run-try";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type Props = ComponentProps<typeof RunTry>;

const message: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Where is order 1?" }],
};

const verdict = (status: RunEvaluationView["status"]): RunEvaluationView => ({
  id: "e1",
  criterionId: "k1",
  questionSnapshot: "Does it give the date?",
  currentQuestion: "Does it give the date?",
  criterionActive: true,
  status,
  pPass: 0.1,
  skipReason: null,
  error: null,
  reviewedVerdict: null,
});

const outcome = (text: string): Props["original"] => ({
  answer: [{ id: "a1", role: "assistant", parts: [{ type: "text", text }] }],
  durationMs: 4100,
  tokens: 3204,
  error: null,
  evaluations: [],
});

function stream(chunks: object[]): Response {
  return new Response(
    `${[{ type: "start", messageId: "a9" }, ...chunks]
      .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
      .join("")}data: [DONE]\n\n`,
    {
      headers: {
        "content-type": "text/event-stream",
        "x-thread-id": "thread-1",
      },
    },
  );
}

const text = (delta: string) => [
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta },
  { type: "text-end", id: "t1" },
];

const call = (toolCallId: string, input: object) => ({
  type: "tool-input-available",
  toolCallId,
  toolName: "order",
  input,
});

const finish = (runId: string) => [
  { type: "finish", finishReason: "stop" },
  { type: "data-run", data: { runId } },
];

const fetchMock = vi.fn();

function renderTry(props: Partial<Props> = {}) {
  const element = (changed: Partial<Props>) => (
    <RunTry
      runId="run-1"
      message={message}
      earlierMessages={0}
      hasDraft
      agentActive
      outdated={false}
      recorded={['order {"id":1}']}
      callsNotKept={false}
      original={outcome("It was sent.")}
      latest={null}
      {...changed}
    />
  );
  const { rerender } = render(element(props));
  return {
    rerender: (changed: Partial<Props>) =>
      rerender(element({ ...props, ...changed })),
  };
}

const draftColumn = () => within(screen.getByRole("region", { name: "Draft" }));
const bodyOf = (index: number) =>
  JSON.parse(fetchMock.mock.calls[index][1].body);

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("RunTry", () => {
  it("runs the draft, marks recorded results and judges it with the original's criteria", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(
        stream([
          call("c1", { id: 1 }),
          { type: "tool-output-available", toolCallId: "c1", output: "sent" },
          ...text("Sent on Monday."),
          ...finish("run-2"),
        ]),
      )
      .mockResolvedValueOnce(Response.json({ evaluations: [] }));
    renderTry({
      original: { ...outcome("It was sent."), evaluations: [verdict("fail")] },
    });

    await user.click(screen.getByRole("button", { name: "Run the draft" }));

    expect(
      await draftColumn().findByText("Sent on Monday."),
    ).toBeInTheDocument();
    expect(draftColumn().getByText("Recorded result")).toBeInTheDocument();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/runs/run-1/try");
    expect(bodyOf(0)).toEqual({});
    expect(fetchMock.mock.calls[1][0]).toBe("/api/runs/run-2/evaluate");
    expect(bodyOf(1)).toEqual({ criterionIds: ["k1"] });
  });

  it("asks before a call with no recorded result, and goes on with the answer in the same thread", async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(
        stream([
          call("c1", { id: 2 }),
          {
            type: "tool-approval-request",
            toolCallId: "c1",
            approvalId: "p1",
          },
          ...finish("run-2"),
        ]),
      )
      .mockResolvedValueOnce(
        stream([...text("I could not check it."), ...finish("run-3")]),
      );
    renderTry();

    await user.click(screen.getByRole("button", { name: "Run the draft" }));
    await user.click(await screen.findByRole("button", { name: "Skip it" }));

    expect(
      await draftColumn().findByText("I could not check it."),
    ).toBeInTheDocument();
    expect(bodyOf(1)).toMatchObject({
      threadId: "thread-1",
      paused: {
        role: "assistant",
        parts: [
          {
            type: "tool-order",
            state: "approval-responded",
            approval: { id: "p1", approved: false },
          },
          { type: "data-run" },
        ],
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits for every paused call to be answered, and never goes on by itself after a repeated denial", async () => {
    const user = userEvent.setup();
    const ask = (id: string) => [
      call(id, { id }),
      { type: "tool-approval-request", toolCallId: id, approvalId: `p-${id}` },
    ];
    fetchMock
      .mockResolvedValueOnce(
        stream([...ask("c1"), ...ask("c2"), ...finish("run-2")]),
      )
      .mockResolvedValueOnce(
        stream([
          { type: "tool-output-denied", toolCallId: "c1" },
          { type: "tool-output-available", toolCallId: "c2", output: "sent" },
          { type: "start-step" },
          call("c3", { id: 3 }),
          {
            type: "tool-approval-request",
            toolCallId: "c3",
            approvalId: "p-c3",
            isAutomatic: true,
          },
          {
            type: "tool-approval-response",
            approvalId: "p-c3",
            approved: false,
          },
          { type: "finish-step" },
          ...finish("run-3"),
        ]),
      );
    renderTry();

    await user.click(screen.getByRole("button", { name: "Run the draft" }));
    await user.click(
      (await screen.findAllByRole("button", { name: "Skip it" }))[0],
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Run it for real" }));
    expect(await draftColumn().findByText("Ran for real")).toBeInTheDocument();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(draftColumn().getAllByText("Denied")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("opens on the last try, with its numbers and verdicts", () => {
    renderTry({
      latest: {
        ...outcome("Sent on Monday."),
        evaluations: [verdict("pass")],
        runId: "run-2",
        threadId: "thread-1",
        mcpFailures: [],
      },
    });

    expect(draftColumn().getByText("Sent on Monday.")).toBeInTheDocument();
    expect(draftColumn().getByText("4.1s · 3,204 tokens")).toBeInTheDocument();
    expect(draftColumn().getByText("Pass")).toBeInTheDocument();
    expect(
      draftColumn().getByRole("link", { name: "Open run" }),
    ).toHaveAttribute("href", "/runs/run-2");
    expect(
      draftColumn().getByRole("button", { name: "Try again" }),
    ).toBeEnabled();
  });

  it("shows why a try failed, as its run recorded it, and links to that run", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      stream([
        { type: "data-run", data: { runId: "run-2" } },
        { type: "error", errorText: "An error occurred." },
      ]),
    );
    const { rerender } = renderTry();

    await user.click(screen.getByRole("button", { name: "Run the draft" }));
    expect(
      await draftColumn().findByText("An error occurred."),
    ).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
    rerender({
      latest: {
        ...outcome(""),
        error: "No endpoints found for vendor/typo.",
        runId: "run-2",
        threadId: "thread-1",
        mcpFailures: [],
      },
    });

    expect(
      draftColumn().getByText("No endpoints found for vendor/typo."),
    ).toBeInTheDocument();
    expect(
      draftColumn().getByRole("link", { name: "Open run" }),
    ).toHaveAttribute("href", "/runs/run-2");
  });

  it("says when the last try is older than the draft", () => {
    renderTry({
      outdated: true,
      latest: {
        ...outcome("Sent on Monday."),
        runId: "run-2",
        threadId: "thread-1",
        mcpFailures: [],
      },
    });

    expect(
      draftColumn().getByText(/The draft was saved again after this answer/),
    ).toBeInTheDocument();
  });

  it("cannot run without a draft, and says when the calls were not kept", () => {
    renderTry({ hasDraft: false, callsNotKept: true });

    expect(
      screen.getByRole("button", { name: "Run the draft" }),
    ).toBeDisabled();
    expect(screen.getByText(/This agent has no draft/)).toBeInTheDocument();
    expect(
      screen.getByText(/The calls of this run were not kept/),
    ).toBeInTheDocument();
  });

  it("cannot run while the agent is inactive, and says so", () => {
    renderTry({ agentActive: false });

    expect(
      screen.getByRole("button", { name: "Run the draft" }),
    ).toBeDisabled();
    expect(screen.getByText(/This agent is inactive/)).toBeInTheDocument();
    expect(screen.queryByText(/has no draft/)).not.toBeInTheDocument();
  });

  it("says why an original that waits for an approval has no answer", () => {
    renderTry({
      original: {
        ...outcome(""),
        answer: [
          {
            id: "a1",
            role: "assistant",
            parts: [
              {
                type: "tool-wipe",
                toolCallId: "c1",
                state: "approval-requested",
                input: {},
                approval: { id: "ap1" },
              },
            ],
          },
        ],
      },
    });

    expect(
      screen.getByText("This run stopped to ask for approval of wipe."),
    ).toBeInTheDocument();
  });
});
