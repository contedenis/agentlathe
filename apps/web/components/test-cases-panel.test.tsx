import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import type { TestCaseRow, TestRunState, UnmarkedTool } from "@/lib/test-runs";
import { TestCasesPanel } from "./test-cases-panel";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

const RUN_URL = "/api/agents/a1/test-cases/run";
const SAVED = "2026-12-28T09:00:00.000Z";
const ANSWERED = "2026-12-28T10:00:05.000Z";
const getOrder: UnmarkedTool = {
  name: "get_order",
  server: null,
  origin: { toolId: "t1" },
  marked: false,
};

const result = (
  status: NonNullable<TestCaseRow["draft"]>["status"],
  extra: Partial<NonNullable<TestCaseRow["draft"]>> = {},
) => ({
  status,
  reviewed: false,
  answeredAt: ANSWERED,
  error: null,
  costUsd: null,
  unmarkedTools: [],
  ...extra,
});

const testCase = (overrides: Partial<TestCaseRow> = {}): TestCaseRow => ({
  id: "c1",
  kind: "failure",
  question: "Right order?",
  message: "Can I return order 1042?",
  sourceRunId: "r1",
  published: null,
  draft: null,
  ...overrides,
});

const state = (overrides: Partial<TestRunState> = {}): TestRunState => ({
  running: false,
  interrupted: false,
  total: 1,
  done: 1,
  startedAt: "2026-12-28T10:00:00.000Z",
  withDraft: true,
  publishedChanged: false,
  draftChanged: false,
  ...overrides,
});

function renderPanel(
  props: Partial<React.ComponentProps<typeof TestCasesPanel>> = {},
) {
  return render(
    <TestCasesPanel
      agentId="a1"
      draftSavedAt={SAVED}
      cases={[testCase()]}
      run={null}
      {...props}
    />,
  );
}

const group = (name: string) =>
  within(screen.getByRole("heading", { name }).parentElement as HTMLElement);

describe("TestCasesPanel", () => {
  it("offers nothing to run without cases", () => {
    renderPanel({ cases: [] });
    expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull();
  });

  it("says how to get cases without runs, and opens the form to write one", async () => {
    renderPanel({ cases: [] });
    expect(
      screen.getByText(/Write one, or ask the builder for some/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Write a case" }));
    expect(
      await screen.findByRole("dialog", { name: "Write a test case" }),
    ).toBeVisible();
  });

  const writtenCase = (overrides: Partial<TestCaseRow> = {}) =>
    testCase({ kind: "written", sourceRunId: null, ...overrides });
  const openCase = () =>
    userEvent.click(
      screen.getByRole("button", { name: /Can I return order 1042/ }),
    );

  it("says a written case has not run, and talks of no original answer or run", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      original: [],
      published: null,
      draft: null,
    });
    renderPanel({ cases: [writtenCase()] });
    expect(screen.getByRole("heading", { name: "Not run yet" })).toBeVisible();
    expect(screen.getByText("Right order?")).toBeVisible();
    await openCase();
    expect(await screen.findByText("Not run yet.")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Original answer" }),
    ).toBeNull();
    expect(screen.queryByText("Open the original run")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/its message, its question/)).toBeVisible();
    expect(dialog.queryByText(/The run it came from/)).toBeNull();
  });

  it("shows only the answers it has of a written case stopped before the draft", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      original: [],
      published: {
        messages: [
          {
            id: "m1",
            role: "assistant",
            parts: [{ type: "text", text: "No." }],
          },
        ],
        sources: {},
        durationMs: 1000,
        tokens: 10,
      },
      draft: null,
    });
    renderPanel({
      run: state(),
      cases: [writtenCase({ published: result("fail") })],
    });
    await openCase();
    expect(
      await screen.findByRole("region", { name: "Published" }),
    ).toHaveTextContent("No.");
    expect(screen.getByRole("region", { name: "Draft" })).toHaveTextContent(
      "Not run yet.",
    );
    expect(
      screen.queryByRole("region", { name: "Original answer" }),
    ).toBeNull();
  });

  it.each(["written", "failure"] as const)(
    "shows the whole message of a %s case, and what passes and fails, once it is open",
    async (kind) => {
      const row = testCase({ kind, message: "x".repeat(2000) });
      vi.mocked(apiRequest).mockResolvedValue({
        message: `${row.message} and the end.`,
        passDescription: "It reads order 1042.",
        failDescription: "It reads another one.",
        original: [],
        published: null,
        draft: null,
      });
      renderPanel({ cases: [row] });
      expect(screen.getByText(row.message)).toHaveClass(
        "line-clamp-2",
        "group-data-[panel-open]:line-clamp-none",
      );
      await userEvent.click(screen.getByRole("button", { name: /^x+/ }));
      expect(await screen.findByText(/and the end\.$/)).toBeVisible();
      expect(screen.getByText("Passes when")).toBeVisible();
      expect(screen.getByText("It reads order 1042.")).toBeVisible();
      expect(screen.getByText("Fails when")).toBeVisible();
      expect(screen.getByText("It reads another one.")).toBeVisible();
    },
  );

  it("does not repeat a message it already shows whole, nor name descriptions it lacks", async () => {
    const row = writtenCase();
    vi.mocked(apiRequest).mockResolvedValue({
      message: row.message,
      passDescription: null,
      failDescription: null,
      original: [],
      published: null,
      draft: null,
    });
    renderPanel({ cases: [row] });
    await openCase();
    await screen.findByText("Not run yet.");
    expect(screen.getAllByText(row.message)).toHaveLength(1);
    expect(screen.queryByText("Passes when")).toBeNull();
    expect(screen.queryByText("Fails when")).toBeNull();
  });

  it("lists the cases without groups before the first run", () => {
    renderPanel();
    expect(screen.getByText("Can I return order 1042?")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Not run yet" })).toBeNull();
  });

  it("runs with the draft, or the published agent when there is none", async () => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    const { unmount } = renderPanel();
    await userEvent.click(
      screen.getByRole("button", { name: "Run with the draft" }),
    );
    expect(apiRequest).toHaveBeenCalledWith(RUN_URL, {
      method: "POST",
      body: "{}",
    });
    expect(refresh).toHaveBeenCalled();
    unmount();
    renderPanel({ draftSavedAt: null });
    expect(screen.getByRole("button", { name: "Run the cases" })).toBeVisible();
  });

  it("puts each case in one group under a one-line result", () => {
    renderPanel({
      run: state(),
      cases: [
        testCase({
          published: result("fail"),
          draft: result("pass"),
          message: "fixed one",
        }),
        testCase({
          id: "c2",
          kind: "good",
          question: null,
          published: result("pass"),
          draft: result("fail"),
          message: "broken one",
        }),
        testCase({
          id: "c3",
          published: result("pass"),
          draft: result("error", { error: "model is down" }),
          message: "errored one",
        }),
      ],
    });
    expect(
      screen.getByText("The draft fixes 1 of 1 failure and breaks 1 case"),
    ).toBeVisible();
    expect(group("Fixed").getByText("fixed one")).toBeVisible();
    expect(group("Broken by the draft").getByText("broken one")).toBeVisible();
    expect(
      group("Needs a look").getByText("It could not run: model is down"),
    ).toBeVisible();
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual(["Broken by the draft", "Needs a look", "Fixed"]);
  });

  it("shows the progress, refreshes while it runs and can be stopped", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPanel({ run: state({ running: true, done: 3, total: 10 }) });
    expect(screen.getByText(/3 of 10 done/)).toBeVisible();
    vi.advanceTimersByTime(3000);
    expect(refresh).toHaveBeenCalledOnce();
    vi.useRealTimers();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(apiRequest).toHaveBeenCalledWith(RUN_URL, { method: "DELETE" });
  });

  it("marks the tool a case needed and repeats the cases that waited for it", async () => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    const other: UnmarkedTool = {
      name: "list_orders",
      server: "Orders",
      origin: { serverId: "s1", toolName: "list_orders" },
      marked: false,
    };
    const waiting = (id: string, unmarkedTools: UnmarkedTool[]) =>
      testCase({
        id,
        published: result("fail"),
        draft: result("unchecked", { unmarkedTools }),
      });
    renderPanel({
      run: state(),
      cases: [
        waiting("c1", [getOrder]),
        waiting("c2", [getOrder]),
        waiting("c3", [getOrder, other]),
      ],
    });
    expect(screen.getByText(/These 3 cases needed/)).toBeVisible();
    expect(screen.getByText(/This case needed/)).toHaveTextContent(
      "This case needed new data from list_orders (Orders).",
    );
    await userEvent.click(
      screen.getAllByRole("button", { name: "Only reads, try again" })[0],
    );
    expect(vi.mocked(apiRequest).mock.calls).toEqual([
      [
        "/api/tools/t1",
        { method: "PATCH", body: JSON.stringify({ readOnly: true }) },
      ],
      [
        RUN_URL,
        { method: "POST", body: JSON.stringify({ caseIds: ["c1", "c2"] }) },
      ],
    ]);
  });

  it("only offers to repeat a case whose tool was marked since", async () => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    renderPanel({
      run: state(),
      cases: [
        testCase({
          published: result("fail"),
          draft: result("unchecked", {
            unmarkedTools: [{ ...getOrder, marked: true }],
          }),
        }),
      ],
    });
    expect(screen.queryByText(/Does that tool only/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(apiRequest).toHaveBeenCalledWith(RUN_URL, {
      method: "POST",
      body: JSON.stringify({ caseIds: ["c1"] }),
    });
  });

  it("opens a case with both answers and where each tool result came from", async () => {
    const answer = (text: string, source: "saved" | "real") => ({
      messages: [
        {
          id: `m-${source}`,
          role: "assistant" as const,
          parts: [
            {
              type: "tool-get_order",
              toolCallId: `c-${source}`,
              state: "output-available",
              input: {},
              output: "ok",
            },
            { type: "text", text },
          ],
        },
      ],
      sources: { [`c-${source}`]: source },
      durationMs: 1200,
      tokens: 40,
    });
    vi.mocked(apiRequest).mockResolvedValue({
      original: [],
      published: answer("Not found.", "saved"),
      draft: answer("You can return it.", "real"),
    });
    renderPanel({
      run: state(),
      cases: [testCase({ published: result("fail"), draft: result("pass") })],
    });
    await userEvent.click(
      screen.getByRole("button", { name: /Can I return order 1042/ }),
    );
    const draft = within(await screen.findByRole("region", { name: "Draft" }));
    expect(draft.getByText("Called for real")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Published" })).getByText(
        "Recorded result",
      ),
    ).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith("/api/agents/a1/test-cases/c1");
  });

  const nothingYet = {
    original: [
      {
        id: "o1",
        role: "assistant" as const,
        parts: [{ type: "text" as const, text: "Card and transfer." }],
      },
    ],
    published: null,
    draft: null,
  };

  it("lets a person settle what the judge was not sure of, next to the original", async () => {
    vi.mocked(apiRequest).mockResolvedValue(nothingYet);
    renderPanel({
      run: state(),
      cases: [
        testCase({
          kind: "good",
          question: null,
          published: result("pass"),
          draft: result("needs_review"),
        }),
      ],
    });
    await userEvent.click(
      screen.getByRole("button", { name: /The judge is not sure/ }),
    );
    expect(
      await screen.findByRole("region", { name: "Original answer" }),
    ).toHaveTextContent("Card and transfer.");
    await userEvent.click(screen.getByRole("button", { name: "It's right" }));
    expect(apiRequest).toHaveBeenLastCalledWith(
      "/api/agents/a1/test-cases/c1",
      {
        method: "PATCH",
        body: JSON.stringify({
          side: "draft",
          answeredAt: ANSWERED,
          verdict: "pass",
        }),
      },
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("can take back what a person decided", async () => {
    vi.mocked(apiRequest).mockResolvedValue(nothingYet);
    renderPanel({
      run: state(),
      cases: [
        testCase({
          published: result("fail"),
          draft: result("pass", { reviewed: true }),
        }),
      ],
    });
    await userEvent.click(
      group("Fixed").getByRole("button", { name: /Can I return order/ }),
    );
    expect(screen.queryByRole("button", { name: "It's right" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(apiRequest).toHaveBeenLastCalledWith(
      "/api/agents/a1/test-cases/c1",
      {
        method: "PATCH",
        body: JSON.stringify({
          side: "draft",
          answeredAt: ANSWERED,
          verdict: null,
        }),
      },
    );
  });

  it("repeats a case that could not run", async () => {
    vi.mocked(apiRequest).mockResolvedValue(nothingYet);
    renderPanel({
      run: state(),
      cases: [
        testCase({
          published: result("fail"),
          draft: result("error", { error: "model is down" }),
        }),
      ],
    });
    await userEvent.click(
      screen.getByRole("button", { name: /model is down/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(apiRequest).toHaveBeenLastCalledWith(RUN_URL, {
      method: "POST",
      body: JSON.stringify({ caseIds: ["c1"] }),
    });
  });

  it("loads a case again when it has a new answer with the same result", async () => {
    vi.mocked(apiRequest).mockResolvedValue(nothingYet);
    const props = {
      agentId: "a1",
      draftSavedAt: SAVED,
      run: state(),
    };
    const caseOf = (answeredAt: string) => [
      testCase({
        published: result("fail"),
        draft: result("fail", { answeredAt }),
      }),
    ];
    const { rerender } = render(
      <TestCasesPanel {...props} cases={caseOf(ANSWERED)} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Can I return order/ }),
    );
    expect(apiRequest).toHaveBeenCalledTimes(1);
    rerender(
      <TestCasesPanel {...props} cases={caseOf("2026-12-28T11:00:00.000Z")} />,
    );
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it("says when the result is not about the draft as it is now", () => {
    const cases = [
      testCase({ published: result("fail"), draft: result("pass") }),
    ];
    const { rerender } = renderPanel({
      cases,
      run: state({ draftChanged: true }),
    });
    expect(screen.getByText(/The draft changed after this run/)).toBeVisible();
    rerender(
      <TestCasesPanel
        agentId="a1"
        draftSavedAt={null}
        cases={cases}
        run={state()}
      />,
    );
    expect(screen.getByText(/was published or discarded/)).toBeVisible();
    rerender(
      <TestCasesPanel
        agentId="a1"
        draftSavedAt={null}
        cases={cases}
        run={state({ withDraft: false, publishedChanged: true })}
      />,
    );
    expect(
      screen.getByText(/The published agent changed after this run/),
    ).toBeVisible();
  });

  it("compares what the answers cost, only with a draft and nothing running", () => {
    const cases = [
      testCase({
        published: result("fail", { costUsd: 0.12 }),
        draft: result("pass", { costUsd: 0.08 }),
      }),
    ];
    const line =
      "Cost of the agent's answers to 1 case: published $0.12, draft $0.08 (−33%). The judge is not included.";
    const { rerender } = renderPanel({ cases, run: state() });
    expect(screen.getByText(line)).toBeVisible();
    const shown = (draftSavedAt: string | null, run: TestRunState) => {
      rerender(
        <TestCasesPanel
          agentId="a1"
          draftSavedAt={draftSavedAt}
          cases={cases}
          run={run}
        />,
      );
      return screen.queryByText(/^Cost of/);
    };
    expect(shown(SAVED, state({ running: true }))).toBeNull();
    expect(shown(SAVED, state({ withDraft: false }))).toBeNull();
    expect(shown(null, state())).toBeNull();
  });

  it("says when the last run was cut short, and why starting one failed", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("Already running."));
    renderPanel({ run: state({ interrupted: true }) });
    expect(screen.getByText(/was cut short/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^Run/ }));
    expect(toast.error).toHaveBeenCalledWith("Already running.");
  });
});
