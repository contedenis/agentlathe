"use client";

import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type ToolActivityState,
  type UIMessage,
} from "@agentlathe/runner/chat-ui";
import { useChat } from "@ai-sdk/react";
import {
  BanIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  Loader2Icon,
  PencilIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { Composer } from "@/components/ai-elements/composer";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  CopyMessageButton,
  Message,
  MessageActions,
  MessageContent,
  messageText,
  ThinkingIndicator,
} from "@/components/ai-elements/message";
import { Reasoning } from "@/components/ai-elements/reasoning";
import { Response } from "@/components/ai-elements/response";
import {
  AttachButton,
  AttachmentView,
  type ChatAttachment,
  PendingAttachments,
} from "@/components/chat/chat-attachments";
import { FeedbackButtons } from "@/components/chat/chat-feedback";
import { toolNameOf } from "@/components/tool-call-display";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  activitySummary,
  activityText,
  type ChatActivity,
} from "@/lib/chat-activity";
import type { ChatFeedback } from "@/lib/run-feedback";

const ACTIVITY_ICONS: Record<ToolActivityState, typeof CheckIcon> = {
  running: Loader2Icon,
  done: CheckIcon,
  error: CircleAlertIcon,
  denied: BanIcon,
};

function ActivityLine({ activity }: { activity: ChatActivity }) {
  const Icon = ACTIVITY_ICONS[activity.state];
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
      <Icon
        className={
          activity.state === "running" ? "size-3.5 animate-spin" : "size-3.5"
        }
      />
      {activityText(activity)}
      {activity.state === "running" && "…"}
    </p>
  );
}

function toolPartActivity(
  part: UIMessage["parts"][number],
): ChatActivity | null {
  if (!isToolUIPart(part) || part.state === "approval-requested") return null;
  const name = part.title ?? toolNameOf(part);
  const state: ToolActivityState =
    part.state === "output-available"
      ? "done"
      : part.state === "output-denied"
        ? "denied"
        : part.state === "output-error"
          ? "error"
          : "running";
  return { kind: "tool", name, state };
}

type WorkItem =
  | { type: "activity"; activity: ChatActivity }
  | { type: "reasoning"; text: string; streaming: boolean };

function WorkItemView({ item }: { item: WorkItem }) {
  return item.type === "activity" ? (
    <ActivityLine activity={item.activity} />
  ) : (
    <Reasoning text={item.text} streaming={item.streaming} />
  );
}

function WorkGroup({ items }: { items: WorkItem[] }) {
  const [open, setOpen] = useState(false);
  const activities = items.flatMap((item) =>
    item.type === "activity" ? [item.activity] : [],
  );
  const running = activities.findLast(
    (activity) => activity.state === "running",
  );
  const last = items.at(-1);
  const thinking = last?.type === "reasoning" && last.streaming;
  if (running || thinking)
    return (
      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" />
        {running ? `${activityText(running)}…` : "Thinking…"}
        {activities.length > 0 && (
          <span className="text-faint">· step {activities.length}</span>
        )}
      </p>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex items-center gap-2 self-start text-left text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon
          className={
            open
              ? "size-3.5 rotate-90 transition-transform"
              : "size-3.5 transition-transform"
          }
        />
        {activities.length > 0 ? activitySummary(activities) : "Reasoning"}
      </button>
      {open && (
        <div className="ml-1.5 flex flex-col gap-1.5 border-l pl-3.5">
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the items of a finished group never move
            <WorkItemView key={index} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

type Segment =
  | { type: "part"; part: UIMessage["parts"][number]; key: string }
  | { type: "work"; items: WorkItem[]; key: string };

function workItemOf(part: UIMessage["parts"][number]): WorkItem | null {
  if (part.type === "reasoning")
    return part.text.trim() || part.state === "streaming"
      ? {
          type: "reasoning",
          text: part.text,
          streaming: part.state === "streaming",
        }
      : null;
  const activity =
    part.type === "data-activity"
      ? (part.data as ChatActivity)
      : toolPartActivity(part);
  return activity ? { type: "activity", activity } : null;
}

function segmentsOf(message: UIMessage): Segment[] {
  const segments: Segment[] = [];
  message.parts.forEach((part, index) => {
    const item = workItemOf(part);
    const last = segments.at(-1);
    if (item) {
      if (last?.type === "work") last.items.push(item);
      else
        segments.push({
          type: "work",
          items: [item],
          key: `${message.id}-work-${index}`,
        });
      return;
    }
    if (!(part.type === "text" && part.text.trim()) && part.type !== "file")
      return;
    segments.push({ type: "part", part, key: `${message.id}-${index}` });
  });
  return segments;
}

type PendingApproval = { id: string; toolName: string; input: unknown };

function ApprovalRequest({
  approval,
  onAnswer,
}: {
  approval: PendingApproval;
  onAnswer: (id: string, approved: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <div className="flex items-start gap-3">
        <TriangleAlertIcon className="mt-0.5 size-5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold">
            The agent asks for your approval to run{" "}
            <code className="font-mono text-warning">{approval.toolName}</code>
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            It will run with exactly these arguments:
          </p>
        </div>
      </div>
      <pre className="max-h-56 overflow-auto rounded-md border bg-background/60 p-3 font-mono text-xs whitespace-pre-wrap">
        {JSON.stringify(approval.input ?? {}, null, 2)}
      </pre>
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => onAnswer(approval.id, false)}
        >
          Deny
        </Button>
        <Button size="sm" onClick={() => onAnswer(approval.id, true)}>
          Approve
        </Button>
      </div>
    </div>
  );
}

export function ChatConversation({
  chatId,
  agent,
  initialMessages,
  available,
  running,
  acceptsImages,
  feedback,
}: {
  chatId: string;
  agent: { name: string; slug: string; description: string | null } | null;
  initialMessages: UIMessage[];
  available: boolean;
  running: boolean;
  acceptsImages: boolean;
  feedback: Record<string, ChatFeedback>;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const agentName = agent?.name ?? "the agent";
  const avatar = agent ? (
    <AgentAvatar name={agent.name} seed={agent.slug} />
  ) : null;

  const {
    messages,
    setMessages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    stop,
    regenerate,
  } = useChat({
    id: chatId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: `/api/chats/${chatId}/messages`,
      prepareSendMessagesRequest: ({ messages: current }) => ({
        body: { message: current.at(-1) },
      }),
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: () => router.refresh(),
  });

  const isBusy = status === "submitted" || status === "streaming";

  useEffect(() => {
    if (!isBusy && initialMessages.length > messages.length)
      setMessages(initialMessages);
  }, [initialMessages, isBusy, messages.length, setMessages]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [running, router]);

  const pending: PendingApproval[] = [];
  for (const message of messages)
    for (const part of message.parts)
      if (isToolUIPart(part) && part.state === "approval-requested")
        pending.push({
          id: part.approval.id,
          toolName: part.title ?? toolNameOf(part),
          input: part.input,
        });

  const canSend = available && !isBusy && !running && pending.length === 0;
  const lastUser = messages.findLast((message) => message.role === "user");
  const lastId = messages.at(-1)?.id;
  const canRegenerate = canSend && messages.at(-1)?.role === "assistant";
  const [editing, setEditing] = useState<string | null>(null);
  const empty = messages.length === 0 && !running;

  function filesOf(message: UIMessage) {
    return message.parts.filter((part) => part.type === "file");
  }

  function saveEdit() {
    const text = editing?.trim();
    if (!text || !lastUser) return;
    sendMessage({ text, files: filesOf(lastUser), messageId: lastUser.id });
    setEditing(null);
  }

  function send() {
    const text = input.trim();
    if ((!text && attachments.length === 0) || !canSend) return;
    const files = attachments.map((attachment) => ({
      type: "file" as const,
      url: attachment.url,
      mediaType: attachment.mediaType,
      filename: attachment.filename,
    }));
    sendMessage(text ? { text, files } : { files });
    setInput("");
    setAttachments([]);
  }

  async function handleStop() {
    stop();
    await fetch(`/api/chats/${chatId}/stop`, { method: "POST" }).catch(
      () => {},
    );
    router.refresh();
  }

  const composer = (
    <Composer
      value={input}
      onChange={setInput}
      onSubmit={send}
      onStop={handleStop}
      busy={isBusy || running}
      canSubmit={canSend && (input.trim() !== "" || attachments.length > 0)}
      disabled={!available}
      placeholder={
        available ? `Message ${agentName}` : "This chat is read-only"
      }
      attachments={
        <PendingAttachments
          attachments={attachments}
          onRemove={(id) =>
            setAttachments((current) =>
              current.filter((attachment) => attachment.id !== id),
            )
          }
        />
      }
      tools={
        <AttachButton
          uploadUrl={`/api/chats/${chatId}/attachments`}
          acceptsImages={acceptsImages}
          attached={attachments.length}
          disabled={!available}
          onAttached={(attachment) =>
            setAttachments((current) => [...current, attachment])
          }
        />
      }
      footnote="The people who run agentlathe can read your conversations, to review and improve the agents."
    />
  );

  if (empty)
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 overflow-y-auto px-4 pb-8">
        <div className="flex flex-col items-center gap-3 text-center">
          {agent && (
            <AgentAvatar name={agent.name} seed={agent.slug} size="lg" />
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              {agent?.name ?? "Chat"}
            </h1>
            {agent?.description && (
              <p className="mt-1 max-w-md text-[13.5px] text-muted-foreground">
                {agent.description}
              </p>
            )}
          </div>
        </div>
        {!available && (
          <p className="text-center text-[12.5px] text-muted-foreground">
            This agent is no longer available to you, so this chat is read-only.
          </p>
        )}
        {composer}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Conversation>
        <ConversationContent className="mx-auto w-full max-w-3xl gap-7 px-4 py-6">
          {messages.map((message) =>
            editing !== null && message.id === lastUser?.id ? (
              <div
                key={message.id}
                className="ml-auto flex w-full max-w-[85%] flex-col gap-2"
              >
                <Textarea
                  value={editing}
                  onChange={(event) => setEditing(event.target.value)}
                  aria-label="Edit your message"
                  className="min-h-[80px] rounded-2xl"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={saveEdit}
                    disabled={!editing.trim()}
                  >
                    Send
                  </Button>
                </div>
              </div>
            ) : (
              <Message
                key={message.id}
                from={message.role}
                avatar={message.role === "assistant" ? avatar : undefined}
              >
                <MessageContent>
                  {segmentsOf(message).map((segment) =>
                    segment.type === "work" ? (
                      segment.items.length === 1 ? (
                        <WorkItemView
                          key={segment.key}
                          item={segment.items[0]}
                        />
                      ) : (
                        <WorkGroup key={segment.key} items={segment.items} />
                      )
                    ) : segment.part.type === "text" ? (
                      <Response key={segment.key}>{segment.part.text}</Response>
                    ) : segment.part.type === "file" ? (
                      <AttachmentView
                        key={segment.key}
                        url={segment.part.url}
                        filename={segment.part.filename}
                        mediaType={segment.part.mediaType}
                      />
                    ) : null,
                  )}
                </MessageContent>
                {message.role === "user"
                  ? message.id === lastUser?.id &&
                    canSend && (
                      <MessageActions>
                        <CopyMessageButton text={messageText(message)} />
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label="Edit"
                          title="Edit"
                          className="text-muted-foreground"
                          onClick={() => setEditing(messageText(message))}
                        >
                          <PencilIcon />
                        </Button>
                      </MessageActions>
                    )
                  : (messageText(message) || feedback[message.id]) && (
                      <MessageActions persistent={message.id === lastId}>
                        {messageText(message) && (
                          <CopyMessageButton text={messageText(message)} />
                        )}
                        {feedback[message.id] && (
                          <FeedbackButtons
                            chatId={chatId}
                            messageId={message.id}
                            initial={feedback[message.id]}
                          />
                        )}
                        {message.id === lastId && canRegenerate && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label="Regenerate"
                            title="Regenerate"
                            className="text-muted-foreground"
                            onClick={() => regenerate()}
                          >
                            <RotateCcwIcon />
                          </Button>
                        )}
                      </MessageActions>
                    )}
              </Message>
            ),
          )}
          {(status === "submitted" || running) && (
            <ThinkingIndicator
              avatar={avatar}
              label={`${agentName} is thinking…`}
            />
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pb-3">
        {pending.map((approval) => (
          <ApprovalRequest
            key={approval.id}
            approval={approval}
            onAnswer={(id, approved) =>
              addToolApprovalResponse({ id, approved })
            }
          />
        ))}
        {running && !isBusy && (
          <p className="text-center text-[12.5px] text-muted-foreground">
            {agentName} is still answering. The reply appears here when it ends.
          </p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}
        {!available && (
          <p className="text-center text-[12.5px] text-muted-foreground">
            This agent is no longer available to you, so this chat is read-only.
          </p>
        )}
        {composer}
      </div>
    </div>
  );
}
