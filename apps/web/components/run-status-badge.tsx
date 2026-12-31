import { cn } from "@/lib/utils";

const TONES: Record<string, { pill: string; dot: string }> = {
  error: {
    pill: "bg-destructive/15 text-destructive",
    dot: "bg-destructive",
  },
  interrupted: { pill: "bg-warning/15 text-warning", dot: "bg-warning" },
};
const NEUTRAL = {
  pill: "bg-muted text-muted-foreground",
  dot: "bg-muted-foreground",
};

export function RunStatusBadge({ status }: { status: string }) {
  const tone = TONES[status] ?? NEUTRAL;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[5px] rounded-full px-[9px] py-[2px] font-mono text-[11px] font-medium tracking-[0.01em] whitespace-nowrap",
        tone.pill,
      )}
    >
      <span className={cn("size-[5px] rounded-full", tone.dot)} />
      {status}
    </span>
  );
}
