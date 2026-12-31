import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { makePdf } from "../pdf-fixture";

vi.mock("next/server", () => ({ after: vi.fn() }));

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/drizzle", import.meta.url),
);

type ProviderHandler = (
  body: string,
  res: import("node:http").ServerResponse,
) => void;

let container: StartedPostgreSqlContainer;
let provider: Server;
let dbModule: typeof import("@agentlathe/db");
let route: typeof import("../../app/v1/chat/completions/route");
let agent: { id: string; name: string };
let otherAgent: { id: string; name: string };
let handleCompletion: ProviderHandler;
let apiKeysModule: typeof import("../../lib/api-keys");
let serviceToken: string;
let personalToken: string;
let personalKeyId: string;
let owner: { id: string };

const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

const base = {
  id: "gen-test",
  object: "chat.completion.chunk",
  created: 1,
  model: "test/model",
};

function sseResponse(
  res: import("node:http").ServerResponse,
  frames: string[],
) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const frame of frames) res.write(frame);
  res.end();
}

function streamingCompletion(deltas: string[]): ProviderHandler {
  return (_body, res) =>
    sseResponse(res, [
      chunk({
        ...base,
        choices: [
          { index: 0, delta: { role: "assistant" }, finish_reason: null },
        ],
      }),
      ...deltas.map((text) =>
        chunk({
          ...base,
          choices: [
            { index: 0, delta: { content: text }, finish_reason: null },
          ],
        }),
      ),
      chunk({
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 },
      }),
      "data: [DONE]\n\n",
    ]);
}

function completionRequest(
  body: unknown,
  headers: Record<string, string> = {},
  token: string | null = serviceToken,
) {
  return new Request("http://localhost/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function parseSseFrames(text: string): unknown[] {
  return text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => frame.slice("data: ".length))
    .map((data) => (data === "[DONE]" ? "[DONE]" : JSON.parse(data)));
}

function contentDeltas(frames: unknown[]): string[] {
  return frames
    .filter(
      (frame): frame is { choices: Array<{ delta: { content?: string } }> } =>
        typeof frame === "object" && frame !== null && "choices" in frame,
    )
    .map((frame) => frame.choices[0]?.delta?.content)
    .filter((content): content is string => typeof content === "string");
}

async function latestRun() {
  const { desc } = await import("drizzle-orm");
  const [run] = await dbModule.db
    .select()
    .from(dbModule.agentRuns)
    .orderBy(desc(dbModule.agentRuns.createdAt))
    .limit(1);
  return run;
}

describe("POST /v1/chat/completions against a scripted provider (requires Docker)", () => {
  beforeAll(async () => {
    provider = createServer((req, res) => {
      if (req.method === "GET" && req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              {
                id: "test/files",
                architecture: { input_modalities: ["text", "image", "file"] },
              },
              {
                id: "test/text-only",
                architecture: { input_modalities: ["text"] },
              },
            ],
          }),
        );
        return;
      }
      let body = "";
      req.on("data", (part) => {
        body += part;
      });
      req.on("end", () => handleCompletion(body, res));
    });
    await new Promise<void>((resolve) => provider.listen(0, resolve));
    const port = (provider.address() as AddressInfo).port;
    process.env.PROVIDER_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.PROVIDER_API_KEY = "test-key";

    container = await new PostgreSqlContainer(
      "pgvector/pgvector:0.8.6-pg16-trixie",
    ).start();
    process.env.DATABASE_URL = container.getConnectionUri();

    dbModule = await import("@agentlathe/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(dbModule.getPool()), { migrationsFolder });

    route = await import("../../app/v1/chat/completions/route");

    await dbModule.setSettings({ trackV1Runs: true });
    const [seeded] = await dbModule.db
      .insert(dbModule.agents)
      .values({
        name: "v1-stream-agent",
        slug: dbModule.agentSlug("v1-stream-agent"),
        model: "test/model",
        recordTraffic: true,
      })
      .returning();
    agent = seeded;
    [otherAgent] = await dbModule.db
      .insert(dbModule.agents)
      .values({
        name: "v1-other-agent",
        slug: dbModule.agentSlug("v1-other-agent"),
        model: "test/model",
      })
      .returning();

    apiKeysModule = await import("../../lib/api-keys");
    [owner] = await dbModule.db
      .insert(dbModule.users)
      .values({ name: "Ana", email: "ana@example.com", role: "editor" })
      .returning();
    ({ token: serviceToken } = await apiKeysModule.createApiKey({
      name: "widget",
      kind: "service",
      ownerUserId: null,
      createdByUserId: null,
      agentIds: [agent.id],
    }));
    ({ token: personalToken, id: personalKeyId } =
      await apiKeysModule.createApiKey({
        name: "laptop",
        kind: "personal",
        ownerUserId: owner.id,
        createdByUserId: owner.id,
        agentIds: null,
      }));
  }, 60000);

  afterAll(async () => {
    await dbModule.closePool();
    await container.stop();
    await new Promise<void>((resolve, reject) =>
      provider.close((err) => (err ? reject(err) : resolve())),
    );
  });

  beforeEach(async () => {
    await dbModule.db.delete(dbModule.agentRuns);
  });

  it("streams SSE frames in order, ends with [DONE], and records the run with its transcript", async () => {
    handleCompletion = streamingCompletion(["Hello", " world"]);

    const res = await route.POST(
      completionRequest(
        {
          model: agent.name,
          messages: [{ role: "user", content: "hi" }],
          stream: true,
        },
        { "x-thread-id": "thread-42", "x-subject-id": " user-42 " },
      ),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const frames = parseSseFrames(await res.text());
    const first = frames[0] as {
      choices: Array<{ delta: { role?: string } }>;
    };
    expect(first.choices[0].delta.role).toBe("assistant");
    expect(contentDeltas(frames)).toEqual(["Hello", " world"]);
    const finish = frames.find(
      (frame) =>
        typeof frame === "object" &&
        frame !== null &&
        (frame as { choices?: Array<{ finish_reason?: string | null }> })
          .choices?.[0]?.finish_reason === "stop",
    );
    expect(finish).toBeDefined();
    expect(frames.at(-1)).toBe("[DONE]");

    await vi.waitFor(async () => {
      const run = await latestRun();
      expect(run).toBeDefined();
      expect(run.agentId).toBe(agent.id);
      expect(run.source).toBe("v1");
      expect(run.status).toBe("ok");
      expect(run.threadId).toBe("thread-42");
      expect(run.subjectId).toBe("user-42");
      expect(run.model).toBe("test/model");
      expect(run.inputTokens).toBe(12);
      expect(run.outputTokens).toBe(7);

      const [transcript] = await dbModule.db
        .select()
        .from(dbModule.runTranscripts)
        .where(
          (await import("drizzle-orm")).eq(
            dbModule.runTranscripts.runId,
            run.id,
          ),
        );
      expect(transcript).toBeDefined();
      expect(transcript.input).toEqual([{ role: "user", content: "hi" }]);
    });
  });

  it("rejects a subject longer than 200 characters before running anything", async () => {
    const before = await latestRun();

    const res = await route.POST(
      completionRequest(
        { model: agent.name, messages: [{ role: "user", content: "hi" }] },
        { "x-subject-id": "u".repeat(201) },
      ),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: {
        message: "x-subject-id must be at most 200 characters.",
        type: "invalid_request_error",
      },
    });
    expect((await latestRun())?.id).toBe(before?.id);
  });

  it("emits usage when stream_options.include_usage is set", async () => {
    const before = await latestRun();
    handleCompletion = streamingCompletion(["ok"]);

    const res = await route.POST(
      completionRequest({
        model: agent.name,
        messages: [{ role: "user", content: "hi" }],
        stream: true,
        stream_options: { include_usage: true },
      }),
    );

    const frames = parseSseFrames(await res.text());
    const usageFrame = frames.find(
      (frame) =>
        typeof frame === "object" && frame !== null && "usage" in frame,
    ) as { usage: { prompt_tokens: number; completion_tokens: number } };
    expect(usageFrame).toBeDefined();
    expect(usageFrame.usage.prompt_tokens).toBe(12);
    expect(usageFrame.usage.completion_tokens).toBe(7);
    await vi.waitFor(async () => {
      expect((await latestRun())?.id).not.toBe(before?.id);
    });
  });

  it("records a provider failure mid-stream as an errored run, not a healthy one", async () => {
    handleCompletion = (_body, res) => {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ error: { message: "boom", type: "invalid_request" } }),
      );
    };

    const res = await route.POST(
      completionRequest({
        model: agent.name,
        messages: [{ role: "user", content: "hi" }],
        stream: true,
      }),
    );

    expect(res.status).toBe(200);
    const frames = parseSseFrames(await res.text());
    const errorFrame = frames.find(
      (frame) =>
        typeof frame === "object" && frame !== null && "error" in frame,
    );
    expect(errorFrame).toBeDefined();
    expect(frames.at(-1)).not.toBe("[DONE]");

    await vi.waitFor(async () => {
      const run = await latestRun();
      expect(run).toBeDefined();
      expect(run.status).toBe("error");
      expect(run.error).toBeTruthy();
    });
  });

  describe("a run cut before it ended", () => {
    const hangs: ProviderHandler = (_body, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        chunk({
          ...base,
          choices: [
            { index: 0, delta: { content: "half" }, finish_reason: null },
          ],
        }),
      );
    };
    const request = (stream: boolean) =>
      completionRequest({
        model: agent.name,
        messages: [{ role: "user", content: "hi" }],
        stream,
      });
    const forgetShutdown = () => {
      (
        globalThis as { __agentlatheActiveRuns?: unknown }
      ).__agentlatheActiveRuns = undefined;
    };

    afterEach(() => {
      forgetShutdown();
      provider.closeAllConnections();
    });

    it("is recorded as interrupted when the client closes the stream", async () => {
      handleCompletion = hangs;
      const res = await route.POST(request(true));
      const reader = res.body?.getReader();
      await reader?.read();
      await reader?.cancel();

      await vi.waitFor(async () => {
        expect(await latestRun()).toMatchObject({
          status: "interrupted",
          error: "The client closed the connection.",
        });
      });
    });

    it("ends on an error at a restart, tells the client not to retry on its own, and accepts no more runs", async () => {
      const { stopActiveRuns } = await import("../../lib/active-runs");
      handleCompletion = hangs;
      const streamed = await route.POST(request(true));
      const body = streamed.text();
      const whole = route.POST(request(false));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await stopActiveRuns(0, 5000);

      expect(await body).toContain("interrupted before it finished");
      expect(await body).not.toContain("[DONE]");
      const res = await whole;
      expect(res.status).toBe(503);
      expect(res.headers.get("x-should-retry")).toBe("false");

      const refused = await route.POST(request(false));
      expect(refused.status).toBe(503);
      expect(refused.headers.get("retry-after")).toBe("5");
      const runs = await dbModule.db.select().from(dbModule.agentRuns);
      expect(runs.map((run) => run.status)).toEqual([
        "interrupted",
        "interrupted",
      ]);
    });
  });

  it("returns a complete OpenAI-shaped body and records the run on the non-streaming path", async () => {
    handleCompletion = (_body, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "gen-test",
          object: "chat.completion",
          created: 1,
          model: "test/model",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "plain answer" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        }),
      );
    };

    const res = await route.POST(
      completionRequest({
        model: agent.name,
        messages: [{ role: "user", content: "hi" }],
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.object).toBe("chat.completion");
    expect(json.choices[0].message.content).toBe("plain answer");
    expect(json.choices[0].finish_reason).toBe("stop");
    expect(json.model).toBe(agent.name);

    await vi.waitFor(async () => {
      const run = await latestRun();
      expect(run).toBeDefined();
      expect(run.status).toBe("ok");
      expect(run.source).toBe("v1");
    });
  });

  it("passes the client's system and developer messages on, after the agent's own prompt", async () => {
    let sent: { role: string; content: string }[] = [];
    handleCompletion = (body, res) => {
      sent = JSON.parse(body).messages;
      streamingCompletion(["Hola."])(body, res);
    };

    const res = await route.POST(
      completionRequest({
        model: agent.name,
        stream: true,
        messages: [
          { role: "system", content: "Answer in Spanish." },
          { role: "developer", content: "Be brief." },
          { role: "user", content: "hi" },
        ],
      }),
    );

    expect(res.status).toBe(200);
    expect(contentDeltas(parseSseFrames(await res.text()))).toEqual(["Hola."]);
    expect(sent.slice(-3).map(({ content }) => content)).toEqual([
      "Answer in Spanish.",
      "Be brief.",
      "hi",
    ]);
  });

  it("injects the agent's memory for the run's subject, records what it saw, and warns about a store it could not load", async () => {
    let systemPrompt = "";
    handleCompletion = (body, res) => {
      systemPrompt = JSON.parse(body).messages[0].content;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "gen-test",
          object: "chat.completion",
          created: 1,
          model: "test/model",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "Hola." },
              finish_reason: "stop",
            },
          ],
        }),
      );
    };
    const [profiles] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        name: "Profiles",
        scope: "agent_subject",
        ownerAgentId: agent.id,
        purpose: "Who they are.",
      })
      .returning();
    await dbModule.applyMemoryOps(
      profiles.id,
      "user-42",
      [{ op: "add", content: "Prefers Spanish." }],
      { author: "human" },
    );

    try {
      const res = await route.POST(
        completionRequest(
          { model: agent.name, messages: [{ role: "user", content: "hi" }] },
          { "x-subject-id": "user-42" },
        ),
      );
      expect(res.status).toBe(200);

      expect(systemPrompt).toContain(
        '### Your history with subject "user-42" (16 / 8,000 characters)',
      );
      expect(systemPrompt).toMatch(
        /- \[s1\] Prefers Spanish\. \(\d{4}-\d{2}-\d{2}\)/,
      );
      await vi.waitFor(async () => {
        const run = await latestRun();
        expect(run.subjectId).toBe("user-42");
        expect(run.memorySeen).toEqual([
          { storeId: profiles.id, partitionKey: "user-42", revision: 1 },
        ]);
        expect(run.warnings).toBeNull();
      });

      await route.POST(
        completionRequest({
          model: agent.name,
          messages: [{ role: "user", content: "hi" }],
        }),
      );
      expect(systemPrompt).not.toContain("## Memory");
      await vi.waitFor(async () => {
        const run = await latestRun();
        expect(run.memorySeen).toBeNull();
        expect(run.warnings).toEqual([
          {
            code: "memory_missing_subject",
            message:
              'Ran without the memory of "v1-stream-agent": no x-subject-id was sent.',
          },
        ]);
      });
    } finally {
      await dbModule.db.delete(dbModule.memoryStores);
    }
  });

  it("uses the custom key memory only when x-memory-key matches the key the agent expects", async () => {
    let systemPrompt = "";
    handleCompletion = (body, res) => {
      systemPrompt = JSON.parse(body).messages[0].content;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "gen-test",
          object: "chat.completion",
          created: 1,
          model: "test/model",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "ok" },
              finish_reason: "stop",
            },
          ],
        }),
      );
    };
    const [team] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        name: "Team",
        scope: "custom",
        ownerAgentId: agent.id,
        memoryKey: "team-ops",
        purpose: "Team decisions.",
      })
      .returning();
    const ask = (headers: Record<string, string>) =>
      route.POST(
        completionRequest(
          { model: agent.name, messages: [{ role: "user", content: "hi" }] },
          headers,
        ),
      );

    try {
      await ask({ "x-memory-key": "team-ops" });
      expect(systemPrompt).toContain('### Memory for key "team-ops"');
      await vi.waitFor(async () => {
        expect((await latestRun()).memorySeen).toEqual([
          { storeId: team.id, partitionKey: "team-ops", revision: 0 },
        ]);
      });

      await ask({ "x-memory-key": "someone-else" });
      expect(systemPrompt).not.toContain("## Memory");
      await vi.waitFor(async () => {
        expect((await latestRun()).warnings).toEqual([
          {
            code: "memory_key_mismatch",
            message:
              'Ran without the memory of "v1-stream-agent": x-memory-key did not match the key this agent expects.',
          },
        ]);
      });
    } finally {
      await dbModule.db.delete(dbModule.memoryStores);
    }
  });

  it("saves what the agent writes to memory when the run ends, linked to the run", async () => {
    const replies = [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: {
              name: "memory_add",
              arguments: JSON.stringify({
                content: "Prefers email over phone.",
              }),
            },
          },
        ],
      },
      { role: "assistant", content: "Noted." },
    ];
    handleCompletion = (_body, res) => {
      const message = replies.shift();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "gen-test",
          object: "chat.completion",
          created: 1,
          model: "test/model",
          choices: [
            {
              index: 0,
              message,
              finish_reason: message?.tool_calls ? "tool_calls" : "stop",
            },
          ],
        }),
      );
    };
    const [profiles] = await dbModule.db
      .insert(dbModule.memoryStores)
      .values({
        name: "Profiles",
        scope: "agent_subject",
        ownerAgentId: agent.id,
        purpose: "Who they are.",
      })
      .returning();

    try {
      const res = await route.POST(
        completionRequest(
          {
            model: agent.name,
            messages: [{ role: "user", content: "Email me, please." }],
          },
          { "x-subject-id": "user-7" },
        ),
      );
      expect((await res.json()).choices[0].message.content).toBe("Noted.");

      const run = await latestRun();
      const { entries, revision } = await dbModule.readPartition(
        profiles.id,
        "user-7",
      );
      expect(revision).toBe(1);
      expect(entries).toMatchObject([
        { shortId: "s1", content: "Prefers email over phone." },
      ]);
      const { getRunMemoryChanges } = await import("../../lib/queries-memory");
      expect(await getRunMemoryChanges(run.id)).toMatchObject({
        changes: [
          {
            op: "add",
            shortId: "s1",
            content: "Prefers email over phone.",
            before: null,
            storeName: "Profiles",
          },
        ],
        proposals: [],
      });
    } finally {
      await dbModule.db.delete(dbModule.memoryStores);
    }
  });

  it("asks the provider for the client's response_format, and refuses one it does not know", async () => {
    const bodies: string[] = [];
    handleCompletion = (body, res) => {
      bodies.push(body);
      streamingCompletion(['{"n":', "7}"])(body, res);
    };
    const ask = (response_format: unknown) =>
      route.POST(
        completionRequest({
          model: agent.name,
          messages: [{ role: "user", content: "hi" }],
          stream: true,
          response_format,
        }),
      );

    const format = {
      type: "json_schema",
      json_schema: { name: "n", strict: true, schema: { type: "object" } },
    };
    const res = await ask(format);
    expect(contentDeltas(parseSseFrames(await res.text())).join("")).toBe(
      '{"n":7}',
    );
    expect(JSON.parse(bodies[0]).response_format).toEqual(format);

    await (await ask({ type: "text" })).text();
    expect(JSON.parse(bodies[1])).not.toHaveProperty("response_format");

    expect((await ask({ type: "xml" })).status).toBe(400);
    expect(bodies).toHaveLength(2);
  });

  it("ignores the client's own tools and says so on the run", async () => {
    let sent = "";
    handleCompletion = (body, res) => {
      sent = body;
      streamingCompletion(["ok"])(body, res);
    };
    const res = await route.POST(
      completionRequest(
        {
          model: agent.name,
          messages: [{ role: "user", content: "hi" }],
          stream: true,
          tools: [{ type: "function", function: { name: "client_tool" } }],
        },
        { "x-subject-id": "sends-tools" },
      ),
    );
    await res.text();

    expect(sent).not.toContain("client_tool");
    await vi.waitFor(async () => {
      const run = await latestRun();
      expect(run.subjectId).toBe("sends-tools");
      expect(run.warnings).toMatchObject([{ code: "client_tools_ignored" }]);
    });
  });

  describe("API keys", () => {
    const ask = { messages: [{ role: "user", content: "hi" }], stream: true };

    it("refuses a request without a key, or with an unknown one", async () => {
      for (const token of [null, "alk_not-a-real-key"]) {
        const res = await route.POST(
          completionRequest({ model: agent.name, ...ask }, {}, token),
        );
        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe("invalid_api_key");
      }
    });

    it("hides the agents a service key was not given", async () => {
      const res = await route.POST(
        completionRequest({ model: otherAgent.name, ...ask }),
      );
      expect(res.status).toBe(404);

      const models = await import("../../app/v1/models/route");
      const list = await (
        await models.GET(
          new Request("http://localhost/v1/models", {
            headers: { authorization: `Bearer ${serviceToken}` },
          }),
        )
      ).json();
      expect(list.data.map((model: { id: string }) => model.id)).toEqual([
        dbModule.agentSlug("v1-stream-agent"),
      ]);
    });

    it("lets a service key name the subject, and records the key", async () => {
      handleCompletion = streamingCompletion(["ok"]);
      const res = await route.POST(
        completionRequest(
          { model: agent.name, ...ask },
          { "x-subject-id": "customer-1" },
        ),
      );
      await res.text();

      const run = await vi.waitFor(async () => {
        const recorded = await latestRun();
        expect(recorded?.subjectId).toBe("customer-1");
        return recorded;
      });
      expect(run.userId).toBeNull();
      expect(run.apiKeyId).not.toBeNull();
    });

    it("makes a personal key act for its owner, whatever x-subject-id says", async () => {
      handleCompletion = streamingCompletion(["ok"]);
      const res = await route.POST(
        completionRequest(
          { model: otherAgent.name, ...ask },
          { "x-subject-id": "someone-else" },
          personalToken,
        ),
      );
      expect(res.status).toBe(200);
      await res.text();

      const run = await vi.waitFor(async () => {
        const recorded = await latestRun();
        expect(recorded?.subjectId).toBe(owner.id);
        return recorded;
      });
      expect(run.userId).toBe(owner.id);
      expect(run.apiKeyId).toBe(personalKeyId);
    });

    it("stops a personal key when its owner is turned off, and a revoked key at once", async () => {
      const { eq } = await import("drizzle-orm");
      await dbModule.db
        .update(dbModule.users)
        .set({ disabled: true })
        .where(eq(dbModule.users.id, owner.id));
      const off = await route.POST(
        completionRequest({ model: agent.name, ...ask }, {}, personalToken),
      );
      expect(off.status).toBe(401);
      await dbModule.db
        .update(dbModule.users)
        .set({ disabled: false })
        .where(eq(dbModule.users.id, owner.id));

      await apiKeysModule.revokeApiKey(personalKeyId);
      const revoked = await route.POST(
        completionRequest({ model: agent.name, ...ask }, {}, personalToken),
      );
      expect(revoked.status).toBe(401);
    });
  });

  describe("attachments", () => {
    const PNG = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ]).toString("base64");
    let bodies: string[];

    beforeEach(() => {
      bodies = [];
      handleCompletion = (body, res) => {
        bodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "gen-test",
            object: "chat.completion",
            created: 1,
            model: "test/model",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "Seen." },
                finish_reason: "stop",
              },
            ],
          }),
        );
      };
    });

    async function agentOn(model: string) {
      const name = `v1-${model.replace(/\W/g, "-")}-${crypto.randomUUID().slice(0, 6)}`;
      const [row] = await dbModule.db
        .insert(dbModule.agents)
        .values({
          name,
          slug: dbModule.agentSlug(name),
          model,
          recordTraffic: true,
        })
        .returning();
      const { token } = await apiKeysModule.createApiKey({
        name: `key-${name}`,
        kind: "service",
        ownerUserId: null,
        createdByUserId: null,
        agentIds: [row.id],
      });
      return { agent: row, token };
    }

    const ask = (model: string, content: unknown[]) => ({
      model,
      messages: [{ role: "user", content }],
    });

    async function transcriptOf(runId: string) {
      const { eq } = await import("drizzle-orm");
      const [row] = await dbModule.db
        .select()
        .from(dbModule.runTranscripts)
        .where(eq(dbModule.runTranscripts.runId, runId));
      return row;
    }

    it("sends a base64 image to the model and keeps only a link to it in the transcript", async () => {
      const res = await route.POST(
        completionRequest(
          ask(agent.name, [
            { type: "text", text: "What is this?" },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${PNG}` },
            },
          ]),
        ),
      );
      expect(res.status).toBe(200);
      expect(bodies[0]).toContain(`data:image/png;base64,${PNG}`);

      const sha = dbModule.sha256Hex(Buffer.from(PNG, "base64"));
      const run = await vi.waitFor(async () => {
        const latest = await latestRun();
        expect(latest).toBeDefined();
        return latest;
      });
      const transcript = await vi.waitFor(async () => {
        const row = await transcriptOf(run.id);
        expect(row).toBeDefined();
        return row;
      });
      expect(JSON.stringify(transcript.input)).toContain(
        `/api/attachments/${sha}`,
      );
      expect(JSON.stringify(transcript.input)).not.toContain(PNG);
      await vi.waitFor(async () => {
        const refs = await dbModule.db.select().from(dbModule.runAttachments);
        expect(refs).toContainEqual({ runId: run.id, sha256: sha });
      });
      expect((await dbModule.getBlob(sha))?.mediaType).toBe("image/png");
    });

    it("passes an https image URL through to the provider without fetching it", async () => {
      const url = "https://images.invalid/cat.png";
      const res = await route.POST(
        completionRequest(
          ask(agent.name, [{ type: "image_url", image_url: { url } }]),
        ),
      );
      expect(res.status).toBe(200);
      const sent = JSON.parse(bodies[0]).messages.find(
        (message: { role: string }) => message.role === "user",
      );
      expect(sent.content).toContainEqual(
        expect.objectContaining({ type: "image_url", image_url: { url } }),
      );
    });

    it("refuses an http image URL, a file_id, and an image for a model that cannot read one", async () => {
      const textOnly = await agentOn("test/text-only");
      const cases: [unknown[], string | null][] = [
        [
          [
            {
              type: "image_url",
              image_url: { url: "http://169.254.169.254/x.png" },
            },
          ],
          null,
        ],
        [[{ type: "file", file: { file_id: "file-123" } }], null],
        [
          [
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${PNG}` },
            },
          ],
          textOnly.token,
        ],
      ];
      for (const [content, token] of cases) {
        const res = await route.POST(
          completionRequest(
            ask(token ? textOnly.agent.name : agent.name, content),
            {},
            token ?? serviceToken,
          ),
        );
        expect(res.status).toBe(400);
      }
      expect(bodies).toHaveLength(0);
    });

    it("sends a PDF whole to a model that reads files, and as text to one that does not", async () => {
      const pdf = Buffer.from(
        makePdf(["The invoice total is 4321 euros."]),
      ).toString("base64");
      const file = {
        type: "file",
        file: {
          filename: "invoice.pdf",
          file_data: `data:application/pdf;base64,${pdf}`,
        },
      };
      const files = await agentOn("test/files");
      const native = await route.POST(
        completionRequest(ask(files.agent.name, [file]), {}, files.token),
      );
      expect(native.status).toBe(200);
      expect(bodies[0]).toContain("data:application/pdf;base64,");

      const plain = await route.POST(
        completionRequest(ask(agent.name, [file])),
      );
      expect(plain.status).toBe(200);
      expect(bodies[1]).toContain("4321 euros");
      expect(bodies[1]).not.toContain("application/pdf;base64");
    });
  });
});
