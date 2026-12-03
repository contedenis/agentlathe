import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApiKeysManager } from "@/components/api-keys-manager";
import { PageHeader } from "@/components/page-header";
import { listApiKeys } from "@/lib/api-keys";
import { getSessionUser } from "@/lib/auth";
import { listActiveAgentOptions } from "@/lib/queries";

export default async function ApiKeysPage() {
  const user = await getSessionUser(await headers());
  if (!user) redirect("/login");
  const isAdmin = user.role === "admin";

  const [keys, agents] = await Promise.all([
    listApiKeys(isAdmin ? {} : { ownerUserId: user.id }),
    listActiveAgentOptions(),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Workshop · API keys"
        title="API keys"
        description={
          isAdmin
            ? "Keys for calling agents through /v1 and MCP. You see everyone's: personal keys act as their owner, service keys act for the subject each request names."
            : "Your keys for calling agents through /v1 and MCP. A key acts as you: its runs are yours and use your memory."
        }
      />
      <ApiKeysManager
        keys={keys}
        agents={agents.map(({ id, name }) => ({ id, name }))}
        isAdmin={isAdmin}
        currentUserId={user.id}
      />
    </div>
  );
}
