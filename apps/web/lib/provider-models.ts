import {
  LISTED_PROVIDER,
  listedModels,
  PROVIDER_BASE_URL,
} from "@agentlathe/runner";
import { judgeEndpoint, OPENAI_JUDGE_MODEL } from "./judge";

const PROVIDER_MODELS_URL = `${PROVIDER_BASE_URL}/models`;
const OPENROUTER_JUDGE_MODELS_URL =
  "https://openrouter.ai/api/v1/models?output_modalities=decisions";
const CACHE_TTL_MS = 60 * 60 * 1000;

export const PRICE_SOURCE = LISTED_PROVIDER
  ? "LiteLLM's public price list"
  : "provider-published prices";

export type ModelOption = {
  id: string;
  name: string;
  contextLength: number | null;
  promptPrice: number | null;
  cachedPromptPrice: number | null;
  completionPrice: number | null;
};

type ProviderModelsResponse = {
  data?: Array<{
    id: string;
    name?: string;
    context_length?: number;
    pricing?: {
      prompt?: string;
      input_cache_read?: string;
      completion?: string;
    };
  }>;
};

function parsePrice(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

const caches = new Map<string, { expiresAt: number; models: ModelOption[] }>();

async function fetchModels(
  url: string,
  apiKey?: string,
): Promise<ModelOption[]> {
  const res = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`Provider models request failed: ${res.status}`);
  const body = (await res.json()) as ProviderModelsResponse;
  return (body.data ?? []).map((model) => ({
    id: model.id,
    name: model.name ?? model.id,
    contextLength: model.context_length ?? null,
    promptPrice: parsePrice(model.pricing?.prompt),
    cachedPromptPrice: parsePrice(model.pricing?.input_cache_read),
    completionPrice: parsePrice(model.pricing?.completion),
  }));
}

type TokenCounts = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export type RunCosts = {
  reportedCostUsd: number | null;
  unreportedInputTokens: number;
  unreportedCachedInputTokens: number;
  unreportedOutputTokens: number;
  unmeasuredRuns: number;
};

const estimateUnreported = (
  models: ModelOption[],
  modelId: string | null,
  costs: RunCosts,
) =>
  estimateCostUsd(models, modelId, {
    inputTokens: costs.unreportedInputTokens,
    cachedInputTokens: costs.unreportedCachedInputTokens,
    outputTokens: costs.unreportedOutputTokens,
  });

const hasUnreported = (costs: RunCosts) =>
  costs.unreportedInputTokens + costs.unreportedOutputTokens > 0;

export function costUsd(
  models: ModelOption[],
  modelId: string | null,
  costs: RunCosts,
): number | null {
  const estimate = estimateUnreported(models, modelId, costs);
  if (costs.reportedCostUsd !== null)
    return costs.reportedCostUsd + (estimate ?? 0);
  return costs.unmeasuredRuns > 0 && !hasUnreported(costs) ? null : estimate;
}

export function isCostPartial(
  models: ModelOption[],
  modelId: string | null,
  costs: RunCosts,
): boolean {
  if (costUsd(models, modelId, costs) === null) return false;
  return (
    costs.unmeasuredRuns > 0 ||
    (hasUnreported(costs) &&
      estimateUnreported(models, modelId, costs) === null)
  );
}

export function costSource(
  models: ModelOption[],
  agents: (RunCosts & { model: string | null })[],
): string {
  const reported = agents.some((agent) => agent.reportedCostUsd !== null);
  const rest = agents.filter(hasUnreported);
  const priced = rest.filter(
    (agent) => estimateUnreported(models, agent.model, agent) !== null,
  );
  const source = !reported
    ? `estimated with ${PRICE_SOURCE}`
    : priced.length > 0
      ? "partly reported by the provider, partly estimated"
      : "reported by the provider";
  return priced.length < rest.length ||
    agents.some((agent) => agent.unmeasuredRuns > 0)
    ? `${source}; some runs have no price`
    : source;
}

export function estimateCostUsd(
  models: ModelOption[],
  modelId: string | null,
  tokens: TokenCounts,
): number | null {
  if (!modelId) return null;
  const model = models.find((candidate) => candidate.id === modelId);
  if (!model || model.promptPrice === null || model.completionPrice === null)
    return null;
  const cached = Math.min(tokens.cachedInputTokens, tokens.inputTokens);
  return (
    (tokens.inputTokens - cached) * model.promptPrice +
    cached * (model.cachedPromptPrice ?? model.promptPrice) +
    tokens.outputTokens * model.completionPrice
  );
}

async function publishedModels(
  url: string,
  apiKey?: string,
): Promise<ModelOption[]> {
  const cache = caches.get(url);
  if (cache && cache.expiresAt >= Date.now()) return cache.models;
  try {
    const models = await fetchModels(url, apiKey);
    caches.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, models });
    return models;
  } catch {
    // Do not cache the failure; serve the stale cache if there is one.
    return cache?.models ?? [];
  }
}

export async function getProviderModels(): Promise<ModelOption[]> {
  const [models, list] = await Promise.all([
    // OpenRouter's /models is public, but OpenAI's and LiteLLM's require the key.
    publishedModels(PROVIDER_MODELS_URL, process.env.PROVIDER_API_KEY),
    listedModels(),
  ]);
  if (!list) return models;
  return models.map((model) => {
    const listed = list.get(model.id);
    if (!listed) return model;
    const priced = model.promptPrice !== null || model.completionPrice !== null;
    return {
      ...model,
      contextLength: model.contextLength ?? listed.contextLength,
      promptPrice: priced ? model.promptPrice : listed.promptPrice,
      cachedPromptPrice: priced
        ? model.cachedPromptPrice
        : listed.cachedPromptPrice,
      completionPrice: priced ? model.completionPrice : listed.completionPrice,
    };
  });
}

export async function getJudgeModels(): Promise<ModelOption[]> {
  const { openai, openrouter } = judgeEndpoint();
  if (openrouter) return publishedModels(OPENROUTER_JUDGE_MODELS_URL);
  if (!openai) return [];
  const models = await getProviderModels();
  return models.filter((model) => model.id === OPENAI_JUDGE_MODEL);
}
