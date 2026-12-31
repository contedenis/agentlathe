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
  completionPrice: number | null;
};

type ProviderModelsResponse = {
  data?: Array<{
    id: string;
    name?: string;
    context_length?: number;
    pricing?: { prompt?: string; completion?: string };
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
  });
  if (!res.ok) throw new Error(`Provider models request failed: ${res.status}`);
  const body = (await res.json()) as ProviderModelsResponse;
  return (body.data ?? []).map((model) => ({
    id: model.id,
    name: model.name ?? model.id,
    contextLength: model.context_length ?? null,
    promptPrice: parsePrice(model.pricing?.prompt),
    completionPrice: parsePrice(model.pricing?.completion),
  }));
}

export function estimateCostUsd(
  models: ModelOption[],
  modelId: string | null,
  inputTokens: number,
  outputTokens: number,
): number | null {
  if (!modelId) return null;
  const model = models.find((candidate) => candidate.id === modelId);
  if (!model || model.promptPrice === null || model.completionPrice === null)
    return null;
  return inputTokens * model.promptPrice + outputTokens * model.completionPrice;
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
