import { RESERVED_TOOL_NAMES } from "@agentlathe/db/naming";
import {
  callKey,
  isToolUIPart,
  isUnfinishedTool,
  type RecordedCall,
  type UIMessage,
} from "@agentlathe/runner/chat-ui";
import { toTranscriptMessages } from "./transcript";

type Part = UIMessage["parts"][number];

type ToolCall = { toolCallId: string; toolName: string; input: unknown };

const RUNS_INSIDE = new Set<string>(RESERVED_TOOL_NAMES);

function nameOf(part: Extract<Part, { toolCallId: string }>): string {
  return part.type === "dynamic-tool" ? part.toolName : part.type.slice(5);
}

export function toolCallsOf(messages: UIMessage[]): ToolCall[] {
  return messages.flatMap((message) =>
    message.parts.filter(isToolUIPart).map((part) => ({
      toolCallId: part.toolCallId,
      toolName: nameOf(part),
      input: part.input,
    })),
  );
}

function resultOf(part: Part): RecordedCall["result"] | null {
  if (!isToolUIPart(part)) return null;
  switch (part.state) {
    case "output-available":
      return { type: "output", output: part.output };
    case "output-error":
      return { type: "error", message: part.errorText };
    case "output-denied":
      return { type: "denied", reason: part.approval.reason };
    default:
      return null;
  }
}

const NEVER_RAN =
  /^(\w+: )?(Model tried to call unavailable tool|Invalid input for tool|Not run:) /;

function recordedCalls(messages: UIMessage[]): RecordedCall[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      const result = resultOf(part);
      if (!result || !isToolUIPart(part)) return [];
      if (
        result.type === "error" &&
        (NEVER_RAN.test(result.message) || isUnfinishedTool(result.message))
      )
        return [];
      return [{ toolName: nameOf(part), input: part.input, result }];
    }),
  );
}

function asHistory(message: UIMessage): UIMessage {
  return {
    ...message,
    parts: message.parts.flatMap((part): Part[] => {
      if (!isToolUIPart(part)) return [part];
      if (!resultOf(part)) return [];
      return [
        { ...part, type: "dynamic-tool", toolName: nameOf(part) } as Part,
      ];
    }),
  };
}

export type RecordedTurn = {
  conversation: UIMessage[];
  answer: UIMessage[];
  recorded: RecordedCall[];
};

export function recordedTurn(
  input: unknown,
  output: unknown,
): RecordedTurn | null {
  const messages = toTranscriptMessages(input, "in");
  const last = messages.findLastIndex((message) => message.role === "user");
  if (last === -1) return null;
  const answer = [
    ...messages.slice(last + 1),
    ...toTranscriptMessages(output, "out"),
  ];
  return {
    conversation: messages
      .slice(0, last + 1)
      .map(asHistory)
      .filter((message) => message.parts.length > 0),
    answer,
    recorded: recordedCalls(answer),
  };
}

export function recordedKeys(recorded: RecordedCall[]): string[] {
  return recorded
    .filter(
      ({ toolName }) =>
        !RUNS_INSIDE.has(toolName) && !toolName.startsWith("skill_"),
    )
    .map(callKey);
}
