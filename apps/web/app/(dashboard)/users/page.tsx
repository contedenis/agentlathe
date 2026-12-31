import { getSettings } from "@agentlathe/db";
import { GroupsManager } from "@/components/groups-manager";
import { DefaultMonthlyLimit } from "@/components/monthly-limit";
import { NewAccountsSwitch } from "@/components/new-accounts-switch";
import { PageHeader } from "@/components/page-header";
import { UsersTable } from "@/components/users-table";
import { requireAdminPage } from "@/lib/auth";
import { parseAllowedDomains } from "@/lib/auth-policy";
import { listGroups } from "@/lib/queries-groups";
import { listUsers } from "@/lib/queries-users";

export default async function UsersPage() {
  const user = await requireAdminPage();
  const [users, groups, settings] = await Promise.all([
    listUsers(),
    listGroups(),
    getSettings(),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Workshop · users"
        title="Users"
        description="Everyone who signed in, and what each one can do. Changing a role or turning an account off signs it out."
      />
      <NewAccountsSwitch
        initial={settings.admitNewUsers}
        allowedDomains={parseAllowedDomains(process.env.AUTH_ALLOWED_DOMAINS)}
      />
      <DefaultMonthlyLimit limitUsd={settings.monthlyLimitUsd} />
      <UsersTable users={users} currentUserId={user.id} />
      <GroupsManager
        groups={groups}
        users={users.map(({ id, name, email }) => ({ id, name, email }))}
      />
    </div>
  );
}
