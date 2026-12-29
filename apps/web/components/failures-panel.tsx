"use client";

import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AddTestCases } from "@/components/add-test-cases";
import { MarkFailureFixed } from "@/components/mark-failure-fixed";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type {
  AgentFailure,
  AgentFailures,
  FailureSignal,
} from "@/lib/failures";
import { apiRequest } from "@/lib/mutate";

const SIGNAL_LABEL: Record<FailureSignal["kind"], string> = {
  verdict: "Failed verdict",
  note: "Note",
  feedback: "Thumbs down",
};

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function sourcesOf({ verdicts, notes, feedback }: AgentFailure): string {
  return [
    verdicts > 0 && plural(verdicts, "failed verdict"),
    notes > 0 && plural(notes, "note"),
    feedback > 0 && plural(feedback, "thumbs down", "thumbs down"),
  ]
    .filter(Boolean)
    .join(", ");
}

function FailureRow({
  agentId,
  failure,
  covered,
}: {
  agentId: string;
  failure: AgentFailure;
  covered: boolean;
}) {
  const signals = failure.verdicts + failure.notes + failure.feedback;
  const hidden = signals - failure.latest.length;
  return (
    <li>
      <Collapsible>
        <div className="flex items-start gap-3 py-3">
          <CollapsibleTrigger className="flex min-w-0 flex-1 items-start gap-2 text-left">
            <ChevronRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium break-words">
                {failure.name}
              </span>
              <span className="text-xs text-muted-foreground">
                {plural(failure.runs, "run")} · {sourcesOf(failure)}
                {failure.cases > 0 &&
                  ` · ${plural(failure.cases, "test case")}`}
              </span>
              {failure.cameBack && (
                <span className="text-xs text-warning">
                  Came back after it was marked as fixed
                </span>
              )}
            </span>
          </CollapsibleTrigger>
          <div className="flex flex-wrap justify-end gap-2">
            <MarkFailureFixed agentId={agentId} failure={failure} />
            {!covered && <AddTestCases agentId={agentId} failure={failure} />}
          </div>
        </div>
        <CollapsibleContent>
          <ul className="flex flex-col gap-2 pb-3 pl-6 text-sm">
            {failure.latest.map((signal) => (
              <li
                key={`${signal.runId}-${signal.kind}-${signal.text}`}
                className="flex flex-col gap-0.5"
              >
                <Link
                  href={`/runs/${signal.runId}`}
                  className="self-start text-xs text-primary hover:underline"
                >
                  {SIGNAL_LABEL[signal.kind]} ·{" "}
                  {new Date(signal.runAt).toLocaleString("en-US")}
                </Link>
                {signal.text && <p className="break-words">{signal.text}</p>}
              </li>
            ))}
            {hidden > 0 && (
              <li className="text-xs text-muted-foreground">
                {hidden} more, older
              </li>
            )}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

export function FailuresPanel({
  agentId,
  builderConfigured,
  failures,
  ungrouped,
  withoutComment,
  covered,
}: AgentFailures & {
  agentId: string;
  builderConfigured: boolean;
  covered: string[];
}) {
  const router = useRouter();
  const [grouping, setGrouping] = useState(false);
  const shown = (failure: AgentFailure) => failure.runs > 1 || failure.cameBack;
  const repeated = failures.filter(shown);
  const once = failures.filter((failure) => !shown(failure));

  if (failures.length === 0 && ungrouped === 0 && withoutComment === 0)
    return null;

  async function handleGroup() {
    setGrouping(true);
    try {
      const { grouped } = await apiRequest<{ grouped: number }>(
        `/api/agents/${agentId}/failures/group`,
        { method: "POST" },
      );
      toast.success(`Grouped ${plural(grouped, "note")}.`);
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not group the notes.",
      );
    } finally {
      setGrouping(false);
    }
  }

  return (
    <section
      aria-labelledby="failures-title"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="failures-title" className="text-sm font-semibold">
            Failures that repeat
          </h2>
          <p className="text-xs text-muted-foreground">
            From the failed verdicts of the last 30 days, open notes and thumbs
            down nobody has reviewed.
          </p>
        </div>
      </div>

      {ungrouped > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
          <p className="min-w-0 flex-1 basis-64">
            {plural(ungrouped, "note")} not in a failure yet.{" "}
            {builderConfigured
              ? "The builder model can join the ones about the same thing."
              : "An admin has to choose a builder model in Settings to group them."}
          </p>
          {builderConfigured && (
            <Button
              size="sm"
              variant="outline"
              disabled={grouping}
              onClick={handleGroup}
            >
              {grouping ? "Grouping…" : "Group them"}
            </Button>
          )}
        </div>
      )}

      {repeated.length > 0 ? (
        <ul className="divide-y border-t">
          {repeated.map((failure) => (
            <FailureRow
              key={failure.id}
              agentId={agentId}
              failure={failure}
              covered={covered.includes(failure.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No failure has shown up in more than one run.
        </p>
      )}

      {once.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ChevronRightIcon className="size-4 transition-transform group-data-[panel-open]:rotate-90" />
            Seen in one run ({once.length})
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="mt-2 divide-y border-t">
              {once.map((failure) => (
                <FailureRow
                  key={failure.id}
                  agentId={agentId}
                  failure={failure}
                  covered={covered.includes(failure.id)}
                />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}

      {withoutComment > 0 && (
        <Link
          href={`/runs?agent=${agentId}&feedback=down`}
          className="self-start text-xs text-muted-foreground hover:text-foreground hover:underline"
        >
          {plural(withoutComment, "thumbs down", "thumbs down")} without a
          comment
        </Link>
      )}
    </section>
  );
}
