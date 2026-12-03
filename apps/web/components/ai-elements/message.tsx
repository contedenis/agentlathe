"use client";

import type { UIMessage } from "@agentlathe/runner/chat-ui";
import { CheckIcon, CopyIcon } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useCopyToClipboard } from "@/lib/use-copy-to-clipboard";
import { cn } from "@/lib/utils";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
  avatar?: ReactNode;
};

export const Message = ({
  className,
  from,
  avatar,
  children,
  ...props
}: MessageProps) =>
  from === "user" ? (
    <div
      className={cn(
        "group is-user ml-auto flex w-full max-w-[85%] flex-col items-end gap-1",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  ) : (
    <div
      className={cn("group is-assistant flex w-full gap-3", className)}
      {...props}
    >
      {avatar && <div className="hidden pt-0.5 sm:block">{avatar}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
    </div>
  );

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "flex min-w-0 flex-col gap-2",
      "group-[.is-user]:w-fit group-[.is-user]:max-w-full group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-md group-[.is-user]:border group-[.is-user]:bg-card group-[.is-user]:px-4 group-[.is-user]:py-2.5 group-[.is-user]:text-sm group-[.is-user]:[overflow-wrap:anywhere]",
      "group-[.is-assistant]:w-full group-[.is-assistant]:text-[15px] group-[.is-assistant]:leading-relaxed group-[.is-assistant]:break-words",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);

export function MessageActions({
  persistent = false,
  className,
  children,
}: {
  persistent?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-0.5 text-muted-foreground transition-opacity",
        !persistent &&
          "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function messageText(message: UIMessage): string {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");
}

export function CopyMessageButton({ text }: { text: string }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={copied ? "Copied" : "Copy"}
      title={copied ? "Copied" : "Copy"}
      className="text-muted-foreground"
      onClick={() => copy(text)}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

export function ThinkingIndicator({
  label = "Thinking…",
  avatar,
}: {
  label?: string;
  avatar?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      {avatar && <div className="hidden sm:block">{avatar}</div>}
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <span className="flex gap-1">
          <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.3s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:-0.15s]" />
          <span className="size-1.5 animate-bounce rounded-full bg-current" />
        </span>
        {label}
      </div>
    </div>
  );
}
