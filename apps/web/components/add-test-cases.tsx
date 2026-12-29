"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/mutate";
import type { TestCaseSuggestions } from "@/lib/test-cases";

const casesOf = (count: number) => `${count} ${count === 1 ? "case" : "cases"}`;

type Failure = { id: string; name: string; cases: number };

function AddTestCasesForm({
  agentId,
  failure,
  found,
  onClose,
}: {
  agentId: string;
  failure?: Failure;
  found: TestCaseSuggestions;
  onClose: () => void;
}) {
  const router = useRouter();
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [question, setQuestion] = useState(found.question?.question ?? "");
  const [passes, setPasses] = useState(found.question?.passDescription ?? "");
  const [fails, setFails] = useState(found.question?.failDescription ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runIds = found.suggestions
    .map(({ runId }) => runId)
    .filter((runId) => !unchecked.includes(runId));

  if (found.suggestions.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {!failure
          ? "There is no new run to add. Runs appear here once someone rates them with a thumbs up, or once you confirm a verdict as a pass. Runs that failed or stopped at an approval, and tries of a draft, cannot be cases."
          : failure.cases > 0
            ? "Nothing new to add: the latest runs with this failure ask the same as the cases it already has."
            : "There is no run to add: their conversation was not kept, or they failed or stopped at an approval."}
      </p>
    );

  async function handleAdd() {
    if (failure && !question.trim()) {
      setError("Write the question the judge will answer.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const { created } = await apiRequest<{ created: number }>(
        `/api/agents/${agentId}/test-cases`,
        {
          method: "POST",
          body: JSON.stringify(
            failure
              ? {
                  kind: "failure",
                  failureId: failure.id,
                  runIds,
                  question,
                  passDescription: passes,
                  failDescription: fails,
                }
              : { kind: "good", runIds },
          ),
        },
      );
      toast.success(`Added ${casesOf(created)}.`);
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the cases.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <ul className="flex flex-col gap-2">
        {found.suggestions.map((run) => (
          <li
            key={run.runId}
            className="flex items-start gap-2 rounded-lg border p-3"
          >
            <Checkbox
              id={`case-${run.runId}`}
              checked={!unchecked.includes(run.runId)}
              onCheckedChange={(checked) =>
                setUnchecked((current) =>
                  checked
                    ? current.filter((id) => id !== run.runId)
                    : [...current, run.runId],
                )
              }
              className="mt-0.5"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <Label
                htmlFor={`case-${run.runId}`}
                className="line-clamp-2 leading-snug break-words"
              >
                {run.message}
              </Label>
              <p className="line-clamp-2 break-words text-muted-foreground">
                {run.answer}
              </p>
              {run.said.map((text) => (
                <p key={text} className="line-clamp-2 text-xs break-words">
                  What was said: {text}
                </p>
              ))}
              <Link
                href={`/runs/${run.runId}`}
                target="_blank"
                className="self-start text-xs text-primary hover:underline"
              >
                Open run · {new Date(run.createdAt).toLocaleString("en-US")}
              </Link>
            </div>
          </li>
        ))}
      </ul>

      {failure ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="case-question">
              Question
              <span className="ml-1.5 font-normal text-muted-foreground">
                — yes means it is fixed
              </span>
            </Label>
            <Textarea
              id="case-question"
              rows={2}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="case-passes">Passes when</Label>
              <Textarea
                id="case-passes"
                rows={3}
                value={passes}
                onChange={(event) => setPasses(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="case-fails">Fails when</Label>
              <Textarea
                id="case-fails"
                rows={3}
                value={fails}
                onChange={(event) => setFails(event.target.value)}
              />
            </div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          The judge will compare each new answer with the one you see here.
        </p>
      )}

      <DialogFooter>
        {error && (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {error}
          </p>
        )}
        <Button variant="outline" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={pending || runIds.length === 0} onClick={handleAdd}>
          {pending ? "Adding…" : `Add ${casesOf(runIds.length)}`}
        </Button>
      </DialogFooter>
    </>
  );
}

export function AddTestCases({
  agentId,
  failure,
}: {
  agentId: string;
  failure?: Failure;
}) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<TestCaseSuggestions | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleOpen() {
    setOpen(true);
    setFound(null);
    setError(null);
    try {
      setFound(
        await apiRequest<TestCaseSuggestions>(
          `/api/agents/${agentId}/test-cases/suggest`,
          {
            method: "POST",
            body: JSON.stringify(failure ? { failureId: failure.id } : {}),
          },
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not find runs.");
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={handleOpen}>
        {!failure
          ? "Add good runs"
          : failure.cases > 0
            ? "Add more"
            : "Add cases"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {failure ? "Add test cases" : "Add good runs as test cases"}
            </DialogTitle>
            <DialogDescription>
              {failure
                ? `For "${failure.name}". `
                : "Runs people were happy with, which should keep working. "}
              Each case keeps a copy of the conversation and of what its tools
              answered, so it does not expire with the run.
            </DialogDescription>
          </DialogHeader>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!found && !error && (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {failure ? "Finding runs and a question…" : "Finding runs…"}
            </p>
          )}
          {found && (
            <AddTestCasesForm
              agentId={agentId}
              failure={failure}
              found={found}
              onClose={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
