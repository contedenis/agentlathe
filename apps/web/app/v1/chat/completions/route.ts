import type { RunAttachmentRef } from "@agentlathe/db";
import {
  buildAgentRuntime,
  buildHeadlessToolApproval,
  getInputModalities,
  loadActiveAgent,
  openAIMessagesToModelMessages,
  type RunRecorder,
  runTimeout,
  toOpenAIChatCompletion,
  toOpenAIChatCompletionStream,
} from "@agentlathe/runner";
import { z } from "zod";
import { callerSubject, canUseAgent } from "@/lib/api-key-policy";
import { authenticateApiKey, openAIKeyError } from "@/lib/api-keys";
import { readLabelHeader } from "@/lib/run-context";
import { createRecorder } from "@/lib/run-recorder";
import { prepareV1Attachments } from "@/lib/v1-attachments";

const requestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(z.object({ role: z.string() }).passthrough()).min(1),
  stream: z.boolean().optional(),
  stream_options: z
    .object({ include_usage: z.boolean().optional() })
    .optional(),
});

function errorResponse(
  message: string,
  type: string,
  status: number,
): Response {
  return Response.json({ error: { message, type } }, { status });
}

export async function POST(req: Request) {
  const caller = await authenticateApiKey(req.headers);
  if (!caller) return openAIKeyError();

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return errorResponse(
      "Invalid JSON in request body.",
      "invalid_request_error",
      400,
    );
  }

  const parsed = requestSchema.safeParse(json);
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message ?? "Invalid request body.",
      "invalid_request_error",
      400,
    );
  }
  const body = parsed.data;

  const subject = readLabelHeader(req.headers, "x-subject-id");
  if (!subject.ok)
    return errorResponse(subject.error, "invalid_request_error", 400);
  const memoryKey = readLabelHeader(req.headers, "x-memory-key");
  if (!memoryKey.ok)
    return errorResponse(memoryKey.error, "invalid_request_error", 400);
  const subjectId = callerSubject(caller, subject.value);

  let runtime: Awaited<ReturnType<typeof buildAgentRuntime>>["agent"];
  let cleanup: Awaited<ReturnType<typeof buildAgentRuntime>>["cleanup"];
  let stats: Awaited<ReturnType<typeof buildAgentRuntime>>["stats"];
  let recorder: RunRecorder;
  let messages: ReturnType<typeof openAIMessagesToModelMessages>;
  let transcriptInput: unknown;
  let attachments: RunAttachmentRef[];
  try {
    const agent = await loadActiveAgent(body.model);
    if (!agent || !canUseAgent(caller, agent.id)) {
      return errorResponse(
        `Model '${body.model}' not found`,
        "invalid_request_error",
        404,
      );
    }
    const prepared = await prepareV1Attachments(
      body.messages,
      body.messages.some((message) => Array.isArray(message.content))
        ? await getInputModalities(agent.model)
        : null,
    );
    if (!prepared.ok)
      return errorResponse(prepared.error, "invalid_request_error", 400);
    try {
      messages = openAIMessagesToModelMessages(prepared.model);
    } catch (err) {
      return errorResponse(
        err instanceof Error ? err.message : "Invalid messages.",
        "invalid_request_error",
        400,
      );
    }
    transcriptInput = prepared.transcript;
    attachments = prepared.attachments;
    const threadId = req.headers.get("x-thread-id")?.slice(0, 200) || null;
    recorder = createRecorder({
      agent,
      source: "v1",
      threadId,
      subjectId,
      userId: caller.userId,
      apiKeyId: caller.apiKeyId,
    });

    ({
      agent: runtime,
      cleanup,
      stats,
    } = await buildAgentRuntime(agent, {
      buildApproval: buildHeadlessToolApproval,
      allowSystemInMessages: true,
      run: { subjectId, memoryKey: memoryKey.value },
    }));
  } catch (err) {
    console.error(err);
    return errorResponse(
      "The server had an error while processing your request.",
      "api_error",
      500,
    );
  }

  if (body.stream) {
    const abort = new AbortController();
    if (req.signal.aborted) abort.abort();
    else
      req.signal.addEventListener("abort", () => abort.abort(), { once: true });
    try {
      const result = await runtime.stream({
        messages,
        abortSignal: abort.signal,
        timeout: runTimeout(),
      });
      return toOpenAIChatCompletionStream(
        result.fullStream,
        body.model,
        {
          id: `chatcmpl-${crypto.randomUUID()}`,
          created: Math.floor(Date.now() / 1000),
          includeUsage: body.stream_options?.include_usage ?? false,
        },
        // Fired by the serializer's onDone: cleaning up earlier kills the MCP clients mid-stream.
        async ({ error }) => {
          await cleanup();
          const steps = await Promise.resolve(result.steps).catch(() => []);
          await recorder.record({ stats: stats(), error });
          await recorder.attachTranscript(
            transcriptInput,
            steps.flatMap((step) => step.response.messages),
            attachments,
          );
        },
        () => abort.abort(),
      );
    } catch (err) {
      console.error(err);
      await cleanup();
      await recorder.record({ stats: stats(), error: err });
      await recorder.attachTranscript(transcriptInput, [], attachments);
      return errorResponse(
        "The server had an error while processing your request.",
        "api_error",
        500,
      );
    }
  }

  let generated = false;
  try {
    const result = await runtime.generate({
      messages,
      abortSignal: req.signal,
      timeout: runTimeout(),
    });
    generated = true;
    await recorder.record({ stats: stats() });
    await recorder.attachTranscript(
      transcriptInput,
      result.steps.flatMap((step) => step.response.messages),
      attachments,
    );
    return Response.json(toOpenAIChatCompletion(result, body.model));
  } catch (err) {
    console.error(err);
    if (!generated) {
      await recorder.record({ stats: stats(), error: err });
      await recorder.attachTranscript(transcriptInput, [], attachments);
    }
    return errorResponse(
      "The server had an error while processing your request.",
      "api_error",
      500,
    );
  } finally {
    await cleanup();
  }
}
