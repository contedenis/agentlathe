import { APICallError, extractJsonMiddleware, wrapLanguageModel } from "ai";
import { buildProvider } from "./helpers";

export type AnswerFormat =
  | { type: "json_object" }
  | {
      type: "json_schema";
      json_schema: {
        name: string;
        schema: Record<string, unknown>;
        [key: string]: unknown;
      };
    };

export function renderAnswerFormat(format: AnswerFormat): string {
  const rule =
    "Write your final answer as JSON only, with no text or code fence around it.";
  if (format.type === "json_object")
    return `## Answer format\n${rule} It must be a JSON object.`;
  return `## Answer format\n${rule} It must follow this JSON Schema:\n${JSON.stringify(format.json_schema.schema)}`;
}

export function buildAnswerModel(model: string, format: AnswerFormat) {
  let refused = false;

  async function ask<Params extends { providerOptions?: object }, Result>(
    params: Params,
    call: (params: Params) => PromiseLike<Result>,
  ): Promise<Result> {
    if (!refused)
      try {
        return await call({
          ...params,
          providerOptions: {
            ...params.providerOptions,
            provider: { response_format: format },
          },
        });
      } catch (err) {
        if (!APICallError.isInstance(err) || err.statusCode !== 400) throw err;
        refused = true;
      }
    return call(params);
  }

  return wrapLanguageModel({
    model: buildProvider(model),
    middleware: [
      extractJsonMiddleware(),
      {
        specificationVersion: "v4",
        wrapGenerate: ({ params, model: provider }) =>
          ask(params, (asked) => provider.doGenerate(asked)),
        wrapStream: ({ params, model: provider }) =>
          ask(params, (asked) => provider.doStream(asked)),
      },
    ],
  });
}
