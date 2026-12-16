"use client";

import { ArrowUpIcon, SquareIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  canSubmit,
  disabled = false,
  placeholder,
  label = "Message",
  attachments,
  tools,
  footnote,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  busy: boolean;
  canSubmit: boolean;
  disabled?: boolean;
  placeholder: string;
  label?: string;
  attachments?: ReactNode;
  tools?: ReactNode;
  footnote?: ReactNode;
  className?: string;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (canSubmit) onSubmit();
    }
  }

  return (
    <div className={cn("flex w-full flex-col gap-1.5", className)}>
      <div
        className={cn(
          "flex flex-col gap-1 rounded-2xl border bg-card px-3 pt-2.5 pb-2 transition-colors focus-within:border-ring/70",
          disabled && "opacity-60",
        )}
      >
        {attachments}
        <textarea
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={placeholder}
          rows={1}
          className="field-sizing-content max-h-[40vh] min-h-10 w-full resize-none bg-transparent px-1 py-1 text-[15px] leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        <div className="flex items-center gap-1">
          {tools}
          <div className="flex-1" />
          {busy && onStop ? (
            <Button
              size="icon-sm"
              variant="outline"
              className="rounded-full"
              aria-label="Stop"
              onClick={onStop}
            >
              <SquareIcon className="fill-current" />
            </Button>
          ) : (
            <Button
              size="icon-sm"
              className="rounded-full"
              aria-label="Send"
              disabled={!canSubmit}
              onClick={onSubmit}
            >
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </div>
      {footnote && (
        <p className="px-2 text-center text-[11.5px] text-muted-foreground">
          {footnote}
        </p>
      )}
    </div>
  );
}
