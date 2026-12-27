"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, startTransition, useOptimistic } from "react";
import { Tabs } from "@/components/ui/tabs";

const TABS = ["build", "settings", "evaluation", "connect"];

export function AgentTabs({ children }: { children: ReactNode }) {
  const router = useRouter();
  const linked = useSearchParams().get("tab");
  const [tab, setTab] = useOptimistic(linked);

  function handleChange(value: string) {
    startTransition(() => {
      setTab(value);
      router.replace(`?tab=${value}`, { scroll: false });
    });
  }

  return (
    <Tabs
      value={TABS.find((value) => value === tab) ?? "build"}
      onValueChange={handleChange}
    >
      {children}
    </Tabs>
  );
}
