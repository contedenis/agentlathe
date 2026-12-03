import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { stopChatRun } from "@/lib/chat-runs";
import { deleteChat, updateChat } from "@/lib/chats";

const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    pinned: z.boolean().optional(),
    folderId: z.uuid().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Send at least one field.",
  });

const notFound = () =>
  Response.json({ error: "Chat not found." }, { status: 404 });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const parsed = await parseBody(req, updateSchema);
  if ("error" in parsed) return parsed.error;

  const result = await updateChat(auth.user.id, id, parsed.data);
  if (result === "bad-folder")
    return Response.json({ error: "Folder not found." }, { status: 400 });
  if (result === "not-found") return notFound();
  return new Response(null, { status: 204 });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  if (!(await deleteChat(auth.user.id, id))) return notFound();
  stopChatRun(id);
  return new Response(null, { status: 204 });
}
