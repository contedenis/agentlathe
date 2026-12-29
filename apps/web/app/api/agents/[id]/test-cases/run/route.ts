import { z } from "zod";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";
import { type StartOutcome, startTestRun, stopTestRun } from "@/lib/test-runs";

const runSchema = z.object({
  caseIds: z
    .array(z.string().refine(isUuid, { message: "must be a valid uuid" }))
    .min(1)
    .optional(),
});

const REFUSED: Record<Exclude<StartOutcome, "started">, [string, number]> = {
  running: ["These cases are already running.", 409],
  no_agent: ["Agent not found or inactive.", 404],
  no_cases: ["This agent has no test cases.", 409],
};

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  const parsed = await parseBody(req, runSchema, { allowEmpty: true });
  if ("error" in parsed) return parsed.error;
  try {
    const outcome = await startTestRun(id, parsed.data.caseIds);
    if (outcome === "started")
      return Response.json({ started: true }, { status: 202 });
    const [error, status] = REFUSED[outcome];
    return Response.json({ error }, { status });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "Invalid id." }, { status: 400 });
  await stopTestRun(id);
  return new Response(null, { status: 204 });
}
