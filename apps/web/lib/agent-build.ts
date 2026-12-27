import {
  type AgentBuild,
  agents,
  db,
  type KnowledgeMode,
  knowledgeCollections,
  mcpServers,
  skills,
  tools,
} from "@agentlathe/db";
import { eq, inArray, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";

export type Executor = Pick<typeof db, "query" | "select">;

export const BUILD_COLUMNS = {
  model: true,
  systemPrompt: true,
  maxSteps: true,
} as const;

export const BUILD_LINKS = {
  agentSkills: { columns: { skillId: true } },
  agentTools: { columns: { toolId: true } },
  subAgents: { columns: { childId: true } },
  agentMcpTools: {
    columns: { serverId: true, toolName: true, needsApproval: true },
  },
  knowledge: { columns: { collectionId: true, mode: true } },
} as const;

export function toBuild(
  agent: Pick<AgentBuild, "model" | "systemPrompt" | "maxSteps"> & {
    agentMcpTools: AgentBuild["mcpTools"];
    agentSkills: { skillId: string }[];
    agentTools: { toolId: string }[];
    subAgents: { childId: string }[];
    knowledge: { collectionId: string; mode: string }[];
  },
): AgentBuild {
  return {
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    maxSteps: agent.maxSteps,
    skillIds: agent.agentSkills.map((link) => link.skillId),
    toolIds: agent.agentTools.map((link) => link.toolId),
    subAgentIds: agent.subAgents.map((link) => link.childId),
    mcpTools: agent.agentMcpTools,
    knowledge: agent.knowledge.map((link) => ({
      collectionId: link.collectionId,
      mode: link.mode as KnowledgeMode,
    })),
  };
}

export async function readPublished(agentId: string, exec: Executor = db) {
  const agent = await exec.query.agents.findFirst({
    where: eq(agents.id, agentId),
    columns: { ...BUILD_COLUMNS, updatedAt: true },
    with: BUILD_LINKS,
  });
  if (!agent) return null;
  return { build: toBuild(agent), updatedAt: agent.updatedAt };
}

export type Resources = Map<string, { name: string; isActive: boolean }>;

export function namesOf(resources: Resources): Record<string, string> {
  return Object.fromEntries(
    [...resources].map(([id, resource]) => [id, resource.name]),
  );
}

export async function resourcesOf(
  exec: Executor,
  builds: AgentBuild[],
): Promise<Resources> {
  const rows = await unionAll(
    exec
      .select({ id: skills.id, name: skills.name, isActive: skills.isActive })
      .from(skills)
      .where(
        inArray(
          skills.id,
          builds.flatMap((build) => build.skillIds),
        ),
      ),
    exec
      .select({ id: tools.id, name: tools.name, isActive: tools.isActive })
      .from(tools)
      .where(
        inArray(
          tools.id,
          builds.flatMap((build) => build.toolIds),
        ),
      ),
    exec
      .select({ id: agents.id, name: agents.name, isActive: agents.isActive })
      .from(agents)
      .where(
        inArray(
          agents.id,
          builds.flatMap((build) => build.subAgentIds),
        ),
      ),
    exec
      .select({
        id: mcpServers.id,
        name: mcpServers.name,
        isActive: mcpServers.isActive,
      })
      .from(mcpServers)
      .where(
        inArray(
          mcpServers.id,
          builds.flatMap((build) =>
            build.mcpTools.map((tool) => tool.serverId),
          ),
        ),
      ),
    exec
      .select({
        id: knowledgeCollections.id,
        name: knowledgeCollections.name,
        isActive: sql<boolean>`true`,
      })
      .from(knowledgeCollections)
      .where(
        inArray(
          knowledgeCollections.id,
          builds.flatMap((build) =>
            build.knowledge.map((link) => link.collectionId),
          ),
        ),
      ),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { name: row.name, isActive: Boolean(row.isActive) },
    ]),
  );
}

export function keepResources(
  build: AgentBuild,
  keep: (id: string) => boolean,
): AgentBuild {
  return {
    ...build,
    skillIds: build.skillIds.filter(keep),
    toolIds: build.toolIds.filter(keep),
    subAgentIds: build.subAgentIds.filter(keep),
    mcpTools: build.mcpTools.filter((tool) => keep(tool.serverId)),
    knowledge: build.knowledge.filter((link) => keep(link.collectionId)),
  };
}
