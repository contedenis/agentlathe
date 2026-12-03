import {
  agentMcpTools,
  agentSkills,
  agentSubAgents,
  agents,
  agentTools,
  db,
  httpToolName,
  mcpServers,
  mcpToolName,
  skills,
  skillToolName,
  subAgentToolName,
  tools,
} from "@agentlathe/db";
import type { ToolActivity } from "@agentlathe/runner/chat-ui";
import { and, eq, isNotNull } from "drizzle-orm";
import type { DescribeTool } from "@/lib/chat-activity";

const BUILTIN_KINDS: Record<string, string> = {
  search_knowledge: "knowledge",
  memory_add: "memory",
  memory_update: "memory",
  memory_delete: "memory",
};

export async function chatToolDescriber(
  agentId: string | null,
): Promise<DescribeTool> {
  const names = new Map<string, ToolActivity>();
  if (agentId) {
    const [httpRows, scriptRows, subRows, mcpRows] = await Promise.all([
      db
        .select({ name: tools.name })
        .from(agentTools)
        .innerJoin(tools, eq(tools.id, agentTools.toolId))
        .where(eq(agentTools.agentId, agentId)),
      db
        .select({ name: skills.name })
        .from(agentSkills)
        .innerJoin(skills, eq(skills.id, agentSkills.skillId))
        .where(and(eq(agentSkills.agentId, agentId), isNotNull(skills.script))),
      db
        .select({ name: agents.name, slug: agents.slug })
        .from(agentSubAgents)
        .innerJoin(agents, eq(agents.id, agentSubAgents.childId))
        .where(eq(agentSubAgents.parentId, agentId)),
      db
        .select({ server: mcpServers.name, tool: agentMcpTools.toolName })
        .from(agentMcpTools)
        .innerJoin(mcpServers, eq(mcpServers.id, agentMcpTools.serverId))
        .where(eq(agentMcpTools.agentId, agentId)),
    ]);
    for (const row of httpRows)
      names.set(httpToolName(row.name), { kind: "tool", name: row.name });
    for (const row of scriptRows)
      names.set(skillToolName(row.name), { kind: "script", name: row.name });
    for (const row of subRows)
      names.set(subAgentToolName(row.slug), { kind: "agent", name: row.name });
    for (const row of mcpRows)
      names.set(mcpToolName(row.server, row.tool), {
        kind: "tool",
        name: row.tool,
      });
  }

  return (toolName, input) => {
    if (toolName === "load_skill") {
      const name = (input as { name?: unknown } | undefined)?.name;
      return {
        kind: "skill",
        name: typeof name === "string" ? name : undefined,
      };
    }
    const builtin = BUILTIN_KINDS[toolName];
    if (builtin) return { kind: builtin };
    return names.get(toolName) ?? { kind: "tool", name: toolName };
  };
}
