import type { UserRole } from "@agentlathe/db/constants";

export type Access = "public" | "signed-in" | "user" | "editor" | "admin";

const PUBLIC_PREFIXES = ["/login", "/api/auth", "/api/health", "/v1", "/mcp"];
const SIGNED_IN_PREFIXES = ["/no-access"];
const USER_PREFIXES = ["/chat", "/api/chats", "/api/chat-folders"];
const ADMIN_PREFIXES = [
  "/settings",
  "/api/settings",
  "/mcp-servers",
  "/api/mcp-servers",
  "/users",
  "/api/users",
  "/api/groups",
  "/api/skills/test-run",
  "/api/subjects",
];
const EDITOR_EXCEPTIONS = [/^\/api\/mcp-servers\/[^/]+\/tools$/];

const ROLE_RANK: Record<UserRole, number> = {
  pending: 0,
  user: 1,
  editor: 2,
  admin: 3,
};

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function requiredAccess(pathname: string): Access {
  if (PUBLIC_PREFIXES.some((prefix) => under(pathname, prefix)))
    return "public";
  if (SIGNED_IN_PREFIXES.some((prefix) => under(pathname, prefix)))
    return "signed-in";
  if (USER_PREFIXES.some((prefix) => under(pathname, prefix))) return "user";
  if (EDITOR_EXCEPTIONS.some((pattern) => pattern.test(pathname)))
    return "editor";
  if (ADMIN_PREFIXES.some((prefix) => under(pathname, prefix))) return "admin";
  return "editor";
}

export type MinimumRole = "user" | "editor" | "admin";

export function hasRole(role: UserRole, minimum: MinimumRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function canAccess(role: UserRole, pathname: string): boolean {
  const access = requiredAccess(pathname);
  if (access === "public" || access === "signed-in") return true;
  return hasRole(role, access);
}

export function homePath(role: UserRole, dashboard: boolean): string {
  if (role === "pending") return "/no-access";
  return dashboard && hasRole(role, "editor") ? "/" : "/chat";
}

export type AuthProfile = { email: string; emailVerified: boolean };

export type AuthBootstrap = {
  adminEmail?: string;
  allowedDomains: string[];
  admitNewUsers?: boolean;
};

export function parseAllowedDomains(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

export function isBootstrapAdmin(
  profile: AuthProfile,
  adminEmail: string | undefined,
): boolean {
  return (
    profile.emailVerified &&
    !!adminEmail &&
    profile.email.trim().toLowerCase() === adminEmail.trim().toLowerCase()
  );
}

export function initialRole(
  profile: AuthProfile,
  { adminEmail, allowedDomains, admitNewUsers }: AuthBootstrap,
): UserRole | null {
  if (isBootstrapAdmin(profile, adminEmail)) return "admin";
  if (allowedDomains.length > 0) {
    const domain = profile.email.trim().toLowerCase().split("@").pop() ?? "";
    if (!profile.emailVerified || !allowedDomains.includes(domain)) return null;
  }
  return admitNewUsers && profile.emailVerified ? "user" : "pending";
}
