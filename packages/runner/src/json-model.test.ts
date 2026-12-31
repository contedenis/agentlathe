import { APICallError, generateText, Output } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("./helpers", () => ({ buildProvider: vi.fn() }));

import { buildProvider } from "./helpers";
import { buildJsonModel } from "./json-model";

const refusal = (statusCode: number) =>
  new APICallError({
    message: "'response_format.type' must be 'json_schema' or 'text'",
    url: "http://localhost:1234/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    isRetryable: false,
  });

const ask = () =>
  generateText({
    model: buildJsonModel("m"),
    output: Output.object({ schema: z.object({ n: z.number() }) }),
    prompt: "Answer with JSON only.",
    maxRetries: 0,
  });

function answers(statusCode: number) {
  const model = new MockLanguageModelV4({
    doGenerate: async ({ responseFormat }) => {
      if (responseFormat?.type === "json") throw refusal(statusCode);
      return {
        content: [{ type: "text", text: '```json\n{"n": 7}\n```' }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  vi.mocked(buildProvider).mockReturnValue(
    model as unknown as ReturnType<typeof buildProvider>,
  );
  return model;
}

describe("buildJsonModel", () => {
  it("asks again without the JSON mode when the provider refuses it, and reads fenced JSON", async () => {
    const model = answers(400);

    expect((await ask()).output).toEqual({ n: 7 });
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("does not ask again after any other failure", async () => {
    const model = answers(401);

    await expect(ask()).rejects.toThrow("must be 'json_schema'");
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});
