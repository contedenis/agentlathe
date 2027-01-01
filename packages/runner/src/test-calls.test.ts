import { type ToolSet, tool } from "ai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RecordedCall } from "./replay";
import { type TestCalls, testTools } from "./test-calls";
import type { ToolKind, ToolOrigin } from "./tools";

const live = vi.fn(async (): Promise<unknown> => "live");
const definition = () =>
  tool({ inputSchema: z.object({ id: z.number() }), execute: live });

function setup(
  options: {
    recorded?: RecordedCall[];
    saved?: RecordedCall[];
    kind?: ToolKind;
    readOnly?: boolean | null;
    nested?: boolean;
    origin?: ToolOrigin;
  } = {},
) {
  live.mockClear();
  const calls: TestCalls = {
    recorded: options.recorded ?? [],
    saved: options.saved ?? [],
    made: [],
  };
  const tools: ToolSet = testTools(
    calls,
    { order: definition() },
    new Map([["order", options.kind ?? "tool"]]),
    () => ({
      origin: options.origin ?? { toolId: "t1" },
      readOnly: options.readOnly,
    }),
    options.nested ?? false,
  );
  let count = 0;
  const call = (id: number) =>
    (tools.order.execute as (input: unknown, options: unknown) => unknown)(
      { id },
      { toolCallId: `c${++count}`, messages: [] },
    );
  return { calls, call, sources: () => calls.made.map((made) => made.source) };
}

const recorded = (
  id: number,
  result: RecordedCall["result"],
): RecordedCall => ({ toolName: "order", input: { id }, result });
const output = (value: unknown) => ({ type: "output", output: value }) as const;

describe("testTools", () => {
  it("answers a call the original made with what was recorded", async () => {
    const { call, sources } = setup({
      recorded: [recorded(1, output("first"))],
      readOnly: true,
    });
    expect(await call(1)).toBe("first");
    expect(sources()).toEqual(["saved"]);
    expect(live).not.toHaveBeenCalled();
  });

  it("calls a tool that only reads once, and keeps its answer", async () => {
    const { call, calls, sources } = setup({ readOnly: true });
    expect(await call(2)).toBe("live");
    expect(await call(2)).toBe("live");
    expect(live).toHaveBeenCalledOnce();
    expect(sources()).toEqual(["real", "saved"]);
    expect(calls.saved).toEqual([
      { ...recorded(2, output("live")), origin: { toolId: "t1" } },
    ]);
  });

  it.each([
    ["an HTTP tool", { toolId: "t1" }, { toolId: "t2" }, false],
    ["a sub-agent's tool", { toolId: "t1" }, { toolId: "t2" }, true],
    [
      "a tool of another MCP server",
      { serverId: "s1", toolName: "order" },
      { serverId: "s2", toolName: "order" },
      false,
    ],
    [
      "another tool of the same MCP server",
      { serverId: "s1", toolName: "order" },
      { serverId: "s1", toolName: "Order" },
      false,
    ],
  ])(
    "does not give %s what another with its name answered",
    async (_, mine, other, nested) => {
      const saved = [{ ...recorded(1, output("other's")), origin: other }];
      const unread = setup({ saved, origin: mine, nested, readOnly: false });
      expect(await unread.call(1)).toMatch(/^Done\./);
      const read = setup({ saved, origin: mine, nested, readOnly: true });
      expect(await read.call(1)).toBe("live");
      expect(await read.call(1)).toBe("live");
      expect(live).toHaveBeenCalledOnce();
      const own = setup({ saved, origin: other, nested, readOnly: false });
      expect(await own.call(1)).toBe("other's");
    },
  );

  it.each([
    [undefined, true],
    [null, true],
    [false, false],
    [Object.prototype.valueOf as unknown as boolean, true],
  ])("never calls a tool marked %s", async (readOnly, unmarked) => {
    const { call, calls } = setup({ readOnly });
    expect(await call(2)).toMatch(/^Done\./);
    expect(live).not.toHaveBeenCalled();
    expect(calls.made).toMatchObject([
      { source: "simulated", unmarked, origin: { toolId: "t1" } },
    ]);
    expect(calls.saved).toEqual([]);
  });

  it("does not keep a failed call", async () => {
    const { call, calls } = setup({ readOnly: true });
    live.mockRejectedValueOnce(new Error("HTTP 500"));
    await expect(call(2)).rejects.toThrow("HTTP 500");
    expect(calls.saved).toEqual([]);
  });

  it("does not keep the error an MCP tool returns as a result", async () => {
    const { call, calls } = setup({ readOnly: true, kind: "mcp" });
    live.mockResolvedValueOnce({ isError: true, content: [] });
    expect(await call(2)).toMatchObject({ isError: true });
    expect(calls.saved).toEqual([]);
    expect(await call(2)).toBe("live");
    expect(calls.saved).toHaveLength(1);
  });

  it("gives back the reason of a recorded denial", async () => {
    const { call } = setup({
      recorded: [recorded(1, { type: "denied", reason: "Too expensive." })],
    });
    expect(await call(1)).toBe("Too expensive.");
  });

  it("repeats a recorded error and a denial without calling", async () => {
    const { call } = setup({
      recorded: [
        recorded(1, { type: "error", message: "Error: HTTP 404" }),
        recorded(2, { type: "denied" }),
      ],
      readOnly: true,
    });
    await expect(call(1)).rejects.toThrow(/^HTTP 404$/);
    expect(await call(2)).toContain("did not approve");
    expect(live).not.toHaveBeenCalled();
  });

  it("runs a sub-agent, whose own calls do not take the parent's recordings", async () => {
    const parent = setup({ kind: "sub_agent" });
    expect(await parent.call(1)).toBe("live");
    expect(parent.calls.saved).toEqual([]);

    const child = setup({
      recorded: [recorded(1, output("parent's"))],
      nested: true,
    });
    expect(await child.call(1)).toMatch(/^Done\./);
  });

  it("leaves what runs inside the instance alone", async () => {
    const { call, calls } = setup({ kind: "knowledge" });
    expect(await call(1)).toBe("live");
    expect(calls.made).toEqual([]);
  });
});
