import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ChatSidebar } from "@/components/chat/chat-sidebar";
import {
  Sidebar,
  SidebarInset,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { getSessionUser } from "@/lib/auth";
import { hasRole } from "@/lib/auth-policy";
import { listChats, listFolders } from "@/lib/chats";
import { dashboardEnabled } from "@/lib/dashboard-mode";

export default async function ChatLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getSessionUser(await headers());
  if (!user) redirect("/login");
  if (!hasRole(user.role, "user")) redirect("/no-access");

  const [chats, folders] = await Promise.all([
    listChats(user.id),
    listFolders(user.id),
  ]);

  return (
    <SidebarProvider
      style={{ "--sidebar-width": "264px" } as React.CSSProperties}
    >
      <Sidebar>
        <ChatSidebar
          chats={chats}
          folders={folders}
          userName={user.name || user.email}
          showDashboard={hasRole(user.role, "editor") && dashboardEnabled()}
        />
      </Sidebar>
      <SidebarInset className="h-svh min-h-0 min-w-0 overflow-hidden">
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
