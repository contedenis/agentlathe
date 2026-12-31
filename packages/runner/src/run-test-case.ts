import type { TestCaseMemory } from "@agentlathe/db";
import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";
import { runTimeout } from "./helpers";
import type { AgentRow } from "./loaders";
import type { AgentRunStats } from "./recording";
import type { RecordedCall } from "./replay";
import { buildAgentRuntime } from "./runtime";
import type { TestCall, TestCalls } from "./test-calls";
import { closeUnfinishedTools } from "./unfinished-tools";

export async function runTestCase(
  agent: AgentRow,
  {
    conversation,
    recorded,
    saved,
    memory,
    subjectId,
    abortSignal,
  }: {
    conversation: UIMessage[];
    recorded: RecordedCall[];
    saved: RecordedCall[];
    memory: TestCaseMemory[];
    subjectId: string | null;
    abortSignal?: AbortSignal;
  },
): Promise<{
  output: ModelMessage[];
  calls: TestCall[];
  saved: RecordedCall[];
  stats: AgentRunStats;
}> {
  const testing: TestCalls = { recorded, saved: [...saved], made: [] };
  const runtime = await buildAgentRuntime(agent, {
    testing,
    run: { subjectId, memoryKey: null, memoryCopy: memory },
    allowSystemInMessages: true,
  });
  try {
    const result = await runtime.agent.generate({
      messages: await convertToModelMessages(
        closeUnfinishedTools(conversation),
      ),
      abortSignal,
      timeout: runTimeout(),
    });
    return {
      output: result.responseMessages,
      calls: testing.made,
      saved: testing.saved,
      stats: runtime.stats(),
    };
  } finally {
    await runtime.cleanup();
  }
}
