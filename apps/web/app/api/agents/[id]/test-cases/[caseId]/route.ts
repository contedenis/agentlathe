import { REVIEWED_VERDICTS } from "@agentlathe/db/constants";
import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { deleteTestCase } from "@/lib/test-cases";
import { getTestCaseDetail, reviewTestCase } from "@/lib/test-runs";

const reviewSchema = z.object({
  side: z.enum(["published", "draft"]),
  answeredAt: z.iso.datetime(),
  verdict: z.enum(REVIEWED_VERDICTS).nullable(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> },
) {
  const { id, caseId } = await params;
  if (!isUuid(id) || !isUuid(caseId))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  const detail = await getTestCaseDetail(id, caseId);
  return detail
    ? Response.json(detail)
    : Response.json({ error: "Test case not found." }, { status: 404 });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> },
) {
  const { id, caseId } = await params;
  if (!isUuid(id) || !isUuid(caseId))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  const parsed = await parseBody(req, reviewSchema);
  if ("error" in parsed) return parsed.error;
  return (await reviewTestCase(id, caseId, parsed.data))
    ? new Response(null, { status: 204 })
    : Response.json(
        { error: "This answer is no longer the latest one. Reload the page." },
        { status: 409 },
      );
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> },
) {
  const { id, caseId } = await params;
  if (!isUuid(id) || !isUuid(caseId))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  if (!(await deleteTestCase(id, caseId)))
    return Response.json({ error: "Test case not found." }, { status: 404 });
  return new Response(null, { status: 204 });
}
