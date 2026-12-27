import Link from "next/link";
import { notFound } from "next/navigation";
import { BreadcrumbTitle } from "@/components/breadcrumb-title";
import { PageHeader } from "@/components/page-header";
import { RunTry } from "@/components/run-try";
import { Button } from "@/components/ui/button";
import { getRunForReview } from "@/lib/queries";
import { recordedKeys, recordedTurn } from "@/lib/run-replay";
import { sourceLabel } from "@/lib/run-sources";
import { getLatestTry } from "@/lib/run-tries";
import { toTranscriptMessages } from "@/lib/transcript";

export default async function TryRunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const run = await getRunForReview(id);
  const turn = run?.hasTranscript ? recordedTurn(run.input, run.output) : null;
  const message = turn?.conversation.at(-1);
  if (!run) notFound();
  if (!turn || !message)
    return (
      <PageHeader
        eyebrow={`Run · ${sourceLabel(run.source)}`}
        title="This run can no longer be repeated"
        description="Its messages are not stored, so there is nothing to send to the draft or to compare with."
      />
    );
  const latest = await getLatestTry(id);

  return (
    <div className="flex flex-col gap-6">
      <BreadcrumbTitle
        name={`${run.agentName} · ${run.createdAt.toLocaleDateString("en-US")}`}
      />
      <PageHeader
        eyebrow={`Run · ${sourceLabel(run.source)}`}
        title={`Try with ${run.agentName}'s draft`}
        description="Repeats the last message of this run with the draft, so you can compare the two answers."
        action={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`/agents/${run.agentId}`} />}
          >
            Edit draft
          </Button>
        }
      />
      <RunTry
        runId={id}
        message={message}
        earlierMessages={turn.conversation.length - 1}
        hasDraft={run.draftSavedAt !== null}
        agentActive={run.agentActive}
        recorded={recordedKeys(turn.recorded)}
        callsNotKept={run.toolCalls > 0 && turn.recorded.length === 0}
        outdated={
          latest !== null &&
          run.draftSavedAt !== null &&
          latest.createdAt.getTime() - latest.durationMs <
            run.draftSavedAt.getTime()
        }
        original={{
          answer: turn.answer,
          durationMs: run.durationMs,
          tokens: (run.inputTokens ?? 0) + (run.outputTokens ?? 0),
          error: run.error,
          evaluations: run.evaluations,
        }}
        latest={
          latest && {
            runId: latest.id,
            threadId: latest.threadId,
            answer: toTranscriptMessages(latest.output, "out"),
            durationMs: latest.durationMs,
            tokens: (latest.inputTokens ?? 0) + (latest.outputTokens ?? 0),
            error: latest.error,
            mcpFailures: latest.mcpFailures ?? [],
            evaluations: latest.evaluations,
          }
        }
      />
    </div>
  );
}
