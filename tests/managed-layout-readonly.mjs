/** Read-only verification against the running managed app; never creates or edits a diagram. */
/* global localStorage, fetch */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";

const manifest = JSON.parse(
  await readFile(process.env.REVIEW_MANIFEST, "utf8"),
);
const out = process.env.UI_EVIDENCE;
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().dockerPort}`;
await mkdir(out, { recursive: true });
/** Issue #17: Collapse all / Expand all are entries of the bar's View options menu. */
const viewOption = async (page, name) => {
  await page
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "View options", exact: true })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const browser = await chromium.launch();
const errors = [],
  writes = [],
  results = [];
try {
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width: 1544, height: 1075 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) &&
        /\/api\/v1\/documents(?:\/|\?)/.test(r.url())
      )
        writes.push(r.url());
    });
    for (const entry of manifest) {
      await page.goto(`${base}/#m/doc/${entry.documentId}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.locator('[data-slot="diagram-title"]:visible'),
      ).toBeVisible({ timeout: 30000 });
      await expect(
        page.locator(".react-flow__node:visible").first(),
      ).toBeVisible({ timeout: 30000 });
      await expect(
        page.locator('[data-slot="managed-document-badges"]'),
      ).toContainText("Folder access");
      await expect(
        page.locator('[data-slot="document-tab"][data-active="true"]'),
      ).toContainText(entry.title);
      const current = await page.evaluate(async (id) => {
        const doc = await (await fetch(`/api/v1/documents/${id}`)).json();
        const revision = await (
          await fetch(`/api/v1/documents/${id}/revisions/${doc.headRevisionId}`)
        ).json();
        return { head: doc.headRevisionId, hash: revision.contentHash };
      }, entry.documentId);
      assert.equal(
        current.head,
        entry.headRevisionId,
        `${entry.kind}: original saved revision`,
      );
      assert.equal(
        current.hash,
        entry.contentHash,
        `${entry.kind}: original YAML hash`,
      );
      await expect(
        page.getByRole("button", { name: "Read at 100 percent" }),
      ).toBeVisible();
      for (const button of await page
        .locator('[data-slot="lens-control"] button:visible')
        .all()) {
        await expect(button.locator("svg")).toBeVisible();
        await expect(button).toHaveAttribute("aria-label", /\S/);
        assert.ok((await button.boundingBox()).width <= 36);
        await button.hover();
        await expect(page.getByRole("tooltip").last()).toBeVisible();
        await page.mouse.move(0, 0);
      }
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${out}/${entry.kind}-${theme}.png` });
      if (entry.kind === "tree") {
        await expect(
          page.locator('[data-slot="tree-branch-controls"]'),
        ).toHaveCount(0);
        const cards = page.locator(".react-flow__node:visible");
        const count = await cards.count();
        await viewOption(page, "Collapse all branches");
        await expect.poll(() => cards.count()).toBeLessThan(count);
        await viewOption(page, "Expand all branches");
        await expect(cards).toHaveCount(count);
        const markers = page.locator('[data-slot="story-node-marker"]');
        await expect(markers).toHaveCount(3);
        await expect(markers).toHaveText(["1", "2", "3"]);
        await markers.first().click();
        await expect(
          page.getByRole("button", { name: "End story", exact: true }),
        ).toBeVisible();
        await expect(markers.first()).toBeInViewport();
        await page.screenshot({ path: `${out}/tree-story-${theme}.png` });
        await page
          .getByRole("button", { name: "End story", exact: true })
          .click();
      }
      if (entry.kind !== "tree") {
        await expect(
          page.locator('[data-slot="tree-branch-controls"]:visible'),
        ).toHaveCount(0);
      }
      if (entry.kind === "architecture") {
        await page
          .locator('[data-slot="diagram-toolbar"]')
          .getByRole("button", { name: "View options", exact: true })
          .click();
        await expect(
          page.getByRole("menuitem", {
            name: "Collapse all zones",
            exact: true,
          }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await page
          .locator('[data-slot="lens-control"] button')
          .filter({ hasText: /^Visual$/ })
          .click();
        await expect(
          page.locator(
            '[data-lens-chrome="visual"] [data-slot="diagram-title"]',
          ),
        ).toBeVisible();
        await expect(page.locator('[data-lens-pane="visual"]')).toContainText(
          "Commerce cloud",
        );
        await page.waitForTimeout(800);
        await page.screenshot({
          path: `${out}/architecture-visual-${theme}.png`,
        });
      }
      results.push({ kind: entry.kind, theme, ...current });
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    `${out}/results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(JSON.stringify({ passed: results.length, errors, writes }));
} finally {
  await browser.close();
}
