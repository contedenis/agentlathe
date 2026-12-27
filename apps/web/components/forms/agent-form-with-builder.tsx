"use client";

import { SparklesIcon } from "lucide-react";
import { type ComponentProps, useRef, useState } from "react";
import { toast } from "sonner";
import { BuilderPanel } from "@/components/builder-panel";
import { AgentForm } from "@/components/forms/agent-form";
import { Button } from "@/components/ui/button";
import type { AgentDraft } from "@/lib/builder/proposal";

export function AgentFormWithBuilder({
  builderConfigured,
  ...formProps
}: Omit<ComponentProps<typeof AgentForm>, "draft" | "initial"> & {
  builderConfigured: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ draft: AgentDraft; key: number }>();
  const dirty = useRef(false);

  return (
    <div className="flex flex-col gap-4">
      <Button
        variant="outline"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        <SparklesIcon />
        Describe it to the builder
      </Button>
      <div
        onChangeCapture={() => {
          dirty.current = true;
        }}
      >
        <AgentForm
          key={loaded?.key ?? 0}
          draft={loaded?.draft}
          {...formProps}
        />
      </div>
      <BuilderPanel
        open={open}
        onOpenChange={setOpen}
        configured={builderConfigured}
        storageKey="builder:new"
        onLoadAgent={(draft) => {
          if (
            dirty.current &&
            !window.confirm(
              "Loading the proposal replaces what you changed in the form.",
            )
          )
            return false;
          dirty.current = false;
          setLoaded((current) => ({ draft, key: (current?.key ?? 0) + 1 }));
          toast.success("Proposal loaded. Review it and save.");
          return true;
        }}
      />
    </div>
  );
}
