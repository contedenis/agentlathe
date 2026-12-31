"use client";

import { RUN_LABEL_MAX_LENGTH } from "@agentlathe/db/constants";
import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "@agentlathe/runner/chat-ui";
import { useChat } from "@ai-sdk/react";
import { PlusIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useRef, useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { Composer } from "@/components/ai-elements/composer";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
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
import { toolPreview } from "@/components/ai-elements/tool";
import {
  AttachButton,
  AttachmentView,
  type ChatAttachment,
  PendingAttachments,
} from "@/components/chat/chat-attachments";
import { FixDraftChip } from "@/components/fix-draft-chip";
import { FixDraftDialog } from "@/components/fix-draft-dialog";
import { ToolCallDisplay, toolNameOf } from "@/components/tool-call-display";
import {
  AnnotateButton,
  type AnnotateTarget,
} from "@/components/transcript-history";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FixDraft } from "@/lib/fix-drafts";
import { throwIfFailed } from "@/lib/mutate";
import type { AgentDraftEditor } from "@/lib/use-agent-draft";

type PendingApproval = {
  id: string;
  toolName: string;
  preview: string | undefined;
};

function ApprovalBanner({
  approval,
  onApprove,
}: {
  approval: PendingApproval;
  onApprove: (approvalId: string, approved: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-warning/40 bg-warning/15 px-[15px] py-[13px]">
      <TriangleAlertIcon className="size-5 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold">
          The agent wants to run a tool that needs your approval
        </p>
        <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
          <code className="font-mono text-warning">{approval.toolName}</code>
          {approval.preview ? ` · ${approval.preview}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          size="sm"
          variant="destructive"
          onClick={() => onApprove(approval.id, false)}
        >
          Deny
        </Button>
        <Button size="sm" onClick={() => onApprove(approval.id, true)}>
          Approve
        </Button>
      </div>
    </div>
  );
}

function runIdOf(parts: { type: string }[]): string | undefined {
  for (const part of parts) {
    if (part.type !== "data-run") continue;
    const data = (part as { data?: { runId?: unknown } }).data;
    if (typeof data?.runId === "string") return data.runId;
  }
  return undefined;
}

export function AgentPlayground({
  agentId,
  agentName,
  agentSlug,
  showMemoryKey = false,
  acceptsImages = true,
  draft,
  footnote,
}: {
  agentId: string;
  agentName: string;
  agentSlug: string;
  showMemoryKey?: boolean;
  acceptsImages?: boolean;
  draft?: Pick<
    AgentDraftEditor,
    "config" | "revision" | "save" | "pending" | "theirs" | "catchUp"
  >;
  footnote?: ReactNode;
}) {
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftBlocked = draft ? draft.pending || draft.theirs !== null : false;
  const fieldId = useId();
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [annotate, setAnnotate] = useState<{
    runId: string;
    target: AnnotateTarget;
  } | null>(null);
  const [notes, setNotes] = useState<Array<{ runId: string; draft: FixDraft }>>(
    [],
  );
  const [editing, setEditing] = useState<{
    runId: string;
    draft: FixDraft;
  } | null>(null);
  const threadIdRef = useRef<string | undefined>(undefined);
  const [subjectId, setSubjectId] = useState("");
  const subjectIdRef = useRef("");
  const [memoryKey, setMemoryKey] = useState("");
  const memoryKeyRef = useRef("");
  const draftRevisionRef = useRef<number | null>(null);
  const refusedRef = useRef(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const {
    messages,
    setMessages,
    sendMessage,
    addToolApprovalResponse,
    status,
    error,
    clearError,
    stop,
    regenerate,
  } = useChat({
    transport: new DefaultChatTransport({
      api: `/api/agents/${agentId}/chat`,
      body: () => ({
        threadId: threadIdRef.current,
        subjectId: subjectIdRef.current.trim() || undefined,
        memoryKey: memoryKeyRef.current.trim() || undefined,
        draftRevision: draftRevisionRef.current ?? undefined,
      }),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        refusedRef.current = !response.ok;
        if (response.status === 409)
          await draftRef.current?.catchUp(draftRevisionRef.current);
        await throwIfFailed(response);
        const threadId = response.headers.get("x-thread-id");
        if (threadId) threadIdRef.current = threadId;
        return response;
      },
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });

  const isBusy = status === "submitted" || status === "streaming";
  const errorMessage = draftError ?? error?.message;
  const lastMessage = messages.at(-1);
  const canRegenerate = !isBusy && lastMessage?.role === "assistant";

  const pendingApprovals: PendingApproval[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (isToolUIPart(part) && part.state === "approval-requested") {
        pendingApprovals.push({
          id: part.approval.id,
          toolName: toolNameOf(part),
          preview: toolPreview(part),
        });
      }
    }
  }

  async function saveDraft(): Promise<boolean> {
    if (!draft) return true;
    setDraftError(null);
    try {
      draftRevisionRef.current = await draft.save();
      return true;
    } catch (err) {
      setDraftError(
        err instanceof Error ? err.message : "Could not save the draft.",
      );
      return false;
    }
  }

  async function handleSend() {
    const text = input.trim();
    if (!text && attachments.length === 0) return;
    setInput("");
    setAttachments([]);
    if (!(await saveDraft())) {
      setInput((current) => current || input);
      setAttachments((current) => [...attachments, ...current]);
      return;
    }
    const files = attachments.map((attachment) => ({
      type: "file" as const,
      url: attachment.url,
      mediaType: attachment.mediaType,
      filename: attachment.filename,
    }));
    sendMessage(text ? { text, files } : { files });
  }

  async function handleRegenerate() {
    if (!(await saveDraft())) return;
    const before = messages;
    refusedRef.current = false;
    await regenerate();
    if (refusedRef.current) setMessages(before);
  }

  function handleNewConversation() {
    setDraftError(null);
    setMessages([]);
    setAttachments([]);
    clearError();
    setNotes([]);
    threadIdRef.current = undefined;
  }

  function handleApprove(approvalId: string, approved: boolean) {
    if (draft)
      draftRevisionRef.current = draft.revision ?? draftRevisionRef.current;
    addToolApprovalResponse({ id: approvalId, approved });
  }

  const avatar = <AgentAvatar name={agentName} seed={agentSlug} />;
  const lastId = messages.at(-1)?.id;

  return (
    <div className="flex h-full min-h-0 flex-col rounded-xl border bg-card">
      <Conversation>
        <ConversationContent className="mx-auto w-full max-w-3xl gap-7 px-4 py-5">
          {messages.length === 0 && (
            <ConversationEmptyState
              icon={<AgentAvatar name={agentName} seed={agentSlug} size="lg" />}
              title={agentName}
              description={
                draft
                  ? "Write a message to try the agent as it is in the editor. Each turn is a run you can open and annotate."
                  : "Write a message to try the published agent. Each turn is a run you can open and annotate."
              }
            />
          )}
          {messages.map((message) => {
            const runId = runIdOf(message.parts);
            const messageNotes = notes.filter(
              (note) => note.draft.messageId === message.id,
            );
            const text = messageText(message);
            return (
              <Message
                key={message.id}
                from={message.role}
                avatar={message.role === "assistant" ? avatar : undefined}
              >
                <MessageContent>
                  {message.parts.map((part, index) =>
                    part.type === "text" ? (
                      <Response key={`${message.id}-${index}`}>
                        {part.text}
                      </Response>
                    ) : part.type === "file" ? (
                      <AttachmentView
                        key={`${message.id}-${index}`}
                        url={part.url}
                        filename={part.filename}
                        mediaType={part.mediaType}
                      />
                    ) : part.type === "reasoning" ? (
                      <Reasoning
                        key={`${message.id}-${index}`}
                        text={part.text}
                        streaming={part.state === "streaming"}
                      />
                    ) : (
                      <ToolCallDisplay
                        key={
                          isToolUIPart(part)
                            ? part.toolCallId
                            : `${message.id}-${index}`
                        }
                        part={part}
                        running={isBusy && message.id === lastId}
                      />
                    ),
                  )}
                </MessageContent>
                {(text || runId) && (
                  <MessageActions persistent={message.id === lastId}>
                    {text && <CopyMessageButton text={text} />}
                    {runId && (
                      <>
                        <AnnotateButton
                          label="Turn"
                          onClick={() =>
                            setAnnotate({
                              runId,
                              target: {
                                messageId: message.id,
                                anchor: { type: "turn" },
                                label: "Assistant turn",
                              },
                            })
                          }
                        />
                        <Link
                          href={`/runs/${runId}`}
                          className="ml-1 text-[11.5px] text-muted-foreground hover:text-primary hover:underline"
                        >
                          Open run
                        </Link>
                      </>
                    )}
                  </MessageActions>
                )}
                {messageNotes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {messageNotes.map((note) => (
                      <FixDraftChip
                        key={note.draft.id}
                        draft={note.draft}
                        onClick={() => setEditing(note)}
                      />
                    ))}
                  </div>
                )}
              </Message>
            );
          })}
          {status === "submitted" && (
            <ThinkingIndicator
              avatar={avatar}
              label={`${agentName} is thinking…`}
            />
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 pb-3">
        {pendingApprovals.length > 0 && (
          <div className="flex flex-col gap-2" aria-live="polite">
            {pendingApprovals.map((approval) => (
              <ApprovalBanner
                key={approval.id}
                approval={approval}
                onApprove={handleApprove}
              />
            ))}
          </div>
        )}
        {errorMessage && (
          <Alert variant="destructive">
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {canRegenerate && (
            <Button
              variant="ghost"
              size="sm"
              disabled={draftBlocked}
              onClick={handleRegenerate}
              className="text-muted-foreground"
            >
              <RotateCcwIcon />
              Regenerate
            </Button>
          )}
          {!isBusy && messages.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleNewConversation}
              className="text-muted-foreground"
            >
              <PlusIcon />
              New conversation
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Label
              htmlFor={`${fieldId}-subject`}
              className="text-xs font-normal text-muted-foreground"
            >
              Act as subject
            </Label>
            <Input
              id={`${fieldId}-subject`}
              value={subjectId}
              onChange={(event) => {
                setSubjectId(event.target.value);
                subjectIdRef.current = event.target.value;
              }}
              placeholder="none"
              maxLength={RUN_LABEL_MAX_LENGTH}
              className="h-7 w-40 text-xs"
            />
            {showMemoryKey && (
              <>
                <Label
                  htmlFor={`${fieldId}-memory-key`}
                  className="text-xs font-normal text-muted-foreground"
                >
                  Memory key
                </Label>
                <Input
                  id={`${fieldId}-memory-key`}
                  value={memoryKey}
                  onChange={(event) => {
                    setMemoryKey(event.target.value);
                    memoryKeyRef.current = event.target.value;
                  }}
                  placeholder="none"
                  maxLength={RUN_LABEL_MAX_LENGTH}
                  className="h-7 w-32 text-xs"
                />
              </>
            )}
          </div>
        </div>
        <Composer
          value={input}
          onChange={setInput}
          onSubmit={handleSend}
          onStop={() => stop()}
          busy={isBusy}
          canSubmit={
            !isBusy &&
            !draftBlocked &&
            pendingApprovals.length === 0 &&
            (input.trim() !== "" || attachments.length > 0)
          }
          placeholder={`Message ${agentName}`}
          footnote={footnote}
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
              uploadUrl="/api/attachments"
              fields={{
                agentId,
                ...(draft && { draftModel: draft.config.model }),
              }}
              acceptsImages={acceptsImages}
              attached={attachments.length}
              disabled={isBusy}
              onAttached={(attachment) =>
                setAttachments((current) => [...current, attachment])
              }
            />
          }
        />
      </div>

      <FixDraftDialog
        endpoint={`/api/runs/${editing?.runId ?? annotate?.runId}/fix-drafts`}
        target={annotate?.target ?? null}
        editing={editing?.draft ?? null}
        onOpenChange={(open) => {
          if (!open) {
            setAnnotate(null);
            setEditing(null);
          }
        }}
        onCreated={(draft) => {
          if (annotate)
            setNotes((current) => [
              ...current,
              { runId: annotate.runId, draft },
            ]);
          setAnnotate(null);
        }}
        onUpdated={(draft) => {
          setNotes((current) =>
            current.map((note) =>
              note.draft.id === draft.id ? { ...note, draft } : note,
            ),
          );
          setEditing(null);
        }}
      />
    </div>
  );
}
