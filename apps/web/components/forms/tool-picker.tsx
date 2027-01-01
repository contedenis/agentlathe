"use client";

import { EyeIcon, ShieldCheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { FieldHint } from "@/components/metric-hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest } from "@/lib/mutate";
import { useListFilter } from "@/lib/use-list-filter";
import {
  MCP_TOOL_FILTER_THRESHOLD,
  useMcpToolDiscovery,
} from "@/lib/use-mcp-tool-discovery";
import { cn } from "@/lib/utils";
import { McpDescriptionDialog } from "./mcp-description-dialog";

function SectionLabel({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Label>{label}</Label>
      <FieldHint label={label}>{children}</FieldHint>
    </div>
  );
}

type CatalogItem = { id: string; name: string };
type McpServerItem = CatalogItem & {
  readOnlyTools: string[];
  toolDescriptions: Map<string, string>;
};
export type McpToolSelection = {
  serverId: string;
  toolName: string;
  needsApproval?: boolean;
};

export type ToolPickerCatalogs = {
  skills: CatalogItem[];
  tools: CatalogItem[];
  mcpServers: McpServerItem[];
  subAgentCandidates: CatalogItem[];
};

function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

function CheckboxList({
  idPrefix,
  items,
  selectedIds,
  onChange,
  emptyLabel,
}: {
  idPrefix: string;
  items: CatalogItem[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-1.5">
      {items.map((item) => {
        const inputId = `${idPrefix}-${item.id}`;
        return (
          <div key={item.id} className="flex items-center gap-2">
            <Checkbox
              id={inputId}
              checked={selectedIds.includes(item.id)}
              onCheckedChange={() => onChange(toggleId(selectedIds, item.id))}
            />
            <Label htmlFor={inputId} className="font-normal">
              {item.name}
            </Label>
          </div>
        );
      })}
    </div>
  );
}

function McpServerSection({
  server,
  mcpTools,
  onMcpToolsChange,
}: {
  server: McpServerItem;
  mcpTools: McpToolSelection[];
  onMcpToolsChange: (tools: McpToolSelection[]) => void;
}) {
  const { state, discover } = useMcpToolDiscovery();
  const tools = state.status === "ready" ? state.tools : [];
  const { query, setQuery, filtered } = useListFilter(
    tools,
    (tool) => tool.name,
  );
  const selectedForServer = mcpTools.filter((t) => t.serverId === server.id);
  const [readOnlyTools, setReadOnlyTools] = useState(server.readOnlyTools);
  const [descriptions, setDescriptions] = useState(server.toolDescriptions);
  const [loadedServer, setLoadedServer] = useState(server);
  if (loadedServer !== server) {
    setLoadedServer(server);
    setReadOnlyTools(server.readOnlyTools);
    setDescriptions(server.toolDescriptions);
  }
  const [marking, setMarking] = useState(false);
  const saidToRead = tools
    .filter(
      (tool) =>
        tool.annotations?.readOnlyHint === true &&
        isMcpToolSelected(tool.name) &&
        !readOnlyTools.includes(tool.name),
    )
    .map((tool) => tool.name);

  async function markReadOnly(toolNames: string[], readOnly: boolean) {
    setMarking(true);
    try {
      await apiRequest("/api/mcp-tool-marks", {
        method: "PUT",
        body: JSON.stringify({ serverId: server.id, toolNames, readOnly }),
      });
      setReadOnlyTools((current) => [
        ...current.filter((name) => !toolNames.includes(name)),
        ...(readOnly ? toolNames : []),
      ]);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not mark the tool.",
      );
    } finally {
      setMarking(false);
    }
  }

  function describe(toolName: string, correction: string | null) {
    setDescriptions((current) => {
      const next = new Map(current);
      if (correction === null) next.delete(toolName);
      else next.set(toolName, correction);
      return next;
    });
  }

  function isMcpToolSelected(toolName: string) {
    return mcpTools.some(
      (t) => t.serverId === server.id && t.toolName === toolName,
    );
  }

  function toggleMcpTool(toolName: string) {
    onMcpToolsChange(
      isMcpToolSelected(toolName)
        ? mcpTools.filter(
            (t) => !(t.serverId === server.id && t.toolName === toolName),
          )
        : [...mcpTools, { serverId: server.id, toolName }],
    );
  }

  function toggleMcpApproval(toolName: string) {
    onMcpToolsChange(
      mcpTools.map((t) =>
        t.serverId === server.id && t.toolName === toolName
          ? { ...t, needsApproval: !t.needsApproval }
          : t,
      ),
    );
  }

  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium">{server.name}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={state.status === "loading"}
          onClick={() => discover({ serverId: server.id })}
        >
          {state.status === "loading" ? "Loading..." : "Load tools"}
        </Button>
      </div>

      {state.status === "error" && (
        <p className="mt-2 text-destructive">{state.message}</p>
      )}

      {state.status === "ready" && (
        <div className="mt-2">
          {tools.length > MCP_TOOL_FILTER_THRESHOLD && (
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tool..."
              className="mb-2 h-7"
            />
          )}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-1.5">
            {(() => {
              if (tools.length === 0) {
                return (
                  <p className="text-muted-foreground">
                    The server exposes no tools.
                  </p>
                );
              }
              if (filtered.length === 0) {
                return (
                  <p className="text-muted-foreground">
                    No tool matches "{query}".
                  </p>
                );
              }
              return filtered.map((tool) => {
                const inputId = `mcp-${server.id}-${tool.name}`;
                return (
                  <div
                    key={tool.name}
                    className="flex min-w-0 items-center gap-2"
                  >
                    <Checkbox
                      id={inputId}
                      checked={isMcpToolSelected(tool.name)}
                      onCheckedChange={() => toggleMcpTool(tool.name)}
                    />
                    <Label
                      htmlFor={inputId}
                      className="min-w-0 leading-snug font-normal [overflow-wrap:anywhere]"
                    >
                      {tool.name}
                    </Label>
                  </div>
                );
              });
            })()}
          </div>
        </div>
      )}

      {selectedForServer.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1">
            {selectedForServer.map((selection) => (
              <Badge
                key={selection.toolName}
                variant={selection.needsApproval ? "default" : "secondary"}
                className="max-w-full gap-1"
              >
                <span className="truncate">{selection.toolName}</span>
                <button
                  type="button"
                  aria-label={`Toggle approval for ${selection.toolName}`}
                  title={
                    selection.needsApproval
                      ? "Requires approval before running — click to disable"
                      : "Runs without approval — click to require it"
                  }
                  onClick={() => toggleMcpApproval(selection.toolName)}
                >
                  <ShieldCheckIcon aria-hidden className="size-3" />
                </button>
                <button
                  type="button"
                  disabled={marking}
                  aria-pressed={readOnlyTools.includes(selection.toolName)}
                  aria-label={`${selection.toolName} only reads`}
                  title={
                    readOnlyTools.includes(selection.toolName)
                      ? "Only reads: test cases can call it for real — click if it changes something"
                      : "Not marked as only reading: test cases simulate it — click if it changes nothing"
                  }
                  onClick={() =>
                    markReadOnly(
                      [selection.toolName],
                      !readOnlyTools.includes(selection.toolName),
                    )
                  }
                >
                  <EyeIcon
                    aria-hidden
                    className={cn(
                      "size-3",
                      !readOnlyTools.includes(selection.toolName) &&
                        "opacity-35",
                    )}
                  />
                </button>
                <McpDescriptionDialog
                  server={server}
                  toolName={selection.toolName}
                  offered={state.status === "ready" ? state.tools : null}
                  correction={descriptions.get(selection.toolName) ?? null}
                  onSaved={(correction) =>
                    describe(selection.toolName, correction)
                  }
                />
                <button
                  type="button"
                  aria-label={`Remove ${selection.toolName}`}
                  onClick={() => toggleMcpTool(selection.toolName)}
                >
                  ×
                </button>
              </Badge>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Click the shield to require approval before a tool runs. Highlighted
            tools ask first. Click the eye if a tool only reads, so test cases
            can call it, and the pencil to correct the description the agent
            gets: both are saved at once, for every agent.
          </p>
          {saidToRead.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-xs [overflow-wrap:anywhere]">
              The server says these only read: {saidToRead.join(", ")}.
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={marking}
                onClick={() => markReadOnly(saidToRead, true)}
              >
                Mark them
              </Button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolPicker({
  catalogs,
  skillIds,
  onSkillIdsChange,
  toolIds,
  onToolIdsChange,
  subAgentIds,
  onSubAgentIdsChange,
  mcpTools,
  onMcpToolsChange,
}: {
  catalogs: ToolPickerCatalogs;
  skillIds: string[];
  onSkillIdsChange: (ids: string[]) => void;
  toolIds: string[];
  onToolIdsChange: (ids: string[]) => void;
  subAgentIds: string[];
  onSubAgentIdsChange: (ids: string[]) => void;
  mcpTools: McpToolSelection[];
  onMcpToolsChange: (tools: McpToolSelection[]) => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <SectionLabel label="Skills">
          Instructions the agent loads only when it needs them: every run sees
          their names and descriptions, not their text. A skill with a script
          also gives the agent a tool that runs it.
        </SectionLabel>
        <CheckboxList
          idPrefix="skill"
          items={catalogs.skills}
          selectedIds={skillIds}
          onChange={onSkillIdsChange}
          emptyLabel="No active skills."
        />
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel label="HTTP tools">
          Each one posts the agent&apos;s input to a URL of yours and hands the
          response back to it. The agent picks one by its description.
        </SectionLabel>
        <CheckboxList
          idPrefix="tool"
          items={catalogs.tools}
          selectedIds={toolIds}
          onChange={onToolIdsChange}
          emptyLabel="No active HTTP tools."
        />
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel label="Sub-agents">
          Other agents this one can hand a task to. They get only the task, not
          the conversation, and their description tells this agent when to use
          them. Tools that need approval are denied inside them.
        </SectionLabel>
        <CheckboxList
          idPrefix="subagent"
          items={catalogs.subAgentCandidates}
          selectedIds={subAgentIds}
          onChange={onSubAgentIdsChange}
          emptyLabel="No other active agents available as sub-agents."
        />
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel label="MCP tools">
          Tools from the MCP servers you registered, picked one by one: a tool
          added to a server later never reaches the agent by itself. The shield
          on a selected tool makes it ask for approval.
        </SectionLabel>
        {catalogs.mcpServers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active MCP servers.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {catalogs.mcpServers.map((server) => (
              <McpServerSection
                key={server.id}
                server={server}
                mcpTools={mcpTools}
                onMcpToolsChange={onMcpToolsChange}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
