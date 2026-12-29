import { dbErrorResponse, isUuid } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { markFailureFixed } from "@/lib/failures";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; failureId: string }> },
) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;
  const { id, failureId } = await params;
  if (!isUuid(id) || !isUuid(failureId))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  try {
    return (await markFailureFixed(id, failureId, auth.user.id))
      ? new Response(null, { status: 204 })
      : Response.json({ error: "Failure not found." }, { status: 404 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
