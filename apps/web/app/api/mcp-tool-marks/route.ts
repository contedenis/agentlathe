import { db, mcpToolMarks } from "@agentlathe/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";

const markSchema = z.object({
  serverId: z.string().refine(isUuid, { message: "must be a valid uuid" }),
  toolNames: z.array(z.string().min(1).max(200)).min(1).max(200),
  readOnly: z.boolean(),
});

export async function PUT(req: Request) {
  const parsed = await parseBody(req, markSchema);
  if ("error" in parsed) return parsed.error;
  const { serverId, toolNames, readOnly } = parsed.data;

  try {
    await db
      .insert(mcpToolMarks)
      .values(
        [...new Set(toolNames)].map((toolName) => ({
          serverId,
          toolName,
          readOnly,
        })),
      )
      .onConflictDoUpdate({
        target: [mcpToolMarks.serverId, mcpToolMarks.toolName],
        set: { readOnly: sql`excluded.read_only` },
      });
    return new Response(null, { status: 204 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
