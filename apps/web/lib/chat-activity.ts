import {
  isToolUIPart,
  isUnfinishedTool,
  type ToolActivity,
  type ToolActivityState,
  type UIMessage,
} from "@agentlathe/runner/chat-ui";

export type ChatActivity = ToolActivity & { state: ToolActivityState };

type Part = UIMessage["parts"][number];
type ToolPart = Extract<Part, { toolCallId: string; state: string }>;

export type DescribeTool = (toolName: string, input: unknown) => ToolActivity;

function quoted(name: string | undefined, fallback: string): string {
  return name ? `“${name}”` : fallback;
}

export function activityText({ kind, name, state }: ChatActivity): string {
  if (state === "denied") return `Not approved: ${name ?? "a tool"}`;
  const done = state !== "running";
  const text = (() => {
    switch (kind) {
      case "knowledge":
        return done ? "Searched the documents" : "Searching the documents";
      case "skill":
        return `${done ? "Read" : "Reading"} ${quoted(name, "a skill")}`;
      case "script":
        return `${done ? "Ran" : "Running"} ${quoted(name, "a script")}`;
      case "agent":
        return `${done ? "Asked" : "Asking"} ${name ?? "another agent"}`;
      case "memory":
        return done ? "Updated its memory" : "Updating its memory";
      default:
        return `${done ? "Used" : "Using"} ${name ?? "a tool"}`;
    }
  })();
  if (state === "interrupted") return `${text}, stopped before it finished`;
  return state === "error" ? `${text}, which did not work` : text;
}

function toolNameOfPart(part: ToolPart): string {
  return part.type === "dynamic-tool"
    ? (part as { toolName: string }).toolName
    : part.type.slice("tool-".length);
}

function stateOf(part: ToolPart): ToolActivityState {
  if (part.state === "output-available") return "done";
  if (part.state === "output-denied") return "denied";
  if (part.state === "approval-responded")
    return part.approval.approved ? "running" : "denied";
  if (part.state === "output-error" && !isUnfinishedTool(part.errorText))
    return "error";
  return "interrupted";
}

function toActivity(part: ToolPart, describe: DescribeTool): Part {
  const tool = toolNameOfPart(part);
  return {
    type: "data-activity",
    id: part.toolCallId,
    data: {
      ...describe(tool, "input" in part ? part.input : undefined),
      state: stateOf(part),
    } satisfies ChatActivity,
  } as Part;
}

function isReasoning(part: Part): boolean {
  return part.type === "reasoning" || part.type === "reasoning-file";
}

function awaitsApproval(part: Part): boolean {
  return isToolUIPart(part) && part.state === "approval-requested";
}

export function answersApproval(message: UIMessage | undefined): boolean {
  return (
    message?.role === "assistant" &&
    message.parts.some(
      (part) => isToolUIPart(part) && part.state === "approval-responded",
    )
  );
}

export function isPaused(message: UIMessage | undefined): boolean {
  return message?.parts.some(awaitsApproval) ?? false;
}

export function messagesToStore(
  messages: UIMessage[],
  describe: DescribeTool,
  { reasoning = false }: { reasoning?: boolean } = {},
): UIMessage[] {
  return messages.map((message) =>
    isPaused(message)
      ? message
      : {
          ...message,
          parts: message.parts
            .filter((part) => reasoning || !isReasoning(part))
            .map((part) =>
              isToolUIPart(part)
                ? toActivity(part as ToolPart, describe)
                : part,
            ),
        },
  );
}

export function messagesForClient(
  messages: UIMessage[],
  describe: DescribeTool,
  { reasoning = false }: { reasoning?: boolean } = {},
): UIMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts
      .filter((part) => reasoning || !isReasoning(part))
      .map((part) => {
        if (!isToolUIPart(part)) return part;
        if (!awaitsApproval(part))
          return toActivity(part as ToolPart, describe);
        const tool = toolNameOfPart(part as ToolPart);
        return { ...part, title: describe(tool, undefined).name ?? tool };
      }),
  }));
}

export function applyApprovalAnswers(
  stored: UIMessage,
  incoming: UIMessage,
): UIMessage | null {
  const answers = new Map<string, Part>();
  for (const part of incoming.parts)
    if (isToolUIPart(part) && part.state === "approval-responded")
      answers.set(part.toolCallId, part);

  let answered = 0;
  const parts = stored.parts.map((part) => {
    if (!awaitsApproval(part)) return part;
    const tool = part as ToolPart & { approval: { id: string } };
    const answer = answers.get(tool.toolCallId) as
      | (ToolPart & {
          approval: { id: string; approved: boolean; reason?: string };
        })
      | undefined;
    if (!answer || answer.approval.id !== tool.approval.id) return part;
    answered += 1;
    return {
      ...tool,
      state: "approval-responded",
      approval: {
        id: tool.approval.id,
        approved: answer.approval.approved,
        reason: answer.approval.reason,
      },
    } as Part;
  });
  const pending = stored.parts.filter(awaitsApproval).length;
  if (pending === 0 || answered !== pending) return null;
  return { ...stored, parts };
}

export type InterruptionCause = "person" | "restart";

const INTERRUPTED_PART = "data-interrupted";

export function markInterrupted(
  messages: UIMessage[],
  cause: InterruptionCause,
): UIMessage[] {
  const last = messages.at(-1);
  if (isPaused(last)) return messages;
  const part = { type: INTERRUPTED_PART, data: { cause } } as Part;
  return last?.role === "assistant"
    ? [...messages.slice(0, -1), { ...last, parts: [...last.parts, part] }]
    : [
        ...messages,
        { id: crypto.randomUUID(), role: "assistant", parts: [part] },
      ];
}

export function interruptionCause(
  message: UIMessage | undefined,
): InterruptionCause | null {
  const part = message?.parts.find(({ type }) => type === INTERRUPTED_PART) as
    | { data: { cause: InterruptionCause } }
    | undefined;
  return part?.data.cause ?? null;
}

const ACTS_OUTSIDE = new Set(["tool", "agent"]);

export function actionsTaken(activities: ChatActivity[]): string[] {
  return [
    ...new Set(
      activities.flatMap(({ kind, name, state }) =>
        ACTS_OUTSIDE.has(kind) && state !== "denied" && state !== "error"
          ? [name ?? "a tool"]
          : [],
      ),
    ),
  ];
}

export function withInterruptionNotes(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    const cause = interruptionCause(message);
    if (message.role !== "assistant" || !cause) return message;
    const actions = actionsTaken(
      message.parts.flatMap((part) =>
        part.type === "data-activity" ? [part.data as ChatActivity] : [],
      ),
    );
    const why =
      cause === "person" ? "the person stopped it" : "the server restarted";
    const text = [
      `This answer was cut off before it ended because ${why}.`,
      ...(actions.length > 0
        ? [
            `By then it had used: ${actions.join(", ")}. That may have taken effect, so check before doing it again.`,
          ]
        : []),
    ].join(" ");
    return {
      ...message,
      parts: message.parts.map((part) =>
        part.type === INTERRUPTED_PART
          ? ({ type: "text", text: `[${text}]` } as Part)
          : part,
      ),
    };
  });
}

export function userMessageFromClient(incoming: UIMessage): UIMessage | null {
  const parts = incoming.parts.flatMap((part): Part[] => {
    if (part.type === "text") return [{ type: "text", text: part.text }];
    if (part.type === "file")
      return [
        {
          type: "file",
          url: part.url,
          mediaType: part.mediaType,
          ...(part.filename ? { filename: part.filename } : {}),
        },
      ];
    return [];
  });
  if (parts.length === 0) return null;
  return { id: incoming.id, role: "user", parts };
}

function times(count: number): string {
  return count === 2 ? "twice" : `${count} times`;
}

function phrase(kind: string, items: ChatActivity[]): string {
  const name = items[0].name;
  const same = items.every((item) => item.name === name);
  const one = items.length === 1 || (same && kind !== "knowledge");
  const repeat = items.length > 1 ? ` ${times(items.length)}` : "";
  const text = phraseOf(kind, one, name, items.length);
  return one && kind !== "memory" ? `${text}${repeat}` : text;
}

function phraseOf(
  kind: string,
  one: boolean,
  name: string | undefined,
  count: number,
): string {
  switch (kind) {
    case "knowledge":
      return one
        ? "searched the documents"
        : `searched the documents ${times(count)}`;
    case "skill":
      return one ? `read ${quoted(name, "a skill")}` : `read ${count} skills`;
    case "script":
      return one ? `ran ${quoted(name, "a script")}` : `ran ${count} scripts`;
    case "agent":
      return one ? `asked ${name ?? "another agent"}` : `asked ${count} agents`;
    case "memory":
      return "updated its memory";
    default:
      return one ? `used ${name ?? "a tool"}` : `used ${count} tools`;
  }
}

export function activitySummary(activities: ChatActivity[]): string {
  const byKind = new Map<string, ChatActivity[]>();
  for (const activity of activities) {
    const kind = activity.kind;
    byKind.set(kind, [...(byKind.get(kind) ?? []), activity]);
  }
  const phrases = [...byKind].map(([kind, items]) => phrase(kind, items));
  const text =
    phrases.length === 1
      ? phrases[0]
      : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`;
  const failed = activities.filter(
    (activity) => activity.state === "error",
  ).length;
  const denied = activities.filter(
    (activity) => activity.state === "denied",
  ).length;
  const interrupted = activities.filter(
    (activity) => activity.state === "interrupted",
  ).length;
  const notes = [
    failed > 0 ? `${failed} did not work` : null,
    interrupted > 0 ? `${interrupted} stopped before finishing` : null,
    denied > 0 ? `${denied} not approved` : null,
  ].filter(Boolean);
  const sentence = text.charAt(0).toUpperCase() + text.slice(1);
  return notes.length > 0 ? `${sentence} · ${notes.join(", ")}` : sentence;
}
