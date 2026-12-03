"use client";

import { ChevronRightIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";

export function Reasoning({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!text.trim() && !streaming) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex items-center gap-2 self-start text-[13px] text-muted-foreground hover:text-foreground"
      >
        {streaming ? (
          <Loader2Icon className="size-3.5 animate-spin" />
        ) : (
          <ChevronRightIcon
            className={
              open
                ? "size-3.5 rotate-90 transition-transform"
                : "size-3.5 transition-transform"
            }
          />
        )}
        {streaming ? "Thinking…" : "Reasoning"}
      </button>
      {open && (
        <p className="ml-1.5 border-l pl-3.5 text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {text.replace(/\n{3,}/g, "\n\n").trim()}
        </p>
      )}
    </div>
  );
}
