"use client";

import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DraftChangesDialog } from "@/components/draft-changes-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Publication, PublicationHistory } from "@/lib/agent-publications";
import { changedFields, DRAFT_FIELD_LABEL } from "@/lib/draft-changes";
import { apiRequest } from "@/lib/mutate";
import type { AgentDraftEditor } from "@/lib/use-agent-draft";

function formatPublishedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function whatChanged({ changes }: Publication): string {
  if (changes === null) return "First version recorded";
  return changes.map((field) => DRAFT_FIELD_LABEL[field]).join(", ");
}

export function AgentHistory({
  agentId,
  draft,
  names,
  onLoaded,
}: {
  agentId: string;
  onLoaded: () => void;
  names: Record<string, string>;
  draft: Pick<
    AgentDraftEditor,
    "config" | "revision" | "pending" | "edit" | "catchUp"
  >;
}) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<PublicationHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Publication | null>(null);
  const [comparing, setComparing] = useState(false);

  async function handleOpen() {
    setOpen(true);
    setHistory(null);
    setError(null);
    try {
      await draft.catchUp(draft.revision);
      setHistory(
        await apiRequest<PublicationHistory>(
          `/api/agents/${agentId}/publications`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <Button variant="ghost" disabled={draft.pending} onClick={handleOpen}>
        <HistoryIcon />
        History
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Published versions</DialogTitle>
            <DialogDescription>
              Load one into the draft to go back to it. People keep getting the
              published agent until you publish.
            </DialogDescription>
          </DialogHeader>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!history && !error && (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
          {history?.publications.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing here yet. The next time you publish, the version it
              replaces is kept too.
            </p>
          )}
          <ul className="flex flex-col divide-y">
            {history?.publications.map((publication) => (
              <li
                key={publication.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0 flex-1 basis-64 text-sm">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {formatPublishedAt(publication.publishedAt)}
                    {publication.isPublished && (
                      <Badge variant="secondary">Published now</Badge>
                    )}
                  </p>
                  <p className="text-muted-foreground">
                    {whatChanged(publication)}
                    {publication.publishedBy &&
                      ` · by ${publication.publishedBy}`}
                  </p>
                </div>
                {changedFields(draft.config, publication.build).length === 0 ? (
                  <span className="text-sm text-muted-foreground">
                    In the editor
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setChosen(publication);
                      setOpen(false);
                      setComparing(true);
                    }}
                  >
                    Compare and load
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {chosen && (
        <DraftChangesDialog
          open={comparing}
          onOpenChange={setComparing}
          title={`Load the version from ${formatPublishedAt(chosen.publishedAt)}?`}
          description="It replaces what is in the editor. Tools, skills and collections come back as they are today, not as they were then."
          warning={
            chosen.leftOut.length > 0
              ? `Left out because they were deleted or are inactive: ${chosen.leftOut.join(", ")}.`
              : undefined
          }
          from={draft.config}
          to={chosen.build}
          names={{ ...names, ...history?.names }}
          confirmLabel="Load into the draft"
          onConfirm={() => {
            draft.edit(chosen.build);
            onLoaded();
            toast.success("Loaded into the draft. Try it, then publish it.");
          }}
        />
      )}
    </>
  );
}
