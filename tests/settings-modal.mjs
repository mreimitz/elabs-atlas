/**
 * Settings modal regression. Run against a local Vite dev server (`pnpm dev`), optionally via
 * DIAGRAM_URL. The sections are Personal, MCP connection, Access, Shortcuts (owner
 * requirements of 2026-10-04) and About Atlas (2026-10-14), with one dialog size on every section and no Administration in
 * local mode. scripts/tests/settings-browser.mjs covers the fixed size, the scroll ownership and
 * the managed sections in depth against mocked managed routes;
 * scripts/tests/managed-e2e-browser.mjs walks the real hosted mode (`pnpm dev:managed`).
 */
/* global document, navigator, process */
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { DARK_THEME, ORGANIZATION_NAME } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";

const base =
  process.env.DIAGRAM_URL ??
  `http://localhost:${localSettings().localModePort}`;
const endpoint = `${new URL(base).origin}/mcp`;
const browser = await chromium.launch();

try {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/#home`);
  const account = page.getByRole("button", {
    name: /Local workspace Not signed in/,
  });
  await account.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  await expect(page).toHaveURL(/#home$/);

  // Each opening starts on Personal.
  await expect(
    settings.getByRole("tab", { name: "Personal", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  // Local mode: five sections, no Administration, and one size on every section.
  const sections = await settings.getByRole("tab").allInnerTexts();
  assert.deepEqual(sections, [
    "Personal",
    "MCP connection",
    "Access",
    "Shortcuts",
    "About Atlas",
  ]);
  const sizes = new Set();
  for (const name of sections) {
    await settings.getByRole("tab", { name, exact: true }).click();
    await page.waitForTimeout(350);
    const box = await settings.boundingBox();
    sizes.add(`${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  assert.equal(sizes.size, 1, [...sizes].join(", "));
  await settings.getByRole("tab", { name: "Personal", exact: true }).click();
  await settings.getByRole("tab", { name: "MCP connection" }).click();
  await expect(settings.getByText(endpoint, { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Copy server URL" }).click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    endpoint,
  );
  await settings
    .getByRole("button", { name: "Copy Claude Code command" })
    .click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    `claude mcp add --transport http atlas ${endpoint}`,
  );

  await settings.getByRole("tab", { name: "Access" }).click();
  await expect(
    settings.getByText(
      `No ${ORGANIZATION_NAME} sign-in or user roles are active.`,
      {
        exact: false,
      },
    ),
  ).toBeVisible();
  await expect(settings.getByText("Planned deployment roles")).toBeVisible();
  await settings.getByRole("tab", { name: "Shortcuts" }).click();
  await expect(
    settings.getByText("Command palette: switch diagram, go to a page"),
  ).toBeVisible();
  await settings.getByRole("tab", { name: "Personal" }).click();
  await settings.getByRole("radio", { name: /Dark/ }).click();
  await expect(settings).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .toBe(DARK_THEME);
  await settings.getByRole("radio", { name: /Light/ }).click();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(account).toBeFocused();

  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog", { name: "Command palette" })
    .getByText("Settings", { exact: true })
    .click();
  await expect(settings).toBeVisible();
  await expect(page).toHaveURL(/#home$/);
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  await page.goto(`${base}/#settings`);
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL(/#home$/);

  // A development build links local Personal to the Settings preview with sample data.
  await account.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await settings.getByRole("button", { name: "Open the preview" }).click();
  await expect(page).toHaveURL(/#dev\/settings-preview$/);
  const preview = page.getByRole("dialog", { name: "Settings" });
  await expect(
    preview.getByText("Preview with sample data.", { exact: false }),
  ).toBeVisible();
  await expect(
    preview.getByRole("tab", { name: "Folder handover" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByText("Sample data only.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to Atlas" }).click();
  await expect(page).toHaveURL(/#home$/);
  await expect(account).toBeVisible();
  assert.deepEqual(errors, []);
  await context.close();

  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await mobile.goto(`${base}/#home`);
  await mobile.getByRole("button", { name: "Toggle Sidebar" }).click();
  await mobile
    .getByRole("button", { name: /Local workspace Not signed in/ })
    .click();
  await mobile.getByRole("menuitem", { name: "Settings" }).click();
  const mobileSettings = mobile.getByRole("dialog", { name: "Settings" });
  await expect(mobileSettings).toBeVisible();
  await mobileSettings.getByRole("tab", { name: "MCP connection" }).click();
  await expect(
    mobileSettings.getByText(endpoint, { exact: true }),
  ).toBeVisible();
  const bounds = await mobileSettings.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await mobile.close();
  console.log("Settings modal passed on desktop and mobile.");
} finally {
  await browser.close();
}
