import { readUIMessageStream, tool, type UIMessage } from "ai";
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
  loadSkills: vi.fn(async () => [
    { id: "s1", name: "Tone", description: "Tone.", content: "Be brief." },
  ]),
}));
vi.mock("./tools", () => ({ buildTools: vi.fn() }));
vi.mock("./helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./helpers")>();
  return { ...actual, buildProvider: vi.fn() };
});

import { buildProvider } from "./helpers";
import type { AgentRow } from "./loaders";
import type { RecordedCall, Replay } from "./replay";
import { streamAgentForUI } from "./stream-ui";
import { buildTools } from "./tools";

const agent = {
  id: "agent-1",
  model: "openrouter/model",
  systemPrompt: "",
  maxSteps: 8,
} as AgentRow;

const question: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Where is order 1?" }],
};

const usage = {
  inputTokens: {
    total: 5,
    noCache: 5,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 2, text: 2, reasoning: undefined },
};

const calls = (toolName: string, toolCallId: string, input: object) => ({
  stream: convertArrayToReadableStream([
    { type: "stream-start", warnings: [] },
    {
      type: "tool-call",
      toolCallId,
      toolName,
      input: JSON.stringify(input),
    },
    { type: "finish", finishReason: "tool-calls", usage },
  ]),
});

const says = (text: string) => ({
  stream: convertArrayToReadableStream([
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish", finishReason: "stop", usage },
  ]),
});

const execute = vi.fn(async () => "live");

const lookup = (
  toolName: string,
  result: RecordedCall["result"],
): RecordedCall => ({ toolName, input: { id: 1, full: true }, result });

const output = (value: unknown) => ({ type: "output", output: value }) as const;

async function run(
  turns: unknown[],
  replay: Replay,
  messages: UIMessage[] = [question],
  continued: UIMessage | undefined = messages.length > 1
    ? messages.at(-1)
    : undefined,
) {
  const model = new MockLanguageModelV4({ doStream: turns as never });
  vi.mocked(buildProvider).mockReturnValue(model as never);
  const response = await streamAgentForUI(agent, messages, { replay });
  const chunks = (await response.text())
    .split("\n\n")
    .filter((line) => line.startsWith("data: ") && !line.endsWith("[DONE]"))
    .map((line) => JSON.parse(line.slice(6)));
  let message: UIMessage | undefined;
  for await (const update of readUIMessageStream({
    message: continued,
    stream: convertArrayToReadableStream(chunks),
  }))
    message = update;
  if (!message) throw new Error("no message in the stream");
  return message;
}

beforeEach(() => {
  vi.clearAllMocks();
  const order = () =>
    tool({
      description: "an order",
      inputSchema: z.object({ id: z.number(), full: z.boolean().optional() }),
      execute,
    });
  vi.mocked(buildTools).mockResolvedValue({
    tools: { order: order(), gated: order(), remote__order: order() },
    approvalToolNames: new Set(["gated"]),
    toolKinds: new Map([
      ["order", "tool"],
      ["gated", "tool"],
      ["remote__order", "mcp"],
    ]),
    mcpFailures: [],
    cleanup: async () => {},
  });
});

describe("replaying a turn, against the real SDK", () => {
  it("answers identical calls with what was recorded, in order, whatever the order of their keys", async () => {
    const message = await run(
      [
        calls("order", "c1", { full: true, id: 1 }),
        calls("order", "c2", { id: 1, full: true }),
        calls("order", "c3", { id: 1, full: true }),
        says("Done."),
      ],
      {
        recorded: [
          lookup("order", output("pending")),
          lookup("order", output("sent")),
        ],
        made: [],
      },
    );

    expect(
      message.parts.flatMap((part) => ("output" in part ? [part.output] : [])),
    ).toEqual(["pending", "sent", "sent"]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("repeats a recorded error and skips the approval of a call that has a result", async () => {
    const message = await run(
      [
        calls("order", "c1", { id: 1, full: true }),
        calls("gated", "c2", { id: 1, full: true }),
        says("Done."),
      ],
      {
        recorded: [
          lookup("order", { type: "error", message: "Error: HTTP 500: down" }),
          lookup("gated", output("closed")),
        ],
        made: [],
      },
    );

    expect(message.parts).toContainEqual(
      expect.objectContaining({
        toolCallId: "c1",
        state: "output-error",
        errorText: "HTTP 500: down",
      }),
    );
    expect(message.parts).toContainEqual(
      expect.objectContaining({ toolCallId: "c2", output: "closed" }),
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("gives an MCP tool back the shape its result had when only its content was stored", async () => {
    const content = [{ type: "text", text: "sent" }];
    const message = await run(
      [calls("remote__order", "c1", { id: 1, full: true }), says("Done.")],
      { recorded: [lookup("remote__order", output(content))], made: [] },
    );

    expect(message.parts).toContainEqual(
      expect.objectContaining({ toolCallId: "c1", output: { content } }),
    );
  });

  it("gives each call its own result when the provider repeats a call id", async () => {
    const message = await run(
      [
        calls("order", "call_0", { id: 1 }),
        calls("order", "call_0", { id: 2 }),
        says("Done."),
      ],
      {
        recorded: [
          { toolName: "order", input: { id: 1 }, result: output("one") },
          { toolName: "order", input: { id: 2 }, result: output("two") },
        ],
        made: [],
      },
    );

    expect(
      message.parts.flatMap((part) => ("output" in part ? [part.output] : [])),
    ).toContain("two");
    expect(execute).not.toHaveBeenCalled();
  });

  it("repeats a conversation with system messages and results an API client sent as text", async () => {
    const { tools, ...composed } = await buildTools(
      "agent-1",
      0,
      {} as never,
      vi.fn(),
    );
    vi.mocked(buildTools).mockResolvedValue({
      ...composed,
      tools: {
        remote__order: {
          ...tools.remote__order,
          toModelOutput: ({ output }: { output: unknown }) => ({
            type: "content" as const,
            value: (output as { content: [] }).content.map((part) => part),
          }),
        } as (typeof tools)[string],
      },
    });

    const message = await run(
      [says("Done.")],
      { recorded: [], made: [] },
      [
        {
          id: "s1",
          role: "system",
          parts: [{ type: "text", text: "Be kind." }],
        },
        {
          id: "a1",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "remote__order",
              toolCallId: "c1",
              state: "output-available",
              input: { id: 1 },
              output: "sent",
            },
          ],
        },
        question,
      ],
      undefined,
    );

    expect(message.parts).toContainEqual(
      expect.objectContaining({ type: "text", text: "Done." }),
    );
  });

  it("pauses on a call that was not recorded, runs it only once approved, and leaves skills alone", async () => {
    const paused = await run(
      [
        calls("load_skill", "c0", { name: "Tone" }),
        calls("order", "c1", { id: 2 }),
      ],
      { recorded: [lookup("order", output("sent"))], made: [] },
    );

    expect(paused.parts).toContainEqual(
      expect.objectContaining({ toolCallId: "c0", output: "Be brief." }),
    );
    const request = paused.parts.find(
      (part) => "toolCallId" in part && part.toolCallId === "c1",
    );
    expect(request).toMatchObject({ state: "approval-requested" });
    expect(execute).not.toHaveBeenCalled();

    const answered = (approved: boolean) =>
      ({
        ...paused,
        parts: paused.parts.map((part) =>
          part === request && "approval" in part
            ? {
                ...part,
                state: "approval-responded",
                approval: { ...part.approval, approved },
              }
            : part,
        ),
      }) as UIMessage;
    const made = [{ toolCallId: "c1", toolName: "order", input: { id: 2 } }];

    await run([says("Without it.")], { recorded: [], made }, [
      question,
      answered(false),
    ]);
    expect(execute).not.toHaveBeenCalled();

    const finished = await run([says("Done.")], { recorded: [], made }, [
      question,
      answered(true),
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(finished.parts).toContainEqual(
      expect.objectContaining({ toolCallId: "c1", output: "live" }),
    );
  });

  it("repeats a denial only while the tool still needs approval", async () => {
    const denied = { type: "denied", reason: "not over the API" } as const;
    const recorded = [lookup("gated", denied), lookup("order", denied)];

    const repeated = await run(
      [calls("gated", "c1", { id: 1, full: true }), says("Cannot.")],
      { recorded, made: [] },
    );
    expect(repeated.parts).toContainEqual(
      expect.objectContaining({
        toolCallId: "c1",
        approval: expect.objectContaining({ approved: false }),
      }),
    );

    const asked = await run([calls("order", "c1", { id: 1, full: true })], {
      recorded,
      made: [],
    });
    expect(asked.parts).toContainEqual(
      expect.objectContaining({
        toolCallId: "c1",
        state: "approval-requested",
      }),
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
