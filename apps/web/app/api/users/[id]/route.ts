import { USER_ROLES } from "@agentlathe/db/constants";
import { z } from "zod";
import { isUuid, parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { monthlyLimitSchema } from "@/lib/limit-schema";
import { setUserLimit, updateUser } from "@/lib/queries-users";

const userSchema = z
  .object({
    role: z.enum(USER_ROLES).optional(),
    disabled: z.boolean().optional(),
    monthlyLimitUsd: monthlyLimitSchema,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Send at least one field.",
  });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!isUuid(id))
    return Response.json({ error: "not found" }, { status: 404 });

  const parsed = await parseBody(req, userSchema);
  if ("error" in parsed) return parsed.error;
  const { monthlyLimitUsd, ...access } = parsed.data;
  if (id === auth.user.id && Object.keys(access).length > 0)
    return Response.json(
      { error: "You cannot change your own role or disable yourself." },
      { status: 400 },
    );

  const updated = await updateUser(id, access);
  if (updated === "not_found")
    return Response.json({ error: "not found" }, { status: 404 });
  if (updated === "last_admin")
    return Response.json(
      { error: "The instance must keep at least one active admin." },
      { status: 409 },
    );
  if (monthlyLimitUsd === undefined) return Response.json(updated);
  await setUserLimit(id, monthlyLimitUsd);
  return Response.json({ ...updated, monthlyLimitUsd });
}
