"use client";

import { MCP_TOOL_DESCRIPTION_MAX_LENGTH } from "@agentlathe/db/constants";
import { PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type RefObject, useRef, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmt } from "@/lib/format";
import { apiRequest } from "@/lib/mutate";
import type { DiscoveredTool } from "@/lib/use-mcp-tool-discovery";
import { cn } from "@/lib/utils";

type McpTool = {
  server: { id: string; name: string };
  toolName: string;
  offered: DiscoveredTool[] | null;
  correction: string | null;
};

function ServerDescription({ server, toolName, offered }: McpTool) {
  const tool = offered?.find(({ name }) => name === toolName);
  if (tool?.description)
    return (
      <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs break-words whitespace-pre-wrap">
        {tool.description}
      </p>
    );
  return (
    <p className="text-xs break-words text-muted-foreground">
      {!offered
        ? `Not loaded yet. Close this and press Load tools on ${server.name} to see it here.`
        : tool
          ? "The server gives no description for this tool."
          : "The server does not offer this tool any more."}
    </p>
  );
}

function DescriptionForm({
  textRef,
  saving,
  onSaved,
  onClose,
  ...tool
}: McpTool & {
  textRef: RefObject<HTMLTextAreaElement | null>;
  saving: RefObject<boolean>;
  onSaved: (correction: string | null) => void;
  onClose: () => void;
}) {
  const { server, toolName, correction } = tool;
  const [text, setText] = useState(correction ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = text.trim() || null;
  const length = typed?.length ?? 0;
  const tooLong = length > MCP_TOOL_DESCRIPTION_MAX_LENGTH;

  async function save(description: string | null) {
    setError(null);
    setPending(true);
    saving.current = true;
    try {
      await apiRequest("/api/mcp-tool-marks", {
        method: "PUT",
        body: JSON.stringify({ serverId: server.id, toolName, description }),
      });
      toast.success(
        description === null
          ? `${toolName} uses the server's description again.`
          : `Description of ${toolName} saved.`,
      );
      onSaved(description);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save the description.",
      );
      setPending(false);
    } finally {
      saving.current = false;
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-8 leading-snug break-words">
          Description of <span className="font-mono">{toolName}</span>
        </DialogTitle>
        <DialogDescription>
          The agent decides when to call the tool by its description. Saving
          changes it at once for every agent that uses this tool, without going
          through the draft. The server is not touched.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-1.5">
        <h3 className="text-sm leading-none font-medium">From the server</h3>
        <ServerDescription {...tool} />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="mcp-description">Your correction</Label>
        <Textarea
          id="mcp-description"
          ref={textRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-28"
          aria-invalid={tooLong}
          aria-describedby="mcp-description-hint"
          placeholder="Say what the tool does and when to use it."
        />
        <p
          id="mcp-description-hint"
          className={cn(
            "text-xs text-muted-foreground",
            tooLong && "text-destructive",
          )}
        >
          {fmt(length)} of {fmt(MCP_TOOL_DESCRIPTION_MAX_LENGTH)} characters.
          {tooLong
            ? " Shorten it to save."
            : " It replaces the server's text. Leave it empty to use the server's."}
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm break-words text-destructive">
          {error}
        </p>
      )}

      <DialogFooter>
        {correction !== null && (
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            disabled={pending}
            onClick={() => save(null)}
          >
            Use the server&apos;s
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="button"
          disabled={pending || tooLong || typed === correction}
          onClick={() => save(typed)}
        >
          {pending ? "Saving..." : "Save"}
        </Button>
      </DialogFooter>
    </>
  );
}

export function McpDescriptionDialog({
  onSaved,
  ...tool
}: McpTool & { onSaved: (correction: string | null) => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const saving = useRef(false);
  const corrected = tool.correction !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) =>
        saving.current ? details.cancel() : setOpen(next)
      }
    >
      <DialogTrigger
        aria-label={`Correct the description of ${tool.toolName}${corrected ? " (edited)" : ""}`}
        title={
          corrected
            ? "The agent gets your description, not the server's — click to edit it"
            : "The agent gets the server's description — click to correct it"
        }
        className="-m-1 flex items-center gap-1 rounded-sm p-1 focus-visible:-outline-offset-2"
      >
        <PencilIcon
          aria-hidden
          className={cn("size-3", !corrected && "opacity-35")}
        />
        {corrected && "edited"}
      </DialogTrigger>
      <DialogContent
        initialFocus={textRef}
        className="max-h-[90vh] overflow-y-auto *:min-w-0 sm:max-w-lg"
      >
        <DescriptionForm
          {...tool}
          textRef={textRef}
          saving={saving}
          onClose={() => setOpen(false)}
          onSaved={(correction) => {
            onSaved(correction);
            setOpen(false);
            router.refresh();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
