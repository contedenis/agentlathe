import { z } from "zod";
import {
  DRAFT_CONFLICT,
  discardAgentDraft,
  getDraftState,
  saveAgentDraft,
} from "@/lib/agent-drafts";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { getSessionUser } from "@/lib/auth";
import { agentBuildSchema } from "../../schema";

const draftSchema = z.object({
  config: agentBuildSchema,
  base: agentBuildSchema,
  revision: z.number().int().positive().nullable(),
});

const discardSchema = z.object({ revision: z.number().int().positive() });

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const state = await getDraftState(id);
  if (!state)
    return Response.json({ error: "Agent not found." }, { status: 404 });
  return Response.json(state);
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, draftSchema);
  if ("error" in parsed) return parsed.error;
  const { config, base, revision } = parsed.data;
  if (config.subAgentIds.includes(id))
    return Response.json(
      { error: "An agent cannot be its own sub-agent." },
      { status: 400 },
    );

  try {
    const user = await getSessionUser(req.headers);
    const saved = await saveAgentDraft(
      id,
      { config, base, updatedBy: user?.id ?? null },
      revision,
    );
    if (!saved)
      return Response.json({ error: DRAFT_CONFLICT }, { status: 409 });
    return Response.json({ ...saved, savedBy: user?.name ?? null });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, discardSchema);
  if ("error" in parsed) return parsed.error;

  try {
    if (!(await discardAgentDraft(id, parsed.data.revision)))
      return Response.json({ error: DRAFT_CONFLICT }, { status: 409 });
    return new Response(null, { status: 204 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
