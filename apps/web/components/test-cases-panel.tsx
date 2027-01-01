"use client";

import {
  CheckIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  type LucideIcon,
  PlayIcon,
  SquareIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AddTestCases } from "@/components/add-test-cases";
import { TestCaseDetails } from "@/components/test-case-detail";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { WrittenCasesDialog } from "@/components/written-cases-dialog";
import { apiRequest } from "@/lib/mutate";
import {
  costNote,
  headlineOf,
  OUTCOMES,
  type Outcome,
  outcomeOf,
  unsettledNote,
} from "@/lib/test-outcomes";
import type {
  CaseReview,
  TestCaseResult,
  TestCaseRow,
  TestRunState,
  UnmarkedTool,
} from "@/lib/test-runs";
import { cn } from "@/lib/utils";

const POLL_MS = 3000;

const GROUP: Record<
  Outcome,
  { label: string; icon?: LucideIcon; className?: string }
> = {
  broken: {
    label: "Broken by the draft",
    icon: TriangleAlertIcon,
    className: "text-destructive",
  },
  failing: { label: "Still fails", icon: XIcon, className: "text-destructive" },
  unchecked: {
    label: "Couldn't check",
    icon: CircleHelpIcon,
    className: "text-warning",
  },
  look: {
    label: "Needs a look",
    icon: CircleHelpIcon,
    className: "text-warning",
  },
  fixed: { label: "Fixed", icon: CheckIcon, className: "text-success" },
  works: {
    label: "Still works",
    icon: CheckIcon,
    className: "text-muted-foreground",
  },
  not_run: { label: "Not run yet", className: "text-muted-foreground" },
};

const WITHOUT_DRAFT: Partial<Record<Outcome, string>> = {
  failing: "Fails",
  works: "Works",
};

type Send = (caseIds?: string[]) => Promise<void>;

function shownResult(testCase: TestCaseRow, withDraft: boolean) {
  return withDraft ? testCase.draft : testCase.published;
}

function sameTool(a: UnmarkedTool, b: UnmarkedTool): boolean {
  return JSON.stringify(a.origin) === JSON.stringify(b.origin);
}

function AskAboutTools({
  results,
  busy,
  onMark,
  onRetry,
}: {
  results: TestCaseResult[];
  busy: boolean;
  onMark: (tool: UnmarkedTool, readOnly: boolean) => void;
  onRetry: () => void;
}) {
  const asked = results
    .flatMap(({ unmarkedTools }) => unmarkedTools)
    .filter((tool) => !tool.marked);
  const tools = asked.filter(
    (tool, index) =>
      asked.findIndex((other) => sameTool(other, tool)) === index,
  );
  const ready = results.some(({ unmarkedTools }) =>
    unmarkedTools.every((tool) => tool.marked),
  );
  return (
    <>
      {tools.map((tool) => {
        const waiting = asked.filter((other) => sameTool(other, tool)).length;
        return (
          <div
            key={JSON.stringify(tool.origin)}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm"
          >
            <p className="min-w-0 flex-1 basis-64">
              {waiting === 1 ? "This case" : `These ${waiting} cases`} needed
              new data from <code>{tool.name}</code>
              {tool.server && ` (${tool.server})`}. Does that tool only read?
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onMark(tool, true)}
              >
                Only reads, try again
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onMark(tool, false)}
              >
                It changes things
              </Button>
            </div>
          </div>
        );
      })}
      {ready && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={onRetry}
        >
          Try again
        </Button>
      )}
    </>
  );
}

function explain(
  testCase: TestCaseRow,
  outcome: Outcome,
  withDraft: boolean,
): string | null {
  const question = testCase.question ?? "Does it answer the same as before?";
  if (outcome === "broken" || outcome === "failing") return question;
  if (outcome !== "look") return testCase.question;
  const result = shownResult(testCase, withDraft);
  return result?.status === "error"
    ? `It could not run: ${result.error}`
    : `The judge is not sure: ${question}`;
}

function CaseRow({
  agentId,
  testCase,
  outcome,
  withDraft,
  busy,
  onReview,
  onRetry,
}: {
  agentId: string;
  testCase: TestCaseRow;
  outcome: Outcome;
  withDraft: boolean;
  busy: boolean;
  onReview: (review: CaseReview) => void;
  onRetry: () => void;
}) {
  const why = explain(testCase, outcome, withDraft);
  return (
    <Collapsible>
      <CollapsibleTrigger className="flex w-full items-start gap-2 text-left text-sm">
        <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 break-words group-data-[panel-open]:line-clamp-none group-data-[panel-open]:whitespace-pre-wrap">
            {testCase.message}
          </span>
          {why && (
            <span className="break-words text-muted-foreground">{why}</span>
          )}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pl-6">
        <TestCaseDetails
          agentId={agentId}
          testCase={testCase}
          withDraft={withDraft}
          busy={busy}
          onReview={onReview}
          onRetry={onRetry}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function staleNote(run: TestRunState, hasDraft: boolean): string | null {
  if (run.withDraft && !hasDraft)
    return "The draft of this run was published or discarded. Run the cases again.";
  if (!run.withDraft && hasDraft) return "The draft was not part of this run.";
  if (run.draftChanged)
    return "The draft changed after this run. Run the cases again.";
  if (run.publishedChanged)
    return "The published agent changed after this run. Run the cases again.";
  return null;
}

export function TestCasesPanel({
  agentId,
  draftSavedAt,
  cases,
  run,
}: {
  agentId: string;
  draftSavedAt: string | null;
  cases: TestCaseRow[];
  run: TestRunState | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [writing, setWriting] = useState(false);
  const running = run?.running ?? false;
  const withDraft = run?.withDraft ?? false;
  const busy = pending || running;
  const headline = headlineOf(cases, withDraft);
  const groups = OUTCOMES.map((outcome) => ({
    outcome,
    cases: cases.filter(
      (testCase) => outcomeOf(testCase, withDraft) === outcome,
    ),
  })).filter((group) => group.cases.length > 0);
  const stale =
    run && headline && !running && staleNote(run, draftSavedAt !== null);
  const costs =
    headline && !running && withDraft && draftSavedAt !== null
      ? costNote(cases)
      : null;
  const notes = run &&
    headline && [
      unsettledNote(cases, withDraft),
      `Last run: ${new Date(run.startedAt).toLocaleString("en-US")}.`,
    ];

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  async function act(action: () => Promise<unknown>) {
    setPending(true);
    try {
      await action();
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not run the cases.",
      );
    } finally {
      setPending(false);
    }
  }

  const start: Send = async (caseIds) => {
    await apiRequest(`/api/agents/${agentId}/test-cases/run`, {
      method: "POST",
      body: JSON.stringify(caseIds ? { caseIds } : {}),
    });
  };

  function readyAfter(answered?: UnmarkedTool): string[] {
    return cases
      .filter(
        (testCase) =>
          outcomeOf(testCase, withDraft) === "unchecked" &&
          shownResult(testCase, withDraft)?.unmarkedTools.every(
            (tool) => tool.marked || (answered && sameTool(tool, answered)),
          ),
      )
      .map(({ id }) => id);
  }

  async function mark(tool: UnmarkedTool, readOnly: boolean) {
    const { origin } = tool;
    if ("toolId" in origin)
      await apiRequest(`/api/tools/${origin.toolId}`, {
        method: "PATCH",
        body: JSON.stringify({ readOnly }),
      });
    else
      await apiRequest("/api/mcp-tool-marks", {
        method: "PUT",
        body: JSON.stringify({
          serverId: origin.serverId,
          toolNames: [origin.toolName],
          readOnly,
        }),
      });
    const ready = readyAfter(tool);
    if (ready.length > 0) await start(ready);
  }

  return (
    <section
      aria-labelledby="test-cases-title"
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 id="test-cases-title" className="text-sm font-semibold">
            Test cases
          </h2>
          <div aria-live="polite" className="flex flex-col gap-0.5">
            {running && run ? (
              <p className="text-base">
                Running: {run.done} of {run.total} done. You can leave this
                page.
              </p>
            ) : run?.interrupted ? (
              <p className="text-base">
                The last run was cut short. Run the cases again to finish it.
              </p>
            ) : (
              headline && <p className="text-base font-medium">{headline}</p>
            )}
            {costs && <p className="text-sm">{costs}</p>}
          </div>
          {stale && <p className="text-xs text-warning">{stale}</p>}
          <p className="text-xs text-muted-foreground">
            {cases.length === 0
              ? "Messages to check a change against. Write one, or ask the builder for some: the agent needs no runs for that. You can also add them from a failure that repeats, or from runs that went well."
              : notes && !running
                ? notes.filter(Boolean).join(" ")
                : `${cases.length} ${cases.length === 1 ? "case" : "cases"} to check a change against.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setWriting(true)}>
            Write a case
          </Button>
          <AddTestCases agentId={agentId} />
          {cases.length > 0 &&
            (running ? (
              <Button
                key="stop"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  act(() =>
                    apiRequest(`/api/agents/${agentId}/test-cases/run`, {
                      method: "DELETE",
                    }),
                  )
                }
              >
                <SquareIcon />
                Stop
              </Button>
            ) : (
              <Button
                key="run"
                size="sm"
                disabled={pending}
                title="Each case calls the agent's model and the judge"
                onClick={() => act(() => start())}
              >
                <PlayIcon />
                {draftSavedAt ? "Run with the draft" : "Run the cases"}
              </Button>
            ))}
        </div>
      </div>

      {groups.map(({ outcome, cases: grouped }) => {
        const { label, icon: Icon, className } = GROUP[outcome];
        const only =
          groups.length === 1 &&
          outcome === "not_run" &&
          grouped.every((testCase) => testCase.kind !== "written");
        return (
          <div key={outcome} className="flex flex-col gap-2 border-t pt-3">
            {!only && (
              <h3
                className={cn(
                  "flex items-center gap-2 text-sm font-medium",
                  className,
                )}
              >
                {Icon && <Icon aria-hidden className="size-4" />}
                {(!withDraft && WITHOUT_DRAFT[outcome]) || label}
              </h3>
            )}
            {outcome === "unchecked" && (
              <AskAboutTools
                results={grouped.flatMap(
                  (testCase) => shownResult(testCase, withDraft) ?? [],
                )}
                busy={busy}
                onMark={(tool, readOnly) => act(() => mark(tool, readOnly))}
                onRetry={() => act(() => start(readyAfter()))}
              />
            )}
            <ul className="flex flex-col gap-3">
              {grouped.map((testCase) => (
                <li key={testCase.id}>
                  <CaseRow
                    agentId={agentId}
                    testCase={testCase}
                    outcome={outcome}
                    withDraft={withDraft}
                    busy={busy}
                    onReview={(review) =>
                      act(() =>
                        apiRequest(
                          `/api/agents/${agentId}/test-cases/${testCase.id}`,
                          { method: "PATCH", body: JSON.stringify(review) },
                        ),
                      )
                    }
                    onRetry={() => act(() => start([testCase.id]))}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <WrittenCasesDialog
        agentId={agentId}
        open={writing}
        onOpenChange={setWriting}
      />
    </section>
  );
}
