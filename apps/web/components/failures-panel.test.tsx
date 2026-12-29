import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentFailure } from "@/lib/failures";
import { apiRequest } from "@/lib/mutate";
import { FailuresPanel } from "./failures-panel";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
});

function failure(overrides: Partial<AgentFailure> = {}): AgentFailure {
  return {
    id: "f1",
    name: "Looks up the wrong order",
    runs: 2,
    verdicts: 1,
    notes: 2,
    feedback: 0,
    cases: 0,
    cameBack: false,
    latest: [
      {
        runId: "r1",
        runAt: "2026-12-20T10:00:00+00:00",
        kind: "note",
        text: "It read order 1024.",
      },
    ],
    ...overrides,
  };
}

function renderPanel(
  props: Partial<React.ComponentProps<typeof FailuresPanel>> = {},
) {
  return render(
    <FailuresPanel
      agentId="a1"
      builderConfigured
      failures={[failure()]}
      ungrouped={0}
      withoutComment={0}
      covered={[]}
      {...props}
    />,
  );
}

describe("FailuresPanel", () => {
  it("shows nothing when nothing failed", () => {
    const { container } = renderPanel({ failures: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it("counts runs, says where a failure was seen and opens its runs", async () => {
    renderPanel();
    expect(
      screen.getByText("2 runs · 1 failed verdict, 2 notes"),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: /Looks up the wrong order/ }),
    );
    expect(screen.getByText("It read order 1024.")).toBeVisible();
    expect(screen.getByRole("link", { name: /^Note/ })).toHaveAttribute(
      "href",
      "/runs/r1",
    );
    expect(screen.getByText("2 more, older")).toBeVisible();
  });

  it("counts the test cases a failure already has", () => {
    renderPanel({ failures: [failure({ cases: 2 })] });
    expect(
      screen.getByText("2 runs · 1 failed verdict, 2 notes · 2 test cases"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Add more" })).toBeVisible();
  });

  it("offers no more cases when its runs ask nothing new", () => {
    renderPanel({ failures: [failure({ cases: 2 })], covered: ["f1"] });
    expect(screen.getByText(/2 test cases/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add more" })).toBeNull();
  });

  it("keeps the failures of a single run apart", async () => {
    renderPanel({
      failures: [failure({ name: "Rude", runs: 1, verdicts: 0, notes: 1 })],
    });
    expect(
      screen.getByText("No failure has shown up in more than one run."),
    ).toBeVisible();
    expect(screen.queryByText("Rude")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Seen in one run (1)" }),
    );
    expect(screen.getByText("Rude")).toBeVisible();
  });

  it("shows a failure that came back among the ones that repeat", () => {
    renderPanel({
      failures: [failure({ runs: 1, verdicts: 0, notes: 1, cameBack: true })],
    });
    expect(screen.getByText("Looks up the wrong order")).toBeVisible();
    expect(screen.getByText(/Came back after/)).toBeVisible();
    expect(screen.queryByText(/Seen in one run/)).toBeNull();
  });

  it("groups the notes and reloads", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ grouped: 3 });
    renderPanel({ ungrouped: 3 });
    expect(screen.getByText(/3 notes not in a failure yet/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Group them" }));
    expect(apiRequest).toHaveBeenCalledWith("/api/agents/a1/failures/group", {
      method: "POST",
    });
    expect(toast.success).toHaveBeenCalledWith("Grouped 3 notes.");
    expect(refresh).toHaveBeenCalled();
  });

  it("says why when grouping fails", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("No model."));
    renderPanel({ ungrouped: 1 });
    await userEvent.click(screen.getByRole("button", { name: "Group them" }));
    expect(toast.error).toHaveBeenCalledWith("No model.");
  });

  it("asks for a builder model instead of offering the button without one", () => {
    renderPanel({ ungrouped: 2, builderConfigured: false });
    expect(screen.queryByRole("button", { name: "Group them" })).toBeNull();
    expect(screen.getByText(/choose a builder model/)).toBeVisible();
  });

  it("marks a failure as fixed once confirmed", async () => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    renderPanel();
    await userEvent.click(
      screen.getByRole("button", { name: "Mark as fixed" }),
    );
    expect(apiRequest).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("comes back if it happens in a new run");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Mark as fixed" }),
    );
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/agents/a1/failures/f1/fixed",
      {
        method: "POST",
      },
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("links the thumbs down that say nothing", () => {
    renderPanel({ withoutComment: 4 });
    expect(
      screen.getByRole("link", { name: "4 thumbs down without a comment" }),
    ).toHaveAttribute("href", "/runs?agent=a1&feedback=down");
  });
});
