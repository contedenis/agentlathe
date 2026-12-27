import { listPublications } from "@/lib/agent-publications";
import { isUuid } from "@/lib/api-helpers";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  return Response.json(await listPublications(id));
}
