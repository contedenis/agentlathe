import { getInputModalities, loadActiveAgent } from "@agentlathe/runner";
import { isUuid } from "@/lib/api-helpers";
import { deliveryFor } from "@/lib/attachment-policy";
import {
  deliveryNotice,
  readUpload,
  saveChatAttachment,
} from "@/lib/attachments";
import { requireRole } from "@/lib/auth";
import { getChat } from "@/lib/chats";
import { chatAgentIdsFor } from "@/lib/queries-groups";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  const chat = isUuid(id) ? await getChat(auth.user.id, id) : undefined;
  if (!chat)
    return Response.json({ error: "Chat not found." }, { status: 404 });

  const [visible, agent] = await Promise.all([
    chatAgentIdsFor(auth.user),
    chat.agentId ? loadActiveAgent(chat.agentId) : null,
  ]);
  if (!agent || !visible.includes(agent.id))
    return Response.json(
      { error: "This agent is no longer available to you." },
      { status: 403 },
    );

  const upload = await readUpload(req);
  if ("error" in upload) return upload.error;

  const modalities = await getInputModalities(agent.model);
  if (
    upload.kind === "image" &&
    deliveryFor("image", modalities) === "unsupported"
  )
    return Response.json(
      { error: "This agent's model cannot read images." },
      { status: 415 },
    );

  const [saved, notice] = await Promise.all([
    saveChatAttachment(chat.id, upload.file),
    deliveryNotice(upload.file, modalities),
  ]);
  return Response.json({ ...saved, notice }, { status: 201 });
}
