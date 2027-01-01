import { createHash } from "node:crypto";
import { agentVersions, db } from "@agentlathe/db";
import { and, eq } from "drizzle-orm";
import { MAX_DEPTH } from "./context";
import {
  type AgentRow,
  type KnowledgeCollectionRow,
  loadAgentConfig,
  loadKnowledgeCollections,
  loadMcpServers,
  loadMemoryStores,
  loadSkills,
  loadSubAgents,
  type McpServerGroup,
  type MemoryStoreRow,
  type SkillRow,
  type SubAgentRow,
} from "./loaders";
import { type HttpToolRow, loadHttpToolRows } from "./tools";

export type AgentConfig = {
  agent: Pick<AgentRow, "model" | "systemPrompt" | "maxSteps">;
  skills: SkillRow[];
  httpTools: HttpToolRow[];
  mcpServers: McpServerGroup[];
  subAgents: SubAgentRow[];
  memoryStores?: MemoryStoreRow[];
  knowledge?: KnowledgeCollectionRow[];
};

export type AgentConfigSnapshot = ReturnType<typeof agentConfigSnapshot>;

export type AgentVersionSnapshot = AgentConfigSnapshot & {
  descendants: Array<{ slug: string; hash: string }>;
};

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [
          key,
          canonicalize((value as Record<string, unknown>)[key]),
        ]),
    );
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function sortCanonical<T>(items: T[]): T[] {
  return items
    .map((item) => ({ item, key: canonicalJson(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ item }) => item);
}

function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex").slice(0, 12)}`;
}

export function maskUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return digest(raw);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return digest(raw);
  const bare =
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash;
  return bare ? raw : `${url.protocol}//${url.host}/${digest(raw)}`;
}

function selectedDescriptions(server: McpServerGroup) {
  const selected = server.toolNames.flatMap((toolName) => {
    const description = server.marks?.get(toolName)?.description;
    return description ? [[toolName, description] as const] : [];
  });
  return selected.length > 0
    ? { toolDescriptions: Object.fromEntries(selected) }
    : {};
}

export function agentConfigSnapshot(config: AgentConfig) {
  return {
    model: config.agent.model,
    systemPrompt: config.agent.systemPrompt ?? "",
    maxSteps: config.agent.maxSteps,
    skills: sortCanonical(
      config.skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        ...(skill.script
          ? {
              script: skill.script,
              inputSchema: skill.inputSchema ?? null,
              needsApproval: skill.needsApproval,
            }
          : {}),
      })),
    ),
    httpTools: sortCanonical(
      config.httpTools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        endpoint: maskUrl(tool.endpoint),
        inputSchema: tool.inputSchema,
        needsApproval: tool.needsApproval,
      })),
    ),
    mcpServers: sortCanonical(
      config.mcpServers.map((server) => ({
        name: server.name,
        serverUrl: maskUrl(server.serverUrl),
        toolNames: [...server.toolNames].sort(),
        approvalToolNames: [...server.approvalToolNames].sort(),
        ...selectedDescriptions(server),
      })),
    ),
    subAgents: sortCanonical(
      config.subAgents.map((child) => ({
        slug: child.slug,
        description: child.description ?? child.name,
      })),
    ),
    ...(config.memoryStores?.length
      ? {
          memoryStores: sortCanonical(
            config.memoryStores.map((store) => ({
              name: store.name,
              scope: store.scope,
              purpose: store.purpose,
              charLimit: store.charLimit,
              requireApproval: store.requireApproval,
              ...(store.expectedKey ? { memoryKey: store.expectedKey } : {}),
            })),
          ),
        }
      : {}),
    ...(config.knowledge?.length
      ? {
          knowledge: sortCanonical(
            config.knowledge.map((collection) => ({
              name: collection.name,
              description: collection.description,
              mode: collection.mode,
            })),
          ),
        }
      : {}),
  };
}

export function hashSnapshot(snapshot: unknown): string {
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}

export function agentVersionSnapshot(
  root: AgentConfig,
  descendants: Array<{ slug: string; config: AgentConfig }>,
): AgentVersionSnapshot {
  return {
    ...agentConfigSnapshot(root),
    descendants: descendants
      .map(({ slug, config }) => ({
        slug,
        hash: hashSnapshot(agentConfigSnapshot(config)),
      }))
      .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)),
  };
}

export async function computeAgentVersion(
  agentId: string,
  load: (agentId: string) => Promise<AgentConfig>,
): Promise<{
  snapshot: AgentVersionSnapshot;
  hash: string;
  models: string[];
}> {
  const root = await load(agentId);
  const visited = new Set([agentId]);
  const descendants: Array<{ slug: string; config: AgentConfig }> = [];
  let frontier = root.subAgents;
  for (let depth = 1; depth <= MAX_DEPTH && frontier.length > 0; depth++) {
    const level: SubAgentRow[] = [];
    for (const child of frontier) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      level.push(child);
    }
    const configs = await Promise.all(level.map((child) => load(child.id)));
    level.forEach((child, i) => {
      descendants.push({ slug: child.slug, config: configs[i] });
    });
    frontier = configs.flatMap((config) => config.subAgents);
  }
  const snapshot = agentVersionSnapshot(root, descendants);
  const models = [root, ...descendants.map(({ config }) => config)].map(
    ({ agent }) => agent.model,
  );
  return { snapshot, hash: hashSnapshot(snapshot), models };
}

async function loadConfig(
  agentId: string,
  row?: AgentRow,
): Promise<AgentConfig> {
  const [
    agent,
    skills,
    httpTools,
    mcpServers,
    subAgents,
    memoryStores,
    knowledge,
  ] = await Promise.all([
    row ?? loadAgentConfig(agentId),
    loadSkills(agentId, row?.links),
    loadHttpToolRows(agentId, row?.links),
    loadMcpServers(agentId, row?.links),
    loadSubAgents(agentId, row?.links),
    loadMemoryStores(agentId),
    loadKnowledgeCollections(agentId, row?.links),
  ]);
  return {
    agent,
    skills,
    httpTools,
    mcpServers,
    subAgents,
    memoryStores,
    knowledge,
  };
}

const currentVersion = (agentId: string, row?: AgentRow) =>
  computeAgentVersion(agentId, (id) =>
    loadConfig(id, id === agentId ? row : undefined),
  );

export const agentVersionHash = async (agentId: string, row?: AgentRow) =>
  (await currentVersion(agentId, row)).hash;

export const agentVersionModels = async (agentId: string, row?: AgentRow) =>
  (await currentVersion(agentId, row)).models;

export async function resolveAgentVersion(
  agentId: string,
  row?: AgentRow,
): Promise<string> {
  const { snapshot, hash } = await currentVersion(agentId, row);

  const [inserted] = await db
    .insert(agentVersions)
    .values({ agentId, hash, snapshot })
    .onConflictDoNothing({
      target: [agentVersions.agentId, agentVersions.hash],
    })
    .returning({ id: agentVersions.id });
  if (inserted) return inserted.id;

  const [existing] = await db
    .select({ id: agentVersions.id })
    .from(agentVersions)
    .where(
      and(eq(agentVersions.agentId, agentId), eq(agentVersions.hash, hash)),
    )
    .limit(1);
  if (!existing)
    throw new Error(`Agent version ${hash} of ${agentId} vanished`);
  return existing.id;
}
