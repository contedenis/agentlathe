import { expect, test } from "@playwright/test";
import { DEX_EDITOR, signInWithDex } from "./dex.mjs";
import { APP_PORT } from "./port.mjs";
import { stackPool } from "./stack-db";

const BASE_URL = `http://localhost:${APP_PORT}`;
const ANONYMOUS = { cookies: [], origins: [] };

test.describe("sign-in and roles", () => {
  test("sends an anonymous visitor to the login, then back where they were going", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      baseURL: BASE_URL,
      storageState: ANONYMOUS,
    });
    const page = await context.newPage();

    await page.goto("/agents");
    await expect(page).toHaveURL(/\/login\?next=%2Fagents$/);
    await expect(
      page.getByRole("button", { name: "Continue with Dex" }),
    ).toBeVisible();

    const api = await page.request.get("/api/agents");
    expect(api.status()).toBe(401);
    await context.close();
  });

  test("keeps a new account waiting until an admin makes it an editor", async ({
    browser,
    page,
  }) => {
    const pool = stackPool();
    await pool.query(
      "update users set role = 'pending', disabled = false where email = $1",
      [DEX_EDITOR],
    );
    await pool.end();

    const context = await browser.newContext({
      baseURL: BASE_URL,
      storageState: ANONYMOUS,
    });
    const editor = await context.newPage();
    await signInWithDex(editor, DEX_EDITOR);
    await expect(
      editor.getByRole("heading", { name: "Waiting for approval" }),
    ).toBeVisible();

    await page.goto("/users");
    const role = page.getByRole("combobox", { name: `Role of ${DEX_EDITOR}` });
    const editorOption = page.getByRole("option", { name: "Editor" });
    await expect(async () => {
      await role.click();
      await expect(editorOption).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await editorOption.click();
    await expect(role).toHaveText(/Editor/);

    await editor.goto("/");
    await expect(editor).toHaveURL(/\/login/);
    await signInWithDex(editor, DEX_EDITOR);

    const nav = editor.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Agents" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "MCP Servers" })).toHaveCount(0);

    await editor.goto("/settings");
    await expect(editor).toHaveURL(`${BASE_URL}/`);
    const settings = await editor.request.get("/api/settings");
    expect(settings.status()).toBe(403);

    await context.close();
  });

  test("creates an API key on its page, calls /v1 with it, and revokes it", async ({
    page,
    request,
  }) => {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New key" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("e2e-page-key");
    await page.getByRole("button", { name: "Create key" }).click();

    const dialog = page.getByRole("dialog", { name: "Copy your key now" });
    const token = (await dialog.locator("code").last().textContent())?.trim();
    expect(token).toMatch(/^alk_/);
    await dialog.getByRole("button", { name: "Done" }).click();

    const headers = { authorization: `Bearer ${token}` };
    expect((await request.get("/v1/models", { headers })).status()).toBe(200);

    page.once("dialog", (confirm) => confirm.accept());
    await page
      .getByRole("row", { name: /e2e-page-key/ })
      .getByRole("button", { name: "Revoke" })
      .click();
    await expect(
      page.getByRole("row", { name: /e2e-page-key/ }).getByText("revoked"),
    ).toBeVisible();
    expect((await request.get("/v1/models", { headers })).status()).toBe(401);
  });
});
