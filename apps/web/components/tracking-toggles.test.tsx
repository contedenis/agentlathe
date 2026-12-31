import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { type AppSettings, TrackingToggles } from "./tracking-toggles";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
});

const settings: AppSettings = {
  trackDashboardRuns: true,
  trackV1Runs: true,
  trackMcpRuns: true,
  trackScheduleRuns: true,
  trackChatRuns: true,
  agentRunTtlDays: 30,
  transcriptTtlDays: 7,
  judgeModel: "typesafe/jev-1.13",
  builderModel: null,
};

const models = ["vendor/model-a", "vendor/model-b"].map((id) => ({
  id,
  name: id,
  contextLength: 128_000,
  promptPrice: null,
  cachedPromptPrice: null,
  completionPrice: null,
}));

const judgeModels = ["typesafe/jev-1.13", "typesafe/jev-1.16"].map((id) => ({
  id,
  name: id,
  contextLength: 262_144,
  promptPrice: null,
  cachedPromptPrice: null,
  completionPrice: null,
}));

describe("TrackingToggles builder model", () => {
  it("offers the provider's models and saves the one picked, once", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );
    const input = screen.getByLabelText("Builder model");

    await user.type(input, "model");
    await user.click(await screen.findByRole("option", { name: /model-b/ }));
    await user.click(document.body);

    expect(input).toHaveValue("vendor/model-b");
    expect(
      vi.mocked(apiRequest).mock.calls.map(([, init]) => init?.body),
    ).toEqual([JSON.stringify({ builderModel: "vendor/model-b" })]);
  });

  it("saves the trimmed model on blur, and null when it is cleared", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );
    const input = screen.getByLabelText("Builder model");

    await user.type(input, "  vendor/model-a ");
    await user.tab();
    await waitFor(() => expect(input).toBeEnabled());
    await user.clear(input);
    await user.tab();

    expect(
      vi.mocked(apiRequest).mock.calls.map(([, init]) => init?.body),
    ).toEqual([
      JSON.stringify({ builderModel: "vendor/model-a" }),
      JSON.stringify({ builderModel: null }),
    ]);
  });
});

describe("TrackingToggles judge model", () => {
  it("shows the current judge model and the host that serves it", () => {
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    expect(screen.getByLabelText("Judge model")).toHaveValue(
      "typesafe/jev-1.13",
    );
    expect(
      screen.getByText(/Decision model used to judge runs against criteria/),
    ).toHaveTextContent("served by openrouter.ai.");
  });

  it("says so when the provider is not known to serve one", () => {
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "localhost:11434", known: false }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    expect(
      screen.getByText(/is not known to serve decision models/),
    ).toHaveTextContent("set JUDGE_URL and JUDGE_API_KEY");
  });

  it("offers the judges its host serves, the current one included", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    await user.click(screen.getByLabelText("Judge model"));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("option", { name: /jev-1\.16/ }));

    expect(
      vi.mocked(apiRequest).mock.calls.map(([, init]) => init?.body),
    ).toEqual([JSON.stringify({ judgeModel: "typesafe/jev-1.16" })]);
  });

  it("is a plain field when the host publishes no list", () => {
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "api.typesafe.ai", known: true }}
        models={models}
        judgeModels={[]}
      />,
    );

    expect(screen.getByLabelText("Judge model")).toHaveRole("textbox");
  });

  it("patches only the trimmed judge model on blur", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    const input = screen.getByLabelText("Judge model");
    await user.clear(input);
    await user.type(input, " vendor/other-judge ");
    await user.tab();

    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ judgeModel: "vendor/other-judge" }),
    });
  });

  it("sends nothing when the value did not change", async () => {
    const user = userEvent.setup();
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    await user.click(screen.getByLabelText("Judge model"));
    await user.tab();

    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("rejects an empty value and restores the previous one", async () => {
    const user = userEvent.setup();
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    const input = screen.getByLabelText("Judge model");
    await user.clear(input);
    await user.tab();

    expect(apiRequest).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "The judge model cannot be empty.",
    );
    expect(input).toHaveValue("typesafe/jev-1.13");
  });

  it("restores the previous value when the save fails", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockRejectedValue(new Error("bad model"));
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    const input = screen.getByLabelText("Judge model");
    await user.clear(input);
    await user.type(input, "nope");
    await user.tab();

    expect(toast.error).toHaveBeenCalledWith("bad model");
    expect(input).toHaveValue("typesafe/jev-1.13");
  });
});

describe("TrackingToggles sources", () => {
  it("turns off recording of scheduled runs with its own flag", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(
      <TrackingToggles
        initial={settings}
        judge={{ host: "openrouter.ai", known: true }}
        models={models}
        judgeModels={judgeModels}
      />,
    );

    await user.click(screen.getByRole("switch", { name: "Schedules" }));

    expect(apiRequest).toHaveBeenCalledWith("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ trackScheduleRuns: false }),
    });
  });
});
