import { getDraftState } from "@/lib/agent-drafts";
import { rebaseDraft } from "@/lib/draft-changes";
import { getAgentCriteria, getAgentDetail } from "@/lib/queries";
import { listAgentSchedules } from "@/lib/queries-schedules";

export type AgentContext = NonNullable<
  Awaited<ReturnType<typeof loadAgentContext>>
>;

export async function loadAgentContext(agentId: string) {
  const [agent, state, schedules, criteria] = await Promise.all([
    getAgentDetail(agentId),
    getDraftState(agentId),
    listAgentSchedules(agentId),
    getAgentCriteria(agentId),
  ]);
  if (!agent || !state) return null;
  const build = state.draft
    ? rebaseDraft(state.draft, state.published).config
    : state.published;
  const memory = agent.memoryStores.find((store) => store.isActive);
  return {
    id: agent.id,
    name: agent.name,
    slug: agent.slug,
    description: agent.description ?? "",
    ...build,
    systemPrompt: build.systemPrompt ?? "",
    memory: memory
      ? {
          type: memory.scope,
          purpose: memory.purpose,
          requireApproval: memory.requireApproval,
          ...(memory.scope === "custom" ? { memoryKey: memory.memoryKey } : {}),
        }
      : { type: "none" as const },
    schedules: schedules.map((schedule) => ({
      name: schedule.name,
      frequency: schedule.frequency,
      timeOfDay: schedule.timeOfDay,
      isActive: schedule.isActive,
    })),
    criteria: criteria.criteria.map((criterion) => ({
      question: criterion.question,
      isActive: criterion.isActive,
      last30Days: criterion.stats,
    })),
  };
}
