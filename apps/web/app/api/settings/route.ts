import {
  getSettings,
  MAX_AGENT_RUN_TTL_DAYS,
  setSettings,
} from "@agentlathe/db";
import { z } from "zod";
import { parseBody } from "@/lib/api-helpers";
import { requireRole } from "@/lib/auth";
import { monthlyLimitSchema } from "@/lib/limit-schema";

const trackingSchema = z
  .object({
    trackDashboardRuns: z.boolean().optional(),
    trackV1Runs: z.boolean().optional(),
    trackMcpRuns: z.boolean().optional(),
    trackScheduleRuns: z.boolean().optional(),
    trackChatRuns: z.boolean().optional(),
    agentRunTtlDays: z
      .number()
      .int()
      .min(0)
      .max(MAX_AGENT_RUN_TTL_DAYS)
      .optional(),
    transcriptTtlDays: z
      .number()
      .int()
      .min(0)
      .max(MAX_AGENT_RUN_TTL_DAYS)
      .optional(),
    judgeModel: z.string().trim().min(1).max(200).optional(),
    builderModel: z.string().trim().min(1).max(200).nullable().optional(),
    admitNewUsers: z.boolean().optional(),
    monthlyLimitUsd: monthlyLimitSchema,
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Send at least one field.",
  });

export async function GET(req: Request) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;
  return Response.json(await getSettings());
}

export async function PATCH(req: Request) {
  const auth = await requireRole(req, "admin");
  if ("error" in auth) return auth.error;
  const parsed = await parseBody(req, trackingSchema);
  if ("error" in parsed) return parsed.error;
  return Response.json(await setSettings(parsed.data));
}
