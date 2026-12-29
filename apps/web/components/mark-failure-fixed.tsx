"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { apiRequest } from "@/lib/mutate";

export function MarkFailureFixed({
  agentId,
  failure,
}: {
  agentId: string;
  failure: { id: string; name: string };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleFixed() {
    setPending(true);
    try {
      await apiRequest(`/api/agents/${agentId}/failures/${failure.id}/fixed`, {
        method: "POST",
      });
      toast.success("Marked as fixed.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save the change.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="ghost" />}>
        Mark as fixed
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark as fixed</DialogTitle>
          <DialogDescription>
            "{failure.name}" leaves this list, and comes back if it happens in a
            new run. Its open notes are marked as applied and its thumbs down as
            reviewed. Its test cases stay.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={pending} onClick={handleFixed}>
            {pending ? "Saving…" : "Mark as fixed"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
