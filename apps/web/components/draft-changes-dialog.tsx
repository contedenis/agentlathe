"use client";

import type { AgentBuild } from "@agentlathe/db/constants";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ChangeField } from "@/components/version-dialogs";
import { describeChanges, removedApprovals } from "@/lib/draft-changes";

export function DraftChangesDialog({
  open,
  onOpenChange,
  title,
  description,
  warning,
  from,
  to,
  names,
  confirmLabel,
  disabled = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  warning?: string;
  from: AgentBuild;
  to: AgentBuild;
  names: Record<string, string>;
  confirmLabel: string;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    setError(null);
    onOpenChange(next);
  }

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {warning && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3">
            {warning}
          </p>
        )}
        {removedApprovals(from, to).map((tool) => (
          <p
            key={tool}
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 font-medium text-destructive"
          >
            Approval removed from {tool}: it will run without asking.
          </p>
        ))}
        {describeChanges(from, to, names).map((change) => (
          <div key={change.label} className="rounded-lg border p-3">
            <ChangeField field={change} />
          </div>
        ))}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => handleOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={pending || disabled} onClick={confirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
