import {
  getInputModalities,
  loadActiveAgent,
  runTimeout,
  safeValidateUIMessages,
  streamAgentForUI,
  type UIMessage,
} from "@agentlathe/runner";
import { z } from "zod";
import { RESTARTED, RESTARTING } from "@/lib/active-runs";
import { dropEmptyMessages, isUuid, parseBody } from "@/lib/api-helpers";
import {
  attachmentsBelongToChat,
  resolveChatAttachments,
} from "@/lib/attachments";
import { requireRole } from "@/lib/auth";
import {
  applyApprovalAnswers,
  isPaused,
  markInterrupted,
  messagesToStore,
  userMessageFromClient,
  withInterruptionNotes,
} from "@/lib/chat-activity";
import { finishChatRun, isChatRunning, startChatRun } from "@/lib/chat-runs";
import { chatToolDescriber } from "@/lib/chat-tools";
import {
  DEFAULT_CHAT_TITLE,
  deleteMessagesFrom,
  getChat,
  listChatMessages,
  saveChatMessages,
  setTitleIfDefault,
  titleFrom,
} from "@/lib/chats";
import { chatAgentIdsFor } from "@/lib/queries-groups";
import { createRecorder } from "@/lib/run-recorder";
import { limitReached } from "@/lib/spending";

const bodySchema = z.object({ message: z.unknown() });

function placeMessage(history: UIMessage[], message: UIMessage): UIMessage[] {
  const index = history.findIndex((existing) => existing.id === message.id);
  if (index === -1) return [...history, message];
  return [...history.slice(0, index), message, ...history.slice(index + 1)];
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const { id } = await params;
  const chat = isUuid(id) ? await getChat(user.id, id) : undefined;
  if (!chat)
    return Response.json({ error: "Chat not found." }, { status: 404 });

  const [visible, agent, describe] = await Promise.all([
    chatAgentIdsFor(user),
    chat.agentId ? loadActiveAgent(chat.agentId) : null,
    chatToolDescriber(chat.agentId),
  ]);
  if (!agent || !visible.includes(agent.id))
    return Response.json(
      { error: "This agent is no longer available to you." },
      { status: 403 },
    );

  const parsed = await parseBody(req, bodySchema, { anyCharacter: true });
  if ("error" in parsed) return parsed.error;

  const history = dropEmptyMessages(await listChatMessages(chat.id));
  const incoming = parsed.data.message as UIMessage;
  const validated = await safeValidateUIMessages({
    messages: [...history, incoming],
  });
  if (!validated.success)
    return Response.json({ error: "Invalid message." }, { status: 400 });
  const sent = validated.data.at(-1) as UIMessage;
  const index = history.findIndex((existing) => existing.id === sent.id);
  const lastUser = history.findLastIndex(
    (existing) => existing.role === "user",
  );
  const resending = sent.role === "user" && index !== -1;
  const message =
    sent.role === "user"
      ? index === -1 || index === lastUser
        ? userMessageFromClient(sent)
        : null
      : sent.role === "assistant" && index === history.length - 1
        ? applyApprovalAnswers(history[index], sent)
        : null;
  if (!message || !(await attachmentsBelongToChat(chat.id, message)))
    return Response.json({ error: "Invalid message." }, { status: 400 });
  if (sent.role === "user" && !resending && isPaused(history.at(-1)))
    return Response.json(
      { error: "Approve or deny what the agent asked for first." },
      { status: 409 },
    );
  const limit =
    sent.role === "user" ? await limitReached({ userId: user.id }) : null;
  if (limit) return Response.json({ error: limit }, { status: 429 });
  const earlier = resending ? history.slice(0, index) : history;

  if (isChatRunning(chat.id))
    return Response.json(
      { error: "The agent is still answering in this chat." },
      { status: 409 },
    );
  const run = startChatRun(chat.id);
  if (!run) return Response.json({ error: RESTARTING }, { status: 503 });
  const release = () => {
    clearTimeout(deadline);
    finishChatRun(chat.id, run);
  };
  const deadline = setTimeout(release, runTimeout().totalMs + 60_000);
  deadline.unref?.();

  try {
    if (message.role === "user") {
      if (resending) await deleteMessagesFrom(chat.id, message.id);
      await saveChatMessages(chat.id, [message]);
      if (chat.title === DEFAULT_CHAT_TITLE) {
        const title = titleFrom(message);
        if (title) await setTitleIfDefault(chat.id, title);
      }
    } else {
      // Before the approved tools run: a restart must not leave the approval open to be given twice.
      await saveChatMessages(chat.id, [message]);
    }

    const recorder = createRecorder({
      agent,
      source: "chat",
      threadId: chat.id,
      subjectId: user.id,
      userId: user.id,
      signal: run.signal,
    });
    let runId: string | null = null;
    let interrupted = false;
    const conversation = placeMessage(withInterruptionNotes(earlier), message);

    return await streamAgentForUI(agent, conversation, {
      abortSignal: run.signal,
      keepRunningAfterDisconnect: true,
      prepareMessages: async (messages) =>
        resolveChatAttachments(
          chat.id,
          messages,
          await getInputModalities(agent.model),
        ),
      run: { subjectId: user.id, memoryKey: null },
      toolActivity: describe,
      showReasoning: agent.showReasoning,
      onRunEnd: async (outcome) => {
        interrupted = Boolean(outcome.error) && run.signal.aborted;
        runId = await recorder.record(outcome);
        return runId;
      },
      onTranscript: async (input, output) => {
        try {
          await recorder.attachTranscript(input, output);
          const stored = messagesToStore(output, describe, {
            reasoning: agent.showReasoning,
          });
          await saveChatMessages(
            chat.id,
            interrupted
              ? markInterrupted(
                  stored,
                  run.signal.reason.message === RESTARTED
                    ? "restart"
                    : "person",
                )
              : stored,
            runId,
          );
        } finally {
          release();
        }
      },
    });
  } catch (err) {
    if (message.role === "assistant")
      await saveChatMessages(chat.id, [history[index]]).catch(console.error);
    release();
    console.error(err);
    return Response.json(
      { error: "The server had an error while processing your request." },
      { status: 500 },
    );
  }
}
