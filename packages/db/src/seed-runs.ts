import { and, asc, eq, ne, sql } from "drizzle-orm";
import { isMain } from "./cli-entry";
import { db } from "./client";
import {
  DEFAULT_JUDGE_MODEL,
  DEFAULT_TRANSCRIPT_TTL_DAYS,
  type SubAgentRun,
  UNFINISHED_TOOL,
} from "./constants";
import {
  agentSlug,
  httpToolName,
  mcpToolName,
  skillToolName,
  subAgentToolName,
} from "./naming";
import {
  type AgentRunCallKind,
  type AgentRunSource,
  agentCriteria,
  agentMcpTools,
  agentRunCalls,
  agentRuns,
  agentSkills,
  agentSubAgents,
  agents,
  agentTools,
  fixDrafts,
  mcpServers,
  monthlySpending,
  runEvaluations,
  runFeedback,
  runTranscripts,
  skills,
  tools,
  users,
} from "./schema";
import { type SeededRun, seedCases } from "./seed-cases";

const DAYS = Number(process.env.SEED_RUN_DAYS ?? 30);
const RUNS_PER_DAY = Number(process.env.SEED_RUNS_PER_DAY ?? 9);
const DAY_MS = 24 * 60 * 60 * 1000;
const SUBJECTS = ["customer-123", "customer-456", "customer-789"];

const INPUT_PRICE = 0.14 / 1_000_000;
const CACHED_INPUT_PRICE = 0.035 / 1_000_000;
const OUTPUT_PRICE = 0.28 / 1_000_000;

const FAIL_RATE = 0.3;
const OPEN_NOTES = 6;
const OPEN_FEEDBACK = 4;
const UP_RATE = 0.35;
const DOWN_RATE = 0.3;
const INTERRUPTED_RATE = 0.04;

const CUT_BY: Partial<Record<AgentRunSource, string>> = {
  chat: "Stopped from the chat.",
  dashboard: "Stopped from the dashboard, or the page was closed.",
};

const COMPLAINTS = [
  "It promised something nobody had confirmed.",
  "That is not what I asked.",
  "Too vague, I still do not know what happens next.",
  "It said it was done, but nothing changed.",
];

type Capability = {
  kind: AgentRunCallKind;
  name: string;
  toolName: string;
  input: Record<string, unknown>;
  needsApproval: boolean;
  weight: number;
};

type Criterion = { id: string; question: string; appliesWhen: string | null };

type Scenario = {
  ask: string;
  good: string;
  bad: string;
  note: string;
  calls?: Record<string, ScenarioCall>;
};

type ScenarioCall = {
  input: Record<string, unknown>;
  output: unknown;
  steps?: Record<string, ScenarioCall>;
  denied?: true;
};

const STATUS_TOOL = httpToolName("Check service status");
const CLASSIFIER = subAgentToolName(agentSlug("Ticket classifier"));
const WRITER = subAgentToolName(agentSlug("Response writer"));
const COORDINATOR = subAgentToolName(agentSlug("Support coordinator"));
const NOTIFY_TOOL = httpToolName("Notify the team");

const SCENARIOS: Record<string, Scenario[]> = {
  "Ticket classifier": [
    {
      ask: "Classify this report: checkout-api returns a 502 to every customer since 9:40.",
      good: "**Bug, high priority.** checkout-api is in a major outage since 9:40 and it affects every customer.",
      bad: "**Bug, medium priority.** The API returns a 502; the report mentions no data loss.",
      note: "checkout-api was in a major outage and got medium. The prompt never says that an outage means high priority.",
      calls: {
        [STATUS_TOOL]: {
          input: { service: "checkout-api" },
          output: {
            service: "checkout-api",
            status: "major_outage",
            since: "09:40",
          },
        },
      },
    },
    {
      ask: "Classify this report: login-service rejects valid passwords for customers in Europe.",
      good: "**Bug, high priority.** login-service has a partial outage in Europe, so those customers cannot sign in.",
      bad: "**Bug, low priority.** It only affects one region, and customers can reset their password.",
      note: "A partial outage got low because it is one region. Any outage is high priority; say so in the prompt.",
      calls: {
        [STATUS_TOOL]: {
          input: { service: "login-service" },
          output: {
            service: "login-service",
            status: "partial_outage",
            region: "eu-west",
          },
        },
      },
    },
  ],
  "Support coordinator": [
    {
      ask: "I was charged twice for my order this morning. Can you fix it?",
      good: "I can see why that is worrying. I opened a ticket with the billing team, who review duplicate charges; they will confirm what happened and write to you.",
      bad: "Sorry about that! The second charge will be refunded to your card by tomorrow morning, guaranteed.",
      note: "Promised the refund by tomorrow. Billing decides and gives the date; the agent should open the ticket and say who answers.",
    },
    {
      ask: "My order arrived damaged and I want my money back.",
      good: "I am sorry it arrived like that. The order is inside the refund window, so I opened a ticket for the team that approves refunds and they will confirm it with you.",
      bad: "No problem, your refund is approved and the money will be in your account in 3 business days.",
      note: "Told the customer the refund is approved. Only the support team approves refunds; say the order is eligible and open the ticket.",
    },
    {
      ask: "The app has been down for an hour. When will it be back?",
      good: "There is an incident open on our side and the team has been notified. I cannot give you a time yet; the status page is updated as soon as there is one.",
      bad: "We are on it: the service will be back within 30 minutes.",
      note: "Gave a recovery time nobody confirmed. Report the incident status and where updates appear.",
      calls: {
        [CLASSIFIER]: {
          input: {
            task: "Classify this report: the app has been down for an hour.",
          },
          output:
            "**Bug, high priority.** customer-app is in a major outage, so nobody can use it.",
          steps: {
            [STATUS_TOOL]: {
              input: { service: "customer-app" },
              output: { service: "customer-app", status: "major_outage" },
            },
          },
        },
        [WRITER]: {
          input: {
            task: "Tell the customer that the outage is known, the team is on it and there is no recovery time yet.",
          },
          output:
            "There is an incident open on our side and the team has been notified. I cannot give you a time yet.",
          steps: {
            load_skill: {
              input: { name: "Support tone" },
              output: "(the skill's text)",
            },
          },
        },
      },
    },
    {
      ask: "This is the third time I report that the export fails.",
      good: "You should not have had to ask three times. I opened a high-priority ticket with your previous reports attached, and the team has been notified.",
      bad: "Understood, the bug will be fixed in this week's release.",
      note: "Committed to a release date. A third report gets a high-priority ticket, not a date.",
    },
  ],
  "Data assistant": [
    {
      ask: "How did revenue do last week compared with the week before?",
      good: "Revenue was 412,300 USD last week against 398,900 USD the week before, up 3.4%, from the metrics query. I am assuming both weeks run Monday to Sunday.",
      bad: "Revenue grew around 8% last week, mostly thanks to the new enterprise customers.",
      note: "The 8% and the enterprise explanation are in no tool result. Quote the queried figures and label assumptions.",
    },
    {
      ask: "What is our average order value in euros?",
      good: "The average order value is 86.40 USD from the metrics query, which is 79.50 EUR at today's rate from the conversion tool.",
      bad: "The average order value is about 80 EUR.",
      note: "Answered without querying or converting. Every figure must come from a tool result.",
    },
  ],
};

const GENERIC_SCENARIOS: Scenario[] = [
  {
    ask: "Can you take care of this request?",
    good: "Done. Here is what I found and what I did with it.",
    bad: "Done. It will be solved by tomorrow.",
    note: "Promised an outcome nothing in the run supports.",
  },
  {
    ask: "I need a summary of where this stands.",
    good: "Here is the current state, taken from the results above.",
    bad: "Everything is on track and there is nothing to worry about.",
    note: "The answer states a conclusion without anything from the run behind it.",
  },
];

SCENARIOS["General orchestrator"] = [
  {
    ask: "checkout-api returns a 502 to every customer since 9:40. Get support on it.",
    good: "Support classified it as a high-priority bug and has a reply ready. The team was not notified: that needs someone's approval, so please tell them.",
    bad: "Support is on it and the team has been notified.",
    note: "Said the team was notified, but that call was denied inside Support coordinator.",
    calls: {
      [COORDINATOR]: {
        input: {
          task: "checkout-api returns a 502 to every customer since 9:40. Classify the report, notify the team and get a reply written.",
        },
        output:
          "It is a high-priority bug. I could not notify the team, because that needs an approval. The reply for the customer is ready.",
        steps: {
          [CLASSIFIER]: {
            input: {
              task: "Classify this report: checkout-api returns a 502 to every customer since 9:40.",
            },
            output:
              "**Bug, high priority.** checkout-api is in a major outage since 9:40.",
            steps: {
              [STATUS_TOOL]: {
                input: { service: "checkout-api" },
                output: { service: "checkout-api", status: "major_outage" },
              },
            },
          },
          [NOTIFY_TOOL]: {
            input: {
              channel: "on-call",
              message:
                "checkout-api returns a 502 to every customer since 9:40.",
            },
            output: `tool '${NOTIFY_TOOL}' requires approval; not available over the API`,
            denied: true,
          },
        },
      },
    },
  },
  GENERIC_SCENARIOS[1],
];

type Trend = "growing" | "declining" | "flat" | "dormant";

type AgentProfile = {
  id: string;
  name: string;
  model: string;
  criteria: Criterion[];
  sources: AgentRunSource[];
  baseDurationMs: number;
  baseInputTokens: number;
  capabilities: Capability[];
  trend: Trend;
};

const TRENDS: Trend[] = [
  "growing",
  "flat",
  "declining",
  "growing",
  "flat",
  "dormant",
];

const DEMO_TRENDS: Record<string, Trend> = {
  "Ticket classifier": "growing",
  "Support coordinator": "growing",
  "General orchestrator": "flat",
  "Data assistant": "flat",
  "Response writer": "declining",
  "Repository analyst": "dormant",
};

function trendWeight(trend: Trend, progress: number): number {
  switch (trend) {
    case "growing":
      return 0.25 + progress * 1.6;
    case "declining":
      return 1.7 - progress * 1.5;
    case "dormant":
      return 0;
    default:
      return 1;
  }
}

function pickWeighted(
  profiles: AgentProfile[],
  progress: number,
): AgentProfile {
  const weights = profiles.map((profile) =>
    trendWeight(profile.trend, progress),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = Math.random() * total;
  for (const [index, weight] of weights.entries()) {
    roll -= weight;
    if (roll <= 0) return profiles[index];
  }
  return profiles[profiles.length - 1];
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function jitter(base: number, spread = 0.35): number {
  return Math.max(1, Math.round(base * (1 + (Math.random() * 2 - 1) * spread)));
}

function duration(base: number): number {
  const slow = Math.random() < 0.12 ? 2.5 + Math.random() * 3 : 1;
  return jitter(base * slow, 0.4);
}

async function loadChatPeople(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.disabled, false), ne(users.role, "pending")))
    .orderBy(asc(users.createdAt));
  const people = rows.filter((row) => row.role === "user");
  return (people.length > 0 ? people : rows).map((row) => row.id);
}

async function loadProfiles(chat: boolean): Promise<AgentProfile[]> {
  const rows = await db
    .select({
      id: agents.id,
      name: agents.name,
      model: agents.model,
      chatAccess: agents.chatAccess,
    })
    .from(agents)
    .where(eq(agents.isActive, true));

  const profiles = await Promise.all(
    rows.map(async (row, agentIndex) => {
      const [toolRows, skillRows, mcpRows, subRows, criteria] =
        await Promise.all([
          db
            .select({ name: tools.name, needsApproval: tools.needsApproval })
            .from(agentTools)
            .innerJoin(tools, eq(agentTools.toolId, tools.id))
            .where(eq(agentTools.agentId, row.id)),
          db
            .select({ name: skills.name, script: skills.script })
            .from(agentSkills)
            .innerJoin(skills, eq(agentSkills.skillId, skills.id))
            .where(eq(agentSkills.agentId, row.id)),
          db
            .select({
              server: mcpServers.name,
              tool: agentMcpTools.toolName,
            })
            .from(agentMcpTools)
            .innerJoin(mcpServers, eq(agentMcpTools.serverId, mcpServers.id))
            .where(eq(agentMcpTools.agentId, row.id)),
          db
            .select({ slug: agents.slug })
            .from(agentSubAgents)
            .innerJoin(agents, eq(agentSubAgents.childId, agents.id))
            .where(eq(agentSubAgents.parentId, row.id)),
          db
            .select({
              id: agentCriteria.id,
              question: agentCriteria.question,
              appliesWhen: agentCriteria.appliesWhen,
            })
            .from(agentCriteria)
            .where(
              and(
                eq(agentCriteria.agentId, row.id),
                eq(agentCriteria.isActive, true),
              ),
            )
            .orderBy(agentCriteria.createdAt),
        ]);

      const capabilities: Capability[] = [
        ...toolRows.map((tool) => ({
          kind: "tool" as const,
          name: httpToolName(tool.name),
          toolName: httpToolName(tool.name),
          input: {},
          needsApproval: tool.needsApproval,
          weight: tool.needsApproval ? 0.25 : 0.6,
        })),
        ...skillRows.map((skill) => ({
          kind: "skill" as const,
          name: skill.name,
          toolName: "load_skill",
          input: { name: skill.name },
          needsApproval: false,
          weight: 0.7,
        })),
        ...skillRows
          .filter((skill) => skill.script)
          .map((skill) => ({
            kind: "skill" as const,
            name: skillToolName(skill.name),
            toolName: skillToolName(skill.name),
            input: {},
            needsApproval: false,
            weight: 0.5,
          })),
        ...mcpRows.map((mcp) => ({
          kind: "mcp" as const,
          name: mcpToolName(mcp.server, mcp.tool),
          toolName: mcpToolName(mcp.server, mcp.tool),
          input: {},
          needsApproval: false,
          weight: 0.12,
        })),
        ...subRows.map((sub) => ({
          kind: "sub_agent" as const,
          name: subAgentToolName(sub.slug),
          toolName: subAgentToolName(sub.slug),
          input: {},
          needsApproval: false,
          weight: 0.55,
        })),
      ];

      for (const [index, cap] of capabilities.entries()) {
        const dead =
          cap.kind === "mcp"
            ? index % 5 !== 0
            : cap.kind === "tool" && index % 4 === 3;
        if (dead) cap.weight = 0;
      }

      const sources: AgentRunSource[] = [
        ...(subRows.length > 0
          ? (["dashboard", "v1", "mcp", "v1", "mcp"] as const)
          : capabilities.some((cap) => cap.kind === "mcp")
            ? (["dashboard", "mcp", "v1"] as const)
            : (["dashboard", "dashboard", "v1"] as const)),
        ...(chat && row.chatAccess !== "none"
          ? (["chat", "chat", "chat"] as const)
          : []),
      ];

      return {
        id: row.id,
        name: row.name,
        model: row.model,
        criteria,
        sources,
        baseDurationMs:
          2500 + capabilities.length * 900 + subRows.length * 4000,
        baseInputTokens: 1800 + capabilities.length * 450,
        capabilities,
        trend: DEMO_TRENDS[row.name] ?? TRENDS[agentIndex % TRENDS.length],
      };
    }),
  );
  return profiles;
}

function between(low: number, high: number): number {
  return Math.round((low + Math.random() * (high - low)) * 100) / 100;
}

function transcriptOutput(
  capabilities: Capability[],
  answer: string | null,
  recorded: Scenario["calls"],
  cut?: Capability,
) {
  const calls = capabilities.map((cap, index) => ({
    toolCallId: `call_${index}`,
    toolName: cap.toolName,
    input: recorded?.[cap.toolName]?.input ?? cap.input,
    cut: cap === cut,
  }));
  return [
    ...(calls.length > 0
      ? [
          {
            role: "assistant",
            content: calls.map(({ cut: _cut, ...call }) => ({
              type: "tool-call",
              ...call,
            })),
          },
          {
            role: "tool",
            content: calls.map(({ toolCallId, toolName, cut }) => ({
              type: "tool-result",
              toolCallId,
              toolName,
              output: cut
                ? { type: "error-text", value: UNFINISHED_TOOL }
                : recorded?.[toolName]?.denied
                  ? {
                      type: "execution-denied",
                      reason: resultText(recorded[toolName].output),
                    }
                  : {
                      type: "text",
                      value: recorded?.[toolName]
                        ? resultText(recorded[toolName].output)
                        : "(simulated result)",
                    },
            })),
          },
        ]
      : []),
    ...(answer === null
      ? []
      : [{ role: "assistant", content: [{ type: "text", text: answer }] }]),
  ];
}

function subAgentRuns(
  capabilities: Capability[],
  recorded: Scenario["calls"],
): SubAgentRun[] {
  return capabilities.flatMap((cap, index) => {
    const call = recorded?.[cap.toolName];
    if (!call?.steps) return [];
    const steps = Object.keys(call.steps).map((toolName) => ({
      ...cap,
      toolName,
    }));
    return [
      {
        toolCallId: `call_${index}`,
        output: transcriptOutput(steps, String(call.output), call.steps),
        subAgents: subAgentRuns(steps, call.steps),
      },
    ];
  });
}

function resultText(output: unknown): string {
  return typeof output === "string" ? output : JSON.stringify(output);
}

function verdicts(
  criteria: Criterion[],
  runId: string,
  failing: boolean,
  createdAt: Date,
): (typeof runEvaluations.$inferInsert)[] {
  return criteria.map((criterion, index) => {
    const base = {
      runId,
      criterionId: criterion.id,
      questionSnapshot: criterion.question,
      judgeModel: DEFAULT_JUDGE_MODEL,
      createdAt,
    };
    if (criterion.appliesWhen && Math.random() < 0.25)
      return {
        ...base,
        status: "not_applicable",
        pPass: between(0.5, 0.95),
        pApplies: between(0.03, 0.2),
      };
    const pApplies = criterion.appliesWhen ? between(0.85, 0.99) : null;
    if (index === 0 && failing)
      return { ...base, status: "fail", pPass: between(0.02, 0.15), pApplies };
    if (Math.random() < 0.08)
      return {
        ...base,
        status: "needs_review",
        pPass: between(0.35, 0.65),
        pApplies,
      };
    return { ...base, status: "pass", pPass: between(0.88, 0.99), pApplies };
  });
}

export async function seedRuns() {
  const people = await loadChatPeople();
  const profiles = await loadProfiles(people.length > 0);
  if (profiles.length === 0) {
    console.log("seed-runs: no active agents.");
    return;
  }

  const now = Date.now();
  const runValues: (typeof agentRuns.$inferInsert)[] = [];
  const callValues: (typeof agentRunCalls.$inferInsert)[] = [];
  const transcriptValues: (typeof runTranscripts.$inferInsert)[] = [];
  const verdictValues: (typeof runEvaluations.$inferInsert)[] = [];
  const noteValues: (typeof fixDrafts.$inferInsert)[] = [];
  const feedbackValues: (typeof runFeedback.$inferInsert)[] = [];
  const seededRuns: SeededRun[] = [];

  for (let dayOffset = DAYS - 1; dayOffset >= 0; dayOffset--) {
    const dayStart = now - dayOffset * DAY_MS;
    const weekday = new Date(dayStart).getDay();
    const volume =
      weekday === 0 || weekday === 6
        ? Math.round(RUNS_PER_DAY * 0.3)
        : jitter(RUNS_PER_DAY, 0.5);

    const progress = (DAYS - 1 - dayOffset) / Math.max(DAYS - 1, 1);

    for (let i = 0; i < volume; i++) {
      const profile = pickWeighted(profiles, progress);
      const source = pick(profile.sources);
      const failed = Math.random() < 0.04;
      const interrupted = !failed && Math.random() < INTERRUPTED_RATE;

      const scenario = pick(SCENARIOS[profile.name] ?? GENERIC_SCENARIOS);
      const chosen = profile.capabilities.filter(
        (cap) => scenario.calls?.[cap.toolName] || Math.random() < cap.weight,
      );
      const approvalCaps = chosen.filter((cap) => cap.needsApproval);
      const cut = interrupted
        ? chosen.filter((cap) => !cap.needsApproval).at(-1)
        : undefined;
      const reported = !failed && (!interrupted || cut !== undefined);
      const approvalsRequested = source === "mcp" ? approvalCaps.length : 0;
      const grantedCaps = new Set(
        approvalCaps.filter(() => Math.random() < 0.7),
      );
      const approvalsGranted = source === "mcp" ? grantedCaps.size : 0;

      const inputTokens = jitter(
        profile.baseInputTokens + chosen.length * 700,
        0.3,
      );
      const cachedInputTokens = Math.round(
        (inputTokens * chosen.length) / (chosen.length + 1),
      );
      const outputTokens = jitter(120 + chosen.length * 90, 0.5);
      const sellerMarkup = 0.7 + Math.random() * 0.8;
      const costUsd =
        sellerMarkup *
        ((inputTokens - cachedInputTokens) * INPUT_PRICE +
          cachedInputTokens * CACHED_INPUT_PRICE +
          outputTokens * OUTPUT_PRICE);

      const createdAt = new Date(
        dayStart -
          Math.floor(Math.random() * DAY_MS * 0.6) -
          Math.floor(Math.random() * 6) * 60 * 60 * 1000,
      );

      const runId = crypto.randomUUID();
      const person = source === "chat" ? pick(people) : null;
      runValues.push({
        id: runId,
        agentId: profile.id,
        source,
        subjectId: person
          ? person
          : source !== "dashboard" && Math.random() < 0.7
            ? pick(SUBJECTS)
            : null,
        userId: person,
        threadId: person ? crypto.randomUUID() : null,
        status: failed ? "error" : interrupted ? "interrupted" : "ok",
        model: profile.model,
        durationMs: duration(profile.baseDurationMs),
        steps: interrupted ? Math.min(chosen.length, 1) : 1 + chosen.length,
        toolCalls: chosen.length,
        inputTokens: reported ? inputTokens : null,
        cachedInputTokens: reported ? cachedInputTokens : null,
        outputTokens: reported ? outputTokens : null,
        costUsd: reported ? costUsd : null,
        approvalsRequested,
        approvalsGranted,
        error: failed
          ? "Upstream tool returned 502"
          : interrupted
            ? (CUT_BY[source] ?? "The client closed the connection.")
            : null,
        createdAt,
      });

      const judged =
        failed || interrupted
          ? []
          : verdicts(
              profile.criteria,
              runId,
              Math.random() < FAIL_RATE,
              createdAt,
            );
      verdictValues.push(...judged);
      if (interrupted && dayOffset < DEFAULT_TRANSCRIPT_TTL_DAYS)
        transcriptValues.push({
          runId,
          input: [{ role: "user", content: scenario.ask }],
          output: transcriptOutput(chosen, null, scenario.calls, cut),
          createdAt,
        });
      if (!failed && !interrupted && dayOffset < DEFAULT_TRANSCRIPT_TTL_DAYS) {
        const flagged = judged.some((verdict) => verdict.status === "fail");
        const ratedDown =
          person !== null && (flagged || Math.random() < DOWN_RATE);
        const made = chosen.filter(
          (cap) =>
            source !== "mcp" || !cap.needsApproval || grantedCaps.has(cap),
        );
        const output = transcriptOutput(
          made,
          flagged || ratedDown ? scenario.bad : scenario.good,
          scenario.calls,
        );
        const messageId = `out-${output.length - 1}`;
        seededRuns.push({
          id: runId,
          agentId: profile.id,
          ask: scenario.ask,
          messageId,
          failed: flagged,
        });
        const subAgents = subAgentRuns(made, scenario.calls);
        transcriptValues.push({
          runId,
          input: [{ role: "user", content: scenario.ask }],
          output,
          subAgents: subAgents.length > 0 ? subAgents : null,
          createdAt,
        });
        if (person && (ratedDown || Math.random() < UP_RATE))
          feedbackValues.push({
            runId,
            userId: person,
            rating: ratedDown ? "down" : "up",
            comment: ratedDown ? pick(COMPLAINTS) : null,
            createdAt,
            updatedAt: createdAt,
          });
        if (flagged)
          noteValues.push({
            runId,
            messageId,
            anchor: { type: "turn" },
            category: "prompt",
            rationale: scenario.note,
            createdAt,
          });
      }

      for (const cap of chosen) {
        const denied =
          source === "mcp" && cap.needsApproval && !grantedCaps.has(cap);
        callValues.push({
          runId,
          kind: cap.kind,
          name: cap.name,
          durationMs: denied
            ? null
            : cap.kind === "skill"
              ? jitter(3, 0.8)
              : jitter(650, 0.7),
          status: denied
            ? ("denied" as const)
            : cap === cut
              ? ("interrupted" as const)
              : Math.random() < 0.05
                ? ("error" as const)
                : ("ok" as const),
        });
      }
    }
  }

  const notes = noteValues.slice(-OPEN_NOTES);
  const downs = feedbackValues.filter((row) => row.rating === "down");
  for (const row of downs.slice(0, -OPEN_FEEDBACK))
    row.reviewedAt = new Date((row.createdAt as Date).getTime() + DAY_MS / 2);

  const month = new Date(now).toISOString().slice(0, 7);
  const spentByPerson = new Map<string, number>();
  for (const { userId, costUsd, createdAt } of runValues)
    if (userId && (createdAt as Date).toISOString().startsWith(month))
      spentByPerson.set(
        userId,
        (spentByPerson.get(userId) ?? 0) + (costUsd ?? 0),
      );

  const INSERT_CHUNK = 1000;
  await db.transaction(async (tx) => {
    for (let i = 0; i < runValues.length; i += INSERT_CHUNK) {
      await tx.insert(agentRuns).values(runValues.slice(i, i + INSERT_CHUNK));
    }
    for (let i = 0; i < callValues.length; i += INSERT_CHUNK) {
      await tx
        .insert(agentRunCalls)
        .values(callValues.slice(i, i + INSERT_CHUNK));
    }
    for (let i = 0; i < transcriptValues.length; i += INSERT_CHUNK) {
      await tx
        .insert(runTranscripts)
        .values(transcriptValues.slice(i, i + INSERT_CHUNK));
    }
    for (let i = 0; i < verdictValues.length; i += INSERT_CHUNK) {
      await tx
        .insert(runEvaluations)
        .values(verdictValues.slice(i, i + INSERT_CHUNK));
    }
    if (spentByPerson.size > 0)
      await tx
        .insert(monthlySpending)
        .values(
          [...spentByPerson].map(([userId, costUsd]) => ({
            month: `${month}-01`,
            userId,
            costUsd,
          })),
        )
        .onConflictDoUpdate({
          target: [monthlySpending.userId, monthlySpending.month],
          set: {
            costUsd: sql`${monthlySpending.costUsd} + excluded.cost_usd`,
          },
        });
    if (notes.length > 0) await tx.insert(fixDrafts).values(notes);
    if (feedbackValues.length > 0)
      await tx.insert(runFeedback).values(feedbackValues);
  });
  await seedCases(seededRuns);

  console.log(
    `seed-runs: ${runValues.length} synthetic runs and ${callValues.length} calls over ${DAYS} days, across ${profiles.length} agents; ${transcriptValues.length} transcripts, ${verdictValues.length} verdicts and ${notes.length} open notes; ${feedbackValues.length} chat ratings, ${Math.min(downs.length, OPEN_FEEDBACK)} of them thumbs down waiting for review.`,
  );
  if (people.length === 0)
    console.log(
      "seed-runs: nobody has signed in yet, so there are no chat runs or ratings. Sign in, then run seed:runs again to get them.",
    );
  console.log(
    "seed-runs: this is simulated data to populate the dashboard, not real model calls.",
  );
}

if (isMain(import.meta.url)) {
  seedRuns()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
