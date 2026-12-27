"use client";

import { MoreHorizontalIcon } from "lucide-react";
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
}: {
  agentId: string;
  isActive: boolean;
}) {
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
        <DeleteResourceButton
          endpoint={endpoint}
          resourceLabel="the agent"
          redirectTo="/agents"
          subtle
        />
      </PopoverContent>
    </Popover>
  );
}
