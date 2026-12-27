"use client";

import type { AgentBuild } from "@agentlathe/db/constants";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { DraftState } from "./agent-drafts";
import {
  changedFields,
  copyField,
  type DraftField,
  rebaseDraft,
} from "./draft-changes";
import { apiRequest, RequestError } from "./mutate";

export const MAX_STEPS = 200;

function problemOf(config: AgentBuild): string | null {
  if (!config.model.trim()) return "The draft needs a model.";
  if (
    !Number.isInteger(config.maxSteps) ||
    config.maxSteps < 1 ||
    config.maxSteps > MAX_STEPS
  )
    return `Max steps must be a whole number from 1 to ${MAX_STEPS}.`;
  return null;
}

function opened({ published, draft }: DraftState) {
  const { config, base, moved } = draft
    ? rebaseDraft(draft, published)
    : { config: published, base: published, moved: [] };
  return {
    published,
    config,
    base,
    saved: { config, base },
    moved,
    startedFrom: draft?.base ?? published,
    revision: draft?.revision ?? null,
    savedBy: draft?.savedBy ?? null,
    savedAt: draft?.savedAt ?? null,
  };
}

export type AgentDraftEditor = ReturnType<typeof useAgentDraft>;

export function useAgentDraft(agentId: string, initial: DraftState) {
  const router = useRouter();
  const [state, setState] = useState(() => opened(initial));
  const [theirs, setTheirs] = useState<DraftState | null>(null);
  const [pending, setPending] = useState(false);
  const { published, config, base, saved, revision } = state;
  const endpoint = `/api/agents/${agentId}/draft`;
  const dirty =
    changedFields(saved.config, config).length > 0 ||
    changedFields(saved.base, base).length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    const confirmLeaving = (event: MouseEvent) => {
      const link =
        event.target instanceof Element && event.target.closest("a[href]");
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        link.pathname === window.location.pathname ||
        window.confirm("Leave without saving the draft? Your edits are lost.")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("click", confirmLeaving, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("click", confirmLeaving, true);
    };
  }, [dirty]);

  async function catchUp(known: number | null) {
    const latest = await apiRequest<DraftState>(endpoint);
    if (latest.draft && latest.draft.revision !== known) {
      setTheirs(latest);
      return;
    }
    const now = opened(latest);
    setState((current) => {
      const { config, base, moved } = rebaseDraft(current, latest.published);
      return {
        ...now,
        config,
        base,
        moved: [...new Set([...current.moved, ...moved])],
        startedFrom:
          current.moved.length > 0 ? current.startedFrom : current.base,
      };
    });
    if (
      !latest.draft &&
      known !== null &&
      changedFields(latest.published, config).length > 0
    )
      toast.info(
        "The draft you had open was published or discarded. Your version is still here, not saved.",
      );
  }

  async function send<T>(
    url: string,
    method: string,
    body: { revision: number | null; config?: AgentBuild; base?: AgentBuild },
  ) {
    setPending(true);
    try {
      return await apiRequest<T>(url, { method, body: JSON.stringify(body) });
    } catch (error) {
      if (error instanceof RequestError && error.status === 409)
        await catchUp(body.revision);
      throw error;
    } finally {
      setPending(false);
    }
  }

  async function save(): Promise<number | null> {
    if (!dirty) return revision;
    const problem = problemOf(config);
    if (problem) throw new Error(problem);
    const stored = await send<{
      revision: number;
      savedBy: string | null;
      savedAt: string;
    }>(endpoint, "PUT", { config, base, revision });
    setState((current) => ({
      ...current,
      ...stored,
      saved: { config, base },
    }));
    router.refresh();
    return stored.revision;
  }

  return {
    ...state,
    dirty,
    pending,
    theirs,
    exists: revision !== null || dirty,
    changes: changedFields(published, config),
    conflicts: changedFields(base, published),
    edit: (change: Partial<AgentBuild>) =>
      setState((current) => ({
        ...current,
        config: { ...current.config, ...change },
      })),
    resolve: (field: DraftField, use: "draft" | "published") =>
      setState((current) => ({
        ...current,
        base: copyField(current.base, field, current.published),
        config:
          use === "draft"
            ? current.config
            : copyField(current.config, field, current.published),
      })),
    catchUp,
    takeTheirs: () => {
      if (!theirs) return;
      setState(opened(theirs));
      setTheirs(null);
    },
    save,
    publish: async () => {
      const current = await save();
      if (current === null) return;
      const next = await send<AgentBuild>(`${endpoint}/publish`, "POST", {
        revision: current,
      });
      setState(opened({ published: next, draft: null }));
      router.refresh();
    },
    discard: async () => {
      if (revision !== null) await send(endpoint, "DELETE", { revision });
      setState(opened({ published, draft: null }));
      router.refresh();
    },
  };
}
