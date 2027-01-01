import {
  type AgentRunCallStatus,
  type AgentRunSource,
  getSettings,
  isTrackingEnabled,
  type MemorySeen,
  type RunAttachmentRef,
  type RunWarning,
  recordAgentRun,
  type SubAgentRun,
  saveRunAttachments,
  saveRunTranscript,
} from "@agentlathe/db";
import {
  getToolOrDynamicToolName,
  isDynamicToolUIPart,
  isToolUIPart,
  type ModelMessage,
  type ToolLoopAgentSettings,
  type ToolResultPart,
  type ToolSet,
  type UIMessage,
} from "ai";
import type { AgentRow } from "./loaders";
import {
  commitMemoryWrites,
  type MemoryDraft,
  type MemoryPartitionRef,
} from "./memory";
import type { ToolKind } from "./tools";
import { isUnfinishedTool, UNFINISHED_TOOL } from "./unfinished-tools";
import { resolveAgentVersion } from "./versions";

export type AgentRunCallRecord = {
  kind: ToolKind;
  name: string;
  durationMs?: number | null;
  status?: AgentRunCallStatus;
};

export type UnreportedStep = {
  model: string;
  tokens: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
  } | null;
};

export type AgentRunStats = {
  steps: number;
  toolCalls: number;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  unreported: UnreportedStep[];
  approvalsRequested: number;
  approvalsGranted: number;
  calls: AgentRunCallRecord[];
  mcpFailures: string[];
  warnings: RunWarning[];
  memorySeen: MemorySeen[];
  memoryWrites: MemoryDraft[];
  subAgents: SubAgentRun[];
};

export function emptyRunStats(): AgentRunStats {
  return {
    steps: 0,
    toolCalls: 0,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
    costUsd: null,
    unreported: [],
    approvalsRequested: 0,
    approvalsGranted: 0,
    calls: [],
    mcpFailures: [],
    warnings: [],
    memorySeen: [],
    memoryWrites: [],
    subAgents: [],
  };
}

// Folds a sub-agent's consumption into its parent. Calls and approvals stay the
// parent's own: the sub_agent call row already represents the delegation.
export function addChildRunStats(
  target: AgentRunStats,
  child: AgentRunStats,
): void {
  target.steps += child.steps;
  target.toolCalls += child.toolCalls;
  if (child.inputTokens !== null)
    target.inputTokens = (target.inputTokens ?? 0) + child.inputTokens;
  if (child.cachedInputTokens !== null)
    target.cachedInputTokens =
      (target.cachedInputTokens ?? 0) + child.cachedInputTokens;
  if (child.outputTokens !== null)
    target.outputTokens = (target.outputTokens ?? 0) + child.outputTokens;
  if (child.costUsd !== null)
    target.costUsd = (target.costUsd ?? 0) + child.costUsd;
  target.unreported.push(...child.unreported);
  target.mcpFailures.push(...child.mcpFailures);
  for (const warning of child.warnings)
    if (!target.warnings.some((known) => known.message === warning.message))
      target.warnings.push(warning);
  for (const seen of child.memorySeen)
    if (
      !target.memorySeen.some(
        (known) =>
          known.storeId === seen.storeId &&
          known.partitionKey === seen.partitionKey,
      )
    )
      target.memorySeen.push(seen);
}

export function describeCall(
  toolName: string,
  input: unknown,
  toolKinds: Map<string, ToolKind>,
): { kind: ToolKind; name: string } {
  const kind = toolKinds.get(toolName) ?? "tool";
  if (kind !== "skill" || toolName !== "load_skill")
    return { kind, name: toolName };
  const skillName = (input as { name?: unknown } | undefined)?.name;
  return {
    kind: "skill",
    name: typeof skillName === "string" ? skillName : toolName,
  };
}

type ToolExecutionStartEvent = {
  toolCall: { toolCallId: string; toolName: string; input: unknown };
};

type ToolExecutionEndEvent = ToolExecutionStartEvent & {
  toolOutput: { type: string; output?: unknown; error?: unknown };
  toolExecutionMs: number;
};

type StepEndEvent = {
  usage: {
    inputTokens?: number;
    inputTokenDetails?: { cacheReadTokens?: number };
    outputTokens?: number;
    raw?: unknown;
  };
  content: Array<{
    type: string;
    toolName?: string;
    toolCallId?: string;
    isAutomatic?: boolean;
    approved?: boolean;
    output?: { type?: string };
    toolCall?: { toolCallId: string; toolName: string; input?: unknown };
  }>;
  response?: { messages: ModelMessage[] };
};

type OpenCall = {
  toolName: string;
  input: unknown;
  output?: ToolResultPart["output"];
};

function modelOutput({
  type,
  output,
  error,
}: ToolExecutionEndEvent["toolOutput"]): ToolResultPart["output"] {
  if (type === "tool-error")
    return { type: "error-text", value: String(error) };
  if (typeof output === "string") return { type: "text", value: output };
  return {
    type: "json",
    value: (output ?? null) as Extract<
      ToolResultPart["output"],
      { type: "json" }
    >["value"],
  };
}

function resultsOf(calls: [string, OpenCall][]): ModelMessage[] {
  if (calls.length === 0) return [];
  return [
    {
      role: "tool",
      content: calls.map(([toolCallId, { toolName, output }]) => ({
        type: "tool-result",
        toolCallId,
        toolName,
        output: output ?? { type: "error-text", value: UNFINISHED_TOOL },
      })),
    },
  ];
}

type ReportedUsage = {
  cost?: unknown;
  is_byok?: unknown;
  cost_details?: { upstream_inference_cost?: unknown } | null;
};

function reportedCostUsd(raw: unknown): number | null {
  const usage = (raw ?? {}) as ReportedUsage;
  const upstream = usage.cost_details?.upstream_inference_cost;
  const paid = [
    usage.cost,
    usage.is_byok === true && typeof upstream === "number" ? upstream : 0,
  ];
  return paid.every(
    (usd) => typeof usd === "number" && Number.isFinite(usd) && usd >= 0,
  )
    ? (paid as number[]).reduce((sum, usd) => sum + usd, 0)
    : null;
}

function measuredTokens({
  inputTokens,
  inputTokenDetails,
  outputTokens,
}: StepEndEvent["usage"]): UnreportedStep["tokens"] {
  // No call has an empty prompt: a zero is usage the provider did not send.
  if (!inputTokens || outputTokens === undefined) return null;
  return {
    inputTokens,
    cachedInputTokens: Math.min(
      inputTokenDetails?.cacheReadTokens ?? 0,
      inputTokens,
    ),
    outputTokens,
  };
}

export function createRunStatsCollector(
  toolKinds: Map<string, ToolKind>,
  model: string,
) {
  const stats = emptyRunStats();
  const deniedCallIds = new Set<string>();
  const stepMessages: ModelMessage[][] = [];
  const requestedCallIds = new Set<string>();
  const openCalls = new Map<string, OpenCall>();

  const recordDenied = (callId: string, toolName: string, input: unknown) => {
    if (deniedCallIds.has(callId)) return;
    deniedCallIds.add(callId);
    stats.calls.push({
      ...describeCall(toolName, input, toolKinds),
      status: "denied",
    });
  };

  const onToolExecutionStart = ({ toolCall }: ToolExecutionStartEvent) => {
    openCalls.set(toolCall.toolCallId, {
      toolName: toolCall.toolName,
      input: toolCall.input,
    });
  };

  const onToolExecutionEnd = (event: ToolExecutionEndEvent) => {
    const open = openCalls.get(event.toolCall.toolCallId);
    if (open) open.output = modelOutput(event.toolOutput);
    stats.toolCalls += 1;
    stats.calls.push({
      ...describeCall(event.toolCall.toolName, event.toolCall.input, toolKinds),
      durationMs: event.toolExecutionMs,
      status:
        event.toolOutput.type !== "tool-error"
          ? "ok"
          : isUnfinishedTool(event.toolOutput.error)
            ? "interrupted"
            : "error",
    });
  };

  const onStepEnd = (step: StepEndEvent) => {
    stats.steps += 1;
    for (const part of step.content)
      if (part.type === "tool-call" && part.toolCallId)
        requestedCallIds.add(part.toolCallId);
    const inStep = new Set(step.content.map((part) => part.toolCallId));
    // A call approved in an earlier round runs before the step and is not part of it.
    const approvedEarlier = [...openCalls].filter(([id]) => !inStep.has(id));
    stepMessages.push([
      ...resultsOf(approvedEarlier),
      ...(step.response?.messages ?? []),
    ]);
    openCalls.clear();
    if (step.usage.inputTokens !== undefined)
      stats.inputTokens = (stats.inputTokens ?? 0) + step.usage.inputTokens;
    const cached = step.usage.inputTokenDetails?.cacheReadTokens;
    if (cached !== undefined)
      stats.cachedInputTokens =
        (stats.cachedInputTokens ?? 0) +
        Math.min(cached, step.usage.inputTokens ?? 0);
    if (step.usage.outputTokens !== undefined)
      stats.outputTokens = (stats.outputTokens ?? 0) + step.usage.outputTokens;
    const cost = reportedCostUsd(step.usage.raw);
    if (cost !== null) stats.costUsd = (stats.costUsd ?? 0) + cost;
    else stats.unreported.push({ model, tokens: measuredTokens(step.usage) });
    for (const part of step.content) {
      if (part.type === "tool-approval-request" && !part.isAutomatic)
        stats.approvalsRequested += 1;
      // A denial never executes, so onToolExecutionEnd cannot see it. Below are the two
      // shapes the SDK emits (pinned in the .sdk tests).
      if (
        part.type === "tool-approval-response" &&
        part.approved === false &&
        part.toolCall
      )
        recordDenied(
          part.toolCall.toolCallId,
          part.toolCall.toolName,
          part.toolCall.input,
        );
      if (
        part.type === "tool-result" &&
        part.output?.type === "execution-denied" &&
        part.toolName
      )
        recordDenied(
          part.toolCallId ?? part.toolName,
          part.toolName,
          undefined,
        );
    }
  };

  return {
    callbacks: {
      onToolExecutionStart,
      onToolExecutionEnd,
      onStepEnd,
    } as Pick<
      ToolLoopAgentSettings<never, ToolSet>,
      "onToolExecutionStart" | "onToolExecutionEnd" | "onStepEnd"
    >,
    snapshot: (): AgentRunStats => {
      const running = [...openCalls.values()].filter((call) => !call.output);
      return {
        ...stats,
        toolCalls: stats.toolCalls + running.length,
        calls: [
          ...stats.calls,
          ...running.map(({ toolName, input }) => ({
            ...describeCall(toolName, input, toolKinds),
            status: "interrupted" as const,
          })),
        ],
        unreported: [...stats.unreported],
        mcpFailures: [...stats.mcpFailures],
        warnings: [...stats.warnings],
        memorySeen: [...stats.memorySeen],
        memoryWrites: [...stats.memoryWrites],
      };
    },
    output: (fromStep = 0): ModelMessage[] => {
      const open = [...openCalls];
      const requested = open.filter(([id]) => !requestedCallIds.has(id));
      return [
        ...stepMessages.slice(fromStep).flat(),
        ...(requested.length > 0
          ? [
              {
                role: "assistant" as const,
                content: requested.map(([toolCallId, { toolName, input }]) => ({
                  type: "tool-call" as const,
                  toolCallId,
                  toolName,
                  input,
                })),
              },
            ]
          : []),
        ...resultsOf(open),
      ];
    },
  };
}

// A Playground denial arrives in the NEXT turn's input and emits no step part.
export function deniedApprovalCalls(
  messages: UIMessage[],
  toolKinds: Map<string, ToolKind>,
): AgentRunCallRecord[] {
  const seen = new Set<string>();
  const denied: AgentRunCallRecord[] = [];
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (!isToolUIPart(part) && !isDynamicToolUIPart(part)) continue;
      if (part.state !== "approval-responded") continue;
      if (part.approval?.approved !== false) continue;
      if (seen.has(part.toolCallId)) continue;
      seen.add(part.toolCallId);
      denied.push({
        ...describeCall(getToolOrDynamicToolName(part), part.input, toolKinds),
        status: "denied",
      });
    }
  }
  return denied;
}

export type RunRecorder = {
  record: (outcome: {
    stats?: AgentRunStats;
    durationMs?: number;
    error?: unknown;
  }) => Promise<string | null>;
  attachTranscript: (
    input: unknown,
    output: unknown,
    attachments?: RunAttachmentRef[],
  ) => Promise<void>;
  runId: () => string | null;
};

export type RunRecorderOptions = {
  agent: AgentRow;
  source: AgentRunSource;
  threadId?: string | null;
  subjectId?: string | null;
  scheduleId?: string | null;
  userId?: string | null;
  apiKeyId?: string | null;
  replayOfRunId?: string | null;
  signal?: AbortSignal;
  onTranscriptSaved?: (runId: string) => void;
  onMemoryCommitted?: (partitions: MemoryPartitionRef[]) => void;
};

export function createRunRecorder(run: RunRecorderOptions): RunRecorder {
  const {
    agent,
    source,
    threadId = null,
    subjectId = null,
    scheduleId = null,
    userId = null,
    apiKeyId = null,
    replayOfRunId = null,
    signal,
    onTranscriptSaved,
    onMemoryCommitted,
  } = run;
  const startedAt = Date.now();
  let recorded: string | null = null;
  let subAgentRuns: SubAgentRun[] = [];
  let interrupted = false;
  const version = getSettings()
    .then((appSettings) =>
      isTrackingEnabled(source, appSettings)
        ? resolveAgentVersion(agent.id, agent)
        : null,
    )
    .catch((err) => {
      console.error("resolveAgentVersion failed", err);
      return null;
    });

  return {
    record: async ({ stats, durationMs, error }) => {
      const elapsedMs = durationMs ?? Date.now() - startedAt;
      interrupted = Boolean(error) && signal?.aborted === true;
      const cause = interrupted ? signal?.reason : error;
      const {
        memoryWrites = [],
        subAgents = [],
        unreported: _,
        ...runStats
      } = stats ?? {};
      subAgentRuns = subAgents;
      recorded = await recordAgentRun({
        agentId: agent.id,
        agentVersionId: await version,
        source,
        threadId,
        subjectId,
        scheduleId,
        userId,
        apiKeyId,
        replayOfRunId,
        model: agent.model,
        durationMs: elapsedMs,
        ...runStats,
        status: interrupted ? "interrupted" : error ? "error" : "ok",
        error: cause
          ? cause instanceof Error
            ? cause.message
            : String(cause)
          : null,
      });
      if (memoryWrites.length > 0 && source !== "draft") {
        const committed = await commitMemoryWrites(memoryWrites, recorded);
        if (committed.length > 0)
          try {
            onMemoryCommitted?.(committed);
          } catch (err) {
            console.error("onMemoryCommitted failed", err);
          }
      }
      return recorded;
    },
    attachTranscript: async (input, output, attachments = []) => {
      if (!recorded) return;
      const ownTraffic =
        source === "dashboard" ||
        source === "draft" ||
        source === "schedule" ||
        source === "chat";
      if (!ownTraffic && !agent.recordTraffic) return;
      const runId = recorded;
      if (!(await saveRunTranscript(runId, input, output, subAgentRuns)))
        return;
      await saveRunAttachments(runId, attachments);
      if (interrupted) return;
      try {
        onTranscriptSaved?.(runId);
      } catch (err) {
        console.error("onTranscriptSaved failed", err);
      }
    },
    runId: () => recorded,
  };
}
