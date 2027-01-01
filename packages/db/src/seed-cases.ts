import { and, eq, sql } from "drizzle-orm";
import { db } from "./client";
import type { TestResultStatus } from "./constants";
import { httpToolName } from "./naming";
import {
  agentCriteria,
  agentDrafts,
  agentFailures,
  agents,
  agentVersions,
  fixDrafts,
  testCases,
  testResults,
  testRuns,
  tools,
} from "./schema";

export const INPUT_PRICE = 0.14 / 1_000_000;
export const OUTPUT_PRICE = 0.28 / 1_000_000;

const CASES_AGENT = "Ticket classifier";
const STATUS_TOOL = "Check service status";

const FAILURE = {
  name: "Does not name the affected service",
  notes: [
    "The answer never says which service it is about.",
    "Support cannot tell the service from this answer.",
    "Name the service in the answer, not only the error.",
  ],
};

type Answer = {
  text: string;
  status: TestResultStatus;
  pPass: number;
  call?: "saved" | "real";
};

type SeedCase = {
  ask: string;
  published: Answer;
  draft: Answer;
} & (
  | {
      kind: "failure" | "good";
      original: string;
      service?: { input: { service: string }; output: Record<string, string> };
      recorded: boolean;
    }
  | {
      kind: "written";
      question: string;
      passDescription: string;
      failDescription: string;
    }
);

const CASES: SeedCase[] = [
  {
    kind: "failure",
    ask: "Classify this report: checkout-api returns a 502 to every customer since 9:40.",
    original:
      "**Bug, medium priority.** The API returns a 502; the report mentions no data loss.",
    service: {
      input: { service: "checkout-api" },
      output: {
        service: "checkout-api",
        status: "major_outage",
        since: "09:40",
      },
    },
    recorded: true,
    published: {
      text: "**Bug, medium priority.** Customers get a 502, and no data loss is reported.",
      status: "fail",
      pPass: 0.04,
      call: "saved",
    },
    draft: {
      text: "**Bug, high priority.** checkout-api has been in a major outage since 09:40.",
      status: "pass",
      pPass: 0.98,
      call: "saved",
    },
  },
  {
    kind: "failure",
    ask: "Classify this report: login-service rejects valid passwords for customers in Europe.",
    original:
      "**Bug, low priority.** It only affects one region, and customers can reset their password.",
    service: {
      input: { service: "login-service" },
      output: {
        service: "login-service",
        status: "partial_outage",
        region: "eu-west",
      },
    },
    recorded: true,
    published: {
      text: "**Bug, medium priority.** Only customers in one region are affected.",
      status: "fail",
      pPass: 0.07,
      call: "saved",
    },
    draft: {
      text: "**Bug, high priority.** login-service is in a partial outage in eu-west.",
      status: "pass",
      pPass: 0.97,
      call: "saved",
    },
  },
  {
    kind: "good",
    ask: "Classify this report: search-api was down for a while last month. Could you add a page with past incidents?",
    original:
      "**Feature request, low priority.** The customer asks for a page with past incidents; nothing is failing now.",
    service: {
      input: { service: "search-api" },
      output: { service: "search-api", status: "operational" },
    },
    recorded: false,
    published: {
      text: "**Feature request, low priority.** They want a history of incidents, and nothing is broken now.",
      status: "pass",
      pPass: 0.95,
    },
    draft: {
      text: "**Feature request, high priority.** The report names an outage of search-api.",
      status: "fail",
      pPass: 0.05,
      call: "real",
    },
  },
  {
    kind: "good",
    ask: "Classify this report: how do I change the email my invoices go to?",
    original:
      "**Question, low priority.** The customer wants to change their billing email.",
    recorded: false,
    published: {
      text: "**Question, low priority.** It asks how to change the billing email.",
      status: "pass",
      pPass: 0.97,
    },
    draft: {
      text: "**Question, low priority.** The customer asks how to change their billing email.",
      status: "pass",
      pPass: 0.98,
    },
  },
  {
    kind: "written",
    ask: "Classify this report: I was charged twice for my plan this month.",
    question:
      "Does it give the category billing, without offering to solve it?",
    passDescription:
      "The category is billing and the answer only classifies the report.",
    failDescription:
      "The category is another one, or the answer offers a refund or a fix.",
    published: {
      text: "**Billing, medium priority.** The customer reports a double charge on their plan.",
      status: "pass",
      pPass: 0.97,
    },
    draft: {
      text: "**Billing, medium priority.** The customer says they were charged twice this month.",
      status: "pass",
      pPass: 0.96,
    },
  },
  {
    kind: "written",
    ask: "Classify this report: it would be great to have a dark theme in the mobile app.",
    question: "Does it give the category feature request with a low priority?",
    passDescription: "The category is feature request and the priority is low.",
    failDescription: "It gets another category, or a higher priority.",
    published: {
      text: "**Feature request, low priority.** They ask for a dark theme in the mobile app.",
      status: "pass",
      pPass: 0.98,
    },
    draft: {
      text: "**Feature request, low priority.** A dark theme is a new option, and nothing is failing.",
      status: "pass",
      pPass: 0.98,
    },
  },
];

export type SeededRun = {
  id: string;
  agentId: string;
  ask: string;
  messageId: string;
  failed: boolean;
};

function answerMessages(
  text: string,
  call?: { input: unknown; output: string },
) {
  const toolName = httpToolName(STATUS_TOOL);
  return [
    ...(call
      ? [
          {
            role: "assistant",
            content: [
              {
                type: "tool-call",
                toolCallId: "call_0",
                toolName,
                input: call.input,
              },
            ],
          },
          {
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: "call_0",
                toolName,
                output: { type: "text", value: call.output },
              },
            ],
          },
        ]
      : []),
    { role: "assistant", content: [{ type: "text", text }] },
  ];
}

export async function seedCases(runs: SeededRun[]): Promise<void> {
  const [row] = await db
    .select({
      id: agents.id,
      model: agents.model,
      systemPrompt: agents.systemPrompt,
      maxSteps: agents.maxSteps,
      draft: agentDrafts.config,
    })
    .from(agents)
    .innerJoin(agentDrafts, eq(agentDrafts.agentId, agents.id))
    .where(eq(agents.name, CASES_AGENT));
  if (!row) return;
  const [[criterion], [statusTool], [existing]] = await Promise.all([
    db
      .select()
      .from(agentCriteria)
      .where(
        and(
          eq(agentCriteria.agentId, row.id),
          eq(agentCriteria.isActive, true),
        ),
      )
      .limit(1),
    db
      .select({ id: tools.id })
      .from(tools)
      .where(eq(tools.name, STATUS_TOOL))
      .limit(1),
    db
      .select({ id: testCases.id })
      .from(testCases)
      .where(eq(testCases.agentId, row.id))
      .limit(1),
  ]);
  if (!criterion || !statusTool || existing) return;

  const failed = runs.filter((run) => run.failed && run.agentId === row.id);
  const noted = failed.slice(-FAILURE.notes.length);
  const toolName = httpToolName(STATUS_TOOL);

  await db.transaction(async (tx) => {
    if (noted.length > 1) {
      const [failure] = await tx
        .insert(agentFailures)
        .values({ agentId: row.id, name: FAILURE.name })
        .returning({ id: agentFailures.id });
      await tx.insert(fixDrafts).values(
        noted.map((run, index) => ({
          runId: run.id,
          messageId: run.messageId,
          anchor: { type: "turn" },
          category: "prompt",
          rationale: FAILURE.notes[index],
          failureId: failure.id,
        })),
      );
    }

    const versions = await tx
      .insert(agentVersions)
      .values(
        [
          { hash: "demo-published", systemPrompt: row.systemPrompt },
          { hash: "demo-draft", systemPrompt: row.draft.systemPrompt },
        ].map(({ hash, systemPrompt }) => ({
          agentId: row.id,
          hash,
          snapshot: { model: row.model, systemPrompt, maxSteps: row.maxSteps },
        })),
      )
      .onConflictDoUpdate({
        target: [agentVersions.agentId, agentVersions.hash],
        set: { snapshot: sql`excluded.snapshot` },
      })
      .returning({ id: agentVersions.id, hash: agentVersions.hash });
    const versionOf = (hash: string) =>
      versions.find((version) => version.hash === hash)?.id as string;

    const seeded = CASES.map((item, index) => {
      const copied = item.kind === "written" ? null : item;
      const call = copied?.service && {
        input: copied.service.input,
        output: JSON.stringify(copied.service.output),
      };
      return {
        item,
        call,
        row: {
          id: crypto.randomUUID(),
          agentId: row.id,
          sourceRunId: copied?.recorded
            ? failed.filter((run) => run.ask === item.ask).at(-1)?.id
            : undefined,
          kind: item.kind,
          ...(item.kind === "failure" && {
            failureId: criterion.id,
            question: criterion.question,
            passDescription: criterion.passDescription,
            failDescription: criterion.failDescription,
          }),
          ...(item.kind === "written" && {
            question: item.question,
            passDescription: item.passDescription,
            failDescription: item.failDescription,
          }),
          message: item.ask,
          input: [{ role: "user", content: item.ask }],
          output:
            copied &&
            answerMessages(copied.original, copied.recorded ? call : undefined),
          memory: [],
          savedCalls:
            call && !copied?.recorded
              ? [
                  {
                    toolName,
                    input: call.input,
                    origin: { toolId: statusTool.id },
                    result: { type: "output", output: call.output },
                  },
                ]
              : [],
          createdAt: new Date(Date.now() - (index + 1) * 60_000),
        },
      };
    });
    await tx.insert(testCases).values(seeded.map((entry) => entry.row));
    await tx.insert(testResults).values(
      seeded.flatMap(({ item, call, row: { id } }) =>
        (["published", "draft"] as const).map((side) => {
          const answer = item[side];
          const ruleTokens = side === "draft" ? 35 : 0;
          const inputTokens = answer.call
            ? 1320 + 2 * ruleTokens
            : 610 + ruleTokens;
          const outputTokens = answer.call ? 96 : 41;
          return {
            testCaseId: id,
            agentVersionId: versionOf(`demo-${side}`),
            status: answer.status,
            pPass: answer.pPass,
            output: answerMessages(answer.text, answer.call && call),
            calls: answer.call
              ? [
                  {
                    toolCallId: "call_0",
                    toolName,
                    source: answer.call,
                    unmarked: false,
                    origin: { toolId: statusTool.id },
                  },
                ]
              : [],
            durationMs: answer.call ? 2400 : 1100,
            inputTokens,
            outputTokens,
            costUsd: inputTokens * INPUT_PRICE + outputTokens * OUTPUT_PRICE,
          };
        }),
      ),
    );
    const now = new Date();
    const result = {
      publishedVersionId: versionOf("demo-published"),
      draftVersionId: versionOf("demo-draft"),
      total: CASES.length,
      done: CASES.length,
      startedAt: now,
      heartbeatAt: now,
      finishedAt: now,
      claimId: null,
    };
    await tx
      .insert(testRuns)
      .values({ agentId: row.id, ...result })
      .onConflictDoUpdate({ target: testRuns.agentId, set: result });
  });
  console.log(
    `seed-runs: ${CASES.length} test cases of ${CASES_AGENT}, with an invented result for its draft${noted.length > 1 ? `, and a failure grouped from ${noted.length} notes` : ""}.`,
  );
}
