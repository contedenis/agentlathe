import {
  accounts,
  db,
  getSettings,
  sessions,
  type UserRole,
  users,
  verifications,
} from "@agentlathe/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  hasRole,
  initialRole,
  isBootstrapAdmin,
  type MinimumRole,
  parseAllowedDomains,
} from "@/lib/auth-policy";

export const OIDC_PROVIDER_ID = "oidc";

export function appUrl(): string {
  return process.env.APP_URL ?? "http://localhost:3000";
}

export function oidcProviderName(): string {
  return process.env.OIDC_PROVIDER_NAME?.trim() || "single sign-on";
}

export function oidcConfigured(): boolean {
  return !!(
    process.env.OIDC_ISSUER &&
    process.env.OIDC_CLIENT_ID &&
    process.env.OIDC_CLIENT_SECRET
  );
}

function discoveryUrl(issuer: string): string {
  return `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
}

function createAuth() {
  const adminEmail = process.env.ADMIN_EMAIL;
  const allowedDomains = parseAllowedDomains(process.env.AUTH_ALLOWED_DOMAINS);

  return betterAuth({
    appName: "agentlathe",
    baseURL: appUrl(),
    secret: process.env.AUTH_SECRET,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    advanced: { database: { generateId: "uuid" } },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "pending", input: false },
        disabled: { type: "boolean", defaultValue: false, input: false },
      },
    },
    session: { cookieCache: { enabled: true, maxAge: 60 } },
    account: { updateAccountOnSignIn: false },
    plugins: oidcConfigured()
      ? [
          genericOAuth({
            config: [
              {
                providerId: OIDC_PROVIDER_ID,
                name: oidcProviderName(),
                discoveryUrl: discoveryUrl(process.env.OIDC_ISSUER as string),
                clientId: process.env.OIDC_CLIENT_ID as string,
                clientSecret: process.env.OIDC_CLIENT_SECRET as string,
                scopes: ["openid", "email", "profile"],
                pkce: true,
                requireIdTokenVerification: true,
              },
            ],
          }),
        ]
      : [],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const { admitNewUsers } = await getSettings();
            const role = initialRole(
              { email: user.email, emailVerified: user.emailVerified },
              { adminEmail, allowedDomains, admitNewUsers },
            );
            if (!role) return false;
            return { data: { ...user, role, disabled: false } };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [user] = await db
              .select({
                email: users.email,
                emailVerified: users.emailVerified,
                role: users.role,
                disabled: users.disabled,
              })
              .from(users)
              .where(eq(users.id, session.userId));
            if (!user) return false;
            if (isBootstrapAdmin(user, adminEmail)) {
              if (user.role !== "admin" || user.disabled)
                await db
                  .update(users)
                  .set({
                    role: "admin",
                    disabled: false,
                    updatedAt: new Date(),
                  })
                  .where(eq(users.id, session.userId));
              return;
            }
            if (user.disabled) return false;
          },
        },
      },
      account: {
        create: {
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
            },
          }),
        },
        update: {
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
            },
          }),
        },
      },
    },
  });
}

type Auth = ReturnType<typeof createAuth>;

let instance: Auth | undefined;

export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  role: UserRole;
  disabled: boolean;
};

export async function getSessionUser(
  headers: Headers,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<SessionUser | null> {
  const result = await getAuth().api.getSession({
    headers,
    query: fresh ? { disableCookieCache: true } : undefined,
  });
  if (!result || result.user.disabled) return null;
  return result.user as SessionUser;
}

export async function requireRole(
  req: Request,
  minimum: MinimumRole,
): Promise<{ user: SessionUser } | { error: Response }> {
  const user = await getSessionUser(req.headers, { fresh: true });
  if (!user)
    return {
      error: Response.json({ error: "sign in required" }, { status: 401 }),
    };
  if (!hasRole(user.role, minimum))
    return {
      error: Response.json(
        { error: `${minimum} role required` },
        { status: 403 },
      ),
    };
  return { user };
}

export async function requireAdminPage(): Promise<SessionUser> {
  const user = await getSessionUser(await headers(), { fresh: true });
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  return user;
}
