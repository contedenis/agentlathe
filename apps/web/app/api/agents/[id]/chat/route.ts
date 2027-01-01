import { RUN_LABEL_MAX_LENGTH } from "@agentlathe/db/constants";
import {
  getInputModalities,
  loadActiveAgent,
  safeValidateUIMessages,
  streamAgentForUI,
  type UIMessage,
} from "@agentlathe/runner";
import { z } from "zod";
import { PLAYGROUND_LEFT, RESTARTING, startRun } from "@/lib/active-runs";
import { applyDraft, DRAFT_CONFLICT, getDraftState } from "@/lib/agent-drafts";
import { dropEmptyMessages, isUuid, parseBody } from "@/lib/api-helpers";
import { blobShaFrom } from "@/lib/attachment-policy";
import { fileParts, resolveBlobAttachments } from "@/lib/attachments";
import { getSessionUser } from "@/lib/auth";
import { answersApproval } from "@/lib/chat-activity";
import { createRecorder } from "@/lib/run-recorder";
import { limitReached } from "@/lib/spending";

const chatBodySchema = z.object({
  messages: z.array(z.unknown()),
  threadId: z.string().max(200).optional(),
  subjectId: z.string().trim().max(RUN_LABEL_MAX_LENGTH).optional(),
  memoryKey: z.string().trim().max(RUN_LABEL_MAX_LENGTH).optional(),
  draftRevision: z.number().int().nullable().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, chatBodySchema, { anyCharacter: true });
  if ("error" in parsed) return parsed.error;

  const validated = await safeValidateUIMessages({
    messages: dropEmptyMessages(parsed.data.messages),
  });
  if (!validated.success)
    return Response.json(
      { error: "Invalid messages.", issues: validated.error.message },
      { status: 400 },
    );
  const messages = validated.data as UIMessage[];
  const attachedShas = fileParts(messages).map((part) => blobShaFrom(part.url));
  if (attachedShas.some((sha) => sha === null))
    return Response.json(
      { error: "Attach files through /api/attachments." },
      { status: 400 },
    );

  const { draftRevision } = parsed.data;
  const [published, user, state] = await Promise.all([
    loadActiveAgent(id),
    getSessionUser(req.headers),
    draftRevision === undefined ? null : getDraftState(id),
  ]);
  if (!published)
    return Response.json(
      { error: "Agent not found or inactive." },
      { status: 404 },
    );
  const draft = state?.draft;
  if (
    draftRevision !== undefined &&
    (!draft || draft.revision !== draftRevision)
  )
    return Response.json({ error: DRAFT_CONFLICT }, { status: 409 });
  const agent =
    state && draft ? applyDraft(published, state.published, draft) : published;

  const limit = answersApproval(messages.at(-1))
    ? null
    : await limitReached({ userId: user?.id });
  if (limit) return Response.json({ error: limit }, { status: 429 });

  // No thread row to look up: the id only groups runs and the client hands it back.
  const threadId = parsed.data.threadId ?? crypto.randomUUID();
  const active = startRun({ signal: req.signal, reason: PLAYGROUND_LEFT });
  if (!active) return Response.json({ error: RESTARTING }, { status: 503 });
  const recorder = createRecorder({
    agent,
    source: draft ? "draft" : "dashboard",
    threadId,
    subjectId: parsed.data.subjectId || null,
    userId: user?.id ?? null,
    signal: active.signal,
  });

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
      prepareMessages: async (messages) =>
        attachedShas.length === 0
          ? messages
          : resolveBlobAttachments(
              messages,
              await getInputModalities(agent.model),
            ),
      abortSignal: active.signal,
      onRunEnd: (outcome) => recorder.record(outcome),
      run: {
        subjectId: parsed.data.subjectId || null,
        memoryKey: parsed.data.memoryKey || null,
      },
    });

    const headers = new Headers(response.headers);
    headers.set("x-thread-id", threadId);
    return new Response(response.body, { status: response.status, headers });
  } catch (err) {
    active.finish();
    console.error(err);
    return Response.json(
      { error: "The server had an error while processing your request." },
      { status: 500 },
    );
  }
}
