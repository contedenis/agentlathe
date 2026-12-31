"use client";

import type { SubAgentRun } from "@agentlathe/db/constants";
import {
  closeUnfinishedCall,
  isToolUIPart,
  type UIMessage,
} from "@agentlathe/runner/chat-ui";
import { useState } from "react";
import { Reasoning } from "@/components/ai-elements/reasoning";
import { Response } from "@/components/ai-elements/response";
import {
  deepParseJsonStrings,
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
  toolPreview,
} from "@/components/ai-elements/tool";
import { toTranscriptMessages } from "@/lib/transcript";

export type MessagePart = UIMessage["parts"][number];

export function toolNameOf(part: MessagePart): string {
  if (!isToolUIPart(part)) return "";
  return part.type === "dynamic-tool" ? part.toolName : part.type.slice(5);
}

function needsAttention(part: MessagePart): boolean {
  return (
    isToolUIPart(part) &&
    (part.state === "approval-requested" ||
      part.state === "output-error" ||
      part.state === "output-denied")
  );
}

type Passage = {
  collection: string;
  document: string;
  page: number | null;
  text: string;
};

function KnowledgeSearchOutput({
  input,
  output,
}: {
  input: unknown;
  output: unknown;
}) {
  const query = (deepParseJsonStrings(input) as { query?: unknown } | null)
    ?.query;
  const passages = (
    deepParseJsonStrings(output) as { passages?: Passage[] } | null
  )?.passages;
  if (
    typeof query !== "string" ||
    !Array.isArray(passages) ||
    passages.some((passage) => typeof passage?.text !== "string")
  )
    return <ToolOutput output={output} errorText={undefined} />;
  const numbered = passages.map((passage, index) => ({
    ...passage,
    number: index + 1,
  }));
  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <p>
        <span className="text-muted-foreground">Searched for </span>
        {query}
      </p>
      {numbered.length === 0 ? (
        <p className="text-muted-foreground">
          Nothing in the collections matched.
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {numbered.map((passage) => (
            <li
              key={passage.number}
              className="flex flex-col gap-1 rounded-md border p-2"
            >
              <span className="font-mono text-xs text-muted-foreground">
                {passage.number}. {passage.collection} · {passage.document}
                {passage.page !== null && ` · page ${passage.page}`}
              </span>
              <span className="whitespace-pre-wrap">{passage.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function isUnderWay(part: MessagePart): boolean {
  return (
    isToolUIPart(part) &&
    (part.state === "input-streaming" || part.state === "input-available")
  );
}

function subAgentRunOf(
  part: MessagePart,
  subAgents: SubAgentRun[],
): SubAgentRun | undefined {
  if (!isToolUIPart(part)) return undefined;
  return subAgents.find(
    (run) => run.toolCallId === part.toolCallId && run.output.length > 0,
  );
}

function hidesAttention(run: SubAgentRun): boolean {
  return (
    toTranscriptMessages(run.output, "step").some((message) =>
      message.parts.some(needsAttention),
    ) || run.subAgents.some(hidesAttention)
  );
}

const SECTION_TITLE =
  "text-xs font-medium tracking-wide text-muted-foreground uppercase";

function SubAgentSteps({ input, run }: { input: unknown; run: SubAgentRun }) {
  const task = (input as { task?: unknown } | null | undefined)?.task;
  return (
    <div className="flex flex-col gap-4 p-4 text-sm">
      {typeof task === "string" && (
        <div className="flex flex-col gap-2">
          <h4 className={SECTION_TITLE}>Task</h4>
          <p className="whitespace-pre-wrap">{task}</p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h4 className={SECTION_TITLE}>What it did</h4>
        <div className="flex flex-col gap-1 border-l pl-3">
          {toTranscriptMessages(run.output, "step").flatMap((message) =>
            message.parts.map((part, index) => {
              const key = `${message.id}-${index}`;
              if (part.type === "text")
                return <Response key={key}>{part.text}</Response>;
              if (part.type === "reasoning")
                return <Reasoning key={key} text={part.text} />;
              return (
                <ToolCallDisplay
                  key={key}
                  part={part}
                  subAgents={run.subAgents}
                />
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}

export function ToolCallDisplay({
  part: received,
  running = false,
  subAgents = [],
}: {
  part: MessagePart;
  running?: boolean;
  subAgents?: SubAgentRun[];
}) {
  const part =
    !running && isUnderWay(received) ? closeUnfinishedCall(received) : received;
  const subAgentRun = subAgentRunOf(part, subAgents);
  // Frozen at mount: the Collapsible is uncontrolled, and Base UI warns if its
  // default changes when the part transitions (approval-requested → responded).
  const [defaultOpen] = useState(
    () =>
      needsAttention(part) ||
      (subAgentRun !== undefined && hidesAttention(subAgentRun)),
  );
  if (!isToolUIPart(part)) return null;

  return (
    <Tool state={part.state} defaultOpen={defaultOpen}>
      <ToolHeader
        type={part.type}
        state={part.state}
        title={toolNameOf(part)}
        preview={toolPreview(part)}
      />
      <ToolContent>
        {(part.state === "input-streaming" ||
          part.state === "input-available" ||
          part.state === "approval-requested") && (
          <ToolInput input={part.input} />
        )}
        {subAgentRun && <SubAgentSteps input={part.input} run={subAgentRun} />}
        {part.state === "output-available" &&
          !subAgentRun &&
          (toolNameOf(part) === "search_knowledge" ? (
            <KnowledgeSearchOutput input={part.input} output={part.output} />
          ) : (
            <ToolOutput output={part.output} errorText={undefined} />
          ))}
        {part.state === "output-error" && (
          <ToolOutput output={undefined} errorText={part.errorText} />
        )}
        {part.state === "output-denied" && part.approval.reason && (
          <p className="px-4 pb-4 text-sm text-muted-foreground">
            {part.approval.reason}
          </p>
        )}
      </ToolContent>
    </Tool>
  );
}
