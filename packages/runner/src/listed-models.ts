import { PROVIDER_BASE_URL } from "./provider-url";

const LIST_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const LIST_TTL_MS = 24 * 60 * 60 * 1000;
const LIST_RETRY_MS = 60 * 1000;

const LITELLM_PROVIDERS: Record<string, string> = {
  "api.openai.com": "openai",
  "api.mistral.ai": "mistral",
  "api.groq.com": "groq",
  "api.deepseek.com": "deepseek",
  "api.x.ai": "xai",
};

const ACCEPTS_PDF_FILES = new Set(["openai"]);

export const LISTED_PROVIDER: string | undefined = URL.canParse(
  PROVIDER_BASE_URL,
)
  ? LITELLM_PROVIDERS[new URL(PROVIDER_BASE_URL).hostname]
  : undefined;

export type ListedModel = {
  promptPrice: number | null;
  cachedPromptPrice: number | null;
  completionPrice: number | null;
  contextLength: number | null;
  inputModalities: string[] | null;
};

type ListEntry = {
  litellm_provider?: string;
  input_cost_per_token?: unknown;
  cache_read_input_token_cost?: unknown;
  output_cost_per_token?: unknown;
  max_input_tokens?: unknown;
  supports_vision?: unknown;
  supports_pdf_input?: unknown;
};

const price = (value: unknown) =>
  typeof value === "number" && value >= 0 ? value : null;

function modalities(provider: string, entry: ListEntry): string[] | null {
  const files =
    entry.supports_pdf_input === true && ACCEPTS_PDF_FILES.has(provider);
  if (typeof entry.supports_vision !== "boolean" && !files) return null;
  return [
    "text",
    ...(entry.supports_vision === false ? [] : ["image"]),
    ...(files ? ["file"] : []),
  ];
}

async function fetchList(provider: string): Promise<Map<string, ListedModel>> {
  const res = await fetch(LIST_URL, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`Model list request failed: ${res.status}`);
  const entries = (await res.json()) as Record<string, ListEntry>;
  const prefix = `${provider}/`;
  const models = new Map<string, ListedModel>();
  for (const [name, entry] of Object.entries(entries)) {
    if (entry.litellm_provider !== provider) continue;
    models.set(name.startsWith(prefix) ? name.slice(prefix.length) : name, {
      promptPrice: price(entry.input_cost_per_token),
      cachedPromptPrice: price(entry.cache_read_input_token_cost),
      completionPrice: price(entry.output_cost_per_token),
      contextLength:
        typeof entry.max_input_tokens === "number" && entry.max_input_tokens > 0
          ? entry.max_input_tokens
          : null,
      inputModalities: modalities(provider, entry),
    });
  }
  return models;
}

let models: Map<string, ListedModel> | null = null;
let refresh: Promise<void> | null = null;
let refreshAfter = 0;

export async function listedModels(): Promise<Map<string, ListedModel> | null> {
  if (!LISTED_PROVIDER) return null;
  if (!refresh && Date.now() >= refreshAfter) {
    refresh = fetchList(LISTED_PROVIDER)
      .then((list) => {
        models = list;
        refreshAfter = Date.now() + LIST_TTL_MS;
      })
      .catch(() => {
        refreshAfter = Date.now() + LIST_RETRY_MS;
      })
      .finally(() => {
        refresh = null;
      });
  }
  if (refreshAfter === 0) await refresh;
  return models;
}
