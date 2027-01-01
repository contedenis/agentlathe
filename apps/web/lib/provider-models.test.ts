import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Module = typeof import("./provider-models");

async function freshModule(): Promise<Module> {
  vi.resetModules();
  return import("./provider-models");
}

function okOnce(payload: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getProviderModels — shaping the provider payload", () => {
  it("maps ids, names, context length and prices", async () => {
    vi.stubGlobal(
      "fetch",
      okOnce({
        data: [
          {
            id: "openai/gpt-4o",
            name: "GPT-4o",
            context_length: 128000,
            pricing: {
              prompt: "0.0000025",
              input_cache_read: "0.00000125",
              completion: "0.00001",
            },
          },
        ],
      }),
    );
    const { getProviderModels } = await freshModule();

    expect(await getProviderModels()).toEqual([
      {
        id: "openai/gpt-4o",
        name: "GPT-4o",
        contextLength: 128000,
        promptPrice: 0.0000025,
        cachedPromptPrice: 0.00000125,
        completionPrice: 0.00001,
      },
    ]);
  });

  it("falls back to the id when the model has no name, and nulls a missing context length", async () => {
    vi.stubGlobal("fetch", okOnce({ data: [{ id: "some/model" }] }));
    const { getProviderModels } = await freshModule();

    expect(await getProviderModels()).toEqual([
      {
        id: "some/model",
        name: "some/model",
        contextLength: null,
        promptPrice: null,
        cachedPromptPrice: null,
        completionPrice: null,
      },
    ]);
  });

  it("nulls a price that is not a finite non-negative number", async () => {
    vi.stubGlobal(
      "fetch",
      okOnce({
        data: [
          {
            id: "weird/model",
            pricing: { prompt: "not-a-number", completion: "-1" },
          },
        ],
      }),
    );
    const { getProviderModels } = await freshModule();

    const [model] = await getProviderModels();
    expect(model.promptPrice).toBeNull();
    expect(model.completionPrice).toBeNull();
  });

  it("treats a missing data array as no models", async () => {
    vi.stubGlobal("fetch", okOnce({}));
    const { getProviderModels } = await freshModule();

    expect(await getProviderModels()).toEqual([]);
  });
});

describe("getProviderModels — caching, and what a failure must not do", () => {
  it("serves the cache instead of fetching again inside the TTL", async () => {
    const fetchMock = okOnce({ data: [{ id: "a/b" }] });
    vi.stubGlobal("fetch", fetchMock);
    const { getProviderModels } = await freshModule();

    await getProviderModels();
    await getProviderModels();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns no models when the first call fails and there is nothing cached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const { getProviderModels } = await freshModule();

    expect(await getProviderModels()).toEqual([]);
  });

  it("returns no models when the provider answers a non-2xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 503 })),
    );
    const { getProviderModels } = await freshModule();

    expect(await getProviderModels()).toEqual([]);
  });

  it("serves the stale cache on failure and retries on the next call", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: "a/b" }] }), {
          status: 200,
        }),
      )
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: "c/d" }] }), {
          status: 200,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    const { getProviderModels } = await freshModule();

    expect((await getProviderModels())[0].id).toBe("a/b");

    vi.advanceTimersByTime(61 * 60 * 1000);
    expect((await getProviderModels())[0].id).toBe("a/b");

    expect((await getProviderModels())[0].id).toBe("c/d");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});

describe("estimateCostUsd", () => {
  const models = [
    {
      id: "openai/gpt-4o",
      name: "GPT-4o",
      contextLength: 128000,
      promptPrice: 0.001,
      cachedPromptPrice: 0.0001,
      completionPrice: 0.002,
    },
    {
      id: "free/model",
      name: "Free",
      contextLength: null,
      promptPrice: null,
      cachedPromptPrice: null,
      completionPrice: null,
    },
    {
      id: "no-cache/price",
      name: "No cache price",
      contextLength: null,
      promptPrice: 0.001,
      cachedPromptPrice: null,
      completionPrice: 0.002,
    },
  ];
  const used = (
    inputTokens: number,
    outputTokens: number,
    cachedInputTokens = 0,
  ) => ({ inputTokens, cachedInputTokens, outputTokens });

  it("multiplies each token count by its own price", async () => {
    const { estimateCostUsd } = await freshModule();

    expect(
      estimateCostUsd(models, "openai/gpt-4o", used(1000, 500)),
    ).toBeCloseTo(2);
  });

  it("charges cached input at its own price, or at the full one when none is published", async () => {
    const { estimateCostUsd } = await freshModule();

    expect(
      estimateCostUsd(models, "openai/gpt-4o", used(1000, 500, 800)),
    ).toBeCloseTo(0.2 + 0.08 + 1);
    expect(
      estimateCostUsd(models, "no-cache/price", used(1000, 500, 800)),
    ).toBeCloseTo(2);
  });

  it("returns null without a model id, for an unknown model, or without prices", async () => {
    const { estimateCostUsd } = await freshModule();

    expect(estimateCostUsd(models, null, used(10, 10))).toBeNull();
    expect(estimateCostUsd(models, "nobody/knows", used(10, 10))).toBeNull();
    expect(estimateCostUsd(models, "free/model", used(10, 10))).toBeNull();
  });

  it("is zero, not null, when the run used no tokens", async () => {
    const { estimateCostUsd } = await freshModule();

    expect(estimateCostUsd(models, "openai/gpt-4o", used(0, 0))).toBe(0);
  });

  it("never counts more cached input than there was", async () => {
    const { estimateCostUsd } = await freshModule();

    expect(
      estimateCostUsd(models, "openai/gpt-4o", used(1000, 500, 9000)),
    ).toBe(estimateCostUsd(models, "openai/gpt-4o", used(1000, 500, 1000)));
  });
});

describe("costUsd", () => {
  const models = [
    {
      id: "known",
      name: "Known",
      contextLength: null,
      promptPrice: 0.001,
      cachedPromptPrice: null,
      completionPrice: 0.002,
    },
  ];
  const costs = (reportedCostUsd: number | null, unreported: number) => ({
    reportedCostUsd,
    unreportedInputTokens: unreported,
    unreportedCachedInputTokens: 0,
    unreportedOutputTokens: 0,
    unmeasuredRuns: 0,
  });

  it("takes what the provider reported, and estimates only the runs without it", async () => {
    const { costSource, costUsd } = await freshModule();

    expect(costUsd(models, "known", costs(0.7, 0))).toBeCloseTo(0.7);
    expect(costSource(models, [{ model: "known", ...costs(0.7, 0) }])).toBe(
      "reported by the provider",
    );
    expect(costUsd(models, "known", costs(0.7, 1000))).toBeCloseTo(1.7);
    expect(costSource(models, [{ model: "known", ...costs(0.7, 1000) }])).toBe(
      "partly reported by the provider, partly estimated",
    );
    expect(costUsd(models, "known", costs(null, 1000))).toBeCloseTo(1);
    expect(costSource(models, [{ model: "known", ...costs(null, 1000) }])).toBe(
      "estimated with provider-published prices",
    );
  });

  it("says when some runs have neither a reported cost nor a price", async () => {
    const { costSource, isCostPartial } = await freshModule();
    const known = { model: "known", ...costs(null, 1000) };
    const mixed = { model: "unlisted", ...costs(0.7, 1000) };

    expect(costSource(models, [mixed])).toBe(
      "reported by the provider; some runs have no price",
    );
    expect(costSource(models, [known, mixed])).toBe(
      "partly reported by the provider, partly estimated; some runs have no price",
    );
    expect(isCostPartial(models, "unlisted", mixed)).toBe(true);
    expect(isCostPartial(models, "known", mixed)).toBe(false);
    expect(isCostPartial(models, "unlisted", costs(0.7, 0))).toBe(false);
  });

  it("does not take a run whose usage never came for a free one", async () => {
    const { costSource, costUsd, isCostPartial } = await freshModule();
    const nothing = { ...costs(null, 0), unmeasuredRuns: 1 };
    const some = { ...costs(0.7, 0), unmeasuredRuns: 1 };

    expect(costUsd(models, "known", costs(null, 0))).toBe(0);
    expect(costUsd(models, "known", nothing)).toBeNull();
    expect(isCostPartial(models, "known", nothing)).toBe(false);
    expect(costUsd(models, "known", some)).toBeCloseTo(0.7);
    expect(isCostPartial(models, "known", some)).toBe(true);
    expect(costSource(models, [{ model: "known", ...some }])).toBe(
      "reported by the provider; some runs have no price",
    );
  });

  it("needs no published price for a reported cost", async () => {
    const { costUsd } = await freshModule();

    expect(costUsd(models, "unlisted", costs(0.7, 0))).toBeCloseTo(0.7);
    expect(costUsd(models, "unlisted", costs(null, 1000))).toBeNull();
  });
});

describe("getProviderModels — a provider that publishes only names", () => {
  function stubOpenAI(models: unknown[]) {
    vi.stubEnv("PROVIDER_BASE_URL", "https://api.openai.com/v1");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("litellm")
          ? new Response(
              JSON.stringify({
                "gpt-4o": {
                  litellm_provider: "openai",
                  input_cost_per_token: 0.0000025,
                  cache_read_input_token_cost: 0.00000125,
                  output_cost_per_token: 0.00001,
                  max_input_tokens: 128_000,
                },
              }),
            )
          : new Response(JSON.stringify({ data: models })),
      ),
    );
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("takes prices and context from LiteLLM's list, and says so", async () => {
    stubOpenAI([{ id: "gpt-4o" }, { id: "gpt-unknown" }]);
    const { getProviderModels, PRICE_SOURCE } = await freshModule();

    const [known, unknown] = await getProviderModels();

    expect(known).toMatchObject({
      contextLength: 128_000,
      promptPrice: 0.0000025,
      cachedPromptPrice: 0.00000125,
      completionPrice: 0.00001,
    });
    expect(unknown).toMatchObject({
      contextLength: null,
      promptPrice: null,
      completionPrice: null,
    });
    expect(PRICE_SOURCE).toContain("LiteLLM");
  });

  it("keeps what the provider does publish", async () => {
    stubOpenAI([
      {
        id: "gpt-4o",
        context_length: 64_000,
        pricing: { prompt: "0.5", completion: "0.7" },
      },
    ]);
    const { getProviderModels } = await freshModule();

    expect((await getProviderModels())[0]).toMatchObject({
      contextLength: 64_000,
      promptPrice: 0.5,
      cachedPromptPrice: null,
      completionPrice: 0.7,
    });
  });
});

describe("getJudgeModels", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function stubLists() {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("litellm")
        ? new Response("{}")
        : new Response(
            JSON.stringify({
              data: url.includes("output_modalities=decisions")
                ? [{ id: "typesafe/jev-1.16" }]
                : [{ id: "gpt-4o" }, { id: "gpt-6-luna" }],
            }),
          ),
    );
    vi.stubGlobal("fetch", fetchMock);
  }

  it.each([
    ["https://openrouter.ai/api/v1", "", ["typesafe/jev-1.16"]],
    ["https://api.openai.com/v1", "", ["gpt-6-luna"]],
    ["http://localhost:11434/v1", "", []],
    [
      "https://openrouter.ai/api/v1",
      "https://api.typesafe.ai/v1/systemone",
      [],
    ],
  ])(
    "with provider %s and JUDGE_URL %j lists %j",
    async (provider, judgeUrl, ids) => {
      vi.stubEnv("PROVIDER_BASE_URL", provider);
      vi.stubEnv("JUDGE_URL", judgeUrl);
      stubLists();
      const { getJudgeModels, getProviderModels } = await freshModule();

      await getProviderModels();
      expect((await getJudgeModels()).map((model) => model.id)).toEqual(ids);
    },
  );
});

describe("getJudgeModels — provider auth", () => {
  it("never sends the provider key to the judge's host", async () => {
    vi.stubEnv("PROVIDER_BASE_URL", "http://localhost:11434/v1");
    vi.stubEnv("PROVIDER_API_KEY", "provider-key");
    vi.stubEnv("JUDGE_URL", "https://openrouter.ai/api/v1/decisions");
    const fetchMock = okOnce({ data: [{ id: "typesafe/jev-1.16" }] });
    vi.stubGlobal("fetch", fetchMock);
    const { getJudgeModels } = await freshModule();

    expect(await getJudgeModels()).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toContain("openrouter.ai");
    expect(fetchMock.mock.calls[0][1]?.headers).toBeUndefined();
    vi.unstubAllEnvs();
  });
});

describe("getProviderModels — provider auth", () => {
  it("sends the provider key when set, and no auth header when unset", async () => {
    vi.stubEnv("PROVIDER_API_KEY", "sk-test");
    const withKey = okOnce({ data: [] });
    vi.stubGlobal("fetch", withKey);
    const { getProviderModels } = await freshModule();
    await getProviderModels();
    expect(withKey.mock.calls[0][1]?.headers).toEqual({
      Authorization: "Bearer sk-test",
    });

    vi.stubEnv("PROVIDER_API_KEY", "");
    const withoutKey = okOnce({ data: [] });
    vi.stubGlobal("fetch", withoutKey);
    const fresh = await freshModule();
    await fresh.getProviderModels();
    expect(withoutKey.mock.calls[0][1]?.headers).toBeUndefined();
    vi.unstubAllEnvs();
  });
});
