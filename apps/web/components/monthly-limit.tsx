"use client";

import { PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { fmt, formatCost } from "@/lib/format";
import { apiRequest } from "@/lib/mutate";
import { cn } from "@/lib/utils";

type LimitProps = {
  endpoint: string;
  label: string;
  limitUsd: number | null;
  inherited?: { limitUsd: number; from: string };
};

const amount = (limitUsd: number | null) =>
  limitUsd === null ? "No limit" : formatCost(limitUsd);

function LimitForm({
  endpoint,
  label,
  limitUsd,
  inherited,
  onCancel,
  onSaved,
}: LimitProps & { onCancel: () => void; onSaved: () => void }) {
  const [own, setOwn] = useState(limitUsd !== null);
  const [text, setText] = useState(limitUsd?.toString() ?? "");
  const [pending, setPending] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const group = useId();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = own ? Number(text) : null;
    if (next === limitUsd) {
      onCancel();
      return;
    }
    setPending(true);
    try {
      await apiRequest(endpoint, {
        method: "PATCH",
        body: JSON.stringify({ monthlyLimitUsd: next }),
      });
      toast.success(
        next === null && !inherited
          ? `${label} removed.`
          : `${label} is now ${amount(next ?? inherited?.limitUsd ?? null)}.`,
      );
      onSaved();
    } catch (err) {
      setPending(false);
      toast.error(
        err instanceof Error ? err.message : "Could not save the limit.",
      );
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <label className="flex items-start gap-2.5">
        <input
          type="radio"
          name={group}
          className="mt-1 accent-primary"
          checked={!own}
          onChange={() => setOwn(false)}
        />
        <span className="min-w-0">
          {amount(inherited?.limitUsd ?? null)}
          {inherited && (
            <span className="block text-xs text-muted-foreground">
              {inherited.from}
            </span>
          )}
        </span>
      </label>
      <div className="flex items-center gap-2.5">
        <label className="flex flex-1 items-center gap-2.5">
          <input
            type="radio"
            name={group}
            className="accent-primary"
            checked={own}
            onChange={() => {
              setOwn(true);
              field.current?.focus();
            }}
          />
          {inherited ? "Own limit" : "Limit"}
        </label>
        <span aria-hidden className="text-muted-foreground">
          $
        </span>
        <Input
          ref={field}
          type="number"
          min={own ? 0 : undefined}
          step="any"
          required={own}
          value={text}
          aria-label="Amount in dollars"
          onPointerDown={() => setOwn(true)}
          onChange={(e) => {
            setOwn(true);
            setText(e.target.value);
          }}
          className="w-28"
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Applying..." : "Apply"}
        </Button>
      </div>
    </form>
  );
}

export function MonthlyLimit({
  className,
  ...props
}: LimitProps & { className?: string }) {
  const { label, limitUsd, inherited } = props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const source = limitUsd === null ? inherited?.from : inherited && "Own limit";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${label}: ${amount(limitUsd ?? inherited?.limitUsd ?? null)}. Change it`}
        className={cn(
          "group -ml-2 flex w-36 items-center justify-between gap-2 rounded-lg border border-transparent px-2 py-1 text-left transition-colors outline-none hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:border-input",
          className,
        )}
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-[13px]">
            {amount(limitUsd ?? inherited?.limitUsd ?? null)}
          </span>
          {source && (
            <span
              title={source}
              className="truncate text-[11px] text-muted-foreground"
            >
              {source}
            </span>
          )}
        </span>
        <PencilIcon className="size-3 shrink-0 text-faint group-hover:text-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="p-3.5" aria-label={label}>
        <LimitForm
          {...props}
          onCancel={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            router.refresh();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function DefaultMonthlyLimit({ limitUsd }: { limitUsd: number | null }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm leading-none font-medium">
          Monthly spending limit
        </span>
        <span className="text-xs text-muted-foreground">
          What each person can spend on models in a calendar month, in US
          dollars, with the chat, the Playground and their own API keys. A group
          or a person can have another one.
        </span>
      </div>
      <MonthlyLimit
        endpoint="/api/settings"
        label="Monthly spending limit"
        limitUsd={limitUsd}
        className="w-auto shrink-0"
      />
    </div>
  );
}

export function SpentThisMonth({
  spentUsd,
  unpricedRuns,
  limitUsd,
}: {
  spentUsd: number;
  unpricedRuns: number;
  limitUsd: number | null;
}) {
  const reached = limitUsd !== null && spentUsd >= limitUsd;
  return (
    <div className="flex flex-col text-[12.5px]">
      <span
        className={cn(
          "font-mono tabular-nums",
          reached && "font-medium text-destructive",
        )}
      >
        {formatCost(spentUsd)}
      </span>
      {reached && (
        <span className="text-[11px] text-destructive">Limit reached</span>
      )}
      {unpricedRuns > 0 && (
        <span className="text-[11px] text-warning">
          {fmt(unpricedRuns)} {unpricedRuns === 1 ? "run" : "runs"} without a
          known price
        </span>
      )}
    </div>
  );
}
