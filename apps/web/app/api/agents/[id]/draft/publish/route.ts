import { z } from "zod";
import { DRAFT_CONFLICT, publishAgentDraft } from "@/lib/agent-drafts";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { getSessionUser } from "@/lib/auth";

const publishSchema = z.object({ revision: z.number().int().positive() });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, publishSchema);
  if ("error" in parsed) return parsed.error;

  try {
    const user = await getSessionUser(req.headers);
    const published = await publishAgentDraft(
      id,
      parsed.data.revision,
      user?.id ?? null,
    );
    if (!published)
      return Response.json({ error: DRAFT_CONFLICT }, { status: 409 });
    return Response.json(published);
  } catch (err) {
    return dbErrorResponse(err);
  }
}
