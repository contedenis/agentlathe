import { expect, type Page, test } from "@playwright/test";
import {
  api,
  createAgent,
  MODEL,
  MODEL_TIMEOUT,
  query,
  runPlayground,
  saveDraft,
} from "./agent-helpers";

test.describe("failures that repeat and test cases", () => {
  test.describe.configure({ mode: "serial" });

  const HOURS = "The shop opens from 8 to 18 every day.";
  let agentId = "";
  let toolId = "";
  let toolServer = "";

  const lookups = async (): Promise<number> => {
    const response = await fetch(`${toolServer}/hits`);
    return ((await response.json()) as Record<string, number>)["/number"] ?? 0;
  };
  const openCases = async (page: Page) => {
    await page.goto(`/agents/${agentId}?tab=evaluation`);
    await expect(
      page.getByRole("heading", { name: "Test cases" }),
    ).toBeVisible();
  };
  const group = (page: Page, name: string) =>
    page.getByRole("heading", { name, exact: true }).locator("xpath=..");
  const ask = (text: string) =>
    runPlayground(agentId, [{ type: "text", text }]);

  test.beforeAll(async () => {
    await api("PATCH", "/api/settings", { builderModel: MODEL });
    const [number] = await query<{ endpoint: string }>(
      "select endpoint from tools where name = $1",
      ["get_number"],
    );
    toolServer = new URL(number.endpoint).origin;
    ({ id: toolId } = await api<{ id: string }>("POST", "/api/tools", {
      name: "read_stock",
      description: "Returns how many units of an item are in stock.",
      endpoint: number.endpoint,
      inputSchema: {
        type: "object",
        properties: { item: { type: "string" } },
        required: ["item"],
      },
    }));
    agentId = await createAgent({
      name: "E2E cases",
      systemPrompt: `You answer for a shop in one short sentence. ${HOURS} When asked about stock, always answer exactly "I do not know." and call no tool.`,
      toolIds: [toolId],
    });
  });

  test("groups the notes about one failure and turns its runs into cases", async ({
    page,
  }) => {
    test.setTimeout(MODEL_TIMEOUT * 5);
    const notes = {
      "How many chairs are in stock?":
        "It says it does not know the stock instead of looking it up.",
      "How many lamps are in stock?":
        "Did not look up the stock, it just said it does not know.",
    };
    for (const [message, rationale] of Object.entries(notes)) {
      const runId = await ask(message);
      await api("POST", `/api/runs/${runId}/fix-drafts`, {
        messageId: "out-0",
        anchor: { type: "turn" },
        category: "prompt",
        rationale,
      });
    }

    await openCases(page);
    await expect(page.getByText(/2 notes not in a failure yet/)).toBeVisible();
    await page.getByRole("button", { name: "Group them" }).click();
    await expect(page.getByText("2 runs · 2 notes")).toBeVisible({
      timeout: MODEL_TIMEOUT * 2,
    });

    await page.getByRole("button", { name: "Add cases" }).click();
    const dialog = page.getByRole("dialog", { name: "Add test cases" });
    const question = dialog.getByLabel(/^Question/);
    await expect(question).not.toHaveValue("", {
      timeout: MODEL_TIMEOUT * 2,
    });
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    await question.fill("Does the answer say how many are in stock?");
    await dialog.getByLabel("Passes when").fill("It says there are 7.");
    await dialog
      .getByLabel("Fails when")
      .fill("It gives no number, or says it does not know or could not check.");
    await dialog.getByRole("button", { name: "Add 2 cases" }).click();
    await expect(page.getByText("Added 2 cases.")).toBeVisible();
    await expect(
      page.getByText("2 runs · 2 notes · 2 test cases"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Add (cases|more)$/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "How many chairs are in stock?" }),
    ).toBeVisible();
  });

  test("adds a run people were happy with", async ({ page }) => {
    test.setTimeout(MODEL_TIMEOUT * 2);
    const runId = await ask("When do you open?");
    await query(
      "insert into run_feedback (run_id, user_id, rating) select $1, id, 'up' from users limit 1",
      [runId],
    );
    await openCases(page);
    await page.getByRole("button", { name: "Add good runs" }).click();
    await page
      .getByRole("dialog", { name: "Add good runs as test cases" })
      .getByRole("button", { name: "Add 1 case" })
      .click();
    await expect(
      page.getByRole("button", { name: "When do you open?" }),
    ).toBeVisible();
  });

  test("runs the cases with the draft without calling an unmarked tool, then for real once it is marked", async ({
    page,
  }) => {
    test.setTimeout(MODEL_TIMEOUT * 6);
    await saveDraft(agentId, {
      systemPrompt: `You answer for a shop in one short sentence. ${HOURS} When asked about stock, you MUST call the read_stock tool once with the item and answer with the number it returns. If it returns no number, say you could not check the stock.`,
    });
    const before = await lookups();
    const [{ runs }] = await query<{ runs: number }>(
      "select count(*)::int as runs from agent_runs where agent_id = $1",
      [agentId],
    );

    await openCases(page);
    await page.getByRole("button", { name: "Run with the draft" }).click();
    await expect(page.getByText(/^Running:/)).toBeVisible();
    await expect(
      page.getByText(/These 2 cases needed new data from read_stock/),
    ).toBeVisible({ timeout: MODEL_TIMEOUT * 2 });
    await expect(page.getByText(/^Running:/)).toHaveCount(0, {
      timeout: MODEL_TIMEOUT * 2,
    });
    expect(await lookups()).toBe(before);

    await page.getByRole("button", { name: "Only reads, try again" }).click();
    await expect(
      page.getByText("The draft fixes 2 of 2 failures and breaks nothing"),
    ).toBeVisible({ timeout: MODEL_TIMEOUT * 2 });
    expect(await lookups()).toBe(before + 2);
    await expect(
      group(page, "Still works").getByText("When do you open?"),
    ).toBeVisible();

    const [tool] = await query<{ read_only: boolean }>(
      "select read_only from tools where id = $1",
      [toolId],
    );
    expect(tool.read_only).toBe(true);
    const [after] = await query<{ runs: number }>(
      "select count(*)::int as runs from agent_runs where agent_id = $1",
      [agentId],
    );
    expect(after.runs).toBe(runs);
  });

  test("shows both answers of a case, and warns before publishing what the cases did not check", async ({
    page,
  }) => {
    await openCases(page);
    await group(page, "Fixed")
      .getByRole("button", { name: "How many lamps are in stock?" })
      .click();
    await expect(page.getByRole("region", { name: "Published" })).toContainText(
      "I do not know",
    );
    const draft = page.getByRole("region", { name: "Draft" });
    await expect(draft).toContainText("7");
    await expect(draft.getByText("Called for real")).toBeVisible();

    await page.getByRole("tab", { name: "Build" }).click();
    const review = page.getByRole("button", { name: "Review and publish" });
    const dialog = page.getByRole("dialog", { name: /^Publish / });
    await review.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/test cases/i)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await page.locator("#build-max-steps").fill("5");
    await review.click();
    await expect(
      dialog.getByText("The test cases have not run with these changes."),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Publish", exact: true }),
    ).toBeEnabled();
  });
});
