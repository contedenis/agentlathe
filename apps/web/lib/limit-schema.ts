import { z } from "zod";

export const MAX_MONTHLY_LIMIT_USD = 1_000_000;

export const monthlyLimitSchema = z
  .number()
  .min(0)
  .max(MAX_MONTHLY_LIMIT_USD)
  .nullable()
  .optional();
