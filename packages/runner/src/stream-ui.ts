import {
  consumeStream,
  createAgentUIStream,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type InferUIMessageChunk,
  type UIMessage,
} from "ai";
import { buildDashboardToolApproval } from "./approval";
import type { RunContext } from "./context";
import { runTimeout } from "./helpers";
import type { AgentRow } from "./loaders";
import { type AgentRunStats, deniedApprovalCalls } from "./recording";
import type { Replay } from "./replay";
import { buildAgentRuntime } from "./runtime";
import {
  closeUnfinishedOutput,
  closeUnfinishedTools,
  isUnfinishedTool,
  UNFINISHED_TOOL,
} from "./unfinished-tools";

export type ToolActivity = { kind: string; name?: string };

export type ToolActivityState =
  | "running"
  | "done"
  | "error"
  | "denied"
  | "interrupted";

export type AgentUIMessage = UIMessage<
  unknown,
  {
    run: { runId: string };
    activity: ToolActivity & { state: ToolActivityState };
  }
>;

type AgentUIMessageChunk = InferUIMessageChunk<AgentUIMessage>;

const TOOL_FAILED = "The tool did not work.";
const INTERRUPTED = "The run was interrupted before it finished.";

function hideWorkingMaterial(
  gated: Set<string>,
  describe: (toolName: string, input: unknown) => ToolActivity,
  showReasoning: boolean,
): TransformStream<AgentUIMessageChunk, AgentUIMessageChunk> {
  const calls = new Map<
    string,
    { toolName: string; gated: boolean; activity?: ToolActivity }
  >();
  const callOf = (toolCallId: string, toolName?: string) => {
    let call = calls.get(toolCallId);
    if (!call && toolName) {
      call = { toolName, gated: gated.has(toolName) };
      calls.set(toolCallId, call);
    }
    return call;
  };
  const activity = (
    id: string,
    value: ToolActivity,
    state: ToolActivityState,
  ): AgentUIMessageChunk => ({
    type: "data-activity",
    id,
    data: { ...value, state },
  });
  return new TransformStream({
    transform(chunk, controller) {
      switch (chunk.type) {
        case "tool-input-start":
        case "tool-input-available":
        case "tool-input-error": {
          const call = callOf(chunk.toolCallId, chunk.toolName);
          if (call?.gated) {
            controller.enqueue({
              ...chunk,
              title: describe(chunk.toolName, undefined).name ?? chunk.title,
            });
            return;
          }
          if (chunk.type === "tool-input-start" || !call) return;
          call.activity = describe(chunk.toolName, chunk.input);
          controller.enqueue(
            activity(
              chunk.toolCallId,
              call.activity,
              chunk.type === "tool-input-error" ? "error" : "running",
            ),
          );
          return;
        }
        case "tool-input-delta":
          if (calls.get(chunk.toolCallId)?.gated) controller.enqueue(chunk);
          return;
        case "tool-output-available":
        case "tool-output-error": {
          const call = calls.get(chunk.toolCallId);
          const unfinished =
            chunk.type === "tool-output-error" &&
            isUnfinishedTool(chunk.errorText);
          if (call && !call.gated) {
            if (chunk.type === "tool-output-available" && chunk.preliminary)
              return;
            controller.enqueue(
              activity(
                chunk.toolCallId,
                call.activity ?? describe(call.toolName, undefined),
                unfinished
                  ? "interrupted"
                  : chunk.type === "tool-output-error"
                    ? "error"
                    : "done",
              ),
            );
            return;
          }
          if (chunk.type === "tool-output-error")
            controller.enqueue({
              ...chunk,
              errorText: unfinished ? UNFINISHED_TOOL : TOOL_FAILED,
            });
          else if (!chunk.preliminary)
            controller.enqueue({ ...chunk, output: null });
          return;
        }
        case "reasoning-start":
        case "reasoning-delta":
        case "reasoning-end":
        case "reasoning-file":
          if (showReasoning) controller.enqueue(chunk);
          return;
        default:
          controller.enqueue(chunk);
      }
    },
  });
}

export async function streamAgentForUI(
  agent: AgentRow,
  messages: UIMessage[],
  options: {
    onTranscript?: (
      input: UIMessage[],
      output: UIMessage[],
    ) => PromiseLike<void> | void;
    abortSignal?: AbortSignal;
    onRunEnd?: (run: {
      stats: AgentRunStats;
      durationMs: number;
      error?: unknown;
    }) => Promise<string | null>;
    run?: RunContext;
    keepRunningAfterDisconnect?: boolean;
    prepareMessages?: (messages: UIMessage[]) => Promise<UIMessage[]>;
    toolActivity?: (toolName: string, input: unknown) => ToolActivity;
    showReasoning?: boolean;
    replay?: Replay;
  } = {},
): Promise<Response> {
  const {
    onTranscript,
    abortSignal,
    onRunEnd,
    run,
    keepRunningAfterDisconnect = false,
    prepareMessages,
    toolActivity,
    showReasoning = false,
    replay,
  } = options;
  const {
    agent: runtime,
    cleanup,
    stats,
    toolKinds,
    approvalToolNames,
  } = await buildAgentRuntime(agent, {
    buildApproval: buildDashboardToolApproval,
    run,
    replay,
  });

  try {
    const inputDenials = deniedApprovalCalls(messages, toolKinds);
    const startedAt = Date.now();
    let streamError: unknown;
    const toolErrors = new Set<unknown>();
    const timeout = AbortSignal.timeout(runTimeout().totalMs);
    // The run row exists only after the turn ends, mid-stream: it cannot travel in a header.
    let resolveRunId: (id: string | null) => void = () => {};
    const runId = new Promise<string | null>((resolve) => {
      resolveRunId = resolve;
    });
    abortSignal?.addEventListener("abort", () => resolveRunId(null), {
      once: true,
    });

    const closed = closeUnfinishedTools(messages);
    const agentStream = await createAgentUIStream({
      agent: runtime,
      uiMessages: prepareMessages ? await prepareMessages(closed) : closed,
      abortSignal: abortSignal
        ? AbortSignal.any([abortSignal, timeout])
        : timeout,
      // Without this the transcript stops sharing ids with the chat and an annotation
      // can no longer anchor to the stored turn.
      generateMessageId: () => crypto.randomUUID(),
      onEnd: async (event) => {
        try {
          await cleanup();
          const turnStats = stats();
          const recorded = await onRunEnd?.({
            stats: {
              ...turnStats,
              calls: [...turnStats.calls, ...inputDenials],
            },
            durationMs: Date.now() - startedAt,
            error:
              streamError ??
              (timeout.aborted ? timeout.reason : undefined) ??
              (event.isAborted ? abortSignal?.reason : undefined),
          });
          resolveRunId(typeof recorded === "string" ? recorded : null);
          // An approval continuation extends the last request message in place: it is this run's output.
          const kept = event.isContinuation
            ? messages.length - 1
            : messages.length;
          await onTranscript?.(
            messages.slice(0, kept),
            closeUnfinishedOutput(event.messages.slice(kept)),
          );
        } finally {
          resolveRunId(null);
        }
      },
      experimental_transform: () =>
        new TransformStream({
          transform(part, controller) {
            if (part.type === "tool-error") toolErrors.add(part.error);
            else if (part.type === "tool-call" && part.invalid)
              toolErrors.add(part.error);
            controller.enqueue(part);
          },
        }),
      // Runs before onEnd, so a failed turn is never recorded as healthy. The SDK calls
      // this twice — real error, then masked text — so ??= keeps the one worth reviewing.
      // Tool errors pass through here too; the loop recovers from them, so they keep
      // their text and fail nothing.
      onError: (error) => {
        if (toolErrors.has(error))
          return error instanceof Error ? error.message : String(error);
        streamError ??= error;
        void cleanup();
        return "An error occurred.";
      },
    });

    const stream = createUIMessageStream<AgentUIMessage>({
      execute: async ({ writer }) => {
        const chunks = agentStream as ReadableStream<AgentUIMessageChunk>;
        const failures: AgentUIMessageChunk[] = [];
        const reader = (
          toolActivity
            ? chunks.pipeThrough(
                hideWorkingMaterial(
                  approvalToolNames,
                  toolActivity,
                  showReasoning,
                ),
              )
            : chunks
        ).getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value.type === "error") failures.push(value);
            else writer.write(value);
          }
        } catch {
          failures.push({ type: "error", errorText: "An error occurred." });
        }
        const id = await runId;
        if (id) writer.write({ type: "data-run", data: { runId: id } });
        for (const failure of failures) writer.write(failure);
        if (timeout.aborted)
          writer.write({
            type: "error",
            errorText: "The run exceeded its time limit.",
          });
        else if (abortSignal?.aborted)
          writer.write({ type: "error", errorText: INTERRUPTED });
      },
      onError: () => "An error occurred.",
    });

    return createUIMessageStreamResponse({
      stream,
      consumeSseStream: keepRunningAfterDisconnect
        ? ({ stream: copy }) => consumeStream({ stream: copy })
        : undefined,
    });
  } catch (err) {
    // Everything above is setup before the stream — and its onEnd/onError — exists, so a
    // throw here would leave the MCP clients from buildAgentRuntime open.
    await cleanup();
    throw err;
  }
}
