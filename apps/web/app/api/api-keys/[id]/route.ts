import { isUuid } from "@/lib/api-helpers";
import { getApiKeyOwner, revokeApiKey } from "@/lib/api-keys";
import { requireRole } from "@/lib/auth";

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Key not found." }, { status: 404 });

  const key = await getApiKeyOwner(id);
  const allowed =
    auth.user.role === "admin" || key?.ownerUserId === auth.user.id;
  if (!key || !allowed)
    return Response.json({ error: "Key not found." }, { status: 404 });

  await revokeApiKey(id);
  return new Response(null, { status: 204 });
}
