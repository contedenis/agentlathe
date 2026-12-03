import type { UserRole } from "@agentlathe/db/constants";
import { SignOutButton } from "@/components/auth-buttons";

export function UserMenu({
  name,
  email,
  userRole,
}: {
  name: string;
  email: string;
  userRole: UserRole;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card px-2.5 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium" title={email}>
          {name || email}
        </p>
        <p className="font-mono text-[10px] tracking-[0.12em] text-faint uppercase">
          {userRole}
        </p>
      </div>
      <SignOutButton variant="ghost" />
    </div>
  );
}
