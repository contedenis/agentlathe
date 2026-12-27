import {
  type AgentBuild,
  agentDrafts,
  agents,
  db,
  isUuid,
} from "@agentlathe/db";
import type { AgentRow } from "@agentlathe/runner";
import { and, eq, sql } from "drizzle-orm";
import { replaceAgentRelations } from "@/app/api/agents/relations";
import {
  BUILD_COLUMNS,
  BUILD_LINKS,
  type Executor,
  keepResources,
  resourcesOf,
  toBuild,
} from "./agent-build";
import { lockPublished, recordPublication } from "./agent-publications";
import { rebaseDraft } from "./draft-changes";

export const DRAFT_CONFLICT =
  "Someone else saved, published or discarded this draft.";

export type AgentDraft = {
  config: AgentBuild;
  base: AgentBuild;
  revision: number;
  savedBy: string | null;
  savedAt: string;
};

export type DraftState = { published: AgentBuild; draft: AgentDraft | null };

export async function getDraftState(
  agentId: string,
  exec: Executor = db,
): Promise<DraftState | null> {
  if (!isUuid(agentId)) return null;
  const agent = await exec.query.agents.findFirst({
    where: eq(agents.id, agentId),
    columns: BUILD_COLUMNS,
    with: {
      ...BUILD_LINKS,
      draft: {
        columns: { config: true, base: true, revision: true, updatedAt: true },
        with: { author: { columns: { name: true } } },
      },
    },
  });
  if (!agent) return null;
  const published = toBuild(agent);
  if (!agent.draft) return { published, draft: null };
  const drafts = [agent.draft.config, agent.draft.base];
  const resources = await resourcesOf(exec, drafts);
  const [config, base] = drafts.map((build) =>
    keepResources(build, (id) => resources.has(id)),
  );
  return {
    published,
    draft: {
      config,
      base,
      revision: agent.draft.revision,
      savedBy: agent.draft.author?.name ?? null,
      savedAt: agent.draft.updatedAt.toISOString(),
    },
  };
}

export function applyDraft(
  agent: AgentRow,
  published: AgentBuild,
  draft: AgentDraft,
): AgentRow {
  const { model, systemPrompt, maxSteps, ...links } = rebaseDraft(
    draft,
    published,
  ).config;
  return { ...agent, model, systemPrompt, maxSteps, links };
}

export async function saveAgentDraft(
  agentId: string,
  values: { config: AgentBuild; base: AgentBuild; updatedBy: string | null },
  revision: number | null,
): Promise<{ revision: number; savedAt: string } | null> {
  const returned = {
    revision: agentDrafts.revision,
    savedAt: agentDrafts.updatedAt,
  };
  const [saved] =
    revision === null
      ? await db
          .insert(agentDrafts)
          .values({
            agentId,
            ...values,
            revision: sql`floor(random() * 1000000000)::int + 1`,
          })
          .onConflictDoNothing()
          .returning(returned)
      : await db
          .update(agentDrafts)
          .set({
            ...values,
            revision: sql`${agentDrafts.revision} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(agentDrafts.agentId, agentId),
              eq(agentDrafts.revision, revision),
            ),
          )
          .returning(returned);
  return saved
    ? { revision: saved.revision, savedAt: saved.savedAt.toISOString() }
    : null;
}

export async function discardAgentDraft(
  agentId: string,
  revision: number,
): Promise<boolean> {
  const deleted = await db
    .delete(agentDrafts)
    .where(
      and(eq(agentDrafts.agentId, agentId), eq(agentDrafts.revision, revision)),
    )
    .returning({ agentId: agentDrafts.agentId });
  return deleted.length > 0;
}

export async function publishAgentDraft(
  agentId: string,
  revision: number,
  publishedBy: string | null,
): Promise<AgentBuild | null> {
  return db.transaction(async (tx) => {
    const before = await lockPublished(tx, agentId);
    await tx
      .select({ id: agentDrafts.agentId })
      .from(agentDrafts)
      .where(eq(agentDrafts.agentId, agentId))
      .for("update");
    const state = await getDraftState(agentId, tx);
    if (!state?.draft || state.draft.revision !== revision) return null;
    const { config, conflicts } = rebaseDraft(state.draft, state.published);
    if (conflicts.length > 0) return null;

    const { model, systemPrompt, maxSteps, ...links } = config;
    await tx
      .update(agents)
      .set({ model, systemPrompt, maxSteps, updatedAt: new Date() })
      .where(eq(agents.id, agentId));
    await replaceAgentRelations(tx, agentId, links);
    await recordPublication(tx, agentId, before, publishedBy);
    await tx.delete(agentDrafts).where(eq(agentDrafts.agentId, agentId));
    return config;
  });
}
