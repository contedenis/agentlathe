import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { McpServersList } from "./mcp-servers-list";
import { SkillsList } from "./skills-list";
import { ToolsList } from "./tools-list";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/json-editor", () => ({
  JsonEditor: () => <textarea aria-label="JSON" readOnly />,
}));
vi.mock("@/components/script-editor", () => ({
  ScriptEditor: () => <textarea aria-label="Script" readOnly />,
}));

const base = { isActive: true, createdAt: new Date(), updatedAt: new Date() };
const tool = (id: string) => ({
  ...base,
  id,
  name: `Tool ${id}`,
  description: `Does ${id}.`,
  endpoint: "https://example.com/tool",
  inputSchema: { type: "object" },
  needsApproval: false,
  readOnly: null,
});

const LISTS: [string, ReactElement, string, Record<string, string>][] = [
  [
    "skill",
    <SkillsList key="s" skills={[]} />,
    "New skill",
    { Name: "Tone", Description: "How to talk.", Content: "Be kind." },
  ],
  [
    "tool",
    <ToolsList key="t" tools={[]} />,
    "New tool",
    {
      Name: "Orders",
      Description: "Reads orders.",
      Endpoint: "https://example.com/orders",
    },
  ],
  [
    "MCP server",
    <McpServersList key="m" servers={[]} />,
    "New server",
    { Name: "Orders", "Server URL": "https://example.com/mcp" },
  ],
];

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const submitButton = () =>
  document.querySelector<HTMLButtonElement>("button[type=submit]");

describe("ResourceList", () => {
  let finishClosing = () => {};

  beforeEach(() => {
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    const finished = new Promise<void>((resolve) => {
      finishClosing = resolve;
    });
    Element.prototype.getAnimations = () =>
      [{ finished, pending: false, playState: "running" }] as never;
  });

  afterEach(() => {
    vi.resetAllMocks();
    Reflect.deleteProperty(Element.prototype, "getAnimations");
  });

  it.each(LISTS)(
    "saves a new %s once, and then opens an empty form",
    async (_, list, label, values) => {
      const user = userEvent.setup();
      render(list);
      const open = async () => {
        await user.click(button(label));
        await screen.findByLabelText("Name");
      };
      await open();
      for (const [field, value] of Object.entries(values))
        await user.type(screen.getByLabelText(field), value);
      await user.click(button("Create"));
      await waitFor(() => expect(apiRequest).toHaveBeenCalledOnce());
      const again = submitButton();
      if (again) await user.click(again);
      expect(apiRequest).toHaveBeenCalledOnce();

      finishClosing();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await open();
      for (const field of Object.keys(values))
        expect(screen.getByLabelText(field)).toHaveValue("");
      expect(button("Create")).toBeEnabled();
    },
  );

  it("opens the same item again with its data and a button that works", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ToolsList tools={[tool("a"), tool("b")]} />);
    await user.click(button("Tool a"));
    await user.type(await screen.findByLabelText("Description"), " Fast.");
    await user.click(button("Save"));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledOnce());
    rerender(
      <ToolsList
        tools={[{ ...tool("a"), description: "Does a. Fast." }, tool("b")]}
      />,
    );
    await user.click(screen.getByText("Tool a"));
    expect(await screen.findByLabelText("Description")).toHaveValue(
      "Does a. Fast.",
    );
    expect(button("Save")).toBeEnabled();
    await user.click(button("Save"));
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});
