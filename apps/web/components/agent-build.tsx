"use client";

import { CHARS_PER_TOKEN } from "@agentlathe/db/constants";
import { Maximize2Icon, SparklesIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { AgentPlayground } from "@/components/agent-playground";
import { SystemPromptCanvas } from "@/components/forms/agent-form";
import {
  type KnowledgeCatalogItem,
  KnowledgePicker,
} from "@/components/forms/knowledge-picker";
import { ModelCombobox } from "@/components/forms/model-combobox";
import {
  ToolPicker,
  type ToolPickerCatalogs,
} from "@/components/forms/tool-picker";
import { FieldHint } from "@/components/metric-hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { DraftField } from "@/lib/draft-changes";
import { fmt } from "@/lib/format";
import type { ModelOption } from "@/lib/openrouter-models";
import { type AgentDraftEditor, MAX_STEPS } from "@/lib/use-agent-draft";
import { cn } from "@/lib/utils";

const PANE = "flex h-[68vh] min-h-[32rem] min-w-0 flex-col gap-2";
const SECTION = "min-h-0 overflow-y-auto rounded-xl border bg-card p-4";

const SECTION_FIELDS: Record<string, DraftField[]> = {
  Prompt: ["model", "maxSteps", "systemPrompt"],
  Tools: ["skillIds", "toolIds", "mcpTools", "subAgentIds"],
  Knowledge: ["knowledge"],
};

function PromptSection({
  draft,
  models,
  onExpand,
  onOpenBuilder,
}: {
  draft: AgentDraftEditor;
  models: ModelOption[];
  onExpand: () => void;
  onOpenBuilder: () => void;
}) {
  const { config, edit } = draft;
  const systemPrompt = config.systemPrompt ?? "";

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="build-model">Model</Label>
            <FieldHint label="Model">
              The model that answers, from your provider&apos;s catalog. Its
              context size sets how much memory and knowledge fit in a run, and
              its price is what each run costs.
            </FieldHint>
          </div>
          <ModelCombobox
            id="build-model"
            value={config.model}
            onChange={(model) => edit({ model })}
            models={models}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="build-max-steps">Max steps</Label>
            <FieldHint label="Max steps">
              A step is one call to the model, and each round of tool calls
              takes one. The run ends when it reaches this number, finished or
              not. Raise it for agents that chain many tools.
            </FieldHint>
          </div>
          <Input
            id="build-max-steps"
            type="number"
            min={1}
            max={MAX_STEPS}
            value={Number.isNaN(config.maxSteps) ? "" : config.maxSteps}
            onChange={(event) => edit({ maxSteps: event.target.valueAsNumber })}
          />
        </div>
      </div>
      <div className="flex min-h-48 flex-1 flex-col gap-1.5">
        <Label htmlFor="build-system-prompt">System prompt</Label>
        <Textarea
          id="build-system-prompt"
          value={systemPrompt}
          onChange={(event) =>
            edit({ systemPrompt: event.target.value || null })
          }
          className="field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] text-muted-foreground">
          ~{fmt(Math.ceil(systemPrompt.length / CHARS_PER_TOKEN))} tokens
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={onExpand}
        >
          <Maximize2Icon />
          Expand
        </Button>
        <Button size="sm" variant="outline" onClick={onOpenBuilder}>
          <SparklesIcon />
          Improve with builder
        </Button>
      </div>
    </div>
  );
}

function chatNote(draft: AgentDraftEditor): string {
  if (draft.theirs) return "The draft cannot run until you take the newer one.";
  if (!draft.exists)
    return "No draft yet: you are testing what people get now.";
  return draft.dirty
    ? "Sending saves the draft. Its tools run for real."
    : "Tools run for real. The draft saves nothing to memory.";
}

export function AgentBuild({
  agentId,
  agentName,
  agentSlug,
  acceptsImages,
  showMemoryKey,
  draft,
  catalogs,
  collections,
  models,
  contextFallback,
  bar,
  onOpenBuilder,
}: {
  agentId: string;
  agentName: string;
  agentSlug: string;
  acceptsImages: boolean;
  showMemoryKey: boolean;
  draft: AgentDraftEditor;
  catalogs: ToolPickerCatalogs;
  collections: KnowledgeCatalogItem[];
  models: ModelOption[];
  contextFallback: number;
  bar: ReactNode;
  onOpenBuilder: () => void;
}) {
  const [pane, setPane] = useState<"Edit" | "Test">("Edit");
  const [canvas, setCanvas] = useState<"unopened" | "open" | "closed">(
    "unopened",
  );
  const { config, edit } = draft;
  const agent = { agentId, agentName, agentSlug, showMemoryKey };
  const contextLength =
    models.find((option) => option.id === config.model)?.contextLength ??
    contextFallback;

  return (
    <div className="flex flex-col gap-3">
      {bar}
      <div className="@container flex flex-col gap-3">
        <div className="flex h-8 w-full rounded-lg bg-muted p-0.5 ring-1 ring-foreground/15 @4xl:hidden">
          {(["Edit", "Test"] as const).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={pane === name}
              onClick={() => setPane(name)}
              className="flex-1 rounded-md text-sm font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {name}
            </button>
          ))}
        </div>
        <div className="grid gap-4 @4xl:grid-cols-2">
          <Tabs
            defaultValue="Prompt"
            className={cn(PANE, pane !== "Edit" && "hidden @4xl:flex")}
          >
            <TabsList aria-label="What to edit">
              {Object.entries(SECTION_FIELDS).map(([name, fields]) => (
                <TabsTrigger key={name} value={name} className="px-3">
                  {name}{" "}
                  {fields.some((field) => draft.changes.includes(field)) && (
                    <span
                      role="img"
                      aria-label="changed"
                      title="Changed"
                      className="size-1.5 rounded-full bg-warning"
                    />
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="Prompt" keepMounted className={SECTION}>
              <PromptSection
                draft={draft}
                models={models}
                onExpand={() => setCanvas("open")}
                onOpenBuilder={onOpenBuilder}
              />
            </TabsContent>
            <TabsContent value="Tools" keepMounted className={SECTION}>
              <p className="mb-4 text-sm text-muted-foreground">
                The draft chooses which ones the agent uses. Editing a tool or
                skill itself still changes it at once for every agent that has
                it.
              </p>
              <ToolPicker
                catalogs={catalogs}
                skillIds={config.skillIds}
                onSkillIdsChange={(skillIds) => edit({ skillIds })}
                toolIds={config.toolIds}
                onToolIdsChange={(toolIds) => edit({ toolIds })}
                subAgentIds={config.subAgentIds}
                onSubAgentIdsChange={(subAgentIds) => edit({ subAgentIds })}
                mcpTools={config.mcpTools}
                onMcpToolsChange={(mcpTools) =>
                  edit({
                    mcpTools: mcpTools.map((tool) => ({
                      ...tool,
                      needsApproval: Boolean(tool.needsApproval),
                    })),
                  })
                }
              />
            </TabsContent>
            <TabsContent value="Knowledge" keepMounted className={SECTION}>
              <p className="mb-4 text-sm text-muted-foreground">
                Documents you upload for the agent to consult. It never changes
                them; for what it learns on its own, use memory, in Settings.
              </p>
              <KnowledgePicker
                collections={collections}
                value={config.knowledge}
                onChange={(knowledge) => edit({ knowledge })}
                contextLength={contextLength}
              />
            </TabsContent>
          </Tabs>
          <Tabs
            defaultValue="draft"
            className={cn(PANE, pane !== "Test" && "hidden @4xl:flex")}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Test with</span>
              <TabsList aria-label="Test with">
                <TabsTrigger value="draft" className="px-3">
                  Draft
                </TabsTrigger>
                <TabsTrigger value="published" className="px-3">
                  Published
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="draft" keepMounted className="min-h-0">
              <AgentPlayground
                {...agent}
                draft={draft}
                footnote={chatNote(draft)}
              />
            </TabsContent>
            <TabsContent value="published" keepMounted className="min-h-0">
              <AgentPlayground
                {...agent}
                acceptsImages={acceptsImages}
                footnote="You are testing what people get now."
              />
            </TabsContent>
          </Tabs>
        </div>
      </div>
      {canvas !== "unopened" && (
        <SystemPromptCanvas
          open={canvas === "open"}
          onOpenChange={(open) => setCanvas(open ? "open" : "closed")}
          value={config.systemPrompt ?? ""}
          onChange={(value) => edit({ systemPrompt: value || null })}
          model={config.model}
        />
      )}
    </div>
  );
}
