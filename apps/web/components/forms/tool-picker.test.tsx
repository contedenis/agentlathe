import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { ToolPicker } from "./tool-picker";

vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
});

const picker = (readOnlyTools: string[]) => (
  <ToolPicker
    catalogs={{
      skills: [],
      tools: [],
      subAgentCandidates: [],
      mcpServers: [{ id: "s1", name: "Orders", readOnlyTools }],
    }}
    skillIds={[]}
    onSkillIdsChange={vi.fn()}
    toolIds={[]}
    onToolIdsChange={vi.fn()}
    subAgentIds={[]}
    onSubAgentIdsChange={vi.fn()}
    mcpTools={[
      { serverId: "s1", toolName: "get_order" },
      { serverId: "s1", toolName: "refund" },
    ]}
    onMcpToolsChange={vi.fn()}
  />
);

const renderPicker = (readOnlyTools: string[]) => render(picker(readOnlyTools));

const eye = (tool: string) =>
  screen.getByRole("button", { name: `${tool} only reads` });

describe("marking MCP tools that only read", () => {
  it("shows the mark and saves a change at once", async () => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    renderPicker(["get_order"]);
    expect(eye("get_order")).toHaveAttribute("aria-pressed", "true");
    expect(eye("refund")).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(eye("get_order"));
    expect(apiRequest).toHaveBeenCalledWith("/api/mcp-tool-marks", {
      method: "PUT",
      body: JSON.stringify({
        serverId: "s1",
        toolNames: ["get_order"],
        readOnly: false,
      }),
    });
    expect(eye("get_order")).toHaveAttribute("aria-pressed", "false");
  });

  it("follows a mark made elsewhere on the page", () => {
    const { rerender } = renderPicker([]);
    expect(eye("refund")).toHaveAttribute("aria-pressed", "false");
    rerender(picker(["refund"]));
    expect(eye("refund")).toHaveAttribute("aria-pressed", "true");
  });

  it("offers to mark the selected tools the server says only read", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({
      tools: [
        { name: "get_order", annotations: { readOnlyHint: true } },
        { name: "list_orders", annotations: { readOnlyHint: true } },
        { name: "refund" },
      ],
    });
    renderPicker([]);
    await userEvent.click(screen.getByRole("button", { name: "Load tools" }));
    expect(
      await screen.findByText(/The server says these only read: get_order\./),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Mark them" }));
    expect(eye("get_order")).toHaveAttribute("aria-pressed", "true");
    expect(eye("refund")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Mark them" })).toBeNull();
  });
});
