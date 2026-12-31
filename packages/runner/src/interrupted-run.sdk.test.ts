import { tool, type UIMessage } from "ai";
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
vi.mock("./tools", () => ({ buildTools: vi.fn(), toolMark: vi.fn() }));
vi.mock("./helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./helpers")>()),
  buildProvider: vi.fn(),
  getContextLimit: vi.fn(async () => 128_000),
}));

import { toOpenAIChatCompletionStream } from "@agentlathe/openai-server";
import { generateWithApprovals } from "./generate-with-approvals";
import { buildProvider } from "./helpers";
import type { AgentRow } from "./loaders";
import { buildAgentRuntime } from "./runtime";
import { streamAgentForUI } from "./stream-ui";
import { buildTools } from "./tools";
import { UNFINISHED_TOOL } from "./unfinished-tools";

const agent = {
  id: "agent-1",
  model: "m",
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
const finishReason = { unified: "tool-calls" as const, raw: undefined };

const call = (toolName: string) => ({
  type: "tool-call" as const,
  toolCallId: `call-${toolName}`,
  toolName,
  input: "{}",
});

function scriptModel(...rounds: string[][]) {
  vi.mocked(buildProvider).mockReturnValue(
    new MockLanguageModelV4({
      doGenerate: rounds.map((names) => ({
        content: names.map(call),
        finishReason,
        usage,
        warnings: [],
      })),
      doStream: rounds.map((names) => ({
        stream: convertArrayToReadableStream([
          { type: "stream-start" as const, warnings: [] },
          ...names.map(call),
          { type: "finish" as const, finishReason, usage },
        ]),
      })),
    }) as never,
  );
}

let slowStarted: Promise<void>;

beforeEach(() => {
  vi.clearAllMocks();
  let started = () => {};
  slowStarted = new Promise((resolve) => {
    started = resolve;
  });
  const inputSchema = z.object({});
  vi.mocked(buildTools).mockResolvedValue({
    tools: {
      look: tool({ inputSchema, execute: async () => "3 files" }),
      // Ignores the abort signal, like a server that does not support cancelling.
      slow: tool({
        inputSchema,
        execute: () => {
          started();
          return new Promise<string>(() => {});
        },
      }),
      gated: tool({ inputSchema, execute: async () => "done" }),
    },
    approvalToolNames: new Set(["gated"]),
    toolKinds: new Map([
      ["look", "tool"],
      ["slow", "tool"],
      ["gated", "tool"],
    ]),
    mcpFailures: [],
    cleanup: vi.fn(async () => {}),
  });
});

describe("a run stopped while a tool works, against the real SDK", () => {
  it("generate: ends at once and reports what it did, the unfinished call included", async () => {
    scriptModel(["look"], ["slow"]);
    const stop = new AbortController();
    const onStats = vi.fn();
    const run = generateWithApprovals(agent, "go", {
      abortSignal: stop.signal,
      onStats,
    });
    await slowStarted;
    stop.abort(new Error("restarted"));

    await expect(run).rejects.toThrow();
    const [stats, output] = onStats.mock.calls[0];
    expect(stats.calls).toMatchObject([
      { name: "look", status: "ok" },
      { name: "slow", status: "interrupted" },
    ]);
    const stored = JSON.stringify(output);
    expect(stored).toContain("3 files");
    expect(stored).toContain(UNFINISHED_TOOL);
    expect(stored.match(/"tool-call"/g)).toHaveLength(2);
  });

  it("generate: stops waiting for an approval nobody will answer", async () => {
    scriptModel(["gated"]);
    const stop = new AbortController();
    const onStats = vi.fn();
    const run = generateWithApprovals(agent, "go", {
      abortSignal: stop.signal,
      onStats,
      askApproval: () => {
        stop.abort(new Error("restarted"));
        return new Promise<boolean>(() => {});
      },
    });

    await expect(run).rejects.toThrow("restarted");
    expect(onStats).toHaveBeenCalledTimes(1);
  });

  it("stream (/v1): ends on an error, never on a clean [DONE], and keeps what it did", async () => {
    scriptModel(["look"], ["slow"]);
    const stop = new AbortController();
    const runtime = await buildAgentRuntime(agent);
    const result = await runtime.agent.stream({
      prompt: "go",
      abortSignal: stop.signal,
    });
    const onDone = vi.fn();
    const body = toOpenAIChatCompletionStream(
      result.fullStream,
      "agent",
      { id: "x", created: 0 },
      onDone,
    ).text();
    await slowStarted;
    stop.abort(new Error("restarted"));

    expect(await body).toContain("interrupted before it finished");
    expect(await body).not.toContain("[DONE]");
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ errored: true }),
    );
    expect(runtime.stats().calls).toMatchObject([
      { name: "look", status: "ok" },
      { name: "slow", status: "interrupted" },
    ]);
    const stored = JSON.stringify(runtime.output());
    expect(stored).toContain("3 files");
    expect(stored).toContain(UNFINISHED_TOOL);
  });

  it("chat and Playground: the run ends with the stop as its error and the call closed", async () => {
    scriptModel(["slow"]);
    const stop = new AbortController();
    const onRunEnd = vi.fn(async () => "run-1");
    const onTranscript = vi.fn();
    const user: UIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "go" }],
    };
    const response = await streamAgentForUI(agent, [user], {
      abortSignal: stop.signal,
      onRunEnd,
      onTranscript,
    });
    const body = response.text();
    await slowStarted;
    stop.abort(new Error("Stopped from the chat."));
    await body;

    await vi.waitFor(() => expect(onTranscript).toHaveBeenCalledTimes(1));
    expect(onRunEnd).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.anything() }),
    );
    const [, output] = onTranscript.mock.calls[0];
    expect(JSON.stringify(output)).toContain(UNFINISHED_TOOL);
    expect(JSON.stringify(output)).not.toContain("input-available");
  });
});
