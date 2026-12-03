import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/auth-buttons";
import { AuthCard } from "@/components/auth-card";
import { getSessionUser } from "@/lib/auth";
import { homePath } from "@/lib/auth-policy";
import { dashboardEnabled } from "@/lib/dashboard-mode";

export default async function NoAccessPage() {
  const user = await getSessionUser(await headers(), { fresh: true });
  if (!user) redirect("/login");
  if (user.role !== "pending")
    redirect(homePath(user.role, dashboardEnabled()));

  return (
    <AuthCard
      title="Waiting for approval"
      description="An admin has to approve your account before you can use agentlathe."
    >
      <div className="flex items-center justify-between gap-3 text-[12.5px] text-muted-foreground">
        <span className="min-w-0 truncate">Signed in as {user.email}</span>
        <SignOutButton />
      </div>
    </AuthCard>
  );
}
