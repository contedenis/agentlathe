import { agents, db, getSettings } from "@agentlathe/db";
import { eq } from "drizzle-orm";
import { isUuid } from "@/lib/api-helpers";
import { groupAgentFailures } from "@/lib/failures";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const [[agent], { builderModel }] = await Promise.all([
    db.select({ id: agents.id }).from(agents).where(eq(agents.id, id)).limit(1),
    getSettings(),
  ]);
  if (!agent)
    return Response.json({ error: "Agent not found." }, { status: 404 });
  if (!builderModel)
    return Response.json(
      { error: "Choose a builder model in Settings first." },
      { status: 409 },
    );

  try {
    return Response.json(
      await groupAgentFailures(id, builderModel, req.signal),
    );
  } catch (err) {
    console.error("grouping failures failed", err);
    const reason = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: `Could not group the notes: ${reason}` },
      { status: 502 },
    );
  }
}
