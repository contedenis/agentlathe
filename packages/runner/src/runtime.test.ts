import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRow } from "./loaders";

vi.mock("./helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./helpers")>();
  return { ...actual, getContextLimit: vi.fn() };
});
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  class MockToolLoopAgent {
    config: unknown;
    constructor(config: unknown) {
      this.config = config;
    }
  }
  return {
    ...actual,
    pruneMessages: vi.fn(),
    createAgentUIStream: vi.fn(),
    ToolLoopAgent: MockToolLoopAgent,
  };
});
vi.mock("./memory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./memory")>()),
  loadMemory: vi.fn(async () => ({ stores: [], seen: [], warnings: [] })),
}));
vi.mock("./loaders", () => ({
  loadAgentConfig: vi.fn(async () => ({
    id: "agent-1",
    name: "Agent",
    model: "m",
    systemPrompt: "",
    maxSteps: 5,
  })),
  loadKnowledgeCollections: vi.fn(async () => []),
  loadSkills: vi.fn(async () => []),
}));
vi.mock("./tools", () => ({ buildTools: vi.fn() }));
vi.mock("./sandbox", () => ({ runScript: vi.fn() }));

import {
  createAgentUIStream,
  pruneMessages,
  type Tool,
  tool,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { buildDashboardToolApproval } from "./approval";
import { getContextLimit } from "./helpers";
import { loadSkills, type SkillRow } from "./loaders";
import { loadMemory } from "./memory";
import { emptyRunStats } from "./recording";
import {
  buildAgentRuntime,
  buildLoadSkillTool,
  buildPrepareStep,
  buildSystemPrompt,
} from "./runtime";
import { runScript } from "./sandbox";
import { streamAgentForUI } from "./stream-ui";
import { buildTools, type OnChildRun } from "./tools";

const skillRow = (name: string): SkillRow => ({
  id: name,
  name,
  description: `desc ${name}`,
  content: `contenido de ${name}`,
});

const runSkillTool = (tool: Tool, name: string) =>
  (
    tool as unknown as { execute: (input: { name: string }) => Promise<string> }
  ).execute({ name });

const agent = { model: "anthropic/claude-opus-4.8" } as AgentRow;

const agentRow = {
  id: "agent-1",
  name: "Agent",
  model: "m",
  systemPrompt: "",
  maxSteps: 5,
} as AgentRow;

const stepOptions = (messages: unknown) =>
  ({ messages, steps: [] }) as unknown as Parameters<
    ReturnType<typeof buildPrepareStep>
  >[0];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildPrepareStep — compaction", () => {
  it("above 80% of the limit, prunes with pruneMessages and returns { messages: pruned }", async () => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);
    const pruned = [{ role: "user", content: "kept" }];
    vi.mocked(pruneMessages).mockReturnValue(
      pruned as unknown as ReturnType<typeof pruneMessages>,
    );

    const prepareStep = buildPrepareStep(agent, {});
    const messages = [{ role: "user", content: "x".repeat(3200) }];
    const result = await prepareStep(stepOptions(messages));

    expect(pruneMessages).toHaveBeenCalledWith({
      messages,
      toolCalls: "before-last-3-messages",
    });
    expect(result).toEqual({ messages: pruned });
  });

  it("counts the instructions too, where always-read documents live", async () => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);

    await buildPrepareStep(
      agent,
      {},
    )({
      ...stepOptions([{ role: "user", content: "x" }]),
      instructions: "x".repeat(3200),
    });

    expect(pruneMessages).toHaveBeenCalled();
  });

  it("counts the definitions of the tools, which every request carries", async () => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);
    const lookup = tool({
      description: "x".repeat(3200),
      inputSchema: z.object({ city: z.string() }),
    });

    await buildPrepareStep(agent, { lookup })(
      stepOptions([{ role: "user", content: "x" }]),
    );

    expect(pruneMessages).toHaveBeenCalled();
  });

  it("goes by the tokens the provider reported for the previous step", async () => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);
    const after = (inputTokens: number) =>
      buildPrepareStep(
        agent,
        {},
      )({
        ...stepOptions([{ role: "user", content: "x".repeat(4000) }]),
        steps: [{ usage: { inputTokens }, response: { messages: [] } }],
      } as unknown as Parameters<ReturnType<typeof buildPrepareStep>>[0]);

    await after(700);
    expect(pruneMessages).not.toHaveBeenCalled();
    await after(900);
    expect(pruneMessages).toHaveBeenCalled();
  });

  it("below the threshold, returns {} and does NOT prune", async () => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);

    const prepareStep = buildPrepareStep(agent, {});
    const result = await prepareStep(
      stepOptions([{ role: "user", content: "x" }]),
    );

    expect(result).toEqual({});
    expect(pruneMessages).not.toHaveBeenCalled();
  });
});

type CapturedOptions = {
  onEnd?: (event: {
    messages: UIMessage[];
    isContinuation: boolean;
  }) => Promise<void>;
  onError?: (error: unknown) => string;
  abortSignal?: AbortSignal;
};

describe("streamAgentForUI — cleanup and persistence", () => {
  const mockCleanup = (cleanup: () => Promise<void>) => {
    vi.mocked(buildTools).mockResolvedValue({
      tools: {},
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(),
      mcpFailures: [],
      cleanup,
    });
  };

  const capture = () => {
    let captured: CapturedOptions | undefined;
    vi.mocked(createAgentUIStream).mockImplementation((options) => {
      captured = options as CapturedOptions;
      const empty = new ReadableStream({
        start: (controller) => controller.close(),
      });
      return Promise.resolve(
        empty as unknown as Awaited<ReturnType<typeof createAgentUIStream>>,
      );
    });
    return () => {
      if (!captured) throw new Error("createAgentUIStream was not called");
      return captured;
    };
  };

  it("onEnd: cleans up MCP BEFORE onTranscript (a hung write must not hold clients open)", async () => {
    const order: string[] = [];
    const cleanup = vi.fn(async () => {
      order.push("cleanup");
    });
    mockCleanup(cleanup);
    const getOptions = capture();
    const onTranscript = vi.fn(async () => {
      order.push("finish");
    });

    await streamAgentForUI(agentRow, [], { onTranscript });
    await getOptions().onEnd?.({ messages: [], isContinuation: false });

    expect(order).toEqual(["cleanup", "finish"]);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onTranscript).toHaveBeenCalledTimes(1);
  });

  it("onError: cleans up and returns the generic message", async () => {
    const cleanup = vi.fn(async () => {});
    mockCleanup(cleanup);
    const getOptions = capture();

    await streamAgentForUI(agentRow, []);
    const message = getOptions().onError?.(new Error("boom"));

    expect(message).toBe("An error occurred.");
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("onEnd: cleanup runs even if onTranscript throws", async () => {
    const cleanup = vi.fn(async () => {});
    mockCleanup(cleanup);
    const getOptions = capture();
    const onTranscript = vi.fn().mockRejectedValue(new Error("db down"));

    await streamAgentForUI(agentRow, [], { onTranscript });
    await expect(
      getOptions().onEnd?.({ messages: [], isContinuation: false }),
    ).rejects.toThrow("db down");

    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("forwards abortSignal to createAgentUIStream", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();
    const abort = new AbortController();

    await streamAgentForUI(agentRow, [], { abortSignal: abort.signal });

    expect(getOptions().abortSignal?.aborted).toBe(false);
    abort.abort();
    expect(getOptions().abortSignal?.aborted).toBe(true);
  });

  it("emits the recorded run id as a data part at the end of the stream", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();

    const response = await streamAgentForUI(agentRow, [], {
      onRunEnd: async () => "run-42",
    });
    await getOptions().onEnd?.({ messages: [], isContinuation: false });
    const body = await response.text();

    expect(body).toContain("data-run");
    expect(body).toContain("run-42");
  });

  it("a failed turn reaches onRunEnd as an error, not as a healthy run", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();
    const onRunEnd = vi.fn(async () => "run-99");

    await streamAgentForUI(agentRow, [], { onRunEnd });
    const boom = new Error("provider exploded");
    getOptions().onError?.(boom);
    // The SDK calls onError again with the masked text; the real cause must survive.
    getOptions().onError?.(new Error("An error occurred."));
    await getOptions().onEnd?.({ messages: [], isContinuation: false });

    expect(onRunEnd).toHaveBeenCalledWith(
      expect.objectContaining({ error: boom }),
    );
  });

  it("a turn that ends fine reports no error", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();
    const onRunEnd = vi.fn(async () => "run-100");

    await streamAgentForUI(agentRow, [], { onRunEnd });
    await getOptions().onEnd?.({ messages: [], isContinuation: false });

    expect(onRunEnd).toHaveBeenCalledWith(
      expect.objectContaining({ error: undefined }),
    );
  });

  it("keeps emitting the run id after a failure, so the run can still be reviewed", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();

    const response = await streamAgentForUI(agentRow, [], {
      onRunEnd: async () => "run-101",
    });
    getOptions().onError?.(new Error("boom"));
    await getOptions().onEnd?.({ messages: [], isContinuation: false });
    const body = await response.text();

    expect(body).toContain("run-101");
  });

  it("emits no run data part when the run was not recorded", async () => {
    mockCleanup(vi.fn(async () => {}));
    const getOptions = capture();

    const response = await streamAgentForUI(agentRow, [], {
      onRunEnd: async () => null,
    });
    await getOptions().onEnd?.({ messages: [], isContinuation: false });
    const body = await response.text();

    expect(body).not.toContain("data-run");
  });

  it("createAgentUIStream rejecting (e.g. a stale tool reference) does not leak the MCP clients", async () => {
    const cleanup = vi.fn(async () => {});
    mockCleanup(cleanup);
    vi.mocked(createAgentUIStream).mockRejectedValueOnce(
      new Error("tool no longer exists"),
    );

    await expect(streamAgentForUI(agentRow, [])).rejects.toThrow(
      "tool no longer exists",
    );
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe("buildSystemPrompt — on-demand skills section", () => {
  it("empty skill list → returns the base system prompt with no skills section", () => {
    const out = buildSystemPrompt(
      { systemPrompt: "Sos un asistente." } as AgentRow,
      [],
    );
    expect(out).toBe("Sos un asistente.");
  });

  it("null systemPrompt and no skills → empty string", () => {
    const out = buildSystemPrompt({ systemPrompt: null } as AgentRow, []);
    expect(out).toBe("");
  });

  it("with skills → appends the section with each name and description", () => {
    const out = buildSystemPrompt({ systemPrompt: "Base." } as AgentRow, [
      skillRow("uno"),
      skillRow("dos"),
    ]);
    expect(out).toContain("Base.");
    expect(out).toContain("## Available skills");
    expect(out).toContain("- uno: desc uno");
    expect(out).toContain("- dos: desc dos");
  });
});

describe("buildLoadSkillTool — on-demand load with a soft error", () => {
  it("existing skill → returns its content", async () => {
    const tool = buildLoadSkillTool([skillRow("guia"), skillRow("otra")]);
    await expect(runSkillTool(tool, "guia")).resolves.toBe("contenido de guia");
  });

  it("missing skill → error message, no throw", async () => {
    const tool = buildLoadSkillTool([skillRow("guia")]);
    await expect(runSkillTool(tool, "ghost")).resolves.toBe(
      "Error: skill 'ghost' not found.",
    );
  });

  it("empty skill list → any name answers with an error, no throw", async () => {
    const tool = buildLoadSkillTool([]);
    await expect(runSkillTool(tool, "whatever")).resolves.toBe(
      "Error: skill 'whatever' not found.",
    );
  });
});

describe("buildAgentRuntime — load_skill is reserved", () => {
  it("a tool colliding with load_skill gets a suffix; load_skill stays the real one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const marker = { __marker: true } as unknown as Tool;
    vi.mocked(buildTools).mockResolvedValue({
      tools: { load_skill: marker },
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(),
      mcpFailures: [],
      cleanup: async () => {},
    });

    const { agent } = await buildAgentRuntime(agentRow);

    const tools = (
      agent as unknown as { config: { tools: Record<string, unknown> } }
    ).config.tools;
    expect(tools.load_skill).not.toBe(marker);
    expect(tools.load_skill_2).toBe(marker);
    warn.mockRestore();
  });
});

describe("buildAgentRuntime — a skill with a script is a tool of its own", () => {
  const scripted = (overrides: Partial<SkillRow> = {}): SkillRow => ({
    id: "s1",
    name: "Date math",
    description: "Adds days to a date.",
    content: "Call the script with a date and a number of days.",
    script: "return input.days + 1;",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number" } },
      required: ["days"],
    },
    needsApproval: false,
    ...overrides,
  });
  const built = async (
    skill: SkillRow,
    existing: Record<string, Tool> = {},
  ) => {
    vi.mocked(getContextLimit).mockResolvedValue(1000);
    vi.mocked(loadSkills).mockResolvedValue([skill]);
    vi.mocked(buildTools).mockResolvedValue({
      tools: existing,
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(Object.keys(existing).map((name) => [name, "tool"])),
      mcpFailures: [],
      cleanup: async () => {},
    });
    const runtime = await buildAgentRuntime(agentRow, {
      buildApproval: buildDashboardToolApproval,
    });
    const config = (
      runtime.agent as unknown as {
        config: {
          instructions: string;
          tools: Record<
            string,
            {
              execute: (input: unknown, options: unknown) => Promise<unknown>;
              inputSchema: {
                validate: (value: unknown) => Promise<{ success: boolean }>;
              };
            }
          >;
          toolApproval: (options: {
            toolCall: { toolName: string };
          }) => unknown;
        };
      }
    ).config;
    return { ...runtime, config };
  };

  it("runs the script through the sandbox with the result limit of the model, and says so in the prompt", async () => {
    vi.mocked(runScript).mockResolvedValue({ result: 3 });
    const { config, toolKinds } = await built(scripted());
    const abortSignal = new AbortController().signal;

    const output = await config.tools.skill_Date_math.execute(
      { days: 2 },
      { abortSignal },
    );

    expect(output).toEqual({ result: 3 });
    expect(runScript).toHaveBeenCalledWith({
      script: "return input.days + 1;",
      input: { days: 2 },
      resultLimit: 1000,
      abortSignal,
    });
    expect(toolKinds.get("skill_Date_math")).toBe("skill");
    expect(config.instructions).toContain(
      "- Date math: Adds days to a date. Its script runs as the `skill_Date_math` tool.",
    );
    expect(config.tools.load_skill).toBeDefined();
  });

  it("rejects an input that does not match the skill's schema", async () => {
    const { config } = await built(scripted());

    const verdict = await config.tools.skill_Date_math.inputSchema.validate({
      days: "two",
    });

    expect(verdict.success).toBe(false);
  });

  it("asks for approval only when the skill requires it, under the name a collision left it with", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const taken = { __marker: true } as unknown as Tool;
    const open = await built(scripted());
    const gated = await built(scripted({ needsApproval: true }), {
      skill_Date_math: taken,
    });

    expect(
      open.config.toolApproval({ toolCall: { toolName: "skill_Date_math" } }),
    ).toBe("not-applicable");
    expect(gated.config.tools.skill_Date_math).toBe(taken);
    expect(
      gated.config.toolApproval({
        toolCall: { toolName: "skill_Date_math_2" },
      }),
    ).toBe("user-approval");
    expect(
      gated.config.toolApproval({ toolCall: { toolName: "skill_Date_math" } }),
    ).toBe("not-applicable");
    warn.mockRestore();
  });

  it("a skill without a script adds no tool", async () => {
    const { config } = await built(scripted({ script: null }));

    expect(Object.keys(config.tools)).toEqual(["load_skill"]);
    expect(config.instructions).not.toContain("Its script runs");
  });
});

describe("buildAgentRuntime — child runs and MCP failures surface in stats()", () => {
  it("merges child consumption, keeps what the child did and carries mcpFailures from buildTools", async () => {
    let reportChild: OnChildRun | undefined;
    vi.mocked(buildTools).mockImplementation(
      async (_id, _contextLimit, _ctx, _buildSubAgentRuntime, onChildRun) => {
        reportChild = onChildRun;
        return {
          tools: {},
          approvalToolNames: new Set<string>(),
          toolKinds: new Map(),
          mcpFailures: ["Jira"],
          cleanup: async () => {},
        };
      },
    );

    const { stats } = await buildAgentRuntime(agentRow);
    const childRun = { toolCallId: "call-1", output: [], subAgents: [] };
    reportChild?.(
      {
        ...emptyRunStats(),
        steps: 4,
        toolCalls: 1,
        inputTokens: 50,
        outputTokens: 20,
      },
      childRun,
    );

    const snapshot = stats();
    expect(snapshot.steps).toBe(4);
    expect(snapshot.toolCalls).toBe(1);
    expect(snapshot.inputTokens).toBe(50);
    expect(snapshot.outputTokens).toBe(20);
    expect(snapshot.mcpFailures).toEqual(["Jira"]);
    expect(snapshot.subAgents).toEqual([childRun]);
  });
});

describe("buildAgentRuntime — a late failure does not leak the MCP clients", () => {
  it("loadSkills rejecting after buildTools resolved → cleanup runs, error propagates", async () => {
    const cleanup = vi.fn().mockResolvedValue(undefined);
    vi.mocked(buildTools).mockResolvedValue({
      tools: {},
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(),
      mcpFailures: [],
      cleanup,
    });
    vi.mocked(loadSkills).mockRejectedValueOnce(new Error("skills db down"));

    await expect(buildAgentRuntime(agentRow)).rejects.toThrow("skills db down");
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe("buildAgentRuntime — a tool renamed off load_skill keeps its approval gate", () => {
  it("approval follows the renamed tool; load_skill itself needs none", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const marker = { __marker: true } as unknown as Tool;
    vi.mocked(buildTools).mockResolvedValue({
      tools: { load_skill: marker },
      approvalToolNames: new Set(["load_skill"]),
      toolKinds: new Map([["load_skill", "tool"]]),
      mcpFailures: [],
      cleanup: async () => {},
    });

    const { agent, toolKinds } = await buildAgentRuntime(agentRow, {
      buildApproval: buildDashboardToolApproval,
    });

    const approval = (
      agent as unknown as {
        config: {
          toolApproval: (options: {
            toolCall: { toolName: string };
          }) => unknown;
        };
      }
    ).config.toolApproval;
    expect(approval({ toolCall: { toolName: "load_skill_2" } })).toBe(
      "user-approval",
    );
    expect(approval({ toolCall: { toolName: "load_skill" } })).toBe(
      "not-applicable",
    );
    expect(toolKinds.get("load_skill_2")).toBe("tool");
    expect(toolKinds.get("load_skill")).toBe("skill");
    warn.mockRestore();
  });
});

describe("buildAgentRuntime — recursion guard is seeded internally", () => {
  it("buildTools receives a fresh callStack holding only the root agent", async () => {
    vi.mocked(buildTools).mockResolvedValue({
      tools: {},
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(),
      mcpFailures: [],
      cleanup: async () => {},
    });
    vi.mocked(getContextLimit).mockResolvedValue(128_000);

    await buildAgentRuntime(agentRow);

    expect(buildTools).toHaveBeenCalledWith(
      "agent-1",
      128_000,
      {
        callStack: new Set(["agent-1"]),
        depth: 0,
        subAgentBudget: { remaining: 20 },
        run: { subjectId: null, memoryKey: null },
        memoryDrafts: new Map(),
      },
      expect.any(Function),
      expect.any(Function),
      undefined,
    );
  });

  it("seeds the run context it is given and loads the agent's memory with it", async () => {
    vi.mocked(buildTools).mockResolvedValue({
      tools: {},
      approvalToolNames: new Set<string>(),
      toolKinds: new Map(),
      mcpFailures: [],
      cleanup: async () => {},
    });
    const run = { subjectId: "user-42", memoryKey: null };
    const seen = { storeId: "store-1", partitionKey: "user-42", revision: 3 };
    const warning = { code: "memory_missing_key", message: "no key" };
    vi.mocked(loadMemory).mockResolvedValueOnce({
      stores: [],
      seen: [seen],
      warnings: [warning],
    });

    const { stats } = await buildAgentRuntime(agentRow, { run });

    expect(vi.mocked(buildTools).mock.calls[0][2].run).toBe(run);
    expect(loadMemory).toHaveBeenCalledWith("agent-1", run);
    expect(stats()).toMatchObject({ memorySeen: [seen], warnings: [warning] });
  });
});
