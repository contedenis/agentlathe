import { isToolUIPart, type UIMessage } from "ai";

type Part = UIMessage["parts"][number];

function closed(part: Part): Part {
  if (!isToolUIPart(part)) return part;
  const errorText = (() => {
    switch (part.state) {
      case "input-streaming":
        return "Not run: it was stopped before it started.";
      case "approval-requested":
        return "Not run: its approval was never answered.";
      case "input-available":
        return "Stopped before it finished. It may have taken effect, so check before calling it again.";
      case "approval-responded":
        return part.approval.approved
          ? "Stopped before it finished. It may have taken effect, so check before calling it again."
          : null;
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
      : { ...message, parts: message.parts.map(closed) },
  );
}
