import {
  RUN_FEEDBACK_COMMENT_MAX_LENGTH,
  RUN_FEEDBACK_RATINGS,
} from "@agentlathe/db/constants";
import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { getChat } from "@/lib/chats";
import { clearChatFeedback, setChatFeedback } from "@/lib/run-feedback";

const feedbackSchema = z.object({
  rating: z.enum(RUN_FEEDBACK_RATINGS),
  comment: z
    .string()
    .trim()
    .max(RUN_FEEDBACK_COMMENT_MAX_LENGTH)
    .optional()
    .transform((value) => value || null),
});

type Params = { params: Promise<{ id: string; messageId: string }> };

const notFound = () =>
  Response.json(
    { error: "There is no answer to rate with that id in this chat." },
    { status: 404 },
  );

async function chatOf(
  req: Request,
  params: Params["params"],
): Promise<
  | { error: Response }
  | {
      chat: { id: string };
      messageId: string;
      user: { id: string };
    }
> {
  const auth = await requireRole(req, "user");
  if ("error" in auth) return { error: auth.error };
  const { id, messageId } = await params;
  const chat = isUuid(id) ? await getChat(auth.user.id, id) : undefined;
  if (!chat || messageId.length > 200) return { error: notFound() };
  return { chat, messageId, user: auth.user };
}

export async function PUT(req: Request, { params }: Params) {
  const found = await chatOf(req, params);
  if ("error" in found) return found.error;
  const parsed = await parseBody(req, feedbackSchema);
  if ("error" in parsed) return parsed.error;
  const saved = await setChatFeedback(
    found.chat.id,
    found.messageId,
    found.user.id,
    parsed.data,
  );
  return saved ? Response.json(parsed.data) : notFound();
}

export async function DELETE(req: Request, { params }: Params) {
  const found = await chatOf(req, params);
  if ("error" in found) return found.error;
  return (await clearChatFeedback(found.chat.id, found.messageId))
    ? new Response(null, { status: 204 })
    : notFound();
}
