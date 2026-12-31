import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import {
  getApiKeyOwner,
  revokeApiKey,
  setServiceKeyLimit,
} from "@/lib/api-keys";
import { requireRole } from "@/lib/auth";
import { monthlyLimitSchema } from "@/lib/limit-schema";

const limitSchema = z.object({
  monthlyLimitUsd: monthlyLimitSchema.unwrap(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  const parsed = await parseBody(req, limitSchema);
  if ("error" in parsed) return parsed.error;
  const { monthlyLimitUsd } = parsed.data;
  if (!isUuid(id) || !(await setServiceKeyLimit(id, monthlyLimitUsd)))
    return Response.json({ error: "Service key not found." }, { status: 404 });
  return Response.json({ id, monthlyLimitUsd });
}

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
