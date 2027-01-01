import { CRITERION_DESCRIPTION_MAX_LENGTH } from "@agentlathe/db/constants";
import { z } from "zod";

export const MESSAGE_CHARS = 2000;
export const WRITTEN_CASES_MAX = 10;
const QUESTION_CHARS = 1000;

const atMost = (what: string, max: number) =>
  `${what} takes at most ${max.toLocaleString("en-US")} characters.`;

const description = (label: string) =>
  z
    .string()
    .trim()
    .max(
      CRITERION_DESCRIPTION_MAX_LENGTH,
      atMost(label, CRITERION_DESCRIPTION_MAX_LENGTH),
    )
    .nullable()
    .optional()
    .transform((value) => value || null);

export const judgedFields = {
  question: z
    .string()
    .trim()
    .min(1, "Write the question the judge will answer.")
    .max(QUESTION_CHARS, atMost("The question", QUESTION_CHARS)),
  passDescription: description("“Passes when”"),
  failDescription: description("“Fails when”"),
};

const writtenCaseSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Write the message the agent will get.")
    .max(MESSAGE_CHARS, atMost("The message", MESSAGE_CHARS)),
  ...judgedFields,
});

const oneToMax = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .min(1, "Write at least one case.")
    .max(
      WRITTEN_CASES_MAX,
      `Save at most ${WRITTEN_CASES_MAX} cases at a time.`,
    );

export const writtenCasesSchema = oneToMax(writtenCaseSchema);

export const proposedCasesSchema = oneToMax(
  writtenCaseSchema.extend({
    passDescription: judgedFields.passDescription.refine(
      Boolean,
      "Say what an answer that deserves a yes does.",
    ),
    failDescription: judgedFields.failDescription.refine(
      Boolean,
      "Say what an answer that deserves a no does.",
    ),
  }),
);

export type WrittenCase = z.output<typeof writtenCaseSchema>;
export type WrittenCaseDraft = z.input<typeof writtenCaseSchema>;
