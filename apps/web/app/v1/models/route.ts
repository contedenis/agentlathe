import { agents, db } from "@agentlathe/db";
import { eq } from "drizzle-orm";
import { canUseAgent } from "@/lib/api-key-policy";
import { authenticateApiKey, openAIKeyError } from "@/lib/api-keys";

export async function GET(req: Request) {
  const caller = await authenticateApiKey(req.headers);
  if (!caller) return openAIKeyError();

  const rows = await db
    .select({ id: agents.id, slug: agents.slug, createdAt: agents.createdAt })
    .from(agents)
    .where(eq(agents.isActive, true));

  return Response.json({
    object: "list",
    data: rows
      .filter((row) => canUseAgent(caller, row.id))
      .map((row) => ({
        id: row.slug,
        object: "model",
        created: Math.floor((row.createdAt ?? new Date()).getTime() / 1000),
        owned_by: "agentlathe",
      })),
  });
}
