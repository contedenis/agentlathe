"use client";

import {
  callKey,
  DefaultChatTransport,
  isToolUIPart,
  type UIMessage,
} from "@agentlathe/runner/chat-ui";
import { useChat } from "@ai-sdk/react";
import { PauseIcon, PlayIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { ThinkingIndicator } from "@/components/ai-elements/message";
import { Reasoning } from "@/components/ai-elements/reasoning";
import { Response } from "@/components/ai-elements/response";
import { AttachmentView } from "@/components/chat/chat-attachments";
import { VerdictBadge } from "@/components/evaluation-panel";
import { ToolCallDisplay, toolNameOf } from "@/components/tool-call-display";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { apiRequest, throwIfFailed } from "@/lib/mutate";
import type { RunEvaluationView } from "@/lib/queries";
import { settleDenial } from "@/lib/transcript";

type Outcome = {
  answer: UIMessage[];
  durationMs: number;
  tokens: number;
  error: string | null;
  evaluations: RunEvaluationView[];
};

type Part = UIMessage["parts"][number];

function runIdOf(message: UIMessage | undefined): string | undefined {
  const part = message?.parts.findLast((item) => item.type === "data-run");
  return (part as { data?: { runId?: string } } | undefined)?.data?.runId;
}

function isPending(part: Part) {
  return isToolUIPart(part) && part.state === "approval-requested";
}

function AnswerPart({ part, note }: { part: Part; note?: string }) {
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
      <ToolCallDisplay part={part} />
      {note && <p className="-mt-3 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function Answer({
  messages,
  noteFor,
}: {
  messages: UIMessage[];
  noteFor?: (part: Part) => string | undefined;
}) {
  return messages.flatMap((message) =>
    message.parts
      .map(settleDenial)
      .map((part, index) => (
        <AnswerPart
          key={isToolUIPart(part) ? part.toolCallId : `${message.id}-${index}`}
          part={part}
          note={noteFor?.(part)}
        />
      )),
  );
}

function Column({
  title,
  outcome,
  figuresNote,
  children,
}: {
  title: string;
  figuresNote?: string;
  outcome?: Pick<Outcome, "durationMs" | "tokens" | "evaluations"> | null;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col rounded-xl border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {outcome && (
          <span className="font-mono text-xs text-muted-foreground">
            {(outcome.durationMs / 1000).toFixed(1)}s ·{" "}
            {outcome.tokens.toLocaleString("en-US")} tokens{figuresNote}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-4 p-4">{children}</div>
      {outcome && outcome.evaluations.length > 0 && (
        <ul className="border-t">
          {outcome.evaluations.map((evaluation) => (
            <li
              key={evaluation.id}
              className="flex items-start justify-between gap-3 border-b px-4 py-2.5 text-sm last:border-b-0"
            >
              <span className="min-w-0 break-words">
                {evaluation.questionSnapshot}
              </span>
              <VerdictBadge
                status={evaluation.reviewedVerdict ?? evaluation.status}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PausedCall({
  part,
  onAnswer,
}: {
  part: Part;
  onAnswer: (approvalId: string, run: boolean) => void;
}) {
  if (!isToolUIPart(part) || part.state !== "approval-requested") return null;
  const approvalId = part.approval.id;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <PauseIcon className="size-4 shrink-0 text-warning" />
        The draft wants to make a call with no recorded result
      </p>
      <pre className="max-h-60 overflow-auto rounded-md border bg-background p-2 text-xs whitespace-pre-wrap">
        {`${toolNameOf(part)} ${JSON.stringify(part.input, null, 2)}`}
      </pre>
      <p className="text-muted-foreground">
        Running it makes the real call, with its real effects.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onAnswer(approvalId, false)}>
          Skip it
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onAnswer(approvalId, true)}
        >
          Run it for real
        </Button>
      </div>
    </div>
  );
}

export function RunTry({
  runId,
  message,
  earlierMessages,
  hasDraft,
  agentActive,
  outdated,
  recorded,
  callsNotKept,
  original,
  latest,
}: {
  runId: string;
  message: UIMessage;
  earlierMessages: number;
  hasDraft: boolean;
  agentActive: boolean;
  outdated: boolean;
  recorded: string[];
  callsNotKept: boolean;
  original: Outcome;
  latest:
    | (Outcome & {
        runId: string;
        threadId: string | null;
        mcpFailures: string[];
      })
    | null;
}) {
  const router = useRouter();
  const threadIdRef = useRef(latest?.threadId ?? undefined);
  const [tried, setTried] = useState(false);
  const [judging, setJudging] = useState(false);
  const recordedCalls = new Set(recorded);
  const criterionIds = original.evaluations
    .filter(
      ({ criterionActive, status }) =>
        criterionActive && status !== "error" && status !== "skipped",
    )
    .map(({ criterionId }) => criterionId);

  const {
    messages,
    setMessages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    clearError,
    stop,
  } = useChat({
    messages: [message, ...(latest?.answer ?? [])],
    transport: new DefaultChatTransport({
      api: `/api/runs/${runId}/try`,
      prepareSendMessagesRequest: ({ messages }) => ({
        body: { threadId: threadIdRef.current, paused: messages[1] },
      }),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        await throwIfFailed(response);
        threadIdRef.current = response.headers.get("x-thread-id") ?? undefined;
        return response;
      },
    }),
    onFinish: async ({ message, isAbort, isError }) => {
      const id = runIdOf(message);
      const finished = !isAbort && !isError && !message.parts.some(isPending);
      if (id && finished && criterionIds.length > 0) {
        setJudging(true);
        try {
          await apiRequest(`/api/runs/${id}/evaluate`, {
            method: "POST",
            body: JSON.stringify({ criterionIds }),
          });
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : "Could not judge the answer.",
          );
        }
        setJudging(false);
      }
      router.refresh();
    },
  });

  const busy = status === "submitted" || status === "streaming";
  const answer = messages.slice(1);
  const parts = answer.flatMap((item) => item.parts);
  const pending = parts.filter(isPending);
  const shownRunId = tried ? runIdOf(answer.at(-1)) : latest?.runId;
  const settled =
    !busy && !judging && pending.length === 0 && latest?.runId === shownRunId
      ? latest
      : null;
  const errorMessage = settled?.error ?? error?.message;
  const originalPaused = original.answer.some((item) =>
    item.parts.some((part) => isToolUIPart(part) && part.approval?.approved),
  );

  const originalPending = original.answer
    .flatMap((item) => item.parts)
    .flatMap((part) =>
      isToolUIPart(part) && isPending(part) ? [toolNameOf(part)] : [],
    );

  function handleTry() {
    clearError();
    setTried(true);
    threadIdRef.current = undefined;
    setMessages([message]);
    void sendMessage();
  }

  async function handleAnswer(approvalId: string, run: boolean) {
    setTried(true);
    await addToolApprovalResponse({
      id: approvalId,
      approved: run,
      reason: run
        ? undefined
        : "This call was not made, so nothing happened. Answer without it and do not say it was done.",
    });
    if (pending.length === 1) void sendMessage();
  }

  function noteFor(part: Part): string | undefined {
    if (!isToolUIPart(part)) return undefined;
    if (part.approval?.approved && part.state !== "approval-responded")
      return "Ran for real";
    const call = { toolName: toolNameOf(part), input: part.input };
    return !part.approval && recordedCalls.has(callKey(call))
      ? "Recorded result"
      : undefined;
  }

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Message"
        className="flex flex-col gap-2 rounded-xl border bg-card p-4"
      >
        <p className="text-xs text-muted-foreground">
          Last message
          {earlierMessages > 0 &&
            ` · sent with the ${earlierMessages} before it`}
        </p>
        <Answer messages={[message]} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Column
          title="Original"
          outcome={original}
          figuresNote={originalPaused ? " after the approval" : undefined}
        >
          <Answer messages={original.answer} />
          {originalPending.length > 0 && (
            <p className="text-sm text-muted-foreground">
              This run stopped to ask for approval of{" "}
              {originalPending.join(", ")}.
            </p>
          )}
          {original.error && (
            <Alert variant="destructive">
              <AlertTitle>This run ended with an error</AlertTitle>
              <AlertDescription>{original.error}</AlertDescription>
            </Alert>
          )}
        </Column>

        <Column title="Draft" outcome={settled}>
          {answer.length === 0 && !busy && !errorMessage && (
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>
                Calls the original also made return their recorded result.
                Before any other call to a tool or sub-agent, it asks you.
                Skills and knowledge run as they are today, and nothing is saved
                to memory.
              </p>
              {callsNotKept && (
                <p>
                  The calls of this run were not kept, so it will ask before
                  each one.
                </p>
              )}
            </div>
          )}
          {outdated && !tried && (
            <p className="text-sm text-warning">
              The draft was saved again after this answer. Try again to see what
              it says now.
            </p>
          )}
          <Answer messages={answer} noteFor={noteFor} />
          {pending.map((part) => (
            <PausedCall
              key={isToolUIPart(part) ? part.toolCallId : undefined}
              part={part}
              onAnswer={handleAnswer}
            />
          ))}
          {status === "submitted" && (
            <ThinkingIndicator label="The draft is thinking…" />
          )}
          {judging && (
            <p className="text-sm text-muted-foreground">
              Judging the answer with the same criteria…
            </p>
          )}
          {errorMessage && (
            <Alert variant="destructive">
              <AlertTitle>The draft could not finish</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          )}
          {settled && settled.mcpFailures.length > 0 && (
            <p className="text-sm text-warning">
              Ran without these MCP tools: {settled.mcpFailures.join(", ")}.
            </p>
          )}
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-2">
            {busy ? (
              <Button size="sm" variant="outline" onClick={() => stop()}>
                <SquareIcon />
                Stop
              </Button>
            ) : (
              <Button
                size="sm"
                variant={answer.length > 0 ? "outline" : "default"}
                disabled={!hasDraft || !agentActive || judging}
                onClick={handleTry}
              >
                {answer.length > 0 ? <RotateCcwIcon /> : <PlayIcon />}
                {answer.length > 0 ? "Try again" : "Run the draft"}
              </Button>
            )}
            {settled && (
              <Link
                href={`/runs/${settled.runId}`}
                className="text-xs text-muted-foreground hover:text-primary hover:underline"
              >
                Open run
              </Link>
            )}
            {(!hasDraft || !agentActive) && (
              <p className="text-sm text-muted-foreground">
                {agentActive
                  ? "This agent has no draft. Edit it to start one."
                  : "This agent is inactive. Activate it to try its draft."}
              </p>
            )}
          </div>
        </Column>
      </div>
    </div>
  );
}
