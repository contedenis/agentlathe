import {
  jsonSchema,
  stepCountIs,
  ToolLoopAgent,
  tool,
  wrapLanguageModel,
} from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelSilenceMs, stopSilentModel } from "./model-silence";

const usage = {
  inputTokens: {
    total: 5,
    noCache: 5,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 2, text: 2, reasoning: undefined },
};
const start = { type: "stream-start" as const, warnings: [] };
const textChunks = [
  start,
  { type: "text-start" as const, id: "t" },
  { type: "text-delta" as const, id: "t", delta: "Fine." },
  { type: "text-end" as const, id: "t" },
  {
    type: "finish" as const,
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
  },
];
const callChunks = [
  start,
  {
    type: "tool-call" as const,
    toolCallId: "c1",
    toolName: "slow",
    input: "{}",
  },
  {
    type: "finish" as const,
    finishReason: { unified: "tool-calls" as const, raw: undefined },
    usage,
  },
];

const stalled = (chunks: typeof textChunks | []) =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
  });

const watched = (
  options: ConstructorParameters<typeof MockLanguageModelV4>[0],
) =>
  wrapLanguageModel({
    model: new MockLanguageModelV4(options),
    middleware: stopSilentModel,
  });

async function errorsOf(model: ReturnType<typeof watched>, toolMs = 0) {
  const agent = new ToolLoopAgent({
    model,
    stopWhen: stepCountIs(3),
    tools: {
      slow: tool({
        inputSchema: jsonSchema({ type: "object" }),
        execute: async () => {
          await new Promise((resolve) => setTimeout(resolve, toolMs));
          return "done";
        },
      }),
    },
  });
  const result = await agent.stream({ prompt: "hi" });
  const errors: string[] = [];
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "error") errors.push(String(part.error));
    if (part.type === "text-delta") text += part.text;
  }
  return { errors, text };
}

beforeEach(() => vi.stubEnv("MODEL_SILENCE_SECONDS", "0.1"));
afterEach(() => vi.unstubAllEnvs());

describe("modelSilenceMs", () => {
  it("defaults to five minutes when unset or not a positive number", () => {
    for (const value of ["", "abc", "0", "-5"]) {
      vi.stubEnv("MODEL_SILENCE_SECONDS", value);
      expect(modelSilenceMs()).toBe(5 * 60 * 1000);
    }
  });
});

describe("a model that goes silent, against the real SDK", () => {
  it("stops a stream that never starts, and one that stalls half way", async () => {
    for (const stream of [
      stalled([]),
      stalled(textChunks.slice(0, 3) as never),
    ]) {
      const { errors } = await errorsOf(watched({ doStream: { stream } }));
      expect(errors[0]).toContain("The model sent nothing for 0.1 seconds");
    }
  });

  it("does not count the time a tool takes", async () => {
    const { errors, text } = await errorsOf(
      watched({
        doStream: [
          { stream: convertArrayToReadableStream(callChunks) },
          { stream: convertArrayToReadableStream(textChunks) },
        ],
      }),
      300,
    );
    expect(errors).toEqual([]);
    expect(text).toBe("Fine.");
  });

  it("gives a call that is not streamed twice as long, and cancels it", async () => {
    let signal: AbortSignal | undefined;
    const model = watched({
      doGenerate: async ({ abortSignal }) => {
        signal = abortSignal;
        return new Promise<never>(() => {});
      },
    });
    await expect(
      new ToolLoopAgent({ model }).generate({ prompt: "hi" }),
    ).rejects.toThrow("The model sent nothing for 0.2 seconds");
    expect(signal?.aborted).toBe(true);
  });
});
