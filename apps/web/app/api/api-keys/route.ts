import { API_KEY_KINDS } from "@agentlathe/db/constants";
import { z } from "zod";
import { parseBody } from "@/lib/api-helpers";
import { createApiKey, existingAgentIds, listApiKeys } from "@/lib/api-keys";
import { requireRole } from "@/lib/auth";
import { monthlyLimitSchema } from "@/lib/limit-schema";

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(API_KEY_KINDS),
  agentIds: z.array(z.uuid()).max(500).nullable().optional(),
  monthlyLimitUsd: monthlyLimitSchema,
});

export async function GET(req: Request) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;
  return Response.json(
    await listApiKeys(
      auth.user.role === "admin" ? {} : { ownerUserId: auth.user.id },
    ),
  );
}

export async function POST(req: Request) {
  const auth = await requireRole(req, "editor");
  if ("error" in auth) return auth.error;

  const parsed = await parseBody(req, createSchema);
  if ("error" in parsed) return parsed.error;
  const { name, kind, monthlyLimitUsd = null } = parsed.data;
  const agentIds = parsed.data.agentIds?.length
    ? [...new Set(parsed.data.agentIds)]
    : null;

  if (kind === "service") {
    if (auth.user.role !== "admin")
      return Response.json(
        { error: "Only an admin can create a service key." },
        { status: 403 },
      );
    if (!agentIds)
      return Response.json(
        { error: "A service key needs at least one agent." },
        { status: 400 },
      );
  } else if (monthlyLimitUsd !== null)
    return Response.json(
      { error: "What a personal key spends counts for its owner's limit." },
      { status: 400 },
    );
  if (agentIds) {
    const found = await existingAgentIds(agentIds);
    if (found.length !== agentIds.length)
      return Response.json(
        { error: "Some of the agents do not exist." },
        { status: 400 },
      );
  }

  const created = await createApiKey({
    name,
    kind,
    ownerUserId: kind === "personal" ? auth.user.id : null,
    createdByUserId: auth.user.id,
    agentIds,
    monthlyLimitUsd,
  });
  return Response.json(created, { status: 201 });
}
