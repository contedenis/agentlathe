import { getSettings } from "@agentlathe/db";
import { z } from "zod";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { suggestFailureCases, suggestGoodCases } from "@/lib/test-cases";

const suggestSchema = z.object({
  failureId: z
    .string()
    .refine(isUuid, { message: "must be a valid uuid" })
    .optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, suggestSchema, { allowEmpty: true });
  if ("error" in parsed) return parsed.error;
  const { failureId } = parsed.data;

  try {
    if (!failureId) return Response.json(await suggestGoodCases(id));
    const { builderModel } = await getSettings();
    return Response.json(
      await suggestFailureCases(id, failureId, builderModel, req.signal),
    );
  } catch (err) {
    return dbErrorResponse(err);
  }
}
