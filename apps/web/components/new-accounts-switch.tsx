"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiRequest } from "@/lib/mutate";

export function NewAccountsSwitch({
  initial,
  allowedDomains,
}: {
  initial: boolean;
  allowedDomains: string[];
}) {
  const router = useRouter();
  const [admit, setAdmit] = useState(initial);
  const [pending, setPending] = useState(false);

  async function save(next: boolean) {
    setPending(true);
    try {
      await apiRequest("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ admitNewUsers: next }),
      });
      setAdmit(next);
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save the change.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border bg-card px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor="admitNewUsers" className="cursor-pointer">
          Let new accounts in as users
        </Label>
        <span className="text-xs text-muted-foreground">
          {admit
            ? "Whoever signs in for the first time with a verified email can use the agents published for everyone in the chat."
            : "Whoever signs in for the first time waits until you give them a role."}
        </span>
        {admit && (
          <span
            className={
              allowedDomains.length > 0
                ? "text-xs text-muted-foreground"
                : "text-xs text-warning"
            }
          >
            {allowedDomains.length > 0
              ? `Only addresses at ${allowedDomains.join(", ")} can sign up.`
              : "AUTH_ALLOWED_DOMAINS is not set: anyone your identity provider signs in gets access."}
          </span>
        )}
      </div>
      <Switch
        id="admitNewUsers"
        checked={admit}
        disabled={pending}
        onCheckedChange={save}
      />
    </div>
  );
}
