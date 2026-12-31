"use client";

import {
  FileTextIcon,
  InfoIcon,
  LinkIcon,
  PaperclipIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { MAX_ATTACHMENTS_PER_MESSAGE } from "@/lib/attachment-policy";

export type ChatAttachment = {
  id: string;
  url: string;
  filename: string;
  mediaType: string;
  notice?: string;
};

export function AttachmentView({
  url,
  filename,
  mediaType,
}: {
  url: string;
  filename?: string;
  mediaType: string;
}) {
  const name = filename ?? "file";
  if (!/^\/(?![/\\])/.test(url))
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex w-fit max-w-full items-center gap-2 rounded-md border bg-background/40 px-2.5 py-1.5 text-[12.5px] hover:bg-muted"
      >
        <LinkIcon className="size-4 shrink-0" />
        <span className="truncate">{url}</span>
      </a>
    );
  if (mediaType.startsWith("image/"))
    return (
      <a href={url} target="_blank" rel="noopener" className="block w-fit">
        {/* biome-ignore lint/performance/noImgElement: an authenticated, user-uploaded image the optimizer cannot fetch */}
        <img
          src={url}
          alt={name}
          className="max-h-56 max-w-full rounded-md border object-contain"
        />
      </a>
    );
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener"
      className="flex w-fit max-w-full items-center gap-2 rounded-md border bg-background/40 px-2.5 py-1.5 text-[12.5px] hover:bg-muted"
    >
      <FileTextIcon className="size-4 shrink-0" />
      <span className="truncate">{name}</span>
    </a>
  );
}

export function AttachButton({
  uploadUrl,
  fields,
  acceptsImages,
  attached,
  disabled,
  onAttached,
}: {
  uploadUrl: string;
  fields?: Record<string, string>;
  acceptsImages: boolean;
  attached: number;
  disabled: boolean;
  onAttached: (attachment: ChatAttachment) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const room = MAX_ATTACHMENTS_PER_MESSAGE - attached;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const chosen = Array.from(files);
    if (chosen.length > room)
      toast.error(
        `A message can carry at most ${MAX_ATTACHMENTS_PER_MESSAGE} files.`,
      );
    setUploading(true);
    try {
      for (const file of chosen.slice(0, Math.max(room, 0))) {
        const form = new FormData();
        form.set("file", file);
        for (const [name, value] of Object.entries(fields ?? {}))
          form.set(name, value);
        const res = await fetch(uploadUrl, {
          method: "POST",
          body: form,
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(
            `${file.name}: ${typeof body.error === "string" ? body.error : `upload failed (${res.status})`}`,
          );
          continue;
        }
        onAttached(body as ChatAttachment);
      }
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={[
          ...(acceptsImages
            ? ["image/png,image/jpeg,image/gif,image/webp"]
            : []),
          "application/pdf,.pdf,.txt,.md,text/plain,text/markdown",
        ].join(",")}
        onChange={(event) => upload(event.target.files)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0 rounded-full text-muted-foreground"
        aria-label="Attach files"
        title={
          acceptsImages
            ? "Attach images, PDFs or text files"
            : "Attach PDFs or text files (this agent's model does not read images)"
        }
        disabled={disabled || uploading || room <= 0}
        onClick={() => input.current?.click()}
      >
        <PaperclipIcon />
      </Button>
    </>
  );
}

export function PendingAttachments({
  attachments,
  onRemove,
}: {
  attachments: ChatAttachment[];
  onRemove: (id: string) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <ul
      className="flex flex-wrap gap-1.5 px-1 pb-1"
      aria-label="Attached files"
    >
      {attachments.map((attachment) => (
        <li
          key={attachment.id}
          className="flex items-center gap-1.5 rounded-md border bg-card py-1 pr-1 pl-2.5 text-[12.5px]"
        >
          <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="max-w-48 truncate">{attachment.filename}</span>
          {attachment.notice && (
            <Popover>
              <PopoverTrigger
                openOnHover
                delay={0}
                aria-label={`About ${attachment.filename}`}
                className="cursor-help rounded text-warning"
              >
                <InfoIcon className="size-3.5" />
              </PopoverTrigger>
              <PopoverContent side="top" className="w-fit max-w-64 text-xs">
                {attachment.notice}
              </PopoverContent>
            </Popover>
          )}
          <button
            type="button"
            aria-label={`Remove ${attachment.filename}`}
            onClick={() => onRemove(attachment.id)}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
