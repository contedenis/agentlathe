import {
  toOpenAIChatCompletion,
  toOpenAIChatCompletionStream,
} from "@agentlathe/openai-server";
import { tool } from "ai";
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
vi.mock("./helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./helpers")>()),
  buildProvider: vi.fn(),
  getContextLimit: vi.fn(async () => 128_000),
}));

import { buildHeadlessToolApproval } from "./approval";
import { buildProvider } from "./helpers";
import type { AgentRow } from "./loaders";
import { buildAgentRuntime } from "./runtime";
import { buildTools } from "./tools";

const usage = {
  inputTokens: {
    total: 1,
    noCache: 1,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

type Turn = { call: string } | { text: string };

const contentOf = (turn: Turn) =>
  "call" in turn
    ? {
        type: "tool-call" as const,
        toolCallId: `call-${turn.call}`,
        toolName: turn.call,
        input: "{}",
      }
    : { type: "text" as const, text: turn.text };

const finishOf = (turn: Turn) => ("call" in turn ? "tool-calls" : "stop");

function scriptModel(turns: Turn[]) {
  vi.mocked(buildProvider).mockReturnValue(
    new MockLanguageModelV4({
      doGenerate: turns.map((turn) => ({
        content: [contentOf(turn)],
        finishReason: { unified: finishOf(turn), raw: undefined },
        usage,
        warnings: [],
      })) as never,
      doStream: turns.map((turn) => ({
        stream: convertArrayToReadableStream([
          { type: "stream-start", warnings: [] },
          ...("call" in turn
            ? [contentOf(turn)]
            : [
                { type: "text-start", id: "t" },
                { type: "text-delta", id: "t", delta: turn.text },
                { type: "text-end", id: "t" },
              ]),
          {
            type: "finish",
            finishReason: { unified: finishOf(turn), raw: undefined },
            usage,
          },
        ]),
      })) as never,
    }) as never,
  );
}

async function answer(turns: Turn[], maxSteps: number, streamed: boolean) {
  scriptModel(turns);
  const { agent } = await buildAgentRuntime(
    { id: "a", model: "m", systemPrompt: "", maxSteps } as AgentRow,
    { buildApproval: buildHeadlessToolApproval },
  );
  if (!streamed) {
    const [choice] = toOpenAIChatCompletion(
      await agent.generate({ prompt: "hi" }),
      "m",
    ).choices;
    return {
      toolCalls: choice.message.tool_calls ?? [],
      finishReason: choice.finish_reason,
      text: choice.message.content,
    };
  }
  const { fullStream } = await agent.stream({ prompt: "hi" });
  const body = await toOpenAIChatCompletionStream(fullStream, "m", {
    id: "x",
    created: 0,
  }).text();
  const choices = body
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: {"))
    .map((frame) => JSON.parse(frame.slice(6)).choices[0]);
  return {
    toolCalls: choices.flatMap((choice) => choice.delta.tool_calls ?? []),
    finishReason: choices.at(-1).finish_reason,
    text: choices.map((choice) => choice.delta.content ?? "").join(""),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  const inputSchema = z.object({});
  vi.mocked(buildTools).mockResolvedValue({
    tools: {
      gated: tool({ inputSchema, execute: async () => "never" }),
      broken: tool({
        inputSchema,
        execute: async (): Promise<string> => {
          throw new Error("down");
        },
      }),
      working: tool({ inputSchema, execute: async () => "done" }),
    },
    approvalToolNames: new Set(["gated"]),
    toolKinds: new Map(),
    mcpFailures: [],
    cleanup: async () => {},
  });
});

describe.each([
  ["blocking", false],
  ["streamed", true],
])("the agent's own tool calls on /v1, %s", (_name, streamed) => {
  it.each(["gated", "broken", "working"])(
    "a %s call never reaches the client when the run goes on",
    async (name) => {
      expect(
        await answer([{ call: name }, { text: "Bye." }], 5, streamed),
      ).toEqual({ toolCalls: [], finishReason: "stop", text: "Bye." });
    },
  );

  it.each(["gated", "broken", "working"])(
    "a %s call never reaches the client when it was the last step",
    async (name) => {
      expect(await answer([{ call: name }], 1, streamed)).toEqual({
        toolCalls: [],
        finishReason: "stop",
        text: "",
      });
    },
  );
});
