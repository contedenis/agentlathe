import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignInButton } from "@/components/auth-buttons";
import { AuthCard } from "@/components/auth-card";
import {
  getSessionUser,
  OIDC_PROVIDER_ID,
  oidcConfigured,
  oidcProviderName,
} from "@/lib/auth";
import { safeNext } from "@/lib/auth-client";
import { canAccess, homePath } from "@/lib/auth-policy";
import { dashboardEnabled } from "@/lib/dashboard-mode";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const target = safeNext(next);
  const user = await getSessionUser(await headers(), { fresh: true });
  if (user)
    redirect(
      canAccess(user.role, target)
        ? target
        : homePath(user.role, dashboardEnabled()),
    );

  return (
    <AuthCard
      title="Sign in"
      description="agentlathe uses your organization's identity provider."
    >
      {error && (
        <p className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">
          Sign-in failed. Try again, or ask an admin to check the instance's
          sign-in settings.{" "}
          <span className="font-mono text-[11px]">({error})</span>
        </p>
      )}
      {oidcConfigured() ? (
        <SignInButton
          provider={OIDC_PROVIDER_ID}
          providerName={oidcProviderName()}
          next={target}
        />
      ) : (
        <p className="text-[12.5px] text-muted-foreground">
          Sign-in is not configured. Set{" "}
          <code className="font-mono">OIDC_ISSUER</code>,{" "}
          <code className="font-mono">OIDC_CLIENT_ID</code> and{" "}
          <code className="font-mono">OIDC_CLIENT_SECRET</code>, then restart
          the app.
        </p>
      )}
    </AuthCard>
  );
}
