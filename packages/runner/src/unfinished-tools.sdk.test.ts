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

import { streamBuilderForUI } from "./builder";
import { buildProvider } from "./helpers";
import type { AgentRow } from "./loaders";
import { runTestCase } from "./run-test-case";
import { streamAgentForUI } from "./stream-ui";
import { buildTools } from "./tools";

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

const execute = vi.fn(async () => "deleted");
const clean = tool({
  inputSchema: z.object({ target: z.string() }),
  execute,
});

let model: MockLanguageModelV4;

beforeEach(() => {
  vi.clearAllMocks();
  model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "Fine." }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    },
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "stream-start" as const, warnings: [] },
        { type: "text-start" as const, id: "t" },
        { type: "text-delta" as const, id: "t", delta: "Fine." },
        { type: "text-end" as const, id: "t" },
        {
          type: "finish" as const,
          finishReason: { unified: "stop" as const, raw: undefined },
          usage,
        },
      ]),
    }),
  });
  vi.mocked(buildProvider).mockReturnValue(model as never);
  vi.mocked(buildTools).mockResolvedValue({
    tools: { clean },
    approvalToolNames: new Set(["clean"]),
    toolKinds: new Map([["clean", "tool"]]),
    mcpFailures: [],
    cleanup: async () => {},
  });
});

const says = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const conversation = (part: object): UIMessage[] => [
  says("u1", "clean tmp"),
  {
    id: "a1",
    role: "assistant",
    parts: [
      {
        type: "tool-clean",
        toolCallId: "call-1",
        ...part,
      } as unknown as UIMessage["parts"][number],
    ],
  },
  says("u2", "and now?"),
];

const MAY_HAVE_RUN = "It may have taken effect";
const NOT_RUN = "Not run";

const states: Array<[string, object, string]> = [
  [
    "stopped while its input was being written",
    { state: "input-streaming", input: undefined },
    NOT_RUN,
  ],
  [
    "stopped while it ran",
    { state: "input-available", input: { target: "tmp" } },
    MAY_HAVE_RUN,
  ],
  [
    "never answered",
    {
      state: "approval-requested",
      input: { target: "tmp" },
      approval: { id: "ap-1" },
    },
    NOT_RUN,
  ],
  [
    "approved and stopped while it ran",
    {
      state: "approval-responded",
      input: { target: "tmp" },
      approval: { id: "ap-1", approved: true },
    },
    MAY_HAVE_RUN,
  ],
];

describe.each(states)("a call %s, in an earlier turn", (_name, part, told) => {
  it("does not break the next message, and the model is told what happened", async () => {
    const onTranscript = vi.fn();
    const onRunEnd = vi.fn(async (_run: { error?: unknown }) => "run-1");
    const messages = conversation(part);

    const response = await streamAgentForUI(agent, messages, {
      onTranscript,
      onRunEnd,
    });

    expect(await response.text()).toContain("Fine.");
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain(told);
    expect(execute).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onTranscript).toHaveBeenCalled());
    expect(onRunEnd.mock.calls[0][0].error).toBeUndefined();
    expect(onTranscript.mock.calls[0][0]).toEqual(messages);
  });

  it("does not break the builder or a test case", async () => {
    const response = await streamBuilderForUI({
      model: "m",
      instructions: "",
      tools: { clean },
      messages: conversation(part),
    });
    expect(await response.text()).toContain("Fine.");

    await runTestCase(agent, {
      conversation: conversation(part),
      recorded: [],
      saved: [],
      memory: [],
      subjectId: null,
    });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(told);
  });
});
