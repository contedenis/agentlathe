import { dbErrorResponse, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { existingUserIds, listGroups, saveGroup } from "@/lib/queries-groups";
import { groupSchema } from "./schema";

export async function GET(req: Request) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;
  return Response.json(await listGroups());
}

export async function POST(req: Request) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;

  const parsed = await parseBody(req, groupSchema);
  if ("error" in parsed) return parsed.error;
  const userIds = [...new Set(parsed.data.userIds ?? [])];
  if ((await existingUserIds(userIds)).length !== userIds.length)
    return Response.json(
      { error: "Some of the users do not exist." },
      { status: 400 },
    );

  try {
    const created = await saveGroup({ name: parsed.data.name, userIds });
    return Response.json(created, { status: 201 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
