"use client";

import { ChevronRightIcon, PlugIcon } from "lucide-react";
import Link from "next/link";
import { ApiEndpoint } from "@/components/api-endpoint";
import { McpEndpoint } from "@/components/mcp-endpoint";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function ConnectMenu({
  agents,
}: {
  agents: { id: string; name: string; slug: string }[];
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground data-[popup-open]:bg-sidebar-accent data-[popup-open]:text-sidebar-foreground"
          />
        }
      >
        <PlugIcon className="size-4" />
        Connect
        <ChevronRightIcon className="ml-auto size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent side="right" align="end" className="w-72">
        <McpEndpoint agents={agents} />
        <ApiEndpoint />
        <p className="px-1 text-[11.5px] leading-relaxed text-muted-foreground">
          Both need an API key: create one under{" "}
          <Link
            href="/api-keys"
            className="text-foreground underline underline-offset-2"
          >
            API keys
          </Link>
          . Each agent&apos;s Connect tab has snippets ready to paste.
        </p>
      </PopoverContent>
    </Popover>
  );
}
