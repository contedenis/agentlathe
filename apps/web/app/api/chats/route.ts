import { z } from "zod";
import { parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { createChat } from "@/lib/chats";
import { chatAgentIdsFor } from "@/lib/queries-groups";

const createSchema = z.object({ agentId: z.uuid() });

export async function POST(req: Request) {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return auth.error;

  const parsed = await parseBody(req, createSchema);
  if ("error" in parsed) return parsed.error;

  const visible = await chatAgentIdsFor(auth.user);
  if (!visible.includes(parsed.data.agentId))
    return Response.json({ error: "Agent not found." }, { status: 404 });

  return Response.json(await createChat(auth.user.id, parsed.data.agentId), {
    status: 201,
  });
}
