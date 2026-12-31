import { APICallError, extractJsonMiddleware, wrapLanguageModel } from "ai";
import { buildProvider } from "./helpers";

export function buildJsonModel(model: string) {
  return wrapLanguageModel({
    model: buildProvider(model),
    middleware: [
      extractJsonMiddleware(),
      {
        specificationVersion: "v4",
        wrapGenerate: async ({ doGenerate, params, model: provider }) => {
          try {
            return await doGenerate();
          } catch (err) {
            const refused =
              params.responseFormat?.type === "json" &&
              APICallError.isInstance(err) &&
              err.statusCode === 400;
            if (!refused) throw err;
            return provider.doGenerate({
              ...params,
              responseFormat: undefined,
            });
          }
        },
      },
    ],
  });
}
