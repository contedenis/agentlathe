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
import {
  type ActiveRun,
  CLIENT_LEFT,
  RESTARTING,
  startRun,
} from "@/lib/active-runs";
import { callerSubject, canUseAgent } from "@/lib/api-key-policy";
import { authenticateApiKey, openAIKeyError } from "@/lib/api-keys";
import { MAX_V1_REQUEST_BYTES } from "@/lib/attachment-policy";
import { readLabelHeader } from "@/lib/run-context";
import { createRecorder } from "@/lib/run-recorder";
import { limitReached } from "@/lib/spending";
import { prepareV1Attachments } from "@/lib/v1-attachments";

const requestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(z.object({ role: z.string() }).passthrough()).min(1),
  stream: z.boolean().optional(),
  stream_options: z
    .object({ include_usage: z.boolean().optional() })
    .optional(),
  response_format: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("text") }),
      z.object({ type: z.literal("json_object") }),
      z.object({
        type: z.literal("json_schema"),
        json_schema: z
          .object({
            name: z.string().min(1),
            schema: z.record(z.string(), z.unknown()),
          })
          .passthrough(),
      }),
    ])
    .nullish(),
  tools: z.array(z.unknown()).nullish(),
});

const CLIENT_TOOLS_IGNORED = {
  code: "client_tools_ignored",
  message:
    "The client sent tools of its own, which /v1 ignores: the agent only uses the ones it has here.",
};

function errorResponse(
  message: string,
  type: string,
  status: number,
): Response {
  return Response.json({ error: { message, type } }, { status });
}

// OpenAI's clients retry a 5xx on their own, which would repeat what the run already did.
function interruptedResponse(): Response {
  return Response.json(
    {
      error: {
        message:
          "The run was interrupted before it finished. Some of its actions may have taken effect.",
        type: "api_error",
      },
    },
    { status: 503, headers: { "x-should-retry": "false" } },
  );
}

function limitResponse(message: string): Response {
  return Response.json(
    {
      error: {
        message,
        type: "insufficient_quota",
        code: "insufficient_quota",
      },
    },
    { status: 429, headers: { "x-should-retry": "false" } },
  );
}

export async function POST(req: Request) {
  const caller = await authenticateApiKey(req.headers);
  if (!caller) return openAIKeyError();
  if (Number(req.headers.get("content-length") ?? 0) > MAX_V1_REQUEST_BYTES)
    return errorResponse(
      "The request is larger than 50 MB. Files sent as base64 take a third more than their size.",
      "invalid_request_error",
      413,
    );

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return errorResponse(
      req.headers.has("content-length")
        ? "Invalid JSON in request body."
        : "Invalid JSON in request body. A request over 50 MB is cut and ends up here when it does not send its content-length.",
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
  const answerFormat =
    body.response_format && body.response_format.type !== "text"
      ? body.response_format
      : undefined;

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
  let output: Awaited<ReturnType<typeof buildAgentRuntime>>["output"];
  let run: ActiveRun | null = null;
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
    const limit = await limitReached(caller);
    if (limit) return limitResponse(limit);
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
    run = startRun({ signal: req.signal, reason: CLIENT_LEFT });
    if (!run)
      return Response.json(
        { error: { message: RESTARTING, type: "api_error" } },
        { status: 503, headers: { "retry-after": "5" } },
      );
    const threadId = req.headers.get("x-thread-id")?.slice(0, 200) || null;
    recorder = createRecorder({
      agent,
      source: "v1",
      threadId,
      subjectId,
      userId: caller.userId,
      apiKeyId: caller.apiKeyId,
      signal: run.signal,
    });

    ({
      agent: runtime,
      cleanup,
      stats,
      output,
    } = await buildAgentRuntime(agent, {
      buildApproval: buildHeadlessToolApproval,
      allowSystemInMessages: true,
      answerFormat,
      run: { subjectId, memoryKey: memoryKey.value },
    }));
  } catch (err) {
    run?.finish();
    console.error(err);
    return errorResponse(
      "The server had an error while processing your request.",
      "api_error",
      500,
    );
  }
  const { signal, stop, finish } = run;

  const runStats = () =>
    body.tools?.length
      ? { ...stats(), warnings: [...stats().warnings, CLIENT_TOOLS_IGNORED] }
      : stats();

  if (body.stream) {
    try {
      const result = await runtime.stream({
        messages,
        abortSignal: signal,
        timeout: runTimeout(),
      });
      return toOpenAIChatCompletionStream(
        result.fullStream,
        body.model,
        {
          id: `chatcmpl-${crypto.randomUUID()}`,
          created: Math.floor(Date.now() / 1000),
          includeUsage: body.stream_options?.include_usage ?? false,
          finalTextOnly: answerFormat !== undefined,
        },
        // Fired by the serializer's onDone: cleaning up earlier kills the MCP clients mid-stream.
        async ({ error }) => {
          try {
            await cleanup();
            await recorder.record({ stats: runStats(), error });
            await recorder.attachTranscript(
              transcriptInput,
              output(),
              attachments,
            );
          } finally {
            finish();
          }
        },
        () => stop(CLIENT_LEFT),
      );
    } catch (err) {
      if (!signal.aborted) console.error(err);
      await cleanup();
      await recorder.record({ stats: runStats(), error: err });
      await recorder.attachTranscript(transcriptInput, output(), attachments);
      finish();
      if (signal.aborted) return interruptedResponse();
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
      abortSignal: signal,
      timeout: runTimeout(),
    });
    generated = true;
    await recorder.record({ stats: runStats() });
    await recorder.attachTranscript(transcriptInput, output(), attachments);
    return Response.json(toOpenAIChatCompletion(result, body.model));
  } catch (err) {
    if (!signal.aborted) console.error(err);
    if (!generated) {
      await recorder.record({ stats: runStats(), error: err });
      await recorder.attachTranscript(transcriptInput, output(), attachments);
      if (signal.aborted) return interruptedResponse();
    }
    return errorResponse(
      "The server had an error while processing your request.",
      "api_error",
      500,
    );
  } finally {
    await cleanup();
    finish();
  }
}
