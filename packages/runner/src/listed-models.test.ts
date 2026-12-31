import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LIST = {
  "gpt-4o": {
    litellm_provider: "openai",
    input_cost_per_token: 0.0000025,
    cache_read_input_token_cost: 0.00000125,
    output_cost_per_token: 0.00001,
    max_input_tokens: 128_000,
    supports_vision: true,
    supports_pdf_input: true,
  },
  "o3-mini": {
    litellm_provider: "openai",
    max_input_tokens: 200_000,
    supports_vision: false,
  },
  "gpt-3.5-turbo": { litellm_provider: "openai", max_input_tokens: 16_385 },
  "openrouter/gpt-4o": {
    litellm_provider: "openrouter",
    input_cost_per_token: 1,
    output_cost_per_token: 1,
    max_input_tokens: 1,
  },
  "groq/meta-llama/llama-4": {
    litellm_provider: "groq",
    input_cost_per_token: 0.0000001,
    output_cost_per_token: 0.0000003,
    max_input_tokens: 131_072,
    supports_vision: true,
    supports_pdf_input: true,
  },
};

const listed = () => new Response(JSON.stringify(LIST));

function stubProvider(
  baseUrl: string,
  {
    published = [],
    list = listed,
  }: { published?: unknown[]; list?: () => Response },
) {
  vi.stubEnv("PROVIDER_BASE_URL", baseUrl);
  const fetchMock = vi.fn(async (url: string) =>
    url.includes("litellm")
      ? list()
      : new Response(JSON.stringify({ data: published })),
  );
  vi.stubGlobal("fetch", fetchMock);
  return {
    listCalls: () =>
      fetchMock.mock.calls.filter(([url]) => url.includes("litellm")).length,
  };
}

const OPENAI = "https://api.openai.com/v1";
const GROQ = "https://api.groq.com/openai/v1";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("listedModels", () => {
  it("lists only the models of the provider being called", async () => {
    stubProvider(OPENAI, {});
    const { listedModels } = await import("./listed-models");

    const models = await listedModels();

    expect([...(models?.keys() ?? [])]).toEqual([
      "gpt-4o",
      "o3-mini",
      "gpt-3.5-turbo",
    ]);
    expect(models?.get("gpt-4o")).toEqual({
      promptPrice: 0.0000025,
      cachedPromptPrice: 0.00000125,
      completionPrice: 0.00001,
      contextLength: 128_000,
      inputModalities: ["text", "image", "file"],
    });
  });

  it("drops the seller's prefix and keeps the maker's", async () => {
    stubProvider(GROQ, {});
    const { listedModels } = await import("./listed-models");

    expect([...((await listedModels())?.keys() ?? [])]).toEqual([
      "meta-llama/llama-4",
    ]);
  });

  it.each(["https://openrouter.ai/api/v1", "http://localhost:11434/v1"])(
    "downloads nothing for %s",
    async (baseUrl) => {
      const { listCalls } = stubProvider(baseUrl, {});
      const { listedModels } = await import("./listed-models");

      expect(await listedModels()).toBeNull();
      expect(listCalls()).toBe(0);
    },
  );

  it("downloads the list once a day, and answers with the old one meanwhile", async () => {
    vi.useFakeTimers();
    const { listCalls } = stubProvider(OPENAI, {});
    const { listedModels } = await import("./listed-models");

    await Promise.all([listedModels(), listedModels()]);
    vi.advanceTimersByTime(23 * 60 * 60 * 1000);
    await listedModels();
    expect(listCalls()).toBe(1);

    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    expect((await listedModels())?.has("gpt-4o")).toBe(true);
    expect(listCalls()).toBe(2);
  });

  it("does without the list when the download fails, and retries after a minute", async () => {
    vi.useFakeTimers();
    let up = false;
    const { listCalls } = stubProvider(OPENAI, {
      list: () => (up ? listed() : new Response("nope", { status: 503 })),
    });
    const { listedModels } = await import("./listed-models");

    expect(await listedModels()).toBeNull();
    up = true;
    expect(await listedModels()).toBeNull();
    expect(listCalls()).toBe(1);

    vi.advanceTimersByTime(61 * 1000);
    await listedModels();
    await vi.waitFor(async () =>
      expect((await listedModels())?.has("gpt-4o")).toBe(true),
    );
    expect(listCalls()).toBe(2);
  });
});

describe("what a run knows about its model", () => {
  it("fills in what the provider does not publish", async () => {
    stubProvider(OPENAI, { published: [{ id: "gpt-4o" }] });
    const { getContextLimit, getInputModalities } = await import("./helpers");

    expect(await getContextLimit("o3-mini")).toBe(200_000);
    expect(await getInputModalities("gpt-4o")).toEqual([
      "text",
      "image",
      "file",
    ]);
    expect(await getInputModalities("o3-mini")).toEqual(["text"]);
  });

  it("leaves a model it does not describe as unknown", async () => {
    stubProvider(OPENAI, {});
    const { getContextLimit, getInputModalities } = await import("./helpers");

    expect(await getInputModalities("gpt-3.5-turbo")).toBeNull();
    expect(await getInputModalities("ft:mine")).toBeNull();
    expect(await getContextLimit("ft:mine")).toBe(128_000);
  });

  it("keeps what the provider publishes", async () => {
    stubProvider(OPENAI, {
      published: [
        {
          id: "gpt-4o",
          context_length: 64_000,
          architecture: { input_modalities: ["text"] },
        },
      ],
    });
    const { getContextLimit, getInputModalities } = await import("./helpers");

    expect(await getContextLimit("gpt-4o")).toBe(64_000);
    expect(await getInputModalities("gpt-4o")).toEqual(["text"]);
  });

  it("sends no whole PDF to a provider not known to take one, whatever the list says of the model", async () => {
    stubProvider(GROQ, {});
    const { getInputModalities } = await import("./helpers");

    expect(await getInputModalities("meta-llama/llama-4")).toEqual([
      "text",
      "image",
    ]);
  });
});
