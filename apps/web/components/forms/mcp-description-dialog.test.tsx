import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { McpDescriptionDialog } from "./mcp-description-dialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.resetAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("McpDescriptionDialog", () => {
  it("stays open while it saves, and shows a failure with what was written", async () => {
    let fail: (error: Error) => void = () => {};
    vi.mocked(apiRequest)
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }),
      )
      .mockResolvedValueOnce(undefined);
    const onSaved = vi.fn();
    render(
      <McpDescriptionDialog
        server={{ id: "s1", name: "Orders" }}
        toolName="search"
        offered={null}
        correction={null}
        onSaved={onSaved}
      />,
    );
    await userEvent.click(button(/^Correct the description/));
    await userEvent.type(screen.getByLabelText("Your correction"), "Mine");
    await userEvent.click(button("Save"));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(button("Close"));
    await userEvent.click(
      document.querySelector("[data-slot=dialog-overlay]") as HTMLElement,
    );
    await act(async () => fail(new Error("boom")));
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.getByLabelText("Your correction")).toHaveValue("Mine");

    await userEvent.click(button("Save"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSaved).toHaveBeenCalledExactlyOnceWith("Mine");
  });

  it("closes as before when nothing is being saved", async () => {
    render(
      <McpDescriptionDialog
        server={{ id: "s1", name: "Orders" }}
        toolName="search"
        offered={null}
        correction={null}
        onSaved={vi.fn()}
      />,
    );
    await userEvent.click(button(/^Correct the description/));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
