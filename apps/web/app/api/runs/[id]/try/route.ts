import {
  getInputModalities,
  loadActiveAgent,
  safeValidateUIMessages,
  streamAgentForUI,
  type UIMessage,
} from "@agentlathe/runner";
import { z } from "zod";
import { PLAYGROUND_LEFT, RESTARTING, startRun } from "@/lib/active-runs";
import { applyDraft, getDraftState } from "@/lib/agent-drafts";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { blobShaFrom } from "@/lib/attachment-policy";
import {
  fileParts,
  resolveBlobAttachments,
  resolveChatAttachments,
} from "@/lib/attachments";
import { getSessionUser } from "@/lib/auth";
import { answersApproval } from "@/lib/chat-activity";
import { getRunForReview } from "@/lib/queries";
import { createRecorder } from "@/lib/run-recorder";
import { recordedTurn, toolCallsOf } from "@/lib/run-replay";
import { limitReached } from "@/lib/spending";

const trySchema = z.object({
  threadId: z.string().max(200).optional(),
  paused: z.unknown().optional(),
});

const fail = (error: string, status: number) =>
  Response.json({ error }, { status });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return fail("Invalid id.", 400);

  const parsed = await parseBody(req, trySchema, { anyCharacter: true });
  if ("error" in parsed) return parsed.error;

  let paused: UIMessage[] = [];
  if (parsed.data.paused !== undefined) {
    const validated = await safeValidateUIMessages({
      messages: [parsed.data.paused],
    });
    if (!validated.success || validated.data[0].role !== "assistant")
      return fail("Invalid message.", 400);
    paused = validated.data as UIMessage[];
  }

  const run = await getRunForReview(id);
  if (!run) return fail("Run not found.", 404);
  const turn = run.hasTranscript ? recordedTurn(run.input, run.output) : null;
  if (!turn) return fail("This run has no stored message to repeat.", 409);

  const [published, state, user] = await Promise.all([
    loadActiveAgent(run.agentId),
    getDraftState(run.agentId),
    getSessionUser(req.headers),
  ]);
  if (!published) return fail("Agent not found or inactive.", 404);
  if (!state?.draft) return fail("This agent has no draft to try.", 409);

  const limit = answersApproval(paused.at(-1))
    ? null
    : await limitReached({ userId: user?.id });
  if (limit) return fail(limit, 429);

  const agent = applyDraft(published, state.published, state.draft);
  const threadId = parsed.data.threadId ?? crypto.randomUUID();
  const active = startRun({ signal: req.signal, reason: PLAYGROUND_LEFT });
  if (!active) return fail(RESTARTING, 503);
  const recorder = createRecorder({
    agent,
    source: "draft",
    threadId,
    subjectId: run.subjectId,
    userId: user?.id ?? null,
    replayOfRunId: id,
    signal: active.signal,
  });
  const messages = [...turn.conversation, ...paused];

  try {
    const response = await streamAgentForUI(agent, messages, {
      onTranscript: (input, output) =>
        recorder
          .attachTranscript(
            input,
            output,
            fileParts(input).flatMap((part) => {
              const sha256 = blobShaFrom(part.url);
              return sha256 ? [{ sha256 }] : [];
            }),
          )
          .finally(active.finish),
      prepareMessages: async (messages) => {
        if (fileParts(messages).length === 0) return messages;
        const modalities = await getInputModalities(agent.model);
        return run.source === "chat" && run.threadId
          ? resolveChatAttachments(run.threadId, messages, modalities)
          : resolveBlobAttachments(messages, modalities, {
              remoteImages: true,
            });
      },
      abortSignal: active.signal,
      onRunEnd: (outcome) => recorder.record(outcome),
      run: {
        subjectId: run.subjectId,
        memoryKey: null,
        memorySeen: run.memorySeen ?? [],
      },
      replay: { recorded: turn.recorded, made: toolCallsOf(paused) },
    });

    const headers = new Headers(response.headers);
    headers.set("x-thread-id", threadId);
    return new Response(response.body, { status: response.status, headers });
  } catch (err) {
    active.finish();
    console.error(err);
    return fail("The server had an error while processing your request.", 500);
  }
}
