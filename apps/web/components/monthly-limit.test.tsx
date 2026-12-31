import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { MonthlyLimit, SpentThisMonth } from "./monthly-limit";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Inherited = { limitUsd: number; from: string };

async function edit(limitUsd: number | null, inherited?: Inherited) {
  render(
    <MonthlyLimit
      endpoint="/api/users/1"
      label="Monthly limit of Ana"
      limitUsd={limitUsd}
      inherited={inherited}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: /^Monthly limit of Ana/ }),
  );
}

const field = () => screen.getByLabelText("Amount in dollars");
const apply = () =>
  userEvent.click(screen.getByRole("button", { name: "Apply" }));
const sent = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.map(([, init]) => JSON.parse(init?.body as string));
const sales = { limitUsd: 50, from: "From Sales" };

describe("MonthlyLimit", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the limit that applies and where it comes from", () => {
    render(
      <MonthlyLimit
        endpoint="/api/users/1"
        label="Monthly limit of Ana"
        limitUsd={null}
        inherited={sales}
      />,
    );
    expect(screen.getByText("$50.00")).toBeInTheDocument();
    expect(screen.getByText("From Sales")).toBeInTheDocument();
  });

  it("gives someone a limit of their own by typing it, and says it did", async () => {
    await edit(null, sales);
    await userEvent.type(field(), "12.5");
    expect(screen.getByRole("radio", { name: "Own limit" })).toBeChecked();
    expect(apiRequest).not.toHaveBeenCalled();
    await apply();

    expect(sent()).toEqual([{ monthlyLimitUsd: 12.5 }]);
    expect(toast.success).toHaveBeenCalledWith(
      "Monthly limit of Ana is now $12.50.",
    );
  });

  it("goes back to the inherited limit", async () => {
    await edit(5, sales);
    await userEvent.click(screen.getByRole("radio", { name: /From Sales/ }));
    await apply();

    expect(sent()).toEqual([{ monthlyLimitUsd: null }]);
    expect(toast.success).toHaveBeenCalledWith(
      "Monthly limit of Ana is now $50.00.",
    );
  });

  it("goes back to the inherited limit with the keyboard, whatever was typed", async () => {
    await edit(5, sales);
    await userEvent.clear(field());
    await userEvent.type(field(), "-3");
    await userEvent.click(screen.getByRole("radio", { name: /From Sales/ }));
    await userEvent.tab();
    expect(field()).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");

    expect(sent()).toEqual([{ monthlyLimitUsd: null }]);
  });

  it("changes nothing when cancelled, or without a valid amount", async () => {
    await edit(null);
    await userEvent.click(screen.getByRole("radio", { name: "Limit" }));
    await apply();
    await userEvent.type(field(), "-3");
    await apply();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(apiRequest).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByLabelText("Amount in dollars")).toBeNull(),
    );
  });

  it("keeps what was typed when it could not be saved", async () => {
    vi.mocked(apiRequest).mockRejectedValueOnce(new Error("Not now."));
    await edit(5);
    await userEvent.clear(field());
    await userEvent.type(field(), "8{Enter}");

    expect(toast.error).toHaveBeenCalledWith("Not now.");
    expect(field()).toHaveValue(8);
  });
});

describe("SpentThisMonth", () => {
  it("says when some runs had no known price", () => {
    render(<SpentThisMonth spentUsd={1.5} unpricedRuns={2} limitUsd={null} />);
    expect(screen.getByText("$1.50")).toBeInTheDocument();
    expect(
      screen.getByText("2 runs without a known price"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Limit reached")).not.toBeInTheDocument();
  });

  it("marks who reached their limit", () => {
    render(<SpentThisMonth spentUsd={5} unpricedRuns={0} limitUsd={5} />);
    expect(screen.getByText("Limit reached")).toBeInTheDocument();
  });
});
