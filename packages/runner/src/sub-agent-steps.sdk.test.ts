import { createMCPClient } from "@ai-sdk/mcp";
import { jsonSchema, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ai-sdk/mcp", () => ({ createMCPClient: vi.fn() }));
vi.mock("./memory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./memory")>()),
  loadMemory: vi.fn(async () => ({ stores: [], seen: [], warnings: [] })),
}));
vi.mock("./loaders", () => ({
  loadAgentConfig: vi.fn(),
  loadKnowledgeCollections: vi.fn(async () => []),
  loadMcpServers: vi.fn(async () => []),
  loadSkills: vi.fn(async () => []),
  loadSubAgents: vi.fn(),
}));
vi.mock("./helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./helpers")>()),
  buildProvider: vi.fn(),
  getContextLimit: vi.fn(async () => 128_000),
}));
vi.mock("@agentlathe/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  db: { select: vi.fn() },
}));

import { db } from "@agentlathe/db";
import { generateWithApprovals } from "./generate-with-approvals";
import { buildProvider } from "./helpers";
import {
  type AgentRow,
  loadAgentConfig,
  loadMcpServers,
  loadSubAgents,
} from "./loaders";
import type { AgentRunStats } from "./recording";

const agentRow = (id: string) =>
  ({ id, model: id, systemPrompt: "", maxSteps: 5 }) as AgentRow;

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
  content: [
    {
      type: "tool-call" as const,
      toolCallId,
      toolName,
      input: JSON.stringify(input),
    },
  ],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});

const says = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});

type Round = ReturnType<typeof calls> | ReturnType<typeof says>;

function scriptModels(scripts: Record<string, Array<Round | Error>>) {
  const models = new Map(
    Object.entries(scripts).map(([id, rounds]) => {
      const left = [...rounds];
      return [
        id,
        new MockLanguageModelV4({
          doGenerate: async () => {
            const round = left.shift();
            if (!round || round instanceof Error)
              throw round ?? new Error(`${id} has no round left`);
            return round;
          },
        }),
      ];
    }),
  );
  vi.mocked(buildProvider).mockImplementation(
    (id) => models.get(id) as unknown as ReturnType<typeof buildProvider>,
  );
  return models;
}

const CHILDREN: Record<string, string[]> = {
  parent: ["child"],
  child: ["grandchild"],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadAgentConfig).mockImplementation(async (id) => agentRow(id));
  vi.mocked(loadSubAgents).mockImplementation(async (id) =>
    (CHILDREN[id] ?? []).map((child) => ({
      id: child,
      name: child,
      slug: child,
      description: null,
    })),
  );
  const rows = [
    {
      name: "danger",
      description: "Changes something",
      endpoint: "http://localhost/danger",
      inputSchema: { type: "object" },
      needsApproval: true,
    },
  ];
  vi.mocked(db.select).mockReturnValue({
    from: () => ({ innerJoin: () => ({ where: async () => rows }) }),
  } as unknown as ReturnType<typeof db.select>);
});

describe("what a sub-agent did, against the real SDK", () => {
  it("keeps the steps of every level under the call that started it, denied calls included", async () => {
    scriptModels({
      parent: [
        calls("subagent_child", "p1", { task: "sort it out" }),
        says("all done"),
      ],
      child: [
        calls("danger", "c1", {}),
        calls("subagent_grandchild", "c2", { task: "look closer" }),
        says("child answer"),
      ],
      grandchild: [says("grandchild answer")],
    });

    const { output, stats } = await generateWithApprovals(
      agentRow("parent"),
      "go",
    );

    expect(stats.subAgents).toHaveLength(1);
    const [child] = stats.subAgents;
    expect(child.toolCallId).toBe("p1");
    const steps = JSON.stringify(child.output);
    expect(steps).toContain('"toolName":"danger"');
    expect(steps).toContain("execution-denied");
    expect(steps).toContain("child answer");
    expect(child.subAgents).toMatchObject([
      { toolCallId: "c2", subAgents: [] },
    ]);
    expect(JSON.stringify(child.subAgents[0].output)).toContain(
      "grandchild answer",
    );
    expect(JSON.stringify(output)).not.toContain("danger");
  });

  it("gives a sub-agent's model the corrected description of its MCP tool", async () => {
    vi.mocked(loadMcpServers).mockImplementation(async (id) =>
      id === "child"
        ? [
            {
              id: "s1",
              name: "orders",
              serverUrl: "http://localhost/mcp",
              authConfig: null,
              toolNames: ["lookup"],
              approvalToolNames: [],
              marks: new Map([
                ["lookup", { description: "Finds an order by its number." }],
              ]),
            },
          ]
        : [],
    );
    vi.mocked(createMCPClient).mockResolvedValue({
      tools: async () => ({
        lookup: tool({
          description: "Lookup.",
          inputSchema: jsonSchema({ type: "object" }),
        }),
      }),
      close: async () => {},
    } as unknown as Awaited<ReturnType<typeof createMCPClient>>);
    const models = scriptModels({
      parent: [calls("subagent_child", "p1", { task: "go" }), says("done")],
      child: [says("child answer")],
    });

    await generateWithApprovals(agentRow("parent"), "go");

    expect(models.get("child")?.doGenerateCalls[0].tools).toContainEqual(
      expect.objectContaining({
        name: "orders__lookup",
        description: "Finds an order by its number.",
      }),
    );
  });

  it("keeps the steps a sub-agent finished before it failed", async () => {
    scriptModels({
      parent: [
        calls("subagent_child", "p1", { task: "sort it out" }),
        says("it failed"),
      ],
      child: [calls("danger", "c1", {}), new Error("the provider went away")],
    });
    let stats: AgentRunStats | undefined;

    await generateWithApprovals(agentRow("parent"), "go", {
      onStats: (runStats) => {
        stats = runStats;
      },
    });

    expect(JSON.stringify(stats?.subAgents[0].output)).toContain(
      '"toolName":"danger"',
    );
  });
});
