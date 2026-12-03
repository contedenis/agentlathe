import { McpServersList } from "@/components/mcp-servers-list";
import { requireAdminPage } from "@/lib/auth";
import { listMcpServers } from "@/lib/queries";

export default async function McpServersPage() {
  await requireAdminPage();
  const servers = await listMcpServers();
  return <McpServersList servers={servers} />;
}
