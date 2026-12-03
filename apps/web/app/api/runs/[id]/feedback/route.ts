import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { markFeedbackReviewed } from "@/lib/run-feedback";

const reviewSchema = z.object({ reviewed: z.boolean() });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;
  const { id } = await params;
  const parsed = await parseBody(req, reviewSchema);
  if ("error" in parsed) return parsed.error;
  if (
    !isUuid(id) ||
    !(await markFeedbackReviewed(id, auth.user.id, parsed.data.reviewed))
  )
    return Response.json(
      { error: "This run has no feedback." },
      { status: 404 },
    );
  return Response.json(parsed.data);
}
