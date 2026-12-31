import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESTARTED, startRun, stopActiveRuns } from "./active-runs";

beforeEach(() => {
  (globalThis as { __agentlatheActiveRuns?: unknown }).__agentlatheActiveRuns =
    undefined;
});

const reasonOf = (signal: AbortSignal) => (signal.reason as Error).message;

describe("startRun", () => {
  it("stops the run when its client leaves, with the reason to record", () => {
    const client = new AbortController();
    const run = startRun({ signal: client.signal, reason: "left" });
    expect(run?.signal.aborted).toBe(false);
    client.abort();
    expect(run && reasonOf(run.signal)).toBe("left");
    expect(run?.signal.reason).toMatchObject({ name: "AbortError" });
  });

  it("leaves a finished run alone", () => {
    const client = new AbortController();
    const run = startRun({ signal: client.signal, reason: "left" });
    run?.finish();
    client.abort();
    expect(run?.signal.aborted).toBe(false);
  });
});

describe("stopActiveRuns", () => {
  it("waits for a run that ends in time, and accepts no more", async () => {
    const run = startRun();
    setTimeout(() => run?.finish(), 20);
    await stopActiveRuns(5000, 0);
    expect(run?.signal.aborted).toBe(false);
    expect(startRun()).toBeNull();
  });

  it("cuts a run that outlasts the wait, and gives it time to be recorded", async () => {
    const run = startRun();
    const recorded = vi.fn();
    run?.signal.addEventListener("abort", () =>
      setTimeout(() => {
        recorded();
        run.finish();
      }, 20),
    );
    await stopActiveRuns(0, 5000);
    expect(run && reasonOf(run.signal)).toBe(RESTARTED);
    expect(recorded).toHaveBeenCalledTimes(1);
  });
});
