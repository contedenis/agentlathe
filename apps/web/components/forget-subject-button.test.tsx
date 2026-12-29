import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { ForgetSubjectButton } from "./forget-subject-button";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("ForgetSubjectButton", () => {
  it("says what goes before forgetting, and posts the subject once confirmed", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue({});
    render(
      <ForgetSubjectButton
        subjectId="customer-123"
        footprint={{
          memories: 2,
          runs: 1,
          transcripts: 1,
          chats: 0,
          testCases: 3,
          activeAccount: false,
          schedules: [{ id: "s1", name: "Follow-up" }],
        }}
        redirectTo="/runs"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Forget subject" }));
    expect(screen.getByText(/Its memory in 2 agents/)).toBeInTheDocument();
    expect(screen.getByText(/of its 1 run\./)).toBeInTheDocument();
    expect(
      screen.getByText(/1 schedule that acts for it: Follow-up/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/3 test cases copied from its conversations/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/turn off their account/)).toBeNull();
    expect(apiRequest).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Forget subject" }));
    expect(apiRequest).toHaveBeenCalledWith("/api/subjects/forget", {
      method: "POST",
      body: JSON.stringify({ subjectId: "customer-123" }),
    });
    expect(push).toHaveBeenCalledWith("/runs");
  });

  it("points to turning the account off when the subject still has one", async () => {
    render(
      <ForgetSubjectButton
        subjectId="user-1"
        footprint={{
          memories: 0,
          runs: 1,
          transcripts: 1,
          chats: 1,
          testCases: 0,
          activeAccount: true,
          schedules: [],
        }}
        redirectTo="/runs"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Forget subject" }),
    );
    expect(screen.getByText(/turn off their account on/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "/users",
    );
    expect(screen.queryByText(/test case/)).toBeNull();
  });
});
