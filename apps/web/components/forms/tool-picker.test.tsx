import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { ToolPicker } from "./tool-picker";

vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  vi.clearAllMocks();
});

const picker = (
  readOnlyTools: string[],
  toolDescriptions: Record<string, string> = {},
  toolNames = ["get_order", "refund"],
) => (
  <ToolPicker
    catalogs={{
      skills: [],
      tools: [],
      subAgentCandidates: [],
      mcpServers: [
        {
          id: "s1",
          name: "Orders",
          readOnlyTools,
          toolDescriptions: new Map(Object.entries(toolDescriptions)),
        },
      ],
    }}
    skillIds={[]}
    onSkillIdsChange={vi.fn()}
    toolIds={[]}
    onToolIdsChange={vi.fn()}
    subAgentIds={[]}
    onSubAgentIdsChange={vi.fn()}
    mcpTools={toolNames.map((toolName) => ({ serverId: "s1", toolName }))}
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

describe("correcting the description of an MCP tool", () => {
  const pencil = (tool: string) =>
    screen.getByRole("button", {
      name: new RegExp(`^Correct the description of ${tool}`),
    });
  const correction = () => screen.getByLabelText("Your correction");
  const button = (name: string) => screen.getByRole("button", { name });
  const saved = (toolName: string, description: string | null) => [
    "/api/mcp-tool-marks",
    {
      method: "PUT",
      body: JSON.stringify({ serverId: "s1", toolName, description }),
    },
  ];

  it("saves a correction at once and shows the tool as edited", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(picker([]));
    expect(pencil("refund")).not.toHaveTextContent("edited");

    await user.click(pencil("refund"));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "at once for every agent that uses this tool",
    );
    expect(correction()).toHaveFocus();
    expect(button("Save")).toBeDisabled();
    await user.type(correction(), "  Refunds one order.  ");
    await user.click(button("Save"));

    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      ...saved("refund", "Refunds one order."),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pencil("refund")).toHaveTextContent("edited");
    expect(pencil("refund")).toHaveFocus();
    expect(pencil("get_order")).not.toHaveTextContent("edited");
    expect(refresh).toHaveBeenCalledOnce();

    await user.click(pencil("refund"));
    expect(correction()).toHaveValue("Refunds one order.");
  });

  it("goes back to the server's description, with the button or by emptying the text", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    render(picker([], { refund: "Mine.", get_order: "Mine too." }));

    await user.click(pencil("refund"));
    await user.click(button("Use the server's"));
    expect(apiRequest).toHaveBeenLastCalledWith(...saved("refund", null));
    expect(pencil("refund")).not.toHaveTextContent("edited");

    await user.click(pencil("get_order"));
    await user.clear(correction());
    await user.click(button("Save"));
    expect(apiRequest).toHaveBeenLastCalledWith(...saved("get_order", null));
    expect(pencil("get_order")).not.toHaveTextContent("edited");

    await user.click(pencil("get_order"));
    expect(
      screen.queryByRole("button", { name: "Use the server's" }),
    ).toBeNull();
  });

  it("keeps what was written when saving or restoring fails", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockRejectedValue(new Error("Server is down."));
    render(picker([], { refund: "Mine." }));

    await user.click(pencil("refund"));
    await user.type(correction(), " And more.");
    for (const name of ["Save", "Use the server's"]) {
      await user.click(button(name));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Server is down.",
      );
      expect(correction()).toHaveValue("Mine. And more.");
      expect(button(name)).toBeEnabled();
    }
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does not save a text over the limit", async () => {
    const user = userEvent.setup();
    render(picker([]));
    await user.click(pencil("refund"));
    await user.click(correction());
    await user.paste("x".repeat(4001));
    expect(correction()).toBeInvalid();
    expect(screen.getByText(/4,001 of 4,000 characters/)).toBeVisible();
    expect(button("Save")).toBeDisabled();
    await user.type(correction(), "{Backspace}");
    expect(button("Save")).toBeEnabled();
  });

  it("shows the server's description once its tools are loaded, and says when there is none to show", async () => {
    const user = userEvent.setup();
    vi.mocked(apiRequest).mockResolvedValueOnce({
      tools: [{ name: "get_order", description: "Gets order." }],
    });
    render(picker([]));
    await user.click(pencil("get_order"));
    expect(screen.getByText(/Not loaded yet/)).toBeVisible();
    await user.click(button("Cancel"));

    await user.click(button("Load tools"));
    await screen.findByRole("checkbox", { name: "get_order" });
    await user.click(pencil("get_order"));
    expect(screen.getByText("Gets order.")).toBeVisible();
    await user.click(button("Cancel"));
    await user.click(pencil("refund"));
    expect(
      screen.getByText("The server does not offer this tool any more."),
    ).toBeVisible();
  });

  it("does not take a tool named like an object's own method for a corrected one", async () => {
    const user = userEvent.setup();
    render(picker([], {}, ["toString"]));
    expect(pencil("toString")).not.toHaveTextContent("edited");
    await user.click(pencil("toString"));
    expect(correction()).toHaveValue("");
  });

  it("follows a correction made elsewhere on the page", () => {
    const { rerender } = render(picker([]));
    rerender(picker([], { refund: "Mine." }));
    expect(pencil("refund")).toHaveTextContent("edited");
  });
});
