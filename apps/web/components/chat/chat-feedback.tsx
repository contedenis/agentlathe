"use client";

import { RUN_FEEDBACK_COMMENT_MAX_LENGTH } from "@agentlathe/db/constants";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import type { ChatFeedback } from "@/lib/run-feedback";
import { cn } from "@/lib/utils";

export function FeedbackButtons({
  chatId,
  messageId,
  initial,
}: {
  chatId: string;
  messageId: string;
  initial: ChatFeedback;
}) {
  const [feedback, setFeedback] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const endpoint = `/api/chats/${chatId}/messages/${encodeURIComponent(messageId)}/feedback`;

  async function save(next: ChatFeedback) {
    setPending(true);
    try {
      const res = next.rating
        ? await fetch(endpoint, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              rating: next.rating,
              comment: next.comment ?? undefined,
            }),
          })
        : await fetch(endpoint, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          typeof body.error === "string" ? body.error : `${res.status}`,
        );
      }
      setFeedback(next);
      return true;
    } catch (err) {
      toast.error(
        `Your feedback was not saved: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submitDown(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await save({ rating: "down", comment: comment.trim() || null }))
      setAsking(false);
  }

  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Good answer"
        aria-pressed={feedback.rating === "up"}
        title="Good answer"
        disabled={pending}
        className={cn(
          "text-muted-foreground",
          feedback.rating === "up" && "text-primary",
        )}
        onClick={() =>
          save(
            feedback.rating === "up"
              ? { rating: null, comment: null }
              : { rating: "up", comment: null },
          )
        }
      >
        <ThumbsUpIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Bad answer"
        aria-pressed={feedback.rating === "down"}
        title={feedback.comment ?? "Bad answer"}
        disabled={pending}
        className={cn(
          "text-muted-foreground",
          feedback.rating === "down" && "text-destructive",
        )}
        onClick={() => {
          if (feedback.rating === "down") {
            save({ rating: null, comment: null });
            return;
          }
          setComment("");
          setAsking(true);
        }}
      >
        <ThumbsDownIcon />
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <form onSubmit={submitDown} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>What went wrong?</DialogTitle>
              <DialogDescription>
                Your rating and comment go to the people who maintain this
                agent, with this conversation.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="feedback-comment">Comment (optional)</Label>
              <Textarea
                id="feedback-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                maxLength={RUN_FEEDBACK_COMMENT_MAX_LENGTH}
                placeholder="It got the date wrong, it ignored my question…"
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setAsking(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                Send
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
