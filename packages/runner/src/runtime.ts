import {
  RESERVED_TOOL_NAMES,
  type SubAgentRun,
  skillToolName,
} from "@agentlathe/db";
import {
  type JSONSchema7,
  jsonSchema,
  type PrepareStepFunction,
  pruneMessages,
  type StopCondition,
  stepCountIs,
  type Tool,
  ToolLoopAgent,
  type ToolSet,
  tool,
} from "ai";
import { z } from "zod";
import {
  type AnswerFormat,
  buildAnswerModel,
  renderAnswerFormat,
} from "./answer-format";
import type { ApprovalStrategy } from "./approval";
import {
  MAX_SUB_AGENT_CALLS,
  NO_RUN_CONTEXT,
  type RunContext,
  type RuntimeCtx,
} from "./context";
import { contextTokens } from "./context-tokens";
import {
  addTool,
  buildProvider,
  getContextLimit,
  toolResultLimit,
} from "./helpers";
import { compileInputSchema, describeSchemaErrors } from "./input-schema";
import {
  buildSearchKnowledgeTool,
  type KnowledgeView,
  loadKnowledge,
  renderKnowledgeSection,
} from "./knowledge";
import {
  type AgentRow,
  loadAgentConfig,
  loadSkills,
  type SkillRow,
} from "./loaders";
import {
  buildMemoryTools,
  loadMemory,
  type MemoryStoreView,
  renderMemorySection,
} from "./memory";
import {
  type AgentRunStats,
  addChildRunStats,
  createRunStatsCollector,
} from "./recording";
import { type Replay, replayTools } from "./replay";
import { runScript } from "./sandbox";
import { type TestCalls, testTools } from "./test-calls";
import { buildTools, type ToolKind, toolMark } from "./tools";
import { stopWithRun } from "./unfinished-tools";

const BUILTIN_KINDS: Record<(typeof RESERVED_TOOL_NAMES)[number], ToolKind> = {
  load_skill: "skill",
  memory_add: "memory",
  memory_update: "memory",
  memory_delete: "memory",
  search_knowledge: "knowledge",
};

export function buildSystemPrompt(
  agent: AgentRow,
  skills: SkillRow[],
  memory: MemoryStoreView[] = [],
  knowledge?: KnowledgeView,
  scriptTools?: Map<string, string>,
): string {
  const sections = [agent.systemPrompt ?? ""];
  if (skills.length > 0) {
    const listed = skills
      .map((skill) => {
        const scriptTool = scriptTools?.get(skill.id);
        const runsAs = scriptTool
          ? ` Its script runs as the \`${scriptTool}\` tool.`
          : "";
        return `- ${skill.name}: ${skill.description}${runsAs}`;
      })
      .join("\n");
    sections.push(
      `## Available skills\nUse the \`load_skill\` tool with the skill name to load its full content.\n${listed}`,
    );
  }
  const knowledgeSection = knowledge ? renderKnowledgeSection(knowledge) : "";
  if (knowledgeSection) sections.push(knowledgeSection);
  if (memory.length > 0) sections.push(renderMemorySection(memory));
  return sections.join("\n\n");
}

const ANY_OBJECT_SCHEMA = { type: "object" };

export function buildSkillScriptTool(
  skill: SkillRow & { script: string },
  resultLimit: number,
): Tool {
  const schema = skill.inputSchema ?? ANY_OBJECT_SCHEMA;
  const validateInput = compileInputSchema(schema);
  return tool({
    description: skill.description,
    inputSchema: jsonSchema(
      schema as JSONSchema7,
      validateInput
        ? {
            validate: (value) =>
              validateInput(value)
                ? { success: true, value }
                : {
                    success: false,
                    error: new Error(
                      `Input does not match the skill's schema: ${describeSchemaErrors(validateInput)}`,
                    ),
                  },
          }
        : undefined,
    ),
    execute: (input, { abortSignal }) =>
      runScript({ script: skill.script, input, resultLimit, abortSignal }),
  });
}

export function buildLoadSkillTool(skills: SkillRow[]): Tool {
  return tool({
    description: "Loads the full content of a skill by name.",
    inputSchema: z.object({
      name: z.string().describe("Name of the skill to load"),
    }),
    execute: async ({ name }) => {
      const skill = skills.find((candidate) => candidate.name === name);
      return skill ? skill.content : `Error: skill '${name}' not found.`;
    },
  });
}

export function buildPrepareStep(
  agent: AgentRow,
  tools: ToolSet,
): PrepareStepFunction<ToolSet> {
  return async ({ messages, instructions, steps }) => {
    const [limit, used] = await Promise.all([
      getContextLimit(agent.model),
      contextTokens({ instructions, messages, tools }, steps.at(-1)),
    ]);
    if (used > limit * 0.8) {
      return {
        messages: pruneMessages({
          messages,
          toolCalls: "before-last-3-messages",
        }),
      };
    }
    return {};
  };
}

type RuntimeOptions = {
  buildApproval?: ApprovalStrategy;
  stopWhen?: StopCondition<ToolSet>;
  run?: RunContext;
  replay?: Replay;
  testing?: TestCalls;
  allowSystemInMessages?: boolean;
  answerFormat?: AnswerFormat;
};

export async function buildAgentRuntime(
  agent: AgentRow,
  options?: RuntimeOptions,
) {
  return assembleRuntime(
    agent,
    {
      callStack: new Set([agent.id]),
      depth: 0,
      subAgentBudget: { remaining: MAX_SUB_AGENT_CALLS },
      run: options?.run ?? NO_RUN_CONTEXT,
      memoryDrafts: new Map(),
      testing: options?.testing,
    },
    options,
  );
}

export async function buildSubAgentRuntime(
  agentId: string,
  ctx: RuntimeCtx,
  options?: RuntimeOptions,
) {
  return assembleRuntime(await loadAgentConfig(agentId), ctx, options);
}

async function assembleRuntime(
  agent: AgentRow,
  ctx: RuntimeCtx,
  options?: RuntimeOptions,
) {
  const childRunStats: AgentRunStats[] = [];
  const subAgentRuns: SubAgentRun[] = [];
  const contextLimit = getContextLimit(agent.model);
  const [skillsOutcome, memoryOutcome, knowledgeOutcome, composedOutcome] =
    await Promise.allSettled([
      loadSkills(agent.id, agent.links),
      loadMemory(agent.id, ctx.run),
      contextLimit.then((limit) => loadKnowledge(agent.id, limit, agent.links)),
      contextLimit.then((limit) =>
        buildTools(
          agent.id,
          limit,
          ctx,
          buildSubAgentRuntime,
          (childStats, childRun) => {
            childRunStats.push(childStats);
            subAgentRuns.push(childRun);
          },
          agent.links,
        ),
      ),
    ]);
  if (composedOutcome.status === "rejected") throw composedOutcome.reason;
  const composed = composedOutcome.value;
  // Once buildTools resolved, every exit path owns live MCP clients to close.
  for (const outcome of [skillsOutcome, memoryOutcome, knowledgeOutcome])
    if (outcome.status === "rejected") {
      await composed.cleanup();
      throw outcome.reason;
    }
  const skills = (skillsOutcome as PromiseFulfilledResult<SkillRow[]>).value;
  const memory = (
    memoryOutcome as PromiseFulfilledResult<
      Awaited<ReturnType<typeof loadMemory>>
    >
  ).value;
  const knowledge = (knowledgeOutcome as PromiseFulfilledResult<KnowledgeView>)
    .value;

  const builtins: Partial<Record<(typeof RESERVED_TOOL_NAMES)[number], Tool>> =
    {
      load_skill: buildLoadSkillTool(skills),
      ...(memory.stores[0]
        ? buildMemoryTools(memory.stores[0], ctx.memoryDrafts)
        : {}),
      ...(knowledge.search.length > 0
        ? { search_knowledge: buildSearchKnowledgeTool(knowledge.search) }
        : {}),
    };
  const toolset: ToolSet = { ...composed.tools };
  const toolKinds = new Map(composed.toolKinds);
  const approvalToolNames = new Set(composed.approvalToolNames);
  for (const name of RESERVED_TOOL_NAMES) {
    const builtin = builtins[name];
    if (!builtin) continue;
    const conflicting = composed.tools[name];
    toolset[name] = builtin;
    if (conflicting) {
      // The renamed tool keeps its kind and its approval gate under the new name.
      const finalName = addTool(toolset, name, conflicting);
      toolKinds.set(finalName, composed.toolKinds.get(name) ?? "tool");
      if (approvalToolNames.delete(name)) approvalToolNames.add(finalName);
    }
    toolKinds.set(name, BUILTIN_KINDS[name]);
  }

  const scriptTools = new Map<string, string>();
  for (const skill of skills) {
    if (!skill.script) continue;
    const finalName = addTool(
      toolset,
      skillToolName(skill.name),
      buildSkillScriptTool(
        { ...skill, script: skill.script },
        toolResultLimit(await contextLimit),
      ),
    );
    toolKinds.set(finalName, "skill");
    if (skill.needsApproval) approvalToolNames.add(finalName);
    scriptTools.set(skill.id, finalName);
  }

  const collector = createRunStatsCollector(toolKinds, agent.model);
  const replayed =
    options?.replay && replayTools(options.replay, toolset, toolKinds);
  const buildApproval = replayed?.buildApproval ?? options?.buildApproval;
  const tested =
    ctx.testing &&
    testTools(ctx.testing, toolset, toolKinds, toolMark, ctx.depth > 0);
  const tools = stopWithRun(replayed?.tools ?? tested ?? toolset, toolKinds);

  const answerFormat = options?.answerFormat;
  const systemPrompt = buildSystemPrompt(
    agent,
    skills,
    memory.stores,
    knowledge,
    scriptTools,
  );

  try {
    const runtime = new ToolLoopAgent({
      model: answerFormat
        ? buildAnswerModel(agent.model, answerFormat)
        : buildProvider(agent.model),
      instructions: answerFormat
        ? `${systemPrompt}\n\n${renderAnswerFormat(answerFormat)}`
        : systemPrompt,
      tools,
      stopWhen: options?.stopWhen ?? stepCountIs(agent.maxSteps ?? 20),
      toolApproval: buildApproval?.(approvalToolNames),
      allowSystemInMessages:
        options?.allowSystemInMessages ?? Boolean(options?.replay),
      prepareStep: buildPrepareStep(agent, tools),
      telemetry: { functionId: agent.id },
      ...collector.callbacks,
    });

    return {
      agent: runtime,
      cleanup: composed.cleanup,
      toolKinds,
      approvalToolNames,
      // Own steps only: a step cap must mean the same here as in the SDK's stepCountIs.
      ownSteps: (): number => collector.snapshot().steps,
      output: collector.output,
      stats: (): AgentRunStats => {
        const snapshot = collector.snapshot();
        snapshot.mcpFailures = [
          ...composed.mcpFailures,
          ...snapshot.mcpFailures,
        ];
        snapshot.warnings = [
          ...memory.warnings,
          ...knowledge.warnings,
          ...snapshot.warnings,
        ];
        snapshot.memorySeen = [...memory.seen, ...snapshot.memorySeen];
        for (const child of childRunStats) addChildRunStats(snapshot, child);
        snapshot.subAgents = [...subAgentRuns];
        snapshot.memoryWrites = [...ctx.memoryDrafts.values()].filter(
          (draft) => draft.ops.length > 0,
        );
        return snapshot;
      },
    };
  } catch (err) {
    await composed.cleanup();
    throw err;
  }
}
