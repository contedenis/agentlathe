"use client";

import { useRouter } from "next/navigation";
import {
  type FocusEvent,
  type KeyboardEvent,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";
import { ModelCombobox } from "@/components/forms/model-combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { JudgeService } from "@/lib/judge";
import { apiRequest } from "@/lib/mutate";
import type { ModelOption } from "@/lib/provider-models";

export type AppSettings = {
  trackDashboardRuns: boolean;
  trackV1Runs: boolean;
  trackMcpRuns: boolean;
  trackScheduleRuns: boolean;
  trackChatRuns: boolean;
  agentRunTtlDays: number;
  transcriptTtlDays: number;
  judgeModel: string;
  builderModel: string | null;
};

export const SOURCES = [
  {
    key: "trackDashboardRuns",
    label: "Playground",
    hint: "Tries from an agent's Playground, drafts included.",
  },
  {
    key: "trackChatRuns",
    label: "Chat",
    hint: "Conversations in agentlathe's chat.",
  },
  { key: "trackV1Runs", label: "API /v1", hint: "OpenAI-compatible clients." },
  { key: "trackMcpRuns", label: "MCP", hint: "Agents exposed as MCP." },
  {
    key: "trackScheduleRuns",
    label: "Schedules",
    hint: "Runs started by a schedule.",
  },
] as const;

function ModelSetting({
  models,
  onChange,
  onCommit,
  ...field
}: {
  id: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  models: ModelOption[];
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const input = {
    ...field,
    className: "font-mono text-xs",
    onBlur: (e: FocusEvent<HTMLInputElement>) =>
      onCommit(e.currentTarget.value),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      const picking = e.currentTarget.hasAttribute("aria-activedescendant");
      if (e.key === "Enter" && !picking) e.currentTarget.blur();
    },
  };
  return models.length > 0 ? (
    <ModelCombobox
      {...input}
      models={models}
      required={false}
      onChange={onChange}
      onPick={onCommit}
    />
  ) : (
    <Input {...input} onChange={(e) => onChange(e.target.value)} />
  );
}

export function TrackingToggles({
  initial,
  judge,
  models,
  judgeModels,
}: {
  initial: AppSettings;
  judge: JudgeService;
  models: ModelOption[];
  judgeModels: ModelOption[];
}) {
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [ttlText, setTtlText] = useState(String(initial.agentRunTtlDays));
  const [transcriptTtlText, setTranscriptTtlText] = useState(
    String(initial.transcriptTtlDays),
  );
  const [judgeModelText, setJudgeModelText] = useState(initial.judgeModel);
  const [builderModelText, setBuilderModelText] = useState(
    initial.builderModel ?? "",
  );
  const [pending, startTransition] = useTransition();

  async function save(values: Partial<AppSettings>) {
    const previous = settings;
    setSettings({ ...settings, ...values });
    try {
      await apiRequest("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(values),
      });
      startTransition(() => router.refresh());
    } catch (err) {
      setSettings(previous);
      setTtlText(String(previous.agentRunTtlDays));
      setTranscriptTtlText(String(previous.transcriptTtlDays));
      setJudgeModelText(previous.judgeModel);
      setBuilderModelText(previous.builderModel ?? "");
      toast.error(
        err instanceof Error ? err.message : "Could not save the change.",
      );
    }
  }

  function commitTtl() {
    const parsed = Number.parseInt(ttlText, 10);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setTtlText(String(settings.agentRunTtlDays));
      toast.error("Retention must be an integer of 0 or more.");
      return;
    }
    if (parsed === settings.agentRunTtlDays) return;
    void save({ agentRunTtlDays: parsed });
  }

  function commitTranscriptTtl() {
    const parsed = Number.parseInt(transcriptTtlText, 10);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setTranscriptTtlText(String(settings.transcriptTtlDays));
      toast.error("Retention must be an integer of 0 or more.");
      return;
    }
    if (parsed === settings.transcriptTtlDays) return;
    void save({ transcriptTtlDays: parsed });
  }

  function commitJudgeModel(text: string) {
    const trimmed = text.trim();
    if (trimmed === "") {
      setJudgeModelText(settings.judgeModel);
      toast.error("The judge model cannot be empty.");
      return;
    }
    setJudgeModelText(trimmed);
    if (trimmed === settings.judgeModel) return;
    void save({ judgeModel: trimmed });
  }

  function commitBuilderModel(text: string) {
    const trimmed = text.trim();
    setBuilderModelText(trimmed);
    if (trimmed === (settings.builderModel ?? "")) return;
    void save({ builderModel: trimmed || null });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {SOURCES.map((source) => (
          <div
            key={source.key}
            className="flex items-center justify-between gap-4"
          >
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={source.key} className="cursor-pointer">
                {source.label}
              </Label>
              <span className="text-xs text-muted-foreground">
                {source.hint}
              </span>
            </div>
            <Switch
              id={source.key}
              checked={settings[source.key]}
              disabled={pending}
              onCheckedChange={(checked) => save({ [source.key]: checked })}
            />
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-1.5 border-t pt-4">
        <Label htmlFor="agentRunTtlDays">Retention (days)</Label>
        <Input
          id="agentRunTtlDays"
          type="number"
          min={0}
          value={ttlText}
          disabled={pending}
          onChange={(e) => setTtlText(e.target.value)}
          onBlur={commitTtl}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="max-w-[120px]"
        />
        <span className="text-xs text-muted-foreground">
          {settings.agentRunTtlDays === 0
            ? "0 = no limit, nothing is ever deleted."
            : `Runs older than ${settings.agentRunTtlDays} days are deleted automatically.`}
        </span>
      </div>

      <div className="flex flex-col gap-1.5 border-t pt-4">
        <Label htmlFor="transcriptTtlDays">Transcript retention (days)</Label>
        <Input
          id="transcriptTtlDays"
          type="number"
          min={0}
          value={transcriptTtlText}
          disabled={pending}
          onChange={(e) => setTranscriptTtlText(e.target.value)}
          onBlur={commitTranscriptTtl}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="max-w-[120px]"
        />
        <span className="text-xs text-muted-foreground">
          {settings.transcriptTtlDays === 0
            ? "0 = no limit, nothing is ever deleted."
            : `Transcripts older than ${settings.transcriptTtlDays} days are deleted automatically.`}
        </span>
      </div>

      <div className="flex flex-col gap-1.5 border-t pt-4">
        <Label htmlFor="judgeModel">Judge model</Label>
        <ModelSetting
          id="judgeModel"
          value={judgeModelText}
          models={judgeModels}
          placeholder={settings.judgeModel}
          disabled={pending}
          onChange={setJudgeModelText}
          onCommit={commitJudgeModel}
        />
        <span className="text-xs text-muted-foreground">
          {judge.known ? (
            <>
              Decision model used to judge runs against criteria, served by{" "}
              <span className="font-mono">{judge.host}</span>.
            </>
          ) : (
            <>
              <span className="font-mono">{judge.host}</span> is not known to
              serve decision models. If evaluating runs fails, set{" "}
              <span className="font-mono">JUDGE_URL</span> and{" "}
              <span className="font-mono">JUDGE_API_KEY</span> to an endpoint
              that does.
            </>
          )}
        </span>
      </div>

      <div className="flex flex-col gap-1.5 border-t pt-4">
        <Label htmlFor="builderModel">Builder model</Label>
        <ModelSetting
          id="builderModel"
          value={builderModelText}
          models={models}
          placeholder="none"
          disabled={pending}
          onChange={setBuilderModelText}
          onCommit={commitBuilderModel}
        />
        <span className="text-xs text-muted-foreground">
          Model the agent builder thinks with, by its ID at your provider. Empty
          turns the builder off. Pick a capable one: it writes system prompts.
        </span>
      </div>
    </div>
  );
}
