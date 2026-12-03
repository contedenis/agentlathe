import { z } from "zod";

export const groupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  userIds: z.array(z.uuid()).max(5000).optional(),
});

export const groupUpdateSchema = groupSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Send at least one field.",
  });
