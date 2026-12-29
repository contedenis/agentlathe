"use client";

import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { AgentBuild } from "@/components/agent-build";
import {
  type AddressedNote,
  BuilderPanel,
  changedFields,
} from "@/components/builder-panel";
import { DraftBar } from "@/components/draft-bar";
import { AgentForm, type AgentFormValues } from "@/components/forms/agent-form";
import type { KnowledgeCatalogItem } from "@/components/forms/knowledge-picker";
import type { ToolPickerCatalogs } from "@/components/forms/tool-picker";
import { TabsContent } from "@/components/ui/tabs";
import type { DraftState } from "@/lib/agent-drafts";
import type { AgentDraft as AgentProposalDraft } from "@/lib/builder/proposal";
import { apiRequest } from "@/lib/mutate";
import type { ModelOption } from "@/lib/openrouter-models";
import type { DraftTests } from "@/lib/test-outcomes";
import { useAgentDraft } from "@/lib/use-agent-draft";

async function markApplied(notes: AddressedNote[]) {
  const outcomes = await Promise.allSettled(
    notes.map((note) =>
      apiRequest(`/api/runs/${note.runId}/fix-drafts/${note.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "applied" }),
      }),
    ),
  );
  const failed = outcomes.filter(
    (outcome) => outcome.status === "rejected",
  ).length;
  if (failed === 0)
    toast.success(
      notes.length === 1 ? "Note marked applied." : "Notes marked applied.",
    );
  else
    toast.error(
      `${notes.length - failed} of ${notes.length} notes marked applied; the rest could not be updated.`,
    );
}

export function AgentEditor({
  initial,
  state,
  tests,
  names,
  catalogs,
  collections,
  models,
  contextFallback,
  groups,
  acceptsImages,
  showMemoryKey,
  builderConfigured,
  builderOpen,
  children,
}: {
  initial: AgentFormValues;
  state: DraftState;
  tests: DraftTests;
  names: Record<string, string>;
  catalogs: ToolPickerCatalogs;
  collections: KnowledgeCatalogItem[];
  models: ModelOption[];
  contextFallback: number;
  groups: { id: string; name: string }[];
  acceptsImages: boolean;
  showMemoryKey: boolean;
  builderConfigured: boolean;
  builderOpen: boolean;
  children?: ReactNode;
}) {
  const draft = useAgentDraft(initial.id, state);
  const [builder, setBuilder] = useState(builderOpen);
  const [notes, setNotes] = useState<AddressedNote[]>([]);
  const [settings, setSettings] = useState<{
    proposed?: AgentProposalDraft;
    key: number;
  }>({ key: 0 });
  const settingsEdited = useRef(false);

  function loadProposal(
    proposal: AgentProposalDraft,
    answered: AddressedNote[],
  ) {
    const { name, description, memory } = proposal;
    const proposed = { name, description, memory };
    const inSettings = changedFields(initial, proposed);
    if (
      (draft.dirty || (inSettings.length > 0 && settingsEdited.current)) &&
      !window.confirm("Loading the proposal replaces what you did not save.")
    )
      return false;
    draft.edit({
      model: proposal.model ?? draft.config.model,
      systemPrompt: proposal.systemPrompt ?? draft.config.systemPrompt,
      maxSteps: proposal.maxSteps ?? draft.config.maxSteps,
      skillIds: proposal.skillIds ?? draft.config.skillIds,
      toolIds: proposal.toolIds ?? draft.config.toolIds,
      subAgentIds: proposal.subAgentIds ?? draft.config.subAgentIds,
      mcpTools:
        proposal.mcpTools?.map((tool) => ({
          ...tool,
          needsApproval: Boolean(tool.needsApproval),
        })) ?? draft.config.mcpTools,
      knowledge: proposal.knowledge ?? draft.config.knowledge,
    });
    setNotes(answered);
    if (inSettings.length > 0) {
      settingsEdited.current = false;
      setSettings(({ key }) => ({ proposed, key: key + 1 }));
    }
    toast.success("Proposal loaded into the draft. Try it, then publish it.", {
      description:
        inSettings.length > 0
          ? `Part of it is not in the draft: ${inSettings.join(", ")}. Review it in Settings and save it there.`
          : undefined,
    });
    return true;
  }

  function offerToCloseNotes() {
    if (notes.length === 0) return;
    toast(
      notes.length === 1
        ? "This change answered 1 open note."
        : `This change answered ${notes.length} open notes.`,
      {
        duration: 20_000,
        action: {
          label: "Mark applied",
          onClick: () => void markApplied(notes),
        },
      },
    );
    setNotes([]);
  }

  return (
    <>
      <TabsContent value="build" keepMounted className="mt-3">
        <AgentBuild
          agentId={initial.id}
          agentName={initial.name}
          agentSlug={initial.slug}
          acceptsImages={acceptsImages}
          showMemoryKey={showMemoryKey}
          draft={draft}
          catalogs={catalogs}
          collections={collections}
          models={models}
          contextFallback={contextFallback}
          bar={
            <DraftBar
              agentId={initial.id}
              agentName={initial.name}
              draft={draft}
              tests={tests}
              names={names}
              onPublished={offerToCloseNotes}
              onReplaced={() => setNotes([])}
            />
          }
          onOpenBuilder={() => setBuilder(true)}
        />
      </TabsContent>
      <TabsContent
        value="settings"
        keepMounted
        className="mt-3 flex flex-col gap-6"
        onChangeCapture={() => {
          settingsEdited.current = true;
        }}
      >
        <AgentForm
          key={settings.key}
          initial={initial}
          draft={settings.proposed}
          catalogs={catalogs}
          collections={collections}
          models={models}
          contextFallback={contextFallback}
          groups={groups}
          onSaved={() => {
            if (draft.changes.length === 0) offerToCloseNotes();
          }}
        />
        {children}
      </TabsContent>
      <BuilderPanel
        open={builder}
        onOpenChange={setBuilder}
        configured={builderConfigured}
        storageKey={`builder:${initial.id}`}
        agent={{
          id: initial.id,
          name: initial.name,
          current: { ...initial, ...draft.config },
        }}
        onLoadAgent={loadProposal}
      />
    </>
  );
}
