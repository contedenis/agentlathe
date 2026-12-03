import { GroupsManager } from "@/components/groups-manager";
import { PageHeader } from "@/components/page-header";
import { UsersTable } from "@/components/users-table";
import { requireAdminPage } from "@/lib/auth";
import { listGroups } from "@/lib/queries-groups";
import { listUsers } from "@/lib/queries-users";

export default async function UsersPage() {
  const user = await requireAdminPage();
  const [users, groups] = await Promise.all([listUsers(), listGroups()]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Workshop · users"
        title="Users"
        description="Everyone who signed in. New accounts wait as pending until you give them a role; changing a role or turning an account off signs it out."
      />
      <UsersTable users={users} currentUserId={user.id} />
      <GroupsManager
        groups={groups}
        users={users.map(({ id, name, email }) => ({ id, name, email }))}
      />
    </div>
  );
}
