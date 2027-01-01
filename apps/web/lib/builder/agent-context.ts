import { db, testCases } from "@agentlathe/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDraftState } from "@/lib/agent-drafts";
import { rebaseDraft } from "@/lib/draft-changes";
import { getAgentCriteria, getAgentDetail } from "@/lib/queries";
import { listAgentSchedules } from "@/lib/queries-schedules";

const WRITTEN_CASES = 30;
const WRITTEN_CASE_CHARS = 300;

const writtenCasesOf = (agentId: string) =>
  db
    .select({
      message: sql<string>`left(${testCases.message}, ${WRITTEN_CASE_CHARS})`,
      question: sql<string>`left(${testCases.question}, ${WRITTEN_CASE_CHARS})`,
    })
    .from(testCases)
    .where(and(eq(testCases.agentId, agentId), eq(testCases.kind, "written")))
    .orderBy(desc(testCases.createdAt), testCases.id)
    .limit(WRITTEN_CASES);

export type AgentContext = NonNullable<
  Awaited<ReturnType<typeof loadAgentContext>>
>;

export async function loadAgentContext(agentId: string) {
  const [agent, state, schedules, criteria, written] = await Promise.all([
    getAgentDetail(agentId),
    getDraftState(agentId),
    listAgentSchedules(agentId),
    getAgentCriteria(agentId),
    writtenCasesOf(agentId),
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
    writtenTestCases: written,
  };
}
