import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppBreadcrumbs } from "@/components/app-breadcrumbs";
import { BreadcrumbTitleProvider } from "@/components/breadcrumb-title";
import { ConnectMenu } from "@/components/connect-menu";
import { CurrentRoleProvider } from "@/components/current-role";
import { Logo } from "@/components/logo";
import { NavMain } from "@/components/nav-main";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { UserMenu } from "@/components/user-menu";
import { getSessionUser } from "@/lib/auth";
import { hasRole } from "@/lib/auth-policy";
import { listActiveAgentOptions } from "@/lib/queries";

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getSessionUser(await headers());
  if (!user) redirect("/login");
  if (!hasRole(user.role, "editor"))
    redirect(user.role === "user" ? "/chat" : "/no-access");

  // Postgres may not be reachable yet (first run before Docker is up). An empty agent list
  // keeps the shell and each page's error.tsx usable instead of falling to global-error.tsx.
  let mcpAgents: Awaited<ReturnType<typeof listActiveAgentOptions>> = [];
  try {
    mcpAgents = await listActiveAgentOptions();
  } catch (err) {
    console.error(err);
  }

  return (
    <CurrentRoleProvider userRole={user.role}>
      <BreadcrumbTitleProvider>
        <SidebarProvider
          style={{ "--sidebar-width": "232px" } as React.CSSProperties}
        >
          <Sidebar>
            <SidebarHeader>
              <Link
                href="/"
                className="flex items-center gap-2 px-2 py-1 text-lg font-semibold tracking-tight"
              >
                <Logo />
              </Link>
            </SidebarHeader>
            <SidebarContent>
              <NavMain userRole={user.role} />
            </SidebarContent>
            <SidebarFooter>
              <ConnectMenu agents={mcpAgents} />
              <UserMenu
                name={user.name}
                email={user.email}
                userRole={user.role}
              />
            </SidebarFooter>
          </Sidebar>
          <SidebarInset className="min-w-0">
            <header className="sticky top-0 z-20 flex h-[58px] items-center gap-4 border-b bg-background/80 px-[22px] backdrop-blur-md">
              <SidebarTrigger />
              <AppBreadcrumbs />
              <div className="flex-1" />
              <ThemeToggle />
            </header>
            <main className="flex-1 px-[30px] pt-[26px] pb-[60px]">
              {children}
            </main>
          </SidebarInset>
        </SidebarProvider>
      </BreadcrumbTitleProvider>
    </CurrentRoleProvider>
  );
}
