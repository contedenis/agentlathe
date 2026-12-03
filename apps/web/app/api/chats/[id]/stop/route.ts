import { isUuid } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { stopChatRun } from "@/lib/chat-runs";
import { getChat } from "@/lib/chats";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!isUuid(id) || !(await getChat(auth.user.id, id)))
    return Response.json({ error: "Chat not found." }, { status: 404 });

  stopChatRun(id);
  return new Response(null, { status: 204 });
}
