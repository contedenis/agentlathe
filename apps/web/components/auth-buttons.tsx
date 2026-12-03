"use client";

import { LogInIcon, LogOutIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { signIn, signOut } from "@/lib/auth-client";

export function SignInButton({
  provider,
  providerName,
  next,
}: {
  provider: string;
  providerName: string;
  next: string;
}) {
  const [pending, setPending] = useState(false);

  async function start() {
    setPending(true);
    try {
      await signIn(provider, next);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <Button className="w-full" onClick={start} disabled={pending}>
      <LogInIcon />
      Continue with {providerName}
    </Button>
  );
}

export function SignOutButton({
  variant = "outline",
}: {
  variant?: "outline" | "ghost";
}) {
  const [pending, setPending] = useState(false);

  async function end() {
    setPending(true);
    try {
      await signOut();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <Button variant={variant} size="sm" onClick={end} disabled={pending}>
      <LogOutIcon />
      Sign out
    </Button>
  );
}
