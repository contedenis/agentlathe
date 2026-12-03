import type { UserRole } from "@agentlathe/db/constants";
import { type NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";
import { canAccess, homePath, requiredAccess } from "@/lib/auth-policy";
import { isTrustedRequest } from "@/lib/csrf";
import { dashboardEnabled } from "@/lib/dashboard-mode";

function isApi(pathname: string): boolean {
  return pathname.startsWith("/api/");
}

function redirectTo(req: NextRequest, pathname: string): NextResponse {
  const target = req.nextUrl.clone();
  target.search = "";
  target.pathname = pathname;
  return NextResponse.redirect(target);
}

function signIn(req: NextRequest): NextResponse {
  const { pathname, search } = req.nextUrl;
  if (isApi(pathname))
    return NextResponse.json({ error: "sign in required" }, { status: 401 });
  const target = req.nextUrl.clone();
  target.search = "";
  target.pathname = "/login";
  if (pathname !== "/") target.searchParams.set("next", pathname + search);
  return NextResponse.redirect(target);
}

function forbid(
  req: NextRequest,
  role: UserRole,
  dashboard: boolean,
): NextResponse {
  if (isApi(req.nextUrl.pathname))
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return redirectTo(req, homePath(role, dashboard));
}

function readSession(req: NextRequest, fresh: boolean) {
  return getAuth().api.getSession({
    headers: req.headers,
    query: fresh ? { disableCookieCache: true } : undefined,
    returnHeaders: true,
  });
}

export async function proxy(req: NextRequest) {
  const trusted = isTrustedRequest({
    method: req.method,
    host: req.headers.get("host"),
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    appUrl: process.env.APP_URL,
  });

  if (!trusted)
    return NextResponse.json(
      { error: "cross-site request rejected" },
      { status: 403 },
    );

  const { pathname } = req.nextUrl;
  const access = requiredAccess(pathname);
  if (access === "public") return NextResponse.next();

  const dashboard = dashboardEnabled();
  if (!dashboard && (access === "editor" || access === "admin")) {
    if (pathname === "/") return redirectTo(req, "/chat");
    return isApi(pathname)
      ? NextResponse.json({ error: "not found" }, { status: 404 })
      : new NextResponse("Not found", { status: 404 });
  }

  let { headers, response: session } = await readSession(req, false);
  if (
    session &&
    (session.user.disabled ||
      !canAccess(session.user.role as UserRole, pathname))
  )
    ({ headers, response: session } = await readSession(req, true));
  const user = session && !session.user.disabled ? session.user : null;
  const role = user?.role as UserRole | undefined;

  const res = !role
    ? signIn(req)
    : canAccess(role, pathname)
      ? NextResponse.next()
      : forbid(req, role, dashboard);

  for (const cookie of headers.getSetCookie())
    res.headers.append("set-cookie", cookie);
  return res;
}

export const config = {
  matcher: ["/((?!_next/|icon.svg|favicon.ico).*)"],
};
