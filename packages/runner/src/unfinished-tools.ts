import { UNFINISHED_TOOL } from "@agentlathe/db/constants";
import { isToolUIPart, type ToolSet, type UIMessage } from "ai";
import type { ToolKind } from "./tools";

type Part = UIMessage["parts"][number];

export { UNFINISHED_TOOL };

export function isUnfinishedTool(errorText: unknown): boolean {
  return String(errorText).includes(UNFINISHED_TOOL);
}

export function orAborted<T>(
  work: PromiseLike<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) return Promise.resolve(work);
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([work, aborted]).finally(() =>
    signal.removeEventListener("abort", onAbort),
  );
}

export function stopWithRun(
  tools: ToolSet,
  toolKinds: Map<string, ToolKind>,
): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, definition]) => {
      const { execute } = definition;
      if (!execute) return [name, definition];
      return [
        name,
        {
          ...definition,
          execute: async (input: never, options: never) => {
            const { abortSignal } = options as { abortSignal?: AbortSignal };
            try {
              const work = Promise.resolve(execute(input, options));
              return await (toolKinds.get(name) === "sub_agent"
                ? work
                : orAborted(work, abortSignal));
            } catch (err) {
              throw abortSignal?.aborted ? new Error(UNFINISHED_TOOL) : err;
            }
          },
        } as ToolSet[string],
      ];
    }),
  );
}

export function closeUnfinishedCall(part: Part): Part {
  if (!isToolUIPart(part)) return part;
  const errorText = (() => {
    switch (part.state) {
      case "input-streaming":
        return "Not run: it was stopped before it started.";
      case "approval-requested":
        return "Not run: its approval was never answered.";
      case "input-available":
        return UNFINISHED_TOOL;
      case "approval-responded":
        return part.approval.approved ? UNFINISHED_TOOL : null;
      default:
        return null;
    }
  })();
  if (!errorText) return part;
  const { approval: _approval, ...call } = part;
  return {
    ...call,
    state: "output-error",
    input: part.input ?? {},
    errorText,
  } as Part;
}

export function closeUnfinishedTools(messages: UIMessage[]): UIMessage[] {
  return messages.map((message, index) =>
    message.role !== "assistant" || index === messages.length - 1
      ? message
      : { ...message, parts: message.parts.map(closeUnfinishedCall) },
  );
}

export function closeUnfinishedOutput(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) =>
      isToolUIPart(part) && part.state === "approval-requested"
        ? part
        : closeUnfinishedCall(part),
    ),
  }));
}
