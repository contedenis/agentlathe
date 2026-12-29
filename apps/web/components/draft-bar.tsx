"use client";

import { type ReactNode, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AgentHistory } from "@/components/agent-history";
import { ConfirmDialog } from "@/components/chat/confirm-dialog";
import { DraftChangesDialog } from "@/components/draft-changes-dialog";
import { Button } from "@/components/ui/button";
import { DRAFT_FIELD_LABEL } from "@/lib/draft-changes";
import { type DraftTests, publishWarning } from "@/lib/test-outcomes";
import type { AgentDraftEditor } from "@/lib/use-agent-draft";
import { cn } from "@/lib/utils";

const neverChanges = () => () => {};

function formatSavedAt(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  if (date.toDateString() === new Date().toDateString()) return `at ${time}`;
  const day = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  return `on ${day} at ${time}`;
}

function SavedAt({ value }: { value: string }) {
  return useSyncExternalStore(
    neverChanges,
    () => ` ${formatSavedAt(value)}`,
    () => "",
  );
}

function countOf(changes: number): string {
  if (changes === 0) return "no changes";
  return `${changes} ${changes === 1 ? "change" : "changes"}`;
}

function Notice({
  children,
  actions,
}: {
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm">
      <p>{children}</p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function DraftBar({
  agentId,
  agentName,
  draft,
  tests,
  names,
  onPublished,
  onReplaced,
}: {
  agentId: string;
  agentName: string;
  draft: AgentDraftEditor;
  tests: DraftTests;
  names: Record<string, string>;
  onPublished: () => void;
  onReplaced: () => void;
}) {
  const [dialog, setDialog] = useState<"discard" | "publish" | "theirs" | null>(
    null,
  );
  const { changes, dirty, exists, pending, published, theirs } = draft;
  const count = countOf(changes.length);
  const blocked = theirs !== null || draft.conflicts.length > 0;
  const theirName = theirs?.draft?.savedBy ?? "Someone else";

  function dialogProps(name: typeof dialog) {
    return {
      open: dialog === name,
      onOpenChange: (open: boolean) => setDialog(open ? name : null),
    };
  }

  function handleTakeTheirs() {
    draft.takeTheirs();
    onReplaced();
  }

  async function handleSave() {
    try {
      await draft.save();
      toast.success("Draft saved.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save the draft.",
      );
    }
  }

  return (
    <>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3",
          exists && "border-warning/40",
        )}
      >
        <p
          className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground"
          aria-live="polite"
        >
          {!exists ? (
            <>
              <strong className="font-medium text-foreground">No draft.</strong>{" "}
              This is what people get now. Your edits start a draft; nothing
              changes for them until you publish.
            </>
          ) : dirty ? (
            <>
              <strong className="font-medium text-warning">
                Draft · unsaved changes
              </strong>{" "}
              {count} so far. People still get the published agent.
            </>
          ) : (
            <>
              <strong className="font-medium text-warning">
                Draft · {count}
              </strong>{" "}
              · saved{draft.savedBy && ` by ${draft.savedBy}`}
              {draft.savedAt && <SavedAt value={draft.savedAt} />}. People still
              get the published agent.
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <AgentHistory
            agentId={agentId}
            draft={draft}
            names={names}
            onLoaded={onReplaced}
          />
          {exists && (
            <Button
              variant="ghost"
              disabled={pending || theirs !== null}
              onClick={() => setDialog("discard")}
            >
              Discard
            </Button>
          )}
          <Button
            variant="outline"
            disabled={pending || !dirty || theirs !== null}
            onClick={handleSave}
          >
            Save draft
          </Button>
          <Button
            disabled={pending || changes.length === 0 || theirs !== null}
            onClick={() => setDialog("publish")}
          >
            Review and publish
          </Button>
        </div>
      </div>

      {theirs?.draft && (
        <Notice
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog("theirs")}
              >
                See their changes
              </Button>
              <Button size="sm" onClick={handleTakeTheirs}>
                Replace mine with theirs
              </Button>
            </>
          }
        >
          <strong className="font-medium">
            {theirName} saved a newer draft
            <SavedAt value={theirs.draft.savedAt} />.
          </strong>{" "}
          {dirty
            ? "Your edits are still here but not saved."
            : "You are looking at an older one."}
        </Notice>
      )}

      {draft.moved.length > 0 && (
        <Notice>
          <strong className="font-medium">
            The published agent changed after this draft started:
          </strong>{" "}
          {draft.moved
            .map((field) =>
              field === "model" || field === "maxSteps"
                ? `${DRAFT_FIELD_LABEL[field]} ${draft.startedFrom[field]} → ${published[field]}`
                : DRAFT_FIELD_LABEL[field],
            )
            .join(", ")}
          . Publishing keeps that change.
        </Notice>
      )}

      {draft.conflicts.map((field) => (
        <Notice
          key={field}
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => draft.resolve(field, "draft")}
              >
                Use the draft&apos;s
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => draft.resolve(field, "published")}
              >
                Use the published one
              </Button>
            </>
          }
        >
          <strong className="font-medium">
            {DRAFT_FIELD_LABEL[field]} changed in both.
          </strong>{" "}
          Choose which one to publish.
        </Notice>
      ))}

      <ConfirmDialog
        {...dialogProps("discard")}
        title="Discard the draft"
        description="Its changes are lost for everyone who edits this agent. The published agent does not change."
        confirmLabel="Discard draft"
        onConfirm={async () => {
          await draft.discard();
          onReplaced();
        }}
      />
      <DraftChangesDialog
        {...dialogProps("publish")}
        title={`Publish ${count} to ${agentName}?`}
        description={
          draft.conflicts.length > 0
            ? `Changed in both: ${draft.conflicts.map((field) => DRAFT_FIELD_LABEL[field]).join(", ")}. Compare, then close this and choose which one to publish.`
            : "People in the chat, the API, MCP and schedules get this from their next message or run."
        }
        warning={publishWarning(tests, draft)}
        from={published}
        to={draft.config}
        names={names}
        confirmLabel="Publish"
        disabled={blocked}
        onConfirm={async () => {
          await draft.publish();
          toast.success("Published. Everyone now gets this version.");
          onPublished();
        }}
      />
      {theirs?.draft && (
        <DraftChangesDialog
          {...dialogProps("theirs")}
          title={`From your draft to the one ${theirName} saved`}
          description="What changes if you replace yours with theirs. Your edits are lost."
          from={draft.config}
          to={theirs.draft.config}
          names={names}
          confirmLabel="Replace mine with theirs"
          onConfirm={handleTakeTheirs}
        />
      )}
    </>
  );
}
