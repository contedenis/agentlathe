export {
  openAIMessagesToModelMessages,
  toOpenAIChatCompletion,
  toOpenAIChatCompletionStream,
} from "@agentlathe/openai-server";
// Re-exported so apps/web can validate the chat body without depending on "ai".
export type { UIMessage } from "ai";
export { safeValidateUIMessages } from "ai";
export {
  buildHeadlessToolApproval,
  buildScheduledToolApproval,
} from "./approval";
export {
  CompactionError,
  type CompactionPlan,
  planCompaction,
} from "./compaction";
export type { RunContext } from "./context";
export { planFailureGroups } from "./failure-groups";
export {
  type AgentProgress,
  generateWithApprovals,
  type PendingApproval,
} from "./generate-with-approvals";
export {
  buildAuth,
  embeddingModelId,
  fallbackContextLimit,
  getContextLimit,
  getInputModalities,
  runTimeout,
  toolResultLimit,
} from "./helpers";
export { compileInputSchema } from "./input-schema";
export { embedTexts } from "./knowledge";
export { LISTED_PROVIDER, listedModels } from "./listed-models";
export { type AgentRow, loadActiveAgent } from "./loaders";
export {
  emptyMemoryCopy,
  type MemoryPartitionRef,
  type MemoryStoreView,
  renderMemorySection,
} from "./memory";
export { PROVIDER_BASE_URL } from "./provider-url";
export {
  type AgentRunStats,
  createRunRecorder,
  type RunRecorder,
  type RunRecorderOptions,
} from "./recording";
export { runTestCase } from "./run-test-case";
export { buildAgentRuntime } from "./runtime";
export { runScript, SCRIPT_TIMEOUT_MS, ScriptError } from "./sandbox";
export {
  streamAgentForUI,
  type ToolActivity,
  type ToolActivityState,
} from "./stream-ui";
export type { TestCall } from "./test-calls";
export { draftTestQuestion, type TestQuestion } from "./test-question";
export { discoverMcpTools, type ToolOrigin } from "./tools";
export {
  type AgentVersionSnapshot,
  agentVersionHash,
  agentVersionModels,
  resolveAgentVersion,
} from "./versions";
