import { expect, test } from "@playwright/test";
import { adminFetch } from "./admin-fetch";
import { APP_PORT } from "./port.mjs";
import { stackPool } from "./stack-db";

const BASE_URL = `http://localhost:${APP_PORT}`;
const MODEL = process.env.E2E_MODEL ?? "~deepseek/deepseek-v4-flash-latest";
const AGENT_NAME = "E2E chat agent";

test.beforeAll(async () => {
  const response = await adminFetch(`${BASE_URL}/api/agents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: AGENT_NAME,
      model: MODEL,
      description: "Answers in one short sentence.",
      systemPrompt: "Answer in one short sentence.",
      chat: { access: "everyone" },
    }),
  });
  expect(response.status).toBe(201);
});

test.describe("chat", () => {
  test("starts a chat, gets a reply, and finds it again after a reload", async ({
    page,
  }) => {
    await page.goto("/chat");
    await page.getByRole("button", { name: new RegExp(AGENT_NAME) }).click();
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);

    await page.getByRole("textbox", { name: "Message" }).fill("Say hello.");
    await page.keyboard.press("Enter");

    const log = page.getByRole("log");
    await expect(log.getByText("Say hello.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
      timeout: 120_000,
    });

    const nav = page.getByRole("navigation", { name: "Chats" });
    await expect(nav.getByRole("link", { name: /Say hello\./ })).toBeVisible();

    await page.reload();
    await expect(log.getByText("Say hello.")).toBeVisible();
    await expect(log.locator(".is-assistant").first()).not.toHaveText("");

    const pool = stackPool();
    try {
      const { rows } = await pool.query(
        "select count(*)::int as runs from agent_runs where source = 'chat'",
      );
      expect(rows[0].runs).toBeGreaterThan(0);
    } finally {
      await pool.end();
    }
  });

  test("renames, files, pins, finds and deletes a chat from the sidebar", async ({
    page,
  }) => {
    await page.goto("/chat");
    await page.getByRole("button", { name: new RegExp(AGENT_NAME) }).click();
    await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
    const nav = page.getByRole("navigation", { name: "Chats" });
    const menu = page.locator("[data-slot='popover-content']");
    const dialog = page.getByRole("dialog");

    await nav
      .getByRole("button", { name: "Options for New chat" })
      .first()
      .click();
    await menu.getByRole("button", { name: "Rename" }).click();
    await dialog.getByLabel("Name").fill("Trip planning");
    await dialog.getByRole("button", { name: "Rename" }).click();
    await expect(
      nav.getByRole("link", { name: /Trip planning/ }),
    ).toBeVisible();

    await page.getByRole("button", { name: "New folder" }).click();
    await dialog.getByLabel("Name").fill("Travel");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(
      nav.getByRole("button", { name: "Travel", exact: true }),
    ).toBeVisible();

    await nav
      .getByRole("button", { name: "Options for Trip planning" })
      .click();
    await menu.getByRole("button", { name: "Travel", exact: true }).click();
    const folder = nav.getByRole("listitem").filter({
      has: page.getByRole("button", { name: "Travel", exact: true }),
    });
    await expect(
      folder.getByRole("link", { name: /Trip planning/ }),
    ).toBeVisible();
    await expect(menu).toHaveCount(0);
    await nav
      .getByRole("button", { name: "Options for Trip planning" })
      .click();
    await menu.getByRole("button", { name: "Pin" }).click();
    await expect(nav.getByText("Pinned")).toBeVisible();

    await page.getByRole("textbox", { name: "Search chats" }).fill("trip");
    await expect(
      nav.getByRole("link", { name: /Trip planning/ }),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Search chats" })
      .fill("nothing like it");
    await expect(nav.getByText("No chat matches.")).toBeVisible();
    await page.getByRole("textbox", { name: "Search chats" }).fill("");

    await nav
      .getByRole("button", { name: "Options for Trip planning" })
      .click();
    await menu.getByRole("button", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete chat" }).click();
    await page.waitForURL(/\/chat$/);
    await expect(nav.getByRole("link", { name: /Trip planning/ })).toHaveCount(
      0,
    );
  });
});
