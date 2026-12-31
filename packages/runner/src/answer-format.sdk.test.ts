import { tool } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  getContextLimit: vi.fn(async () => 128_000),
}));

import type { AgentRow } from "./loaders";
import { buildAgentRuntime } from "./runtime";
import { buildTools } from "./tools";

type Request = {
  response_format?: unknown;
  messages: Array<{ role: string; content: string }>;
};

const format = {
  type: "json_schema" as const,
  json_schema: {
    name: "ticket",
    strict: false,
    schema: { type: "object", properties: { n: { type: "number" } } },
  },
};

const toolCall = {
  role: "assistant",
  content: null,
  tool_calls: [
    {
      id: "call-1",
      type: "function",
      function: { name: "lookup", arguments: "{}" },
    },
  ],
};
const fenced = { role: "assistant", content: '```json\n{"n": 7}\n```' };

function serve(messages: unknown[], refusesFormat: number | null) {
  const requests: Request[] = [];
  const queue = [...messages];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const request = JSON.parse(init.body) as Request;
    requests.push(request);
    if (refusesFormat && request.response_format)
      return Response.json(
        { error: { message: "response_format is not supported" } },
        { status: refusesFormat },
      );
    const message = queue.shift();
    return Response.json({
      id: "x",
      object: "chat.completion",
      created: 1,
      model: "m",
      choices: [
        {
          index: 0,
          message,
          finish_reason: message === toolCall ? "tool_calls" : "stop",
        },
      ],
    });
  });
  return requests;
}

async function ask() {
  const { agent } = await buildAgentRuntime(
    { id: "a", model: "m", systemPrompt: "Be brief.", maxSteps: 5 } as AgentRow,
    { answerFormat: format },
  );
  return agent.generate({ prompt: "hi" });
}

beforeEach(() => {
  vi.mocked(buildTools).mockResolvedValue({
    tools: {
      lookup: tool({ inputSchema: z.object({}), execute: async () => "7" }),
    },
    approvalToolNames: new Set(),
    toolKinds: new Map(),
    mcpFailures: [],
    cleanup: async () => {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("an agent asked for a JSON answer", () => {
  it("sends the client's format as it came, and the schema in the instructions", async () => {
    const requests = serve([fenced], null);

    expect((await ask()).text).toBe('{"n": 7}');
    expect(requests).toHaveLength(1);
    expect(requests[0].response_format).toEqual(format);
    expect(requests[0].messages[0].content).toContain("Be brief.");
    expect(requests[0].messages[0].content).toContain(
      JSON.stringify(format.json_schema.schema),
    );
  });

  it("goes on without the format when the provider refuses it, and does not try it again in the run", async () => {
    const requests = serve([toolCall, fenced], 400);

    expect((await ask()).text).toBe('{"n": 7}');
    expect(requests.map((request) => "response_format" in request)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("does not ask again after any other failure", async () => {
    const requests = serve([fenced], 401);

    await expect(ask()).rejects.toThrow("response_format is not supported");
    expect(requests).toHaveLength(1);
  });
});
