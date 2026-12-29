import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import type { TestCaseSuggestions } from "@/lib/test-cases";
import { AddTestCases } from "./add-test-cases";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.resetAllMocks();
});

const run = (runId: string) => ({
  runId,
  createdAt: "2026-12-20T10:00:00.000Z",
  message: `Message ${runId}`,
  answer: `Answer ${runId}`,
  said: [],
});

const found: TestCaseSuggestions = {
  suggestions: [run("r1"), run("r2")],
  question: {
    question: "Did it look up the right order?",
    passDescription: "Right order.",
    failDescription: "Another order.",
  },
};

const bodyOf = (call: number) =>
  JSON.parse(String(vi.mocked(apiRequest).mock.calls[call][1]?.body));

describe("AddTestCases", () => {
  it("adds the runs left checked with the reviewed question", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce(found)
      .mockResolvedValueOnce({ created: 1 });
    render(
      <AddTestCases
        agentId="a1"
        failure={{ id: "f1", name: "Wrong order", cases: 0 }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Add cases" }));
    expect(bodyOf(0)).toEqual({ failureId: "f1" });

    await userEvent.click(
      await screen.findByRole("checkbox", { name: "Message r2" }),
    );
    const question = screen.getByLabelText(/^Question/);
    await userEvent.clear(question);
    await userEvent.type(question, "Was it the right order?");
    await userEvent.click(screen.getByRole("button", { name: "Add 1 case" }));

    expect(vi.mocked(apiRequest).mock.calls[1][0]).toBe(
      "/api/agents/a1/test-cases",
    );
    expect(bodyOf(1)).toEqual({
      kind: "failure",
      failureId: "f1",
      runIds: ["r1"],
      question: "Was it the right order?",
      passDescription: "Right order.",
      failDescription: "Another order.",
    });
    expect(toast.success).toHaveBeenCalledWith("Added 1 case.");
    expect(refresh).toHaveBeenCalled();
  });

  it("asks for a question when none could be drafted", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({ ...found, question: null });
    render(
      <AddTestCases
        agentId="a1"
        failure={{ id: "f1", name: "Wrong order", cases: 0 }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Add cases" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 2 cases" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Write the question");
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it("adds good runs without a question", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ ...found, question: null })
      .mockResolvedValueOnce({ created: 2 });
    render(<AddTestCases agentId="a1" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Add good runs" }),
    );
    expect(bodyOf(0)).toEqual({});
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 2 cases" }),
    );
    expect(screen.queryByLabelText(/^Question/)).toBeNull();
    expect(bodyOf(1)).toEqual({ kind: "good", runIds: ["r1", "r2"] });
  });

  it("says why there is nothing to add", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({
      suggestions: [],
      question: null,
    });
    render(<AddTestCases agentId="a1" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Add good runs" }),
    );
    expect(await screen.findByText(/There is no new run to add/)).toBeVisible();
  });

  it("says that a failure with cases has nothing new", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({
      suggestions: [],
      question: null,
    });
    render(
      <AddTestCases
        agentId="a1"
        failure={{ id: "f1", name: "Wrong order", cases: 2 }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Add more" }));
    expect(await screen.findByText(/Nothing new to add/)).toBeVisible();
  });
});
