"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useCurrentRole } from "@/components/current-role";
import { DeleteResourceButton } from "@/components/delete-resource-button";
import { ToggleActiveButton } from "@/components/toggle-active-button";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function AgentActionsMenu({
  agentId,
  isActive,
  wasUsed,
}: {
  agentId: string;
  isActive: boolean;
  wasUsed: boolean;
}) {
  const canDelete = useCurrentRole() === "admin" || !wasUsed;
  const endpoint = `/api/agents/${agentId}`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="icon" aria-label="More actions" />
        }
      >
        <MoreHorizontalIcon />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-40 gap-0.5 p-1">
        <ToggleActiveButton
          endpoint={endpoint}
          isActive={isActive}
          variant="ghost"
        />
        {canDelete ? (
          <DeleteResourceButton
            endpoint={endpoint}
            resourceLabel="the agent"
            redirectTo="/agents"
            description="This also deletes its runs, metrics, memory, criteria, test cases, schedules and history. It cannot be undone. If you only want it to stop being used, use Deactivate instead."
            subtle
          />
        ) : (
          <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
            It was used outside the Playground: only an admin can delete it.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
