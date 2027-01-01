import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@agentlathe/db", async (importOriginal) => ({
  isTrackingEnabled: (await importOriginal<typeof import("@agentlathe/db")>())
    .isTrackingEnabled,
  getSettings: vi.fn(),
  recordAgentRun: vi.fn(),
  saveRunTranscript: vi.fn(),
  saveRunAttachments: vi.fn(),
}));
vi.mock("./versions", () => ({ resolveAgentVersion: vi.fn() }));
vi.mock("./memory", () => ({ commitMemoryWrites: vi.fn(async () => []) }));

import {
  getSettings,
  recordAgentRun,
  saveRunAttachments,
  saveRunTranscript,
} from "@agentlathe/db";
import type { AgentRow } from "./loaders";
import { commitMemoryWrites, type MemoryDraft } from "./memory";
import {
  addChildRunStats,
  createRunRecorder,
  createRunStatsCollector,
  describeCall,
  emptyRunStats,
} from "./recording";
import type { ToolKind } from "./tools";
import { UNFINISHED_TOOL } from "./unfinished-tools";
import { resolveAgentVersion } from "./versions";

describe("describeCall", () => {
  const kinds = new Map<string, ToolKind>([
    ["load_skill", "skill"],
    ["skill_Date_math", "skill"],
  ]);

  it("records a loaded skill under the skill's name", () => {
    expect(describeCall("load_skill", { name: "Date math" }, kinds)).toEqual({
      kind: "skill",
      name: "Date math",
    });
  });

  it("records a skill's script under its tool name, whatever its input holds", () => {
    expect(
      describeCall("skill_Date_math", { name: "not a skill" }, kinds),
    ).toEqual({ kind: "skill", name: "skill_Date_math" });
  });
});

const toolKinds = new Map<string, ToolKind>([
  ["fetch_data", "tool"],
  ["gh__list_issues", "mcp"],
  ["subagent_writer", "sub_agent"],
  ["load_skill", "skill"],
]);

const hooksOf = (collector: ReturnType<typeof createRunStatsCollector>) =>
  collector.callbacks as unknown as {
    onToolExecutionEnd: (event: unknown) => void;
    onStepEnd: (event: unknown) => void;
  };

const executionEnd = (
  toolName: string,
  overrides: { type?: string; ms?: number; input?: unknown } = {},
) => ({
  toolCall: { toolName, input: overrides.input },
  toolOutput: { type: overrides.type ?? "tool-result" },
  toolExecutionMs: overrides.ms ?? 120,
});

describe("createRunStatsCollector — one producer for every transport", () => {
  it("an executed call records kind, duration and ok status", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onToolExecutionEnd(executionEnd("fetch_data"));

    expect(collector.snapshot()).toMatchObject({
      toolCalls: 1,
      calls: [
        { kind: "tool", name: "fetch_data", durationMs: 120, status: "ok" },
      ],
    });
  });

  it("a tool-error output records status error", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onToolExecutionEnd(
      executionEnd("gh__list_issues", { type: "tool-error" }),
    );

    expect(collector.snapshot().calls[0]).toMatchObject({
      kind: "mcp",
      status: "error",
    });
  });

  it("a load_skill call records the skill name from its input", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onToolExecutionEnd(
      executionEnd("load_skill", { input: { name: "Support tone" } }),
    );

    expect(collector.snapshot().calls[0]).toMatchObject({
      kind: "skill",
      name: "Support tone",
    });
  });

  it("steps accumulate counts and token usage", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onStepEnd({
      usage: {
        inputTokens: 100,
        inputTokenDetails: { cacheReadTokens: 0 },
        outputTokens: 20,
      },
      content: [],
    });
    hooksOf(collector).onStepEnd({
      usage: {
        inputTokens: 50,
        inputTokenDetails: { cacheReadTokens: 40 },
        outputTokens: 5,
      },
      content: [],
    });

    expect(collector.snapshot()).toMatchObject({
      steps: 2,
      inputTokens: 150,
      cachedInputTokens: 40,
      outputTokens: 25,
    });
  });

  it("adds up the cost the provider reports, with what the person pays upstream on their own key", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    const step = (raw: object) =>
      hooksOf(collector).onStepEnd({ usage: { raw }, content: [] });
    step({
      cost: 0.25,
      is_byok: false,
      cost_details: { upstream_inference_cost: 0.25 },
    });
    step({
      cost: 0.05,
      is_byok: true,
      cost_details: { upstream_inference_cost: 1 },
    });
    step({ cost: { total_cost: 9 } });

    expect(collector.snapshot().costUsd).toBeCloseTo(1.3);
  });

  it("keeps the usage of each step nobody put a valid cost to, with its model", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    const step = (raw: object, inputTokens?: number, cacheReadTokens = 0) =>
      hooksOf(collector).onStepEnd({
        usage: {
          ...(inputTokens !== undefined && {
            inputTokens,
            inputTokenDetails: { cacheReadTokens },
            outputTokens: 5,
          }),
          raw,
        },
        content: [],
      });
    step({ cost: 0.5 }, 10);
    step({ cost: 0 }, 10);
    step({ cost: -1 }, 20);
    step({ cost: Number.POSITIVE_INFINITY }, 30);
    step({ cost: Number.NaN }, 40, 100);
    step(
      {
        cost: 0.1,
        is_byok: true,
        cost_details: { upstream_inference_cost: -1 },
      },
      50,
    );
    step({});

    const { costUsd, cachedInputTokens, unreported } = collector.snapshot();
    expect(costUsd).toBe(0.5);
    expect(cachedInputTokens).toBe(40);
    const usage = (inputTokens: number, cached = 0) => ({
      model: "test/model",
      tokens: { inputTokens, cachedInputTokens: cached, outputTokens: 5 },
    });
    expect(unreported).toEqual([
      usage(20),
      usage(30),
      usage(40, 40),
      usage(50),
      { model: "test/model", tokens: null },
    ]);
  });

  it("tokens stay null when the provider reports no usage", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onStepEnd({ usage: {}, content: [] });

    expect(collector.snapshot()).toMatchObject({
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      costUsd: null,
    });
  });

  it("denied approvals surface as denied calls via the execution-denied output", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onStepEnd({
      usage: {},
      content: [
        {
          type: "tool-result",
          toolName: "fetch_data",
          output: { type: "execution-denied" },
        },
        { type: "tool-result", toolName: "gh__list_issues", output: {} },
      ],
    });

    expect(collector.snapshot().calls).toEqual([
      { kind: "tool", name: "fetch_data", status: "denied" },
    ]);
  });

  it("approval requests are counted, automatic ones are not", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    hooksOf(collector).onStepEnd({
      usage: {},
      content: [
        { type: "tool-approval-request", isAutomatic: false },
        { type: "tool-approval-request", isAutomatic: true },
        { type: "text" },
      ],
    });

    expect(collector.snapshot().approvalsRequested).toBe(1);
  });

  it("a call cut with its run records status interrupted", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    const event = executionEnd("fetch_data", { type: "tool-error" });
    hooksOf(collector).onToolExecutionEnd({
      ...event,
      toolOutput: { ...event.toolOutput, error: new Error(UNFINISHED_TOOL) },
    });

    expect(collector.snapshot().calls[0]).toMatchObject({
      status: "interrupted",
    });
  });

  it("snapshot returns a copy: later events do not mutate earlier snapshots", () => {
    const collector = createRunStatsCollector(toolKinds, "test/model");
    const before = collector.snapshot();
    hooksOf(collector).onToolExecutionEnd(executionEnd("fetch_data"));

    expect(before.calls).toHaveLength(0);
    expect(collector.snapshot().calls).toHaveLength(1);
  });
});

describe("addChildRunStats — folding a sub-agent into its parent", () => {
  it("sums steps, tool calls and tokens; leaves approvals and calls alone", () => {
    const target = {
      ...emptyRunStats(),
      steps: 1,
      approvalsRequested: 1,
      calls: [{ kind: "sub_agent" as const, name: "subagent_x" }],
    };

    addChildRunStats(target, {
      ...emptyRunStats(),
      steps: 3,
      toolCalls: 2,
      inputTokens: 10,
      cachedInputTokens: 4,
      outputTokens: 5,
      costUsd: 0.5,
      unreported: [{ model: "test/child", tokens: null }],
      approvalsRequested: 9,
      calls: [{ kind: "tool", name: "inner" }],
    });

    expect(target).toMatchObject({
      steps: 4,
      toolCalls: 2,
      inputTokens: 10,
      cachedInputTokens: 4,
      outputTokens: 5,
      costUsd: 0.5,
      unreported: [{ model: "test/child", tokens: null }],
      approvalsRequested: 1,
    });
    expect(target.calls).toHaveLength(1);
  });

  it("carries the child's MCP failures and warnings up", () => {
    const target = emptyRunStats();
    const warning = { code: "memory_missing_subject", message: "no subject" };

    addChildRunStats(target, {
      ...emptyRunStats(),
      mcpFailures: ["Jira"],
      warnings: [warning],
    });

    expect(target.mcpFailures).toEqual(["Jira"]);
    expect(target.warnings).toEqual([warning]);
  });

  it("tokens stay null when the child reported none", () => {
    const target = emptyRunStats();
    addChildRunStats(target, emptyRunStats());

    expect(target.inputTokens).toBeNull();
    expect(target.cachedInputTokens).toBeNull();
    expect(target.outputTokens).toBeNull();
  });
});

const agentRow = (overrides: Partial<AgentRow> = {}) =>
  ({
    id: "agent-1",
    model: "openrouter/model",
    recordTraffic: false,
    ...overrides,
  }) as AgentRow;

describe("createRunRecorder — the single writer of the run record", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(recordAgentRun).mockResolvedValue("run-1");
    vi.mocked(resolveAgentVersion).mockResolvedValue("version-1");
    vi.mocked(getSettings).mockResolvedValue({
      trackDashboardRuns: true,
      trackV1Runs: true,
      trackMcpRuns: false,
      trackScheduleRuns: true,
      trackChatRuns: true,
      agentRunTtlDays: 90,
      transcriptTtlDays: 14,
      judgeModel: "typesafe/jev-1.16",
      builderModel: null,
      admitNewUsers: false,
      monthlyLimitUsd: null,
    });
  });

  it("resolves the agent version of a tracked source and records it with the run", async () => {
    const recorder = createRunRecorder({ agent: agentRow(), source: "v1" });
    await recorder.record({});

    expect(resolveAgentVersion).toHaveBeenCalledWith("agent-1", agentRow());
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersionId: "version-1" }),
    );
  });

  it("resolves the version when the recorder is created, not when it records", async () => {
    createRunRecorder({ agent: agentRow(), source: "v1" });

    await vi.waitFor(() =>
      expect(resolveAgentVersion).toHaveBeenCalledWith("agent-1", agentRow()),
    );
    expect(recordAgentRun).not.toHaveBeenCalled();
  });

  it("a slow version resolution does not inflate the recorded duration", async () => {
    vi.useFakeTimers();
    try {
      let release: (id: string) => void = () => {};
      vi.mocked(resolveAgentVersion).mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const recorder = createRunRecorder({ agent: agentRow(), source: "v1" });
      const pending = recorder.record({});
      vi.advanceTimersByTime(10_000);
      release("version-1");
      await pending;

      expect(recordAgentRun).toHaveBeenCalledWith(
        expect.objectContaining({ agentVersionId: "version-1", durationMs: 0 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("never resolves a version for an untracked source", async () => {
    const recorder = createRunRecorder({ agent: agentRow(), source: "mcp" });
    await recorder.record({});

    expect(resolveAgentVersion).not.toHaveBeenCalled();
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersionId: null }),
    );
  });

  it("a settings failure still records the run, without a version", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(getSettings).mockRejectedValue(new Error("db down"));
    const recorder = createRunRecorder({ agent: agentRow(), source: "v1" });

    expect(await recorder.record({})).toBe("run-1");
    expect(resolveAgentVersion).not.toHaveBeenCalled();
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersionId: null }),
    );
    consoleError.mockRestore();
  });

  it("a failed version resolution still records the run, without a version", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(resolveAgentVersion).mockRejectedValue(new Error("db down"));
    const recorder = createRunRecorder({ agent: agentRow(), source: "v1" });

    const runId = await recorder.record({});

    expect(runId).toBe("run-1");
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({ agentVersionId: null }),
    );
    consoleError.mockRestore();
  });

  it("records the run with agent identity, source and normalized ok status", async () => {
    const recorder = createRunRecorder({
      agent: agentRow(),
      source: "v1",
      threadId: "t-1",
      subjectId: "user-42",
    });
    const runId = await recorder.record({ stats: emptyRunStats() });

    expect(runId).toBe("run-1");
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        source: "v1",
        threadId: "t-1",
        subjectId: "user-42",
        model: "openrouter/model",
        status: "ok",
        error: null,
        durationMs: expect.any(Number),
      }),
    );
  });

  it("commits the run's memory writes once the run row exists, failed runs and untracked ones included", async () => {
    const writes = [
      { storeId: "store-a", ops: [] },
    ] as unknown as MemoryDraft[];
    await createRunRecorder({ agent: agentRow(), source: "v1" }).record({
      stats: { ...emptyRunStats(), memoryWrites: writes },
      error: new Error("boom"),
    });
    vi.mocked(recordAgentRun).mockResolvedValueOnce(null);
    await createRunRecorder({ agent: agentRow(), source: "mcp" }).record({
      stats: { ...emptyRunStats(), memoryWrites: writes },
    });
    await createRunRecorder({ agent: agentRow(), source: "v1" }).record({
      stats: emptyRunStats(),
    });

    expect(commitMemoryWrites).toHaveBeenCalledTimes(2);
    expect(commitMemoryWrites).toHaveBeenNthCalledWith(1, writes, "run-1");
    expect(commitMemoryWrites).toHaveBeenNthCalledWith(2, writes, null);
    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.not.objectContaining({ memoryWrites: expect.anything() }),
    );
  });

  it("a draft run saves nothing to memory and always keeps its transcript", async () => {
    vi.mocked(saveRunTranscript).mockResolvedValue(true);
    const recorder = createRunRecorder({ agent: agentRow(), source: "draft" });
    await recorder.record({
      stats: {
        ...emptyRunStats(),
        memoryWrites: [{ storeId: "store-a" }] as unknown as MemoryDraft[],
      },
    });
    await recorder.attachTranscript([], []);

    expect(commitMemoryWrites).not.toHaveBeenCalled();
    expect(saveRunTranscript).toHaveBeenCalledWith("run-1", [], [], []);
  });

  it("reports the memories it saved, so they can be compacted", async () => {
    const saved = [{ storeId: "store-a", partitionKey: "agent-1" }];
    vi.mocked(commitMemoryWrites).mockResolvedValueOnce(saved);
    const onMemoryCommitted = vi.fn();

    await createRunRecorder({
      agent: agentRow(),
      source: "v1",
      onMemoryCommitted,
    }).record({
      stats: {
        ...emptyRunStats(),
        memoryWrites: [{ storeId: "store-a" }] as unknown as MemoryDraft[],
      },
    });

    expect(onMemoryCommitted).toHaveBeenCalledWith(saved);
  });

  it("normalizes errors: Error message, or String(error) for the rest", async () => {
    const recorder = createRunRecorder({ agent: agentRow(), source: "mcp" });
    await recorder.record({ error: new Error("boom") });
    await recorder.record({ error: "weird throw" });

    expect(recordAgentRun).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ status: "error", error: "boom" }),
    );
    expect(recordAgentRun).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ status: "error", error: "weird throw" }),
    );
  });

  it("records a run its signal cut as interrupted, with the reason it was cut for, and does not have it judged", async () => {
    vi.mocked(saveRunTranscript).mockResolvedValue(true);
    const stop = new AbortController();
    const onTranscriptSaved = vi.fn();
    const recorder = createRunRecorder({
      agent: agentRow(),
      source: "chat",
      signal: stop.signal,
      onTranscriptSaved,
    });
    stop.abort(new Error("Stopped from the chat."));
    await recorder.record({ error: new Error("AbortError") });
    await recorder.attachTranscript([], []);

    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "interrupted",
        error: "Stopped from the chat.",
      }),
    );
    expect(saveRunTranscript).toHaveBeenCalledTimes(1);
    expect(onTranscriptSaved).not.toHaveBeenCalled();
  });

  it("a run that finished stays ok even if its client left right after", async () => {
    const recorder = createRunRecorder({
      agent: agentRow(),
      source: "v1",
      signal: AbortSignal.abort(new Error("The client closed the connection.")),
    });
    await recorder.record({});

    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok", error: null }),
    );
  });

  it("the Playground always stores a transcript, even with record_traffic off", async () => {
    const recorder = createRunRecorder({
      agent: agentRow({ recordTraffic: false }),
      source: "dashboard",
    });
    await recorder.record({});
    await recorder.attachTranscript(["in"], ["out"]);

    expect(saveRunTranscript).toHaveBeenCalledWith(
      "run-1",
      ["in"],
      ["out"],
      [],
    );
  });

  it("scheduled runs always store a transcript too: they are the instance's own automation", async () => {
    const recorder = createRunRecorder({
      agent: agentRow({ recordTraffic: false }),
      source: "schedule",
    });
    await recorder.record({});
    await recorder.attachTranscript(["in"], ["out"]);

    expect(saveRunTranscript).toHaveBeenCalledWith(
      "run-1",
      ["in"],
      ["out"],
      [],
    );
  });

  it("stores what the sub-agents did with the transcript, never with the run row", async () => {
    const subAgents = [
      {
        toolCallId: "call-1",
        output: [{ role: "assistant", content: "done" }],
        subAgents: [],
      },
    ];
    const recorder = createRunRecorder({
      agent: agentRow(),
      source: "dashboard",
    });
    await recorder.record({ stats: { ...emptyRunStats(), subAgents } });
    await recorder.attachTranscript(["in"], ["out"]);

    expect(recordAgentRun).toHaveBeenCalledWith(
      expect.not.objectContaining({ subAgents: expect.anything() }),
    );
    expect(saveRunTranscript).toHaveBeenCalledWith(
      "run-1",
      ["in"],
      ["out"],
      subAgents,
    );
  });

  it("records the schedule a run came from, and null for every other run", async () => {
    await createRunRecorder({
      agent: agentRow(),
      source: "schedule",
      scheduleId: "schedule-1",
    }).record({});
    await createRunRecorder({ agent: agentRow(), source: "v1" }).record({});

    expect(recordAgentRun).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ source: "schedule", scheduleId: "schedule-1" }),
    );
    expect(recordAgentRun).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "v1",
        scheduleId: null,
        subjectId: null,
      }),
    );
  });

  it("records who started the run: a user, an API key, or nobody", async () => {
    await createRunRecorder({
      agent: agentRow(),
      source: "v1",
      userId: "user-1",
      apiKeyId: "key-1",
    }).record({});
    await createRunRecorder({ agent: agentRow(), source: "schedule" }).record(
      {},
    );

    expect(recordAgentRun).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ userId: "user-1", apiKeyId: "key-1" }),
    );
    expect(recordAgentRun).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ userId: null, apiKeyId: null }),
    );
  });

  it("external traffic is only stored when the agent opted in", async () => {
    const optedOut = createRunRecorder({
      agent: agentRow({ recordTraffic: false }),
      source: "v1",
    });
    await optedOut.record({});
    await optedOut.attachTranscript(["in"], ["out"]);
    expect(saveRunTranscript).not.toHaveBeenCalled();

    const optedIn = createRunRecorder({
      agent: agentRow({ recordTraffic: true }),
      source: "mcp",
    });
    await optedIn.record({});
    await optedIn.attachTranscript(["in"], ["out"]);
    expect(saveRunTranscript).toHaveBeenCalledTimes(1);
  });

  it("no run row means no transcript, no matter the gates", async () => {
    vi.mocked(recordAgentRun).mockResolvedValue(null);
    const recorder = createRunRecorder({
      agent: agentRow({ recordTraffic: true }),
      source: "dashboard",
    });
    await recorder.record({});
    await recorder.attachTranscript(["in"], ["out"]);

    expect(saveRunTranscript).not.toHaveBeenCalled();
    expect(recorder.runId()).toBeNull();
  });

  describe("onTranscriptSaved", () => {
    beforeEach(() => {
      vi.mocked(saveRunTranscript).mockResolvedValue(true);
    });

    it("fires once with the run id after the transcript is stored", async () => {
      const onTranscriptSaved = vi.fn();
      const recorder = createRunRecorder({
        agent: agentRow(),
        source: "dashboard",
        onTranscriptSaved,
      });
      await recorder.record({});
      await recorder.attachTranscript(["in"], ["out"]);

      expect(onTranscriptSaved).toHaveBeenCalledTimes(1);
      expect(onTranscriptSaved).toHaveBeenCalledWith("run-1");
    });

    it("links the run's attachments only once its transcript is stored", async () => {
      const recorder = createRunRecorder({
        agent: agentRow(),
        source: "dashboard",
      });
      await recorder.record({});
      vi.mocked(saveRunTranscript).mockResolvedValueOnce(false);
      await recorder.attachTranscript(["in"], ["out"], [{ sha256: "a" }]);
      expect(saveRunAttachments).not.toHaveBeenCalled();

      await recorder.attachTranscript(["in"], ["out"], [{ sha256: "a" }]);
      expect(saveRunAttachments).toHaveBeenCalledWith("run-1", [
        { sha256: "a" },
      ]);
    });

    it("does not fire when tracking produced no run row", async () => {
      vi.mocked(recordAgentRun).mockResolvedValue(null);
      const onTranscriptSaved = vi.fn();
      const recorder = createRunRecorder({
        agent: agentRow(),
        source: "dashboard",
        onTranscriptSaved,
      });
      await recorder.record({});
      await recorder.attachTranscript(["in"], ["out"]);

      expect(onTranscriptSaved).not.toHaveBeenCalled();
    });

    it("does not fire when record_traffic keeps external traffic out", async () => {
      const onTranscriptSaved = vi.fn();
      for (const source of ["v1", "mcp"] as const) {
        const recorder = createRunRecorder({
          agent: agentRow({ recordTraffic: false }),
          source,
          onTranscriptSaved,
        });
        await recorder.record({});
        await recorder.attachTranscript(["in"], ["out"]);
      }

      expect(saveRunTranscript).not.toHaveBeenCalled();
      expect(onTranscriptSaved).not.toHaveBeenCalled();
    });

    it("does not fire when the transcript write failed", async () => {
      vi.mocked(saveRunTranscript).mockResolvedValue(false);
      const onTranscriptSaved = vi.fn();
      const recorder = createRunRecorder({
        agent: agentRow({ recordTraffic: true }),
        source: "v1",
        onTranscriptSaved,
      });
      await recorder.record({});
      await recorder.attachTranscript(["in"], ["out"]);

      expect(saveRunTranscript).toHaveBeenCalledTimes(1);
      expect(onTranscriptSaved).not.toHaveBeenCalled();
    });

    it("a throwing callback does not break attachTranscript", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const recorder = createRunRecorder({
        agent: agentRow(),
        source: "dashboard",
        onTranscriptSaved: () => {
          throw new Error("scheduler down");
        },
      });
      await recorder.record({});

      await expect(
        recorder.attachTranscript(["in"], ["out"]),
      ).resolves.toBeUndefined();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });

  it("a transcript attached before any record is a no-op", async () => {
    const recorder = createRunRecorder({
      agent: agentRow(),
      source: "dashboard",
    });
    await recorder.attachTranscript(["in"], ["out"]);

    expect(saveRunTranscript).not.toHaveBeenCalled();
  });
});
