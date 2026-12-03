import { requireRole } from "@/lib/auth";

export async function scriptChangeDenied(
  req: Request,
): Promise<Response | null> {
  const auth = await requireRole(req, "admin");
  if (!("error" in auth)) return null;
  return auth.error.status === 401
    ? auth.error
    : Response.json(
        { error: "Only an admin can add or change a skill's script." },
        { status: 403 },
      );
}
