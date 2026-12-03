declare global {
  var __agentlatheChatRuns: Map<string, AbortController> | undefined;
}

function runs(): Map<string, AbortController> {
  globalThis.__agentlatheChatRuns ??= new Map();
  return globalThis.__agentlatheChatRuns;
}

export function startChatRun(chatId: string): AbortController | null {
  if (runs().has(chatId)) return null;
  const controller = new AbortController();
  runs().set(chatId, controller);
  return controller;
}

export function finishChatRun(chatId: string, controller: AbortController) {
  if (runs().get(chatId) === controller) runs().delete(chatId);
}

export function stopChatRun(chatId: string): boolean {
  const controller = runs().get(chatId);
  if (!controller) return false;
  controller.abort(new Error("Stopped from the chat."));
  return true;
}

export function isChatRunning(chatId: string): boolean {
  return runs().has(chatId);
}
