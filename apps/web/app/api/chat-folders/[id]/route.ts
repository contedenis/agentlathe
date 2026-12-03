import { isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { deleteFolder, renameFolder } from "@/lib/chats";
import { folderSchema } from "../schema";

const notFound = () =>
  Response.json({ error: "Folder not found." }, { status: 404 });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const parsed = await parseBody(req, folderSchema);
  if ("error" in parsed) return parsed.error;
  if (!(await renameFolder(auth.user.id, id, parsed.data.name)))
    return notFound();
  return new Response(null, { status: 204 });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const { id } = await params;
  if (!isUuid(id) || !(await deleteFolder(auth.user.id, id))) return notFound();
  return new Response(null, { status: 204 });
}
