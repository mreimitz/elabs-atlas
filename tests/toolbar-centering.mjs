/** Read-only verification of toolbar centering and responsive space allocation. */
/* global localStorage, getComputedStyle, fetch */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";

const base = process.env.DIAGRAM_URL ?? "http://localhost:9080";
const out = process.env.UI_EVIDENCE;
const entries = JSON.parse(await readFile(process.env.REVIEW_MANIFEST, "utf8"));
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [];
try {
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width: 1544, height: 1000 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (
        ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
        /\/api\/v1\/documents/.test(request.url())
      )
        writes.push(request.url());
    });
    // A source preview may reuse the local managed server's sign-in cookie (same host).
    if (process.env.AUTH_URL) {
      await page.goto(process.env.AUTH_URL);
      await page.waitForFunction(async () => (await fetch("/api/session")).ok);
    }
    for (const entry of entries) {
      await page.goto(`${base}/#m/doc/${entry.documentId}`);
      await expect(
        page.locator('[data-slot="diagram-title"]:visible'),
      ).toContainText(entry.title.split("—").at(-1).trim(), { timeout: 30000 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [500, 900, 1440, 1544]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const sidebar of width < 768
          ? ["mobile"]
          : ["expanded", "collapsed"]) {
          if (width >= 768) {
            const state = await page
              .locator('[data-slot="sidebar"]')
              .first()
              .getAttribute("data-state");
            if (state !== sidebar)
              // Expanded: the header's collapse button; collapsed: the Q mark opener.
              await page
                .locator('[data-slot="sidebar-header"] button:visible')
                .click();
          }
          const toolbar = page.locator('[data-slot="diagram-toolbar"]');
          await expect(toolbar).toBeVisible();
          await page.waitForTimeout(350);
          const geometry = await toolbar.evaluate((header) => {
            const center = header.querySelector(
              '[data-slot="diagram-view-controls"]',
            );
            const left = header.querySelector(
              '[data-slot="diagram-toolbar-location"]',
            );
            const right = header.querySelector(
              '[data-slot="diagram-toolbar-actions"]',
            );
            const h = header.getBoundingClientRect(),
              c = center.getBoundingClientRect(),
              l = left.getBoundingClientRect(),
              r = right.getBoundingClientRect();
            return {
              display: getComputedStyle(header).display,
              delta: Math.abs(c.x + c.width / 2 - h.x - h.width / 2),
              overflow: header.scrollWidth - header.clientWidth,
              leftEnd: l.right,
              centerStart: c.left,
              centerEnd: c.right,
              rightStart: r.left,
            };
          });
          assert.ok(
            geometry.overflow <= 1,
            `${entry.kind} ${width}: no overflow`,
          );
          if (geometry.display === "grid") {
            assert.ok(
              geometry.delta <= 1,
              `${entry.kind} ${width}: centered controls (${geometry.delta})`,
            );
            assert.ok(
              geometry.leftEnd <= geometry.centerStart + 1,
              "location does not overlap controls",
            );
            assert.ok(
              geometry.centerEnd <= geometry.rightStart + 1,
              "actions do not overlap controls",
            );
          }
          await expect(toolbar.getByText("Saved", { exact: true })).toHaveCount(
            0,
          );
          results.push({
            kind: entry.kind,
            theme,
            width,
            sidebar,
            ...geometry,
          });
          if (entry.kind === "marketecture" && [500, 1544].includes(width))
            await page.screenshot({
              path: `${out}/${entry.kind}-${theme}-${width}-${sidebar}.png`,
            });
        }
      }
    }
    await context.close();
  }
  assert.deepEqual(errors, [], "no browser errors");
  assert.deepEqual(writes, [], "no document writes");
  await writeFile(
    `${out}/results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(`${results.length} toolbar cases passed.`);
} finally {
  await browser.close();
}
