import type { AgentBuild } from "@agentlathe/db/constants";
import { KNOWLEDGE_MODE_LABEL } from "./knowledge-modes";
import { type DiffLine, diffText, type FieldChange } from "./version-diff";

const DRAFT_FIELDS = [
  "model",
  "maxSteps",
  "systemPrompt",
  "skillIds",
  "toolIds",
  "mcpTools",
  "subAgentIds",
  "knowledge",
] as const;

export type DraftField = (typeof DRAFT_FIELDS)[number];

export const DRAFT_FIELD_LABEL: Record<DraftField, string> = {
  model: "Model",
  maxSteps: "Max steps",
  systemPrompt: "System prompt",
  skillIds: "Skills",
  toolIds: "HTTP tools",
  mcpTools: "MCP tools",
  subAgentIds: "Sub-agents",
  knowledge: "Knowledge",
};

function comparable(value: AgentBuild[DraftField]): string {
  if (!Array.isArray(value)) return String(value ?? "");
  return JSON.stringify(
    value
      .map((item) =>
        typeof item === "string"
          ? item
          : JSON.stringify(Object.entries(item).sort()),
      )
      .sort(),
  );
}

export function changedFields(from: AgentBuild, to: AgentBuild): DraftField[] {
  return DRAFT_FIELDS.filter(
    (field) => comparable(from[field]) !== comparable(to[field]),
  );
}

export function copyField(
  target: AgentBuild,
  field: DraftField,
  source: AgentBuild,
): AgentBuild {
  return { ...target, [field]: source[field] };
}

export function rebaseDraft(
  draft: { config: AgentBuild; base: AgentBuild },
  published: AgentBuild,
): {
  config: AgentBuild;
  base: AgentBuild;
  moved: DraftField[];
  conflicts: DraftField[];
} {
  const edited = new Set(changedFields(draft.base, draft.config));
  const differs = new Set(changedFields(published, draft.config));
  const moved: DraftField[] = [];
  const conflicts: DraftField[] = [];
  let { config } = draft;
  let base = published;
  for (const field of changedFields(draft.base, published)) {
    if (!edited.has(field)) {
      config = copyField(config, field, published);
      moved.push(field);
    } else if (differs.has(field)) {
      base = copyField(base, field, draft.base);
      conflicts.push(field);
    }
  }
  return { config, base, moved, conflicts };
}

function itemsOf(
  build: AgentBuild,
  field: Exclude<DraftField, "model" | "maxSteps" | "systemPrompt">,
  names: Record<string, string>,
): string[] {
  const nameOf = (id: string) => names[id] ?? id;
  if (field === "mcpTools")
    return build.mcpTools.map(
      (tool) =>
        `${nameOf(tool.serverId)} · ${tool.toolName}${tool.needsApproval ? " (asks first)" : ""}`,
    );
  if (field === "knowledge")
    return build.knowledge.map(
      (link) =>
        `${nameOf(link.collectionId)} (${KNOWLEDGE_MODE_LABEL[link.mode]})`,
    );
  return build[field].map(nameOf);
}

export function describeChanges(
  from: AgentBuild,
  to: AgentBuild,
  names: Record<string, string>,
): FieldChange[] {
  return changedFields(from, to).map((field): FieldChange => {
    const label = DRAFT_FIELD_LABEL[field];
    if (field === "model" || field === "maxSteps")
      return {
        label,
        kind: "value",
        from: String(from[field]),
        to: String(to[field]),
      };
    if (field === "systemPrompt")
      return {
        label,
        kind: "text",
        hunks: diffText(from.systemPrompt ?? "", to.systemPrompt ?? ""),
      };
    const before = itemsOf(from, field, names);
    const after = itemsOf(to, field, names);
    const lines = (kind: DiffLine["kind"], items: string[], other: string[]) =>
      items
        .filter((item) => !other.includes(item))
        .sort()
        .map((text) => ({ kind, text }));
    return {
      label,
      kind: "text",
      hunks: [
        [...lines("removed", before, after), ...lines("added", after, before)],
      ],
    };
  });
}

export function removedApprovals(from: AgentBuild, to: AgentBuild): string[] {
  return to.mcpTools
    .filter(
      (tool) =>
        !tool.needsApproval &&
        from.mcpTools.some(
          (before) =>
            before.needsApproval &&
            before.serverId === tool.serverId &&
            before.toolName === tool.toolName,
        ),
    )
    .map((tool) => tool.toolName);
}
