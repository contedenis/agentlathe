import { isUuid } from "@/lib/api-helpers";
import { fileResponse, getChatAttachment } from "@/lib/attachments";
import { requireRole } from "@/lib/auth";
import { hasRole } from "@/lib/auth-policy";
import { getChat } from "@/lib/chats";

const notFound = () =>
  Response.json({ error: "Attachment not found." }, { status: 404 });

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;

  const { id, attachmentId } = await params;
  if (!isUuid(id) || !isUuid(attachmentId)) return notFound();
  const reviewer = hasRole(auth.user.role, "editor");
  if (!reviewer && !(await getChat(auth.user.id, id))) return notFound();

  const attachment = await getChatAttachment(id, attachmentId);
  if (!attachment) return notFound();

  return fileResponse(attachment);
}
