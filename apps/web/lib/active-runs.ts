export const RESTARTED =
  "agentlathe was restarted while the run was in progress.";
export const CLIENT_LEFT = "The client closed the connection.";
export const PLAYGROUND_LEFT =
  "Stopped from the dashboard, or the page was closed.";
export const RESTARTING = "agentlathe is restarting. Try again in a moment.";

export type ActiveRun = {
  signal: AbortSignal;
  stop: (reason: string) => void;
  finish: () => void;
};

type ActiveRuns = {
  stopping: boolean;
  runs: Map<ActiveRun, Promise<void>>;
};

// On globalThis: the instrumentation hook and the route handlers are separate bundles, each with its own copy of this module.
function activeRuns(): ActiveRuns {
  const state = globalThis as { __agentlatheActiveRuns?: ActiveRuns };
  state.__agentlatheActiveRuns ??= { stopping: false, runs: new Map() };
  return state.__agentlatheActiveRuns;
}

export function startRun(client?: {
  signal: AbortSignal;
  reason: string;
}): ActiveRun | null {
  const { stopping, runs } = activeRuns();
  if (stopping) return null;
  const controller = new AbortController();
  // An AbortError: with any other error, the SDK takes a cut in the middle of the model's answer for a failure of the provider, or for its end.
  const stop = (reason: string) =>
    controller.abort(new DOMException(reason, "AbortError"));
  const onClientLeft = () => stop(client?.reason ?? CLIENT_LEFT);
  let settle = () => {};
  const finished = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const run: ActiveRun = {
    signal: controller.signal,
    stop,
    finish: () => {
      client?.signal.removeEventListener("abort", onClientLeft);
      runs.delete(run);
      settle();
    },
  };
  runs.set(run, finished);
  if (client?.signal.aborted) onClientLeft();
  else client?.signal.addEventListener("abort", onClientLeft, { once: true });
  return run;
}

function settledWithin(promises: Promise<unknown>[], ms: number) {
  return Promise.race([
    Promise.all(promises).then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);
}

export async function stopActiveRuns(
  drainMs: number,
  abortSettleMs: number,
): Promise<void> {
  const active = activeRuns();
  active.stopping = true;
  if (await settledWithin([...active.runs.values()], drainMs)) return;
  for (const run of active.runs.keys()) run.stop(RESTARTED);
  await settledWithin([...active.runs.values()], abortSettleMs);
}
