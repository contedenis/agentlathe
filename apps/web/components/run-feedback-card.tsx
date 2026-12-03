"use client";

import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/mutate";
import type { RunFeedbackView } from "@/lib/run-feedback";

export function RunFeedbackCard({
  runId,
  feedback,
}: {
  runId: string;
  feedback: RunFeedbackView;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const down = feedback.rating === "down";
  const reviewed = feedback.reviewedAt !== null;

  async function setReviewed(next: boolean) {
    setPending(true);
    try {
      await apiRequest(`/api/runs/${runId}/feedback`, {
        method: "PATCH",
        body: JSON.stringify({ reviewed: next }),
      });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-label="Feedback from the chat"
      className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 lg:shrink-0 ${
        down && !reviewed ? "border-destructive/40 bg-destructive/5" : ""
      }`}
    >
      {down ? (
        <ThumbsDownIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      ) : (
        <ThumbsUpIcon className="mt-0.5 size-4 shrink-0 text-primary" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <p>
          <span className="font-medium">{feedback.authorName}</span> rated this
          answer {down ? "down" : "up"} in the chat
          <span className="text-muted-foreground">
            {" · "}
            {feedback.updatedAt.toLocaleString("en-US")}
          </span>
        </p>
        {feedback.comment && (
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
            “{feedback.comment}”
          </p>
        )}
        {down && reviewed && (
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            Reviewed
            {feedback.reviewerName ? ` by ${feedback.reviewerName}` : ""}
            {feedback.reviewedAt &&
              ` · ${feedback.reviewedAt.toLocaleString("en-US")}`}
          </p>
        )}
      </div>
      {down && (
        <Button
          size="sm"
          variant={reviewed ? "ghost" : "outline"}
          disabled={pending}
          onClick={() => setReviewed(!reviewed)}
        >
          {reviewed ? "Reopen" : "Mark reviewed"}
        </Button>
      )}
    </section>
  );
}
