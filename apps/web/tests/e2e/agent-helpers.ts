import { expect } from "@playwright/test";
import { adminFetch } from "./admin-fetch";
import { APP_PORT } from "./port.mjs";
import { stackPool } from "./stack-db";

export const BASE_URL = `http://localhost:${APP_PORT}`;
export const MODEL =
  process.env.E2E_MODEL ?? "~deepseek/deepseek-v4-flash-latest";
export const MODEL_TIMEOUT = 60_000;

type Build = { model: string; systemPrompt: string | null; maxSteps: number };

export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await adminFetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true);
  return (await response.json()) as T;
}

export async function query<T>(sql: string, values: unknown[]): Promise<T[]> {
  const pool = stackPool();
  try {
    return (await pool.query(sql, values)).rows as T[];
  } finally {
    await pool.end();
  }
}

export async function createAgent(
  body: Record<string, unknown>,
): Promise<string> {
  const { id } = await api<{ id: string }>("POST", "/api/agents", {
    model: MODEL,
    autoEvaluate: false,
    ...body,
  });
  return id;
}

export async function publishedOf(agentId: string): Promise<Build> {
  const state = await api<{ published: Build }>(
    "GET",
    `/api/agents/${agentId}/draft`,
  );
  return state.published;
}

export async function saveDraft(
  agentId: string,
  change: Record<string, unknown>,
) {
  const published = await publishedOf(agentId);
  await api("PUT", `/api/agents/${agentId}/draft`, {
    config: { ...published, ...change },
    base: published,
    revision: null,
  });
}

export async function runPlayground(
  agentId: string,
  parts: Array<Record<string, unknown>>,
): Promise<string> {
  const response = await adminFetch(`${BASE_URL}/api/agents/${agentId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ id: "m1", role: "user", parts }] }),
  });
  expect(response.status).toBe(200);
  const runId = (await response.text()).match(/"runId":"([0-9a-f-]{36})"/)?.[1];
  if (!runId) throw new Error("the run was not recorded");
  return runId;
}
