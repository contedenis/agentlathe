import type { LanguageModelMiddleware } from "ai";

const DEFAULT_MODEL_SILENCE_SECONDS = 5 * 60;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export function modelSilenceMs(): number {
  const seconds = Number(process.env.MODEL_SILENCE_SECONDS);
  return (
    (Number.isFinite(seconds) && seconds > 0
      ? seconds
      : DEFAULT_MODEL_SILENCE_SECONDS) * 1000
  );
}

class ModelSilenceError extends Error {}

async function unlessSilent<T>(
  work: PromiseLike<T>,
  ms: number,
  request: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        const error = new ModelSilenceError(
          `The model sent nothing for ${ms / 1000} seconds, so the run was stopped.`,
        );
        request.abort(error);
        reject(error);
      },
      Math.min(ms, MAX_TIMEOUT_MS),
    );
  });
  try {
    return await Promise.race([work, silent]);
  } finally {
    clearTimeout(timer);
  }
}

function abortableWith<Params extends { abortSignal?: AbortSignal }>(
  params: Params,
  request: AbortController,
): Params {
  return {
    ...params,
    abortSignal: params.abortSignal
      ? AbortSignal.any([params.abortSignal, request.signal])
      : request.signal,
  };
}

export const stopSilentModel: LanguageModelMiddleware = {
  specificationVersion: "v4",
  // Not streamed, a long answer arrives all at once: there is no sign of life to wait for.
  wrapGenerate: ({ params, model }) => {
    const request = new AbortController();
    return unlessSilent(
      model.doGenerate(abortableWith(params, request)),
      modelSilenceMs() * 2,
      request,
    );
  },
  wrapStream: async ({ params, model }) => {
    const request = new AbortController();
    const ms = modelSilenceMs();
    const { stream, ...rest } = await unlessSilent(
      model.doStream(abortableWith(params, request)),
      ms,
      request,
    );
    const reader = stream.getReader();
    return {
      ...rest,
      stream: new ReadableStream({
        async pull(controller) {
          try {
            const { done, value } = await unlessSilent(
              reader.read(),
              ms,
              request,
            );
            if (done) controller.close();
            else controller.enqueue(value);
          } catch (error) {
            if (!(error instanceof ModelSilenceError)) {
              controller.error(error);
              return;
            }
            // An error chunk, which is how the provider reports its own failures.
            controller.enqueue({ type: "error", error });
            controller.close();
          }
        },
        cancel: (reason) => reader.cancel(reason),
      }),
    };
  },
};
