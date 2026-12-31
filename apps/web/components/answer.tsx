"use client";

import { isToolUIPart, type UIMessage } from "@agentlathe/runner/chat-ui";
import { Reasoning } from "@/components/ai-elements/reasoning";
import { Response } from "@/components/ai-elements/response";
import { AttachmentView } from "@/components/chat/chat-attachments";
import { ToolCallDisplay } from "@/components/tool-call-display";
import { settleDenial } from "@/lib/transcript";

export type AnswerMessagePart = UIMessage["parts"][number];

export function isPending(part: AnswerMessagePart) {
  return isToolUIPart(part) && part.state === "approval-requested";
}

function AnswerPart({
  part,
  note,
  running,
}: {
  part: AnswerMessagePart;
  note?: string;
  running?: boolean;
}) {
  if (part.type === "text") return <Response>{part.text}</Response>;
  if (part.type === "reasoning")
    return (
      <Reasoning text={part.text} streaming={part.state === "streaming"} />
    );
  if (part.type === "file")
    return (
      <AttachmentView
        url={part.url}
        filename={part.filename}
        mediaType={part.mediaType}
      />
    );
  if (!isToolUIPart(part) || isPending(part)) return null;
  return (
    <div className="flex flex-col gap-1">
      <ToolCallDisplay part={part} running={running} />
      {note && <p className="-mt-3 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Answer({
  messages,
  noteFor,
  running,
}: {
  messages: UIMessage[];
  noteFor?: (part: AnswerMessagePart) => string | undefined;
  running?: boolean;
}) {
  return messages.flatMap((message) =>
    message.parts
      .map(settleDenial)
      .map((part, index) => (
        <AnswerPart
          key={isToolUIPart(part) ? part.toolCallId : `${message.id}-${index}`}
          part={part}
          note={noteFor?.(part)}
          running={running}
        />
      )),
  );
}
