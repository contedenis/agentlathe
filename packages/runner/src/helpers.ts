import {
  CHARS_PER_TOKEN,
  capToolName,
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_EMBEDDING_MODEL,
  SECRET_ENV_PREFIX,
  TOOL_RESULT_CONTEXT_SHARE,
} from "@agentlathe/db";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { type ToolSet, wrapLanguageModel } from "ai";
import { listedModels } from "./listed-models";
import { stopSilentModel } from "./model-silence";
import { PROVIDER_BASE_URL } from "./provider-url";

const provider = createOpenAICompatible({
  name: "provider",
  apiKey: process.env.PROVIDER_API_KEY,
  baseURL: PROVIDER_BASE_URL,
  includeUsage: true,
  supportedUrls: () => ({ "image/*": [/^https:\/\//] }),
});

export function buildProvider(model: string) {
  return wrapLanguageModel({
    model: provider(model),
    middleware: stopSilentModel,
  });
}

const DEFAULT_RUN_TIMEOUT_SECONDS = 30 * 60;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export function runTimeout(): { totalMs: number } {
  const seconds = Number(process.env.RUN_TIMEOUT_SECONDS);
  const ms =
    (Number.isFinite(seconds) && seconds > 0
      ? seconds
      : DEFAULT_RUN_TIMEOUT_SECONDS) * 1000;
  return { totalMs: Math.min(Math.max(Math.round(ms), 1), MAX_TIMEOUT_MS) };
}

export function embeddingModelId(): string {
  return process.env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;
}

export function buildEmbeddingModel() {
  return provider.embeddingModel(embeddingModelId());
}

export function buildAuth(authConfig: unknown): Record<string, string> {
  if (!authConfig || typeof authConfig !== "object") return {};
  const headers = (authConfig as { headers?: unknown }).headers;
  if (!headers || typeof headers !== "object") return {};
  const resolved: Record<string, string> = {};
  for (const [name, value] of Object.entries(
    headers as Record<string, string>,
  )) {
    if (typeof value === "string" && value.startsWith(SECRET_ENV_PREFIX)) {
      // "" counts as unset: compose's ${VAR:-} pattern injects empty strings.
      const secret = process.env[value];
      if (!secret)
        throw new Error(
          `Auth header "${name}" references the env var ${value}, which is not set.`,
        );
      resolved[name] = secret;
    } else {
      resolved[name] = value;
    }
  }
  return resolved;
}

const PROVIDER_MODELS_URL = `${PROVIDER_BASE_URL}/models`;

interface ProviderModelsResponse {
  data?: Array<{
    id: string;
    context_length?: number;
    architecture?: { input_modalities?: unknown };
  }>;
}

type ModelInfo = { contextLength?: number; inputModalities?: string[] };

// A failed fetch is NOT cached: 60s cooldown, then retry.
const MODEL_LIMITS_TTL_MS = 60 * 60 * 1000;
let modelLimits: Record<string, ModelInfo> | null = null;
let modelLimitsRefresh: Promise<void> | null = null;
let refreshAfter = 0;
let retryAfter = 0;

async function loadModelLimits(): Promise<Record<string, ModelInfo>> {
  // OpenRouter's /models is public, but OpenAI's and LiteLLM's require the key.
  const apiKey = process.env.PROVIDER_API_KEY;
  const res = await fetch(PROVIDER_MODELS_URL, {
    signal: AbortSignal.timeout(5_000),
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
  });
  if (!res.ok) throw new Error(`Provider models request failed: ${res.status}`);
  const body = (await res.json()) as ProviderModelsResponse;
  const limits: Record<string, ModelInfo> = {};
  for (const model of body.data ?? []) {
    const modalities = model.architecture?.input_modalities;
    limits[model.id] = {
      contextLength:
        typeof model.context_length === "number"
          ? model.context_length
          : undefined,
      inputModalities: Array.isArray(modalities)
        ? modalities.filter(
            (value): value is string => typeof value === "string",
          )
        : undefined,
    };
  }
  return limits;
}

export function fallbackContextLimit(): number {
  const tokens = Number(process.env.CONTEXT_LIMIT_FALLBACK);
  return Number.isInteger(tokens) && tokens > 0
    ? tokens
    : DEFAULT_CONTEXT_LIMIT;
}

async function publishedInfo(model: string): Promise<ModelInfo | undefined> {
  const now = Date.now();
  if (
    !modelLimitsRefresh &&
    (!modelLimits || now >= refreshAfter) &&
    now >= retryAfter
  ) {
    modelLimitsRefresh = loadModelLimits()
      .then((limits) => {
        modelLimits = limits;
        refreshAfter = Date.now() + MODEL_LIMITS_TTL_MS;
      })
      .catch(() => {
        retryAfter = Date.now() + 60_000;
      })
      .finally(() => {
        modelLimitsRefresh = null;
      });
  }
  if (!modelLimits) await modelLimitsRefresh;
  return modelLimits?.[model];
}

async function modelInfo(model: string) {
  const [published, list] = await Promise.all([
    publishedInfo(model),
    listedModels(),
  ]);
  const listed = list?.get(model);
  return {
    contextLength: published?.contextLength ?? listed?.contextLength,
    inputModalities: published?.inputModalities ?? listed?.inputModalities,
  };
}

export async function getContextLimit(model: string): Promise<number> {
  return (await modelInfo(model)).contextLength ?? fallbackContextLimit();
}

export async function getInputModalities(
  model: string,
): Promise<string[] | null> {
  return (await modelInfo(model)).inputModalities ?? null;
}

export function __resetContextLimitCache(): void {
  modelLimits = null;
  modelLimitsRefresh = null;
  refreshAfter = 0;
  retryAfter = 0;
}

export function estimateTokens(messages: unknown): number {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export function toolResultLimit(contextLimit: number): number {
  return Math.min(
    Math.floor(contextLimit * TOOL_RESULT_CONTEXT_SHARE) * CHARS_PER_TOKEN,
    MAX_RESPONSE_BYTES,
  );
}

export function addTool(
  target: ToolSet,
  name: string,
  toolDef: ToolSet[string],
): string {
  let finalName = name;
  let n = 2;
  while (finalName in target) {
    finalName = capToolName(`${name}_${n}`);
    n += 1;
  }
  if (finalName !== name)
    console.warn(`Tool name collision: "${name}" renamed to "${finalName}".`);
  target[finalName] = toolDef;
  return finalName;
}

// Approval must follow the FINAL name, or a collision rename drops the gate.
export function addToolWithApproval(
  target: ToolSet,
  name: string,
  toolDef: ToolSet[string],
  approvedNames: Set<string>,
  approvalTarget: Set<string>,
): string {
  const finalName = addTool(target, name, toolDef);
  if (approvedNames.has(name)) approvalTarget.add(finalName);
  return finalName;
}
