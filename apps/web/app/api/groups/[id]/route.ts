import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { deleteGroup, existingUserIds, saveGroup } from "@/lib/queries-groups";
import { groupUpdateSchema } from "../schema";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Group not found." }, { status: 404 });

  const parsed = await parseBody(req, groupUpdateSchema);
  if ("error" in parsed) return parsed.error;
  const userIds = parsed.data.userIds && [...new Set(parsed.data.userIds)];
  if (userIds && (await existingUserIds(userIds)).length !== userIds.length)
    return Response.json(
      { error: "Some of the users do not exist." },
      { status: 400 },
    );

  try {
    const saved = await saveGroup({ id, name: parsed.data.name, userIds });
    if (!saved)
      return Response.json({ error: "Group not found." }, { status: 404 });
    return Response.json(saved);
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!isUuid(id) || !(await deleteGroup(id)))
    return Response.json({ error: "Group not found." }, { status: 404 });
  return new Response(null, { status: 204 });
}
