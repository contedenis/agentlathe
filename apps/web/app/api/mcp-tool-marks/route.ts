import { db, mcpToolMarks } from "@agentlathe/db";
import { MCP_TOOL_DESCRIPTION_MAX_LENGTH } from "@agentlathe/db/constants";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { dbErrorResponse, isUuid, parseBody } from "@/lib/api-helpers";

const serverId = z.string().refine(isUuid, { message: "must be a valid uuid" });
const toolName = z.string().min(1).max(200);

const bodySchema = z.union([
  z.strictObject({
    serverId,
    toolNames: z.array(toolName).min(1).max(200),
    readOnly: z.boolean(),
  }),
  z.strictObject({
    serverId,
    toolName,
    description: z
      .string()
      .trim()
      .max(MCP_TOOL_DESCRIPTION_MAX_LENGTH)
      .nullable()
      .transform((text) => text || null),
  }),
]);

const target = [mcpToolMarks.serverId, mcpToolMarks.toolName];

async function markReadOnly(
  serverId: string,
  toolNames: string[],
  readOnly: boolean,
) {
  await db
    .insert(mcpToolMarks)
    .values(
      [...new Set(toolNames)].sort().map((toolName) => ({
        serverId,
        toolName,
        readOnly,
      })),
    )
    .onConflictDoUpdate({
      target,
      set: { readOnly: sql`excluded.read_only` },
    });
}

async function describeTool(
  serverId: string,
  toolName: string,
  description: string | null,
) {
  if (description !== null) {
    await db
      .insert(mcpToolMarks)
      .values({ serverId, toolName, description })
      .onConflictDoUpdate({ target, set: { description } });
    return;
  }
  const row = and(
    eq(mcpToolMarks.serverId, serverId),
    eq(mcpToolMarks.toolName, toolName),
  );
  // Delete first: a mark saved in between leaves the row for the update.
  await db.delete(mcpToolMarks).where(and(row, isNull(mcpToolMarks.readOnly)));
  await db
    .update(mcpToolMarks)
    .set({ description: null })
    .where(and(row, isNotNull(mcpToolMarks.readOnly)));
}

export async function PUT(req: Request) {
  const parsed = await parseBody(req, bodySchema);
  if ("error" in parsed) return parsed.error;
  const body = parsed.data;

  try {
    if ("toolNames" in body)
      await markReadOnly(body.serverId, body.toolNames, body.readOnly);
    else await describeTool(body.serverId, body.toolName, body.description);
    return new Response(null, { status: 204 });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
