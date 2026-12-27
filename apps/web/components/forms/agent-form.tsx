"use client";

import {
  AGENT_SLUG_MAX_LENGTH,
  AGENT_SLUG_PATTERN,
  agentSlug,
} from "@agentlathe/db/naming";
import { ExternalLinkIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import {
  type AgentChatConfig,
  ChatAccessPicker,
  EMPTY_CHAT_CONFIG,
} from "@/components/forms/chat-access-picker";
import {
  type KnowledgeCatalogItem,
  KnowledgePicker,
} from "@/components/forms/knowledge-picker";
import { MemoryConfig } from "@/components/forms/memory-config";
import { ModelCombobox } from "@/components/forms/model-combobox";
import {
  type McpToolSelection,
  ToolPicker,
  type ToolPickerCatalogs,
} from "@/components/forms/tool-picker";
import { FieldHint } from "@/components/metric-hint";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { fmt } from "@/lib/format";
import type { KnowledgeLink } from "@/lib/knowledge-modes";
import {
  type AgentMemoryConfig,
  EMPTY_MEMORY_CONFIG,
  memoryConfigBody,
  memoryConfigError,
} from "@/lib/memory-settings";
import { apiRequest } from "@/lib/mutate";
import type { ModelOption } from "@/lib/openrouter-models";
import { useTokenCount } from "@/lib/use-token-count";

export const SystemPromptCanvas = dynamic(
  () =>
    import("@/components/forms/system-prompt-canvas").then(
      (mod) => mod.SystemPromptCanvas,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-y-0 right-0 z-50 w-[min(680px,100vw)] max-w-full border-l bg-popover p-4">
        <Skeleton className="h-full w-full" />
      </div>
    ),
  },
);

function GuideLink({ section, topic }: { section: string; topic: string }) {
  return (
    <CardAction>
      <Link
        href={`/guide#${section}`}
        target="_blank"
        rel="noopener"
        aria-label={`Guide: ${topic} (opens in a new tab)`}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        Guide
        <ExternalLinkIcon className="size-3" />
      </Link>
    </CardAction>
  );
}

export type AgentFormValues = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  model: string;
  systemPrompt: string | null;
  maxSteps: number | null;
  recordTraffic: boolean;
  autoEvaluate: boolean;
  skillIds: string[];
  toolIds: string[];
  subAgentIds: string[];
  mcpTools: McpToolSelection[];
  memory: AgentMemoryConfig;
  knowledge: KnowledgeLink[];
  chat?: AgentChatConfig;
  showReasoning?: boolean;
};

export function AgentForm({
  catalogs,
  collections,
  models,
  contextFallback,
  groups = [],
  initial,
  draft,
  onSaved,
}: {
  catalogs: ToolPickerCatalogs;
  collections: KnowledgeCatalogItem[];
  models: ModelOption[];
  contextFallback: number;
  groups?: { id: string; name: string }[];
  initial?: AgentFormValues;
  draft?: Partial<Omit<AgentFormValues, "id">>;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const mode = initial ? "edit" : "create";
  const start = { ...initial, ...draft };

  const [name, setName] = useState(start.name ?? "");
  const [slug, setSlug] = useState(
    start.slug ?? (start.name ? agentSlug(start.name) : ""),
  );
  const [slugTouched, setSlugTouched] = useState(
    mode === "edit" || Boolean(draft?.slug),
  );
  const [description, setDescription] = useState(start.description ?? "");
  const [model, setModel] = useState(start.model ?? "");
  const [systemPrompt, setSystemPrompt] = useState(start.systemPrompt ?? "");
  const [maxSteps, setMaxSteps] = useState(String(start.maxSteps ?? 20));
  const [recordTraffic, setRecordTraffic] = useState(
    start.recordTraffic ?? false,
  );
  const [autoEvaluate, setAutoEvaluate] = useState(start.autoEvaluate ?? true);
  const [skillIds, setSkillIds] = useState<string[]>(start.skillIds ?? []);
  const [toolIds, setToolIds] = useState<string[]>(start.toolIds ?? []);
  const [subAgentIds, setSubAgentIds] = useState<string[]>(
    start.subAgentIds ?? [],
  );
  const [mcpTools, setMcpTools] = useState<McpToolSelection[]>(
    start.mcpTools ?? [],
  );
  const [memory, setMemory] = useState<AgentMemoryConfig>(
    start.memory ?? EMPTY_MEMORY_CONFIG,
  );
  const [knowledge, setKnowledge] = useState<KnowledgeLink[]>(
    start.knowledge ?? [],
  );
  const [showReasoning, setShowReasoning] = useState(
    start.showReasoning ?? false,
  );
  const [chat, setChat] = useState<AgentChatConfig>(
    start.chat ?? EMPTY_CHAT_CONFIG,
  );
  const contextLength =
    models.find((option) => option.id === model)?.contextLength ??
    contextFallback;
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasMounted, setCanvasMounted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { tokens: promptTokens, loading: tokensLoading } = useTokenCount(
    mode === "create" ? systemPrompt : "",
    model,
  );

  function openCanvas() {
    setCanvasMounted(true);
    setCanvasOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsedMaxSteps = Number.parseInt(maxSteps, 10);
    if (!Number.isFinite(parsedMaxSteps) || parsedMaxSteps <= 0) {
      setError("Max steps must be a positive integer.");
      return;
    }

    const finalSlug = slug || agentSlug(name);
    if (!AGENT_SLUG_PATTERN.test(finalSlug)) {
      setError(
        "The ID may only contain lowercase letters, digits, dots, underscores and hyphens, and must start and end with a letter or digit.",
      );
      return;
    }

    const memoryError = memoryConfigError(memory);
    if (memoryError) {
      setError(memoryError);
      return;
    }

    setPending(true);
    const settings = {
      name,
      slug: finalSlug,
      description: description || null,
      recordTraffic,
      autoEvaluate,
      memory: memoryConfigBody(memory),
      chat,
      showReasoning,
    };
    try {
      if (mode === "create") {
        const created = await apiRequest<{ id: string }>("/api/agents", {
          method: "POST",
          body: JSON.stringify({
            ...settings,
            model,
            systemPrompt: systemPrompt || null,
            maxSteps: parsedMaxSteps,
            skillIds,
            toolIds,
            subAgentIds,
            mcpTools,
            knowledge,
          }),
        });
        toast.success("Agent created.");
        router.push(`/agents/${created.id}`);
      } else {
        await apiRequest(`/api/agents/${initial?.id}`, {
          method: "PATCH",
          body: JSON.stringify(settings),
        });
        toast.success("Settings saved. They apply now.");
        onSaved?.();
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      {mode === "edit" && (
        <p className="text-sm text-muted-foreground">
          These are not part of the draft: saving them takes effect at once.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
          <GuideLink section="first-agent" topic="your first agent" />
        </CardHeader>
        <CardContent className="flex flex-col gap-[18px]">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slugTouched) setSlug(agentSlug(e.target.value));
                }}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="slug">
                ID
                <span className="ml-1.5 font-normal text-muted-foreground">
                  — used as the /v1 model id and in the MCP URL
                </span>
              </Label>
              <Input
                id="slug"
                value={slug}
                maxLength={AGENT_SLUG_MAX_LENGTH}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="my-agent"
                className="font-mono"
                required
              />
            </div>
          </div>
          {mode === "create" && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="model">Model (provider slug)</Label>
                <FieldHint label="Model">
                  The model that answers, from your provider&apos;s catalog. Its
                  context size sets how much memory and knowledge fit in a run,
                  and its price is what each run costs.
                </FieldHint>
              </div>
              <ModelCombobox
                id="model"
                value={model}
                onChange={setModel}
                models={models}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="description">Description</Label>
              <FieldHint label="Description">
                This agent does not read it. Other agents read it to decide when
                to use this one as a sub-agent, and MCP clients show it as the
                description of its tool.
              </FieldHint>
            </div>
            <Textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {mode === "create" && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label>
                  System prompt
                  <span className="ml-1.5 font-normal text-muted-foreground">
                    — defines how the agent behaves
                  </span>
                </Label>
                <div className="relative overflow-hidden rounded-lg border bg-gradient-to-b from-card to-muted/30 p-3.5">
                  <span className="absolute inset-y-0 left-0 w-0.5 bg-primary/30" />
                  <div className="flex items-center justify-between gap-3">
                    <p
                      className={`font-mono text-[11px] text-muted-foreground${tokensLoading ? " opacity-50" : ""}`}
                    >
                      <span className="text-primary">~{fmt(promptTokens)}</span>{" "}
                      tokens · {fmt(systemPrompt.length)} chars
                    </p>
                    <Button type="button" size="sm" onClick={openCanvas}>
                      <ExternalLinkIcon />
                      Edit in canvas
                    </Button>
                  </div>
                  <button
                    type="button"
                    onClick={openCanvas}
                    className="mt-3 block w-full cursor-pointer text-left"
                  >
                    {systemPrompt ? (
                      <div className="relative max-h-28 overflow-hidden rounded-md border bg-background/60 p-3">
                        <div className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-muted-foreground">
                          {systemPrompt}
                        </div>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-background/90 to-transparent" />
                      </div>
                    ) : (
                      <div className="rounded-md border border-dashed bg-background/40 p-4 text-center text-[12px] text-muted-foreground">
                        No system prompt yet — click to write one.
                      </div>
                    )}
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="maxSteps">Max steps</Label>
                  <FieldHint label="Max steps">
                    A step is one call to the model, and each round of tool
                    calls takes one. The run ends when it reaches this number,
                    finished or not. Raise it for agents that chain many tools.
                  </FieldHint>
                </div>
                <Input
                  id="maxSteps"
                  type="number"
                  min={1}
                  max={200}
                  value={maxSteps}
                  onChange={(e) => setMaxSteps(e.target.value)}
                  required
                  className="max-w-[120px]"
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {mode === "create" && (
        <Card>
          <CardHeader>
            <CardTitle>Tools</CardTitle>
            <CardDescription>
              What the agent can do besides answering: call your APIs, use MCP
              tools, follow skills, or hand a task to another agent.
            </CardDescription>
            <GuideLink section="tools" topic="tools" />
          </CardHeader>
          <CardContent>
            <ToolPicker
              catalogs={catalogs}
              skillIds={skillIds}
              onSkillIdsChange={setSkillIds}
              toolIds={toolIds}
              onToolIdsChange={setToolIds}
              subAgentIds={subAgentIds}
              onSubAgentIdsChange={setSubAgentIds}
              mcpTools={mcpTools}
              onMcpToolsChange={setMcpTools}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Memory</CardTitle>
          <CardDescription>
            Notes the agent writes while it works and reads again in later runs.
            For documents you already have, use Knowledge.
          </CardDescription>
          <GuideLink section="memory" topic="memory" />
        </CardHeader>
        <CardContent>
          <MemoryConfig value={memory} onChange={setMemory} />
        </CardContent>
      </Card>

      {mode === "create" && (
        <Card>
          <CardHeader>
            <CardTitle>Knowledge</CardTitle>
            <CardDescription>
              Documents you upload for the agent to consult. It never changes
              them; for what it learns on its own, use Memory.
            </CardDescription>
            <GuideLink section="knowledge" topic="knowledge" />
          </CardHeader>
          <CardContent>
            <KnowledgePicker
              collections={collections}
              value={knowledge}
              onChange={setKnowledge}
              contextLength={contextLength}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Chat</CardTitle>
          <CardDescription>
            Who can talk to this agent in agentlathe's chat. Editors and admins
            always can.
          </CardDescription>
          <GuideLink section="chat" topic="the chat" />
        </CardHeader>
        <CardContent className="flex flex-col gap-[18px]">
          <ChatAccessPicker
            value={chat}
            onChange={setChat}
            groups={groups}
            memoryType={memory.type}
          />
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="showReasoning"
                checked={showReasoning}
                onCheckedChange={setShowReasoning}
              />
              <Label htmlFor="showReasoning">
                Show its reasoning in the chat
              </Label>
            </div>
            <p className="text-sm text-muted-foreground">
              When the model shares its reasoning, people see it folded above
              the answer. It often repeats the system prompt, skills and what
              tools returned, so leave it off unless they may read those.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recording and evaluation</CardTitle>
          <CardDescription>
            What is kept so you can review this agent, and whether a judge
            checks its runs.
          </CardDescription>
          <GuideLink section="review" topic="recording and evaluation" />
        </CardHeader>
        <CardContent className="flex flex-col gap-[18px]">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="recordTraffic"
                checked={recordTraffic}
                onCheckedChange={setRecordTraffic}
              />
              <Label htmlFor="recordTraffic">Record external traffic</Label>
            </div>
            <p className="text-sm text-muted-foreground">
              Stores the messages of the calls this agent answers through the
              API and MCP, so you can review them. Playground runs are always
              stored. Transcripts are kept unredacted.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Switch
                id="autoEvaluate"
                checked={autoEvaluate}
                onCheckedChange={setAutoEvaluate}
              />
              <Label htmlFor="autoEvaluate">
                Evaluate new runs automatically
              </Label>
            </div>
            <p className="text-sm text-muted-foreground">
              Judges every run with a stored transcript against this
              agent&apos;s criteria as soon as it ends. Criteria are managed in
              the Evaluation tab of the agent page; with none, nothing is
              judged.
            </p>
          </div>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending
            ? "Saving..."
            : mode === "create"
              ? "Create"
              : "Save settings"}
        </Button>
        {mode === "create" && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => router.back()}
          >
            Cancel
          </Button>
        )}
      </div>

      {canvasMounted && (
        <SystemPromptCanvas
          open={canvasOpen}
          onOpenChange={setCanvasOpen}
          value={systemPrompt}
          onChange={setSystemPrompt}
          model={model}
        />
      )}
    </form>
  );
}
