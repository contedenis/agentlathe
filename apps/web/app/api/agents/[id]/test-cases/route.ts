import { z } from "zod";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { createTestCases, createWrittenCases } from "@/lib/test-cases";
import { judgedFields, writtenCasesSchema } from "./schema";

const runIds = z
  .array(z.string().refine(isUuid, { message: "must be a valid uuid" }))
  .min(1)
  .max(10);

const createSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("good"), runIds }),
  z.object({
    kind: z.literal("failure"),
    failureId: z.string().refine(isUuid, { message: "must be a valid uuid" }),
    runIds,
    ...judgedFields,
  }),
  z.object({ kind: z.literal("written"), cases: writtenCasesSchema }),
]);

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });

  const parsed = await parseBody(req, createSchema);
  if ("error" in parsed) return parsed.error;

  try {
    if (parsed.data.kind === "written") {
      const written = await createWrittenCases(id, parsed.data.cases);
      return written
        ? Response.json(written, { status: 201 })
        : Response.json({ error: "Agent not found." }, { status: 404 });
    }
    const result = await createTestCases(id, parsed.data);
    if (result.created === 0)
      return Response.json(
        {
          error:
            "None of these runs can be a test case: they already are one for this, or their conversation is gone.",
        },
        { status: 409 },
      );
    return Response.json(result, { status: 201 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
