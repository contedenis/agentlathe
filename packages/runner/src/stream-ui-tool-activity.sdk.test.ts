import { isToolUIPart, tool, type UIMessage } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("./memory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./memory")>()),
  loadMemory: vi.fn(async () => ({ stores: [], seen: [], warnings: [] })),
}));
vi.mock("./loaders", () => ({
  loadAgentConfig: vi.fn(),
  loadKnowledgeCollections: vi.fn(async () => []),
  loadSkills: vi.fn(async () => []),
}));
vi.mock("./tools", () => ({ buildTools: vi.fn() }));
vi.mock("./helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./helpers")>();
  return { ...actual, buildProvider: vi.fn() };
});

import { buildProvider } from "./helpers";
import type { AgentRow } from "./loaders";
import { streamAgentForUI } from "./stream-ui";
import { buildTools } from "./tools";

const agent = {
  id: "agent-1",
  model: "openrouter/model",
  systemPrompt: "",
  maxSteps: 5,
} as AgentRow;

const usage = {
  inputTokens: {
    total: 5,
    noCache: 5,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 2, text: 2, reasoning: undefined },
};

const toolTurn = () => ({
  stream: convertArrayToReadableStream([
    { type: "stream-start", warnings: [] },
    { type: "reasoning-start", id: "r1" },
    {
      type: "reasoning-delta",
      id: "r1",
      delta: "The system prompt says never to promise refunds.",
    },
    { type: "reasoning-end", id: "r1" },
    {
      type: "tool-call",
      toolCallId: "call-lookup",
      toolName: "lookup",
      input: JSON.stringify({ order: "4821" }),
    },
    {
      type: "tool-call",
      toolCallId: "call-clean",
      toolName: "clean",
      input: JSON.stringify({ target: "tmp" }),
    },
    { type: "finish", finishReason: "tool-calls", usage },
  ]),
});

const textTurn = (text: string) => ({
  stream: convertArrayToReadableStream([
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish", finishReason: "stop", usage },
  ]),
});

const describeTool = (toolName: string) => ({
  kind: "tool",
  name: toolName === "lookup" ? "Order lookup" : "Clean up",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(buildTools).mockResolvedValue({
    tools: {
      lookup: tool({
        description: "free",
        inputSchema: z.object({ order: z.string() }),
        execute: async () => "internal: customer is on the watch list",
      }),
      clean: tool({
        description: "needs approval",
        inputSchema: z.object({ target: z.string() }),
        execute: async () => "deleted 3 files",
      }),
    },
    approvalToolNames: new Set(["clean"]),
    toolKinds: new Map([
      ["lookup", "tool"],
      ["clean", "tool"],
    ]),
    mcpFailures: [],
    cleanup: async () => {},
  });
});

function chunksOf(body: string): Array<Record<string, unknown>> {
  return body
    .split("\n\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6))
    .filter((data) => data && data !== "[DONE]")
    .map((data) => JSON.parse(data));
}

describe("tool activity in the chat stream, against the real SDK", () => {
  it("sends what a tool was instead of its input and output, and no reasoning, keeps a gated tool's arguments for the approval, and stores the run whole", async () => {
    const model = new MockLanguageModelV4({
      doStream: [toolTurn(), textTurn("Done.")] as never,
    });
    vi.mocked(buildProvider).mockReturnValue(model as never);
    const user: UIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "check order 4821" }],
    };

    let first: UIMessage[] = [];
    const firstBody = await (
      await streamAgentForUI(agent, [user], {
        toolActivity: describeTool,
        onTranscript: (_input, output) => {
          first = output;
        },
      })
    ).text();

    expect(firstBody).not.toContain("watch list");
    expect(firstBody).not.toContain("4821");
    expect(firstBody).not.toContain("system prompt");
    expect(firstBody).not.toContain("reasoning");
    const chunks = chunksOf(firstBody);
    expect(chunks).toContainEqual({
      type: "data-activity",
      id: "call-lookup",
      data: { kind: "tool", name: "Order lookup", state: "done" },
    });
    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "tool-input-available",
        toolCallId: "call-clean",
        input: { target: "tmp" },
        title: "Clean up",
      }),
    );
    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "tool-approval-request",
        toolCallId: "call-clean",
      }),
    );

    await vi.waitFor(() => expect(first).toHaveLength(1));
    expect(JSON.stringify(first)).toContain("watch list");
    expect(JSON.stringify(first)).toContain("system prompt");

    const [assistant] = first;
    const approved: UIMessage = {
      ...assistant,
      parts: assistant.parts.map((part) =>
        isToolUIPart(part) && part.state === "approval-requested"
          ? {
              ...part,
              state: "approval-responded" as const,
              approval: { ...part.approval, approved: true },
            }
          : part,
      ) as UIMessage["parts"],
    };
    const secondBody = await (
      await streamAgentForUI(agent, [user, approved], {
        toolActivity: describeTool,
      })
    ).text();
    expect(secondBody).not.toContain("deleted 3 files");
    expect(chunksOf(secondBody)).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        toolCallId: "call-clean",
        output: null,
      }),
    );
    expect(secondBody).toContain("Done.");
  });

  it("passes the reasoning through for an agent that shows it, and still hides the tools", async () => {
    const model = new MockLanguageModelV4({
      doStream: [toolTurn()] as never,
    });
    vi.mocked(buildProvider).mockReturnValue(model as never);
    const body = await (
      await streamAgentForUI(
        agent,
        [{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] }],
        { toolActivity: describeTool, showReasoning: true },
      )
    ).text();
    expect(body).toContain("never to promise refunds");
    expect(body).not.toContain("watch list");
  });
});
