import { type ActiveRun, startRun } from "./active-runs";

declare global {
  var __agentlatheChatRuns: Map<string, ActiveRun> | undefined;
}

function runs(): Map<string, ActiveRun> {
  globalThis.__agentlatheChatRuns ??= new Map();
  return globalThis.__agentlatheChatRuns;
}

export function startChatRun(chatId: string): ActiveRun | null {
  const run = startRun();
  if (run) runs().set(chatId, run);
  return run;
}

export function finishChatRun(chatId: string, run: ActiveRun) {
  if (runs().get(chatId) === run) runs().delete(chatId);
  run.finish();
}

export function stopChatRun(chatId: string): boolean {
  const run = runs().get(chatId);
  if (!run) return false;
  run.stop("Stopped from the chat.");
  return true;
}

export function isChatRunning(chatId: string): boolean {
  return runs().has(chatId);
}
