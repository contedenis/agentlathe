import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_PORT } from "./port.mjs";

type StorageState = { cookies: { name: string; value: string }[] };

function adminCookie(): string {
  const state = JSON.parse(
    readFileSync(join(__dirname, ".auth/admin.json"), "utf8"),
  ) as StorageState;
  return state.cookies
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

export function adminFetch(
  input: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
): Promise<Response> {
  return fetch(input, {
    ...init,
    headers: { ...init.headers, cookie: adminCookie() },
  });
}

let personalKey: Promise<string> | undefined;

async function createKey(body: unknown): Promise<string> {
  const response = await adminFetch(
    `http://localhost:${APP_PORT}/api/api-keys`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (response.status !== 201)
    throw new Error(`creating an API key failed: ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

export function adminApiKey(): Promise<string> {
  personalKey ??= createKey({ name: "e2e", kind: "personal" });
  return personalKey;
}

export function serviceApiKey(agentId: string): Promise<string> {
  return createKey({
    name: "e2e-service",
    kind: "service",
    agentIds: [agentId],
  });
}
