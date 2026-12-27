import { expect, type Locator, type Page, test } from "@playwright/test";
import { adminFetch, serviceApiKey } from "./admin-fetch";
import { APP_PORT } from "./port.mjs";
import { stackPool } from "./stack-db";

const BASE_URL = `http://localhost:${APP_PORT}`;
const MODEL = process.env.E2E_MODEL ?? "~deepseek/deepseek-v4-flash-latest";
const MODEL_TIMEOUT = 60_000;

type Build = { model: string; systemPrompt: string | null; maxSteps: number };

async function api<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await adminFetch(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true);
  return (await response.json()) as T;
}

async function query<T>(sql: string, values: unknown[]): Promise<T[]> {
  const pool = stackPool();
  try {
    return (await pool.query(sql, values)).rows as T[];
  } finally {
    await pool.end();
  }
}

async function createAgent(body: Record<string, unknown>): Promise<string> {
  const { id } = await api<{ id: string }>("POST", "/api/agents", {
    model: MODEL,
    autoEvaluate: false,
    ...body,
  });
  return id;
}

async function publishedOf(agentId: string): Promise<Build> {
  const state = await api<{ published: Build }>(
    "GET",
    `/api/agents/${agentId}/draft`,
  );
  return state.published;
}

async function saveDraft(agentId: string, change: Record<string, unknown>) {
  const published = await publishedOf(agentId);
  await api("PUT", `/api/agents/${agentId}/draft`, {
    config: { ...published, ...change },
    base: published,
    revision: null,
  });
}

async function runPlayground(
  agentId: string,
  parts: Array<Record<string, unknown>>,
): Promise<string> {
  const response = await adminFetch(`${BASE_URL}/api/agents/${agentId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ id: "m1", role: "user", parts }] }),
  });
  expect(response.status).toBe(200);
  const runId = (await response.text()).match(/"runId":"([0-9a-f-]{36})"/)?.[1];
  if (!runId) throw new Error("the run was not recorded");
  return runId;
}

test.describe("publishing", () => {
  async function publish(page: Page) {
    await page.getByRole("button", { name: "Review and publish" }).click();
    const dialog = page.getByRole("dialog", { name: /^Publish 1 change/ });
    await expect(dialog.getByText("Max steps")).toBeVisible();
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByText("No draft.")).toBeVisible();
  }

  test("a draft reaches people only when it is published, and History goes back to the version before", async ({
    page,
  }) => {
    const agentId = await createAgent({
      name: "E2E history",
      systemPrompt: "Answer in one short sentence.",
      maxSteps: 8,
    });
    await page.goto(`/agents/${agentId}`);
    const maxSteps = page.locator("#build-max-steps");
    const save = page.getByRole("button", { name: "Save draft" });

    await expect(async () => {
      await maxSteps.fill("5");
      await expect(save).toBeEnabled({ timeout: 1_000 });
    }).toPass();
    await save.click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    expect((await publishedOf(agentId)).maxSteps).toBe(8);

    await publish(page);
    expect((await publishedOf(agentId)).maxSteps).toBe(5);

    await page.getByRole("button", { name: "History" }).click();
    const history = page.getByRole("dialog", { name: "Published versions" });
    const versions = history.getByRole("listitem");
    await expect(versions).toHaveCount(2);
    await expect(versions.first()).toContainText("Published now");
    await expect(versions.last()).toContainText("First version recorded");
    await versions
      .last()
      .getByRole("button", { name: "Compare and load" })
      .click();
    await page
      .getByRole("dialog", { name: /^Load the version from/ })
      .getByRole("button", { name: "Load into the draft" })
      .click();
    await expect(maxSteps).toHaveValue("8");
    expect((await publishedOf(agentId)).maxSteps).toBe(5);

    await publish(page);
    expect((await publishedOf(agentId)).maxSteps).toBe(8);
    await page.getByRole("button", { name: "History" }).click();
    await expect(versions).toHaveCount(3);
  });
});

test("changing tabs right after saving Settings keeps the unsaved edits", async ({
  page,
}) => {
  const agentId = await createAgent({
    name: "E2E tabs",
    systemPrompt: "Answer in one short sentence.",
    maxSteps: 8,
  });
  await page.goto(`/agents/${agentId}`);
  const maxSteps = page.locator("#build-max-steps");
  await expect(async () => {
    await maxSteps.fill("5");
    await expect(page.getByText(/unsaved changes/)).toBeVisible({
      timeout: 1_000,
    });
  }).toPass();
  await page.evaluate(() => {
    document.documentElement.dataset.sameDocument = "yes";
  });

  await page.getByRole("tab", { name: "Settings" }).click();
  await page.locator("#description").fill("Saved while the draft is not.");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
  await page.getByRole("tab", { name: "Build" }).click();
  await page.waitForLoadState("networkidle");

  await expect(page).toHaveURL(/tab=build/);
  await expect(maxSteps).toHaveValue("5");
  await expect(page.locator("html")).toHaveAttribute(
    "data-same-document",
    "yes",
  );
});

test.describe("trying a run with the draft", () => {
  test.describe.configure({ mode: "serial" });

  let agentId = "";
  let toolServer = "";

  const hits = async (path: string): Promise<number> => {
    const response = await fetch(`${toolServer}/hits`);
    return ((await response.json()) as Record<string, number>)[path] ?? 0;
  };
  const triesOf = async (runId: string): Promise<number> => {
    const [{ tries }] = await query<{ tries: number }>(
      "select count(*)::int as tries from agent_runs where replay_of_run_id = $1 and source = 'draft'",
      [runId],
    );
    return tries;
  };

  async function expectPaused(draft: Locator) {
    await expect(
      draft.getByText("Recorded result", { exact: true }).first(),
    ).toBeVisible({ timeout: MODEL_TIMEOUT });
    await expect(
      draft.getByText("The draft wants to make a call with no recorded result"),
    ).toBeVisible({ timeout: MODEL_TIMEOUT });
  }

  test.beforeAll(async () => {
    const [number] = await query<{ id: string; endpoint: string }>(
      "select id, endpoint from tools where name = $1",
      ["get_number"],
    );
    toolServer = new URL(number.endpoint).origin;
    const { id: archiveId } = await api<{ id: string }>("POST", "/api/tools", {
      name: "archive_report",
      description: "Archives the current report.",
      endpoint: `${toolServer}/archive`,
      inputSchema: { type: "object", properties: {} },
    });
    agentId = await createAgent({
      name: "E2E try",
      systemPrompt:
        "When asked for the number, you MUST call the get_number tool once and answer with its result.",
      toolIds: [number.id],
      recordTraffic: true,
    });
    await saveDraft(agentId, {
      systemPrompt:
        "When asked for the number, you MUST call the get_number tool once, then you MUST call the archive_report tool once, and only then answer with the number.",
      toolIds: [number.id, archiveId],
    });
  });

  test("returns the recorded result, and makes a new call only when told to", async ({
    page,
  }) => {
    test.setTimeout(MODEL_TIMEOUT * 5);
    const runId = await runPlayground(agentId, [
      { type: "text", text: "What is the number? Use your tool." },
    ]);
    const lookups = await hits("/number");
    const archived = await hits("/archive");
    expect(lookups).toBeGreaterThan(0);

    await page.goto(`/runs/${runId}`);
    await page.getByRole("button", { name: "Try with draft" }).click();
    await page.waitForURL(/\/try$/);
    const draft = page.getByRole("region", { name: "Draft" });
    await draft.getByRole("button", { name: "Run the draft" }).click();
    await expectPaused(draft);

    const skip = draft.getByRole("button", { name: "Skip it" });
    const openRun = draft.getByRole("link", { name: "Open run" });
    await expect(async () => {
      if (await skip.isVisible()) await skip.click();
      expect(await triesOf(runId)).toBeGreaterThan(1);
      await expect(openRun).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: MODEL_TIMEOUT });
    await expect(draft.getByText("Denied").first()).toBeVisible();
    expect(await hits("/archive")).toBe(archived);

    await draft.getByRole("button", { name: "Try again" }).click();
    await expectPaused(draft);
    await draft.getByRole("button", { name: "Run it for real" }).click();
    await expect(draft.getByText("Ran for real")).toBeVisible({
      timeout: MODEL_TIMEOUT,
    });
    expect(await hits("/archive")).toBe(archived + 1);
    expect(await hits("/number")).toBe(lookups);
  });

  test("repeats a run that came over MCP, with the calls it made", async ({
    page,
  }) => {
    test.setTimeout(MODEL_TIMEOUT * 3);
    const token = await serviceApiKey(agentId);
    const mcp = async (method: string, params: object) => {
      const response = await fetch(`${BASE_URL}/mcp/agents/${agentId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      expect(response.status).toBe(200);
      return response.text();
    };
    const name = (await mcp("tools/list", {})).match(
      /"name":"(ask_[\w-]+)"/,
    )?.[1];
    await mcp("tools/call", {
      name,
      arguments: { message: "What is the number? Use your tool." },
    });
    const [run] = await query<{ id: string }>(
      "select id from agent_runs where agent_id = $1 and source = 'mcp'",
      [agentId],
    );
    const lookups = await hits("/number");

    await page.goto(`/runs/${run.id}/try`);
    const draft = page.getByRole("region", { name: "Draft" });
    await draft.getByRole("button", { name: "Run the draft" }).click();
    await expectPaused(draft);
    expect(await hits("/number")).toBe(lookups);
  });

  test("gives the draft the file attached to the original message", async ({
    page,
  }) => {
    test.setTimeout(MODEL_TIMEOUT * 3);
    const readerId = await createAgent({
      name: "E2E try with a file",
      systemPrompt: "Answer questions about the attached file in one word.",
    });
    await saveDraft(readerId, {
      systemPrompt:
        "Answer questions about the attached file in one short sentence.",
    });
    const form = new FormData();
    form.append(
      "file",
      new File(["The code word is marigold."], "code-word.txt", {
        type: "text/plain",
      }),
    );
    const upload = await adminFetch(`${BASE_URL}/api/attachments`, {
      method: "POST",
      body: form,
    });
    expect(upload.status).toBe(201);
    const { url, filename, mediaType } = (await upload.json()) as Record<
      string,
      string
    >;
    const runId = await runPlayground(readerId, [
      { type: "file", url, filename, mediaType },
      { type: "text", text: "What is the code word?" },
    ]);

    await page.goto(`/runs/${runId}/try`);
    await expect(
      page
        .getByRole("region", { name: "Message" })
        .getByRole("link", { name: "code-word.txt" }),
    ).toBeVisible();
    const draft = page.getByRole("region", { name: "Draft" });
    await draft.getByRole("button", { name: "Run the draft" }).click();
    await expect(draft.getByRole("link", { name: "Open run" })).toBeVisible({
      timeout: MODEL_TIMEOUT,
    });
    await expect(draft).toContainText(/marigold/i);
  });
});
