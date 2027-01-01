import type { ToolSet } from "ai";
import type { ApprovalStrategy } from "./approval";
import type { ToolKind, ToolOrigin } from "./tools";

type Call = { toolCallId: string; toolName: string; input: unknown };

export type RecordedCall = Omit<Call, "toolCallId"> & {
  origin?: ToolOrigin;
  result:
    | { type: "output"; output: unknown }
    | { type: "error"; message: string }
    | { type: "denied"; reason?: string };
};

export type Replay = { recorded: RecordedCall[]; made: Call[] };

export const OUTSIDE_KINDS = new Set<ToolKind | undefined>([
  "tool",
  "mcp",
  "sub_agent",
]);

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, sortKeys(item)]),
  );
}

export function callKey({ toolName, input }: Omit<Call, "toolCallId">): string {
  return `${toolName} ${JSON.stringify(sortKeys(input))}`;
}

export function takeRecorded(calls: RecordedCall[]) {
  const recorded = new Map<string, RecordedCall["result"][]>();
  for (const call of calls) {
    const key = callKey(call);
    recorded.set(key, [...(recorded.get(key) ?? []), call.result]);
  }

  const taken = new Map<string, RecordedCall["result"] | undefined>();
  return (call: Call) => {
    const key = callKey(call);
    const id = `${call.toolCallId} ${key}`;
    if (taken.has(id)) return taken.get(id);
    const results = recorded.get(key);
    const result =
      results && results.length > 1 ? results.shift() : results?.[0];
    taken.set(id, result);
    return result;
  };
}

export function recordedOutput(
  result: Exclude<RecordedCall["result"], { type: "denied" }>,
  kind: ToolKind | undefined,
): unknown {
  if (result.type === "error")
    throw new Error(result.message.replace(/^Error: /, ""));
  return kind === "mcp" && Array.isArray(result.output)
    ? { content: result.output }
    : result.output;
}

export function acceptsText({ toModelOutput }: ToolSet[string]) {
  return (
    toModelOutput && {
      toModelOutput: (
        options: Parameters<typeof toModelOutput>[0],
      ): ReturnType<typeof toModelOutput> =>
        typeof options.output === "string"
          ? { type: "text", value: options.output }
          : toModelOutput(options),
    }
  );
}

export function replayTools(
  replay: Replay,
  tools: ToolSet,
  toolKinds: Map<string, ToolKind>,
): { tools: ToolSet; buildApproval: ApprovalStrategy } {
  const resultFor = takeRecorded(replay.recorded);
  for (const call of replay.made) resultFor(call);

  const isOutside = (toolName: string) =>
    OUTSIDE_KINDS.has(toolKinds.get(toolName));

  const replayed = Object.entries(tools).map(([toolName, tool]) => {
    const { execute } = tool;
    if (!execute || !isOutside(toolName)) return [toolName, tool];
    return [
      toolName,
      {
        ...tool,
        ...acceptsText(tool),
        execute: async (
          input: unknown,
          options: Parameters<typeof execute>[1],
        ) => {
          const { toolCallId } = options;
          const result = resultFor({ toolCallId, toolName, input });
          return result && result.type !== "denied"
            ? recordedOutput(result, toolKinds.get(toolName))
            : execute(input, options);
        },
      },
    ];
  });

  return {
    tools: Object.fromEntries(replayed),
    buildApproval:
      (approvalToolNames) =>
      ({ toolCall }: { toolCall: Call }) => {
        const gated = approvalToolNames.has(toolCall.toolName);
        if (!isOutside(toolCall.toolName))
          return gated ? "user-approval" : "not-applicable";
        const result = resultFor(toolCall);
        if (!result) return "user-approval";
        if (result.type !== "denied") return "not-applicable";
        return gated
          ? { type: "denied", reason: result.reason }
          : "user-approval";
      },
  };
}
