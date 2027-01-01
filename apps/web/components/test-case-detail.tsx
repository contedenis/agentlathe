"use client";

import { isToolUIPart } from "@agentlathe/runner/chat-ui";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { Answer, type AnswerMessagePart } from "@/components/answer";
import { DeleteResourceButton } from "@/components/delete-resource-button";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/mutate";
import type {
  CaseReview,
  TestAnswer,
  TestCaseDetail,
  TestCaseResult,
  TestCaseRow,
} from "@/lib/test-runs";

const SOURCE_NOTE: Record<TestAnswer["sources"][string], string> = {
  saved: "Recorded result",
  real: "Called for real",
  simulated: "Simulated: nothing was called",
};

function Text({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-sm">
      <dt className="text-xs font-semibold">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-muted-foreground">
        {children}
      </dd>
    </div>
  );
}

function Side({
  title,
  answer,
  children,
}: {
  title: string;
  answer?: TestAnswer;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">{title}</h4>
        {answer && (
          <span className="font-mono text-[11px] text-muted-foreground">
            {(answer.durationMs / 1000).toFixed(1)}s
            {answer.tokens !== null &&
              ` · ${answer.tokens.toLocaleString("en-US")} tokens`}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

function NewAnswer({
  title,
  answer,
  error,
}: {
  title: string;
  answer: TestAnswer | null;
  error?: string | null;
}) {
  const noteFor = (part: AnswerMessagePart) => {
    const source = isToolUIPart(part) && answer?.sources[part.toolCallId];
    return source ? SOURCE_NOTE[source] : undefined;
  };
  return (
    <Side title={title} answer={answer ?? undefined}>
      {answer && answer.messages.length > 0 ? (
        <Answer messages={answer.messages} noteFor={noteFor} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {error
            ? `It could not run: ${error}`
            : answer
              ? "No answer."
              : "Not run yet."}
        </p>
      )}
    </Side>
  );
}

function Review({
  result,
  side,
  busy,
  onReview,
  onRetry,
}: {
  result: TestCaseResult;
  side: CaseReview["side"];
  busy: boolean;
  onReview: (review: CaseReview) => void;
  onRetry: () => void;
}) {
  const review = (verdict: CaseReview["verdict"]) =>
    onReview({ side, answeredAt: result.answeredAt, verdict });
  const button = (label: string, onClick: () => void) => (
    <Button size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  );
  if (!result.reviewed && !["error", "needs_review"].includes(result.status))
    return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
      <p className="min-w-0 flex-1 basis-64">
        {result.status === "error"
          ? "This case has no answer to judge."
          : result.reviewed
            ? `Someone here decided that this answer is ${result.status === "pass" ? "right" : "wrong"}.`
            : side === "draft"
              ? "Is the draft's answer right?"
              : "Is the published agent's answer right?"}
      </p>
      <div className="flex flex-wrap gap-2">
        {result.status === "error" ? (
          button("Try again", onRetry)
        ) : result.reviewed ? (
          button("Undo", () => review(null))
        ) : (
          <>
            {button("It's right", () => review("pass"))}
            {button("It's wrong", () => review("fail"))}
          </>
        )}
      </div>
    </div>
  );
}

export function TestCaseDetails({
  agentId,
  testCase,
  withDraft,
  busy,
  onReview,
  onRetry,
}: {
  agentId: string;
  testCase: TestCaseRow;
  withDraft: boolean;
  busy: boolean;
  onReview: (review: CaseReview) => void;
  onRetry: () => void;
}) {
  const [detail, setDetail] = useState<TestCaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/agents/${agentId}/test-cases/${testCase.id}`;
  const answered = `${testCase.published?.answeredAt} ${testCase.draft?.answeredAt}`;
  const side = withDraft ? "draft" : "published";
  const result = testCase[side];
  const written = testCase.kind === "written";

  useEffect(() => {
    if (!answered) return;
    let current = true;
    apiRequest<TestCaseDetail>(endpoint).then(
      (loaded) => {
        if (!current) return;
        setDetail(loaded);
        setError(null);
      },
      (err) => {
        if (current)
          setError(err instanceof Error ? err.message : "Could not load it.");
      },
    );
    return () => {
      current = false;
    };
  }, [endpoint, answered]);

  return (
    <div className="flex flex-col gap-3 pt-2">
      {result && (
        <Review
          result={result}
          side={side}
          busy={busy}
          onReview={onReview}
          onRetry={onRetry}
        />
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!detail && !error && (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {detail && (
        <dl className="flex flex-col gap-2 empty:hidden">
          {detail.message !== testCase.message && (
            <Text label="Whole message">{detail.message}</Text>
          )}
          {detail.passDescription && (
            <Text label="Passes when">{detail.passDescription}</Text>
          )}
          {detail.failDescription && (
            <Text label="Fails when">{detail.failDescription}</Text>
          )}
        </dl>
      )}
      {detail && written && !detail.published && !detail.draft && (
        <p className="text-sm text-muted-foreground">Not run yet.</p>
      )}
      {detail && (
        <div className="grid gap-3 empty:hidden lg:grid-cols-2">
          {(testCase.kind === "good" ||
            (!written && !detail.published && !detail.draft)) && (
            <div className="min-w-0 lg:col-span-2">
              <Side title="Original answer">
                <Answer messages={detail.original} />
              </Side>
            </div>
          )}
          {(detail.published || detail.draft) && (
            <NewAnswer
              title="Published"
              answer={detail.published}
              error={testCase.published?.error}
            />
          )}
          {withDraft && (detail.published || detail.draft) && (
            <NewAnswer
              title="Draft"
              answer={detail.draft}
              error={testCase.draft?.error}
            />
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {testCase.sourceRunId && (
          <Link
            href={`/runs/${testCase.sourceRunId}`}
            className="text-xs text-primary hover:underline"
          >
            Open the original run
          </Link>
        )}
        <DeleteResourceButton
          endpoint={endpoint}
          resourceLabel="the test case"
          redirectTo={`/agents/${agentId}?tab=evaluation`}
          size="sm"
          subtle
          description={
            written
              ? "This deletes its message, its question and the answers it got. It cannot be undone."
              : "This deletes its copy of the conversation. The run it came from stays. It cannot be undone."
          }
        />
      </div>
    </div>
  );
}
