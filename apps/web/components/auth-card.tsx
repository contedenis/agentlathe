import type { ReactNode } from "react";
import { Logo } from "@/components/logo";

export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-xl border bg-card p-7">
        <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Logo />
        </div>
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em]">
            {title}
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {description}
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
