import type { MemorySeen, TestCaseMemory } from "@agentlathe/db";
import type { MemoryDrafts } from "./memory";
import type { TestCalls } from "./test-calls";

export const MAX_DEPTH = 5;
export const MAX_SUB_AGENT_CALLS = 20;

// The SDK caps no depth or fan-out: that is the runner's job. The budget is shared by
// reference across the whole run tree, unlike callStack, which is copied per branch.
export type RuntimeCtx = {
  callStack: Set<string>;
  depth: number;
  subAgentBudget: { remaining: number };
  run: RunContext;
  memoryDrafts: MemoryDrafts;
  testing?: TestCalls;
};

export type RunContext = {
  subjectId: string | null;
  memoryKey: string | null;
  memorySeen?: MemorySeen[];
  memoryCopy?: TestCaseMemory[];
};

export const NO_RUN_CONTEXT: RunContext = { subjectId: null, memoryKey: null };
