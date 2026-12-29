import { generateText, Output } from "ai";
import type { ZodType } from "zod";
import { buildProvider } from "./helpers";

export async function askForObject<Schema, Result>({
  model,
  schema,
  prompt,
  read,
  abortSignal,
}: {
  model: string;
  schema: ZodType<Schema>;
  prompt: string;
  read: (answer: Schema) => Result;
  abortSignal?: AbortSignal;
}): Promise<Result> {
  let rejection = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await generateText({
        model: buildProvider(model),
        output: Output.object({ schema }),
        prompt: rejection
          ? `${prompt}\n\nYour previous answer was rejected: ${rejection} Answer again.`
          : prompt,
        abortSignal,
      });
      return read(result.output);
    } catch (err) {
      if (abortSignal?.aborted) throw err;
      rejection = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(rejection);
}
