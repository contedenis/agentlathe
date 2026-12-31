import type { ModelMessage } from "ai";
import {
  type ApprovalStrategy,
  buildDashboardToolApproval,
  buildHeadlessToolApproval,
} from "./approval";
import type { RunContext } from "./context";
import { runTimeout } from "./helpers";
import type { AgentRow } from "./loaders";
import { type AgentRunStats, describeCall } from "./recording";
import { buildAgentRuntime } from "./runtime";
import { orAborted } from "./unfinished-tools";

export type PendingApproval = {
  approvalId: string;
  toolName: string;
  input: unknown;
};

export type AgentProgress = {
  step: number;
  label: string;
};

export async function generateWithApprovals(
  agent: AgentRow,
  message: string,
  options: {
    askApproval?: (pending: PendingApproval) => Promise<boolean>;
    headlessApproval?: ApprovalStrategy;
    onProgress?: (progress: AgentProgress) => void;
    maxRounds?: number;
    abortSignal?: AbortSignal;
    onStats?: (stats: AgentRunStats, output: ModelMessage[]) => void;
    run?: RunContext;
  } = {},
): Promise<{ text: string; output: ModelMessage[]; stats: AgentRunStats }> {
  const {
    askApproval,
    headlessApproval = buildHeadlessToolApproval,
    onProgress,
    maxRounds = 8,
    abortSignal,
    onStats,
    run,
  } = options;
  const buildApproval = askApproval
    ? buildDashboardToolApproval
    : headlessApproval;

  const maxSteps = agent.maxSteps ?? 20;
  let stepsUsed = 0;
  // One runtime for the whole run: MCP connects once and maxSteps caps the run, not a round.
  const {
    agent: runtime,
    cleanup,
    stats,
    ownSteps,
    output: outputSince,
    toolKinds,
  } = await buildAgentRuntime(agent, {
    buildApproval,
    stopWhen: ({ steps }) => stepsUsed + steps.length >= maxSteps,
    run,
  });

  let messages: ModelMessage[] = [{ role: "user", content: message }];
  const output: ModelMessage[] = [];
  let unsentDenials: ModelMessage[] = [];
  let finished = false;
  const denied = new Set<string>();
  const deniedCalls: AgentRunStats["calls"] = [];
  let approvalsGranted = 0;
  let step = 0;
  const report = (label: string) => onProgress?.({ step: ++step, label });

  const finalStats = (): AgentRunStats => {
    const snapshot = stats();
    return {
      ...snapshot,
      approvalsGranted: snapshot.approvalsGranted + approvalsGranted,
      calls: [...snapshot.calls, ...deniedCalls],
    };
  };

  try {
    for (let round = 0; round < maxRounds; round++) {
      abortSignal?.throwIfAborted();
      const result = await runtime.generate({
        messages,
        abortSignal,
        timeout: runTimeout(),
        onToolExecutionStart: ({ toolCall }) =>
          report(`Executing ${toolCall.toolName}`),
      });
      stepsUsed = ownSteps();
      output.push(...result.responseMessages);
      unsentDenials = [];

      const requests = result.content
        .filter((part) => part.type === "tool-approval-request")
        .filter((part) => !part.isAutomatic);
      if (requests.length === 0) {
        finished = true;
        return { text: result.text, output, stats: finalStats() };
      }

      const decisions = await Promise.all(
        requests.map(async (request) => {
          const { toolName, input } = request.toolCall;
          const alreadyDenied = denied.has(toolName);
          if (!alreadyDenied) report(`Awaiting approval for ${toolName}`);
          const approved =
            !alreadyDenied &&
            askApproval !== undefined &&
            (await orAborted(
              askApproval({
                approvalId: request.approvalId,
                toolName,
                input,
              }),
              abortSignal,
            ));
          if (approved) approvalsGranted += 1;
          else {
            denied.add(toolName);
            // A denial resolved via injected messages never surfaces as a step part.
            deniedCalls.push({
              ...describeCall(toolName, input, toolKinds),
              status: "denied",
            });
          }
          return {
            type: "tool-approval-response" as const,
            approvalId: request.approvalId,
            approved,
          };
        }),
      );

      const refused = requests.filter((_, index) => !decisions[index].approved);
      if (refused.length > 0)
        unsentDenials = [
          {
            role: "tool",
            content: refused.map(({ toolCall }) => ({
              type: "tool-result",
              toolCallId: toolCall.toolCallId,
              toolName: toolCall.toolName,
              output: { type: "execution-denied" },
            })),
          },
        ];

      messages = [
        ...messages,
        ...result.responseMessages,
        { role: "tool", content: decisions } as ModelMessage,
      ];
    }
  } finally {
    await cleanup();
    // The only exit for a caller that must record a failed run: throwing paths never return.
    onStats?.(
      finalStats(),
      finished
        ? output
        : [...output, ...unsentDenials, ...outputSince(stepsUsed)],
    );
  }

  throw new Error(
    `The agent exceeded ${maxRounds} approval rounds without finishing.`,
  );
}
