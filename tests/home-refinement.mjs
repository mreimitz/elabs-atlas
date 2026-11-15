/** Read-only coverage of the editorial Home and resource cards. */
/* global console, process, document, localStorage, getComputedStyle, requestAnimationFrame */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import {
  PACK_INIT_SCRIPT,
  THEMES,
  packFixture,
  textPattern,
} from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";
const packSample = packFixture("starters.json");
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().devPort}`;
const evidence = process.env.UI_EVIDENCE ?? ".evidence/ui-refinement-round2";
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [];
try {
  for (const theme of THEMES) {
    for (const width of [390, 900, 1600]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "no-preference",
      });
      await context.addInitScript(PACK_INIT_SCRIPT);
      await context.addInitScript(
        ([theme, gateway]) => {
          localStorage.setItem(globalThis.__atlasPack.themeKey, theme);
          localStorage.removeItem("brand-ui-theme-system");
          localStorage.setItem(
            "atlas.home.browser-history.v1:/",
            JSON.stringify([
              {
                id: `workspace:${gateway}`,
                openedAt: 1790899200000,
              },
              {
                id: "catalog:aws/operations/cloudwatch",
                openedAt: 1790899100000,
              },
              {
                id: "workspace:examples/clickhouse-cloud-stack.yaml",
                openedAt: 1790899000000,
              },
            ]),
          );
        },
        [theme, packSample.files.gateway],
      );
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => {
        if (
          ["PUT", "POST", "DELETE", "PATCH"].includes(r.method()) &&
          r.url().includes("/api/workspace")
        )
          writes.push(r.url());
      });
      await page.goto(`${base}/#home`);
      await expect(
        page.getByRole("heading", { name: "Welcome to Atlas", exact: true }),
      ).toBeVisible();
      // DG-88 pinned the Home tab; its accessible name carries the pin.
      await expect(
        page.getByRole("tab", { name: "(pinned) Home", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      // Owner round 4: the featured diagram is drawn on the hero's sheet; its title block names
      // it and the whole stage is the link.
      const featured = page.locator('[data-slot="home-hero-stage"]');
      await expect(featured).toHaveAttribute(
        "data-resource-id",
        `workspace:${packSample.files.gateway}`,
      );
      // Owner round 5: the title block carries no chips; the section's name says what it is.
      await expect(page.locator('[data-slot="home-hero"]')).toHaveAttribute(
        "aria-label",
        "Continue where you left off",
      );
      await expect(
        featured.locator('[data-slot="home-hero-plate"] h2 a'),
      ).toHaveAttribute("href", textPattern(packSample.files.gateway));
      assert.equal(await featured.count(), 1);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth > innerWidth ||
          document.querySelector('[data-slot="home-landing"]').scrollWidth >
            document.querySelector('[data-slot="browser-results-scroll"]')
              .clientWidth,
      );
      assert.equal(
        overflow,
        false,
        `${theme}/${width}: no horizontal overflow`,
      );
      await page.screenshot({ path: `${evidence}/${theme}-${width}-home.png` });
      // Owner round 4: Recent never lists a catalog entry; the chips are the document kinds.
      await expect(
        page.locator(
          '[data-slot="home-landing"] [data-resource-id="catalog:aws/operations/cloudwatch"]',
        ),
      ).toHaveCount(0);
      assert.equal(
        await page.getByRole("radio", { name: "Catalog", exact: true }).count(),
        0,
      );
      await page.getByRole("radio", { name: "Examples", exact: true }).click();
      await expect(
        page.locator(
          '[data-slot="home-landing"] [data-resource-id="workspace:examples/clickhouse-cloud-stack.yaml"]',
        ),
      ).toBeVisible();
      await page
        .getByRole("radio", { name: "Components", exact: true })
        .click();
      await expect(
        page.locator(
          '[data-slot="home-landing"] [data-resource-id="workspace:examples/clickhouse-cloud-stack.yaml"]',
        ),
      ).toHaveCount(0);
      await page.getByRole("radio", { name: "All", exact: true }).click();
      const shadowProof = page.evaluate(async () => {
        const el = document.querySelector('[data-slot="browser-result"]');
        const samples = [];
        for (let i = 0; i < 25; i++) {
          const s = getComputedStyle(el);
          samples.push({ shadow: s.boxShadow, translate: s.translate });
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        return samples;
      });
      await page.locator('[data-slot="browser-result"]').first().hover();
      const frames = await shadowProof;
      assert.ok(
        new Set(frames.map((f) => f.shadow)).size > 2,
        `${theme}/${width}: shadow interpolates`,
      );
      assert.ok(
        new Set(frames.map((f) => f.translate)).size > 2,
        `${theme}/${width}: elevation interpolates`,
      );
      await page
        .getByRole("button", { name: "Explore templates", exact: true })
        .click();
      await expect(
        page.locator('[data-slot="browser-result"]').first(),
      ).toBeVisible();
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-templates.png`,
      });
      await page.goto(`${base}/#home&collection=catalog&vendor=aws`);
      await expect(
        page.locator('[data-resource-id="catalog:aws/operations/cloudwatch"]'),
      ).toBeVisible();
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-catalog.png`,
      });
      results.push({
        theme,
        width,
        overflow,
        shadowFrames: new Set(frames.map((f) => f.shadow)).size,
        elevationFrames: new Set(frames.map((f) => f.translate)).size,
      });
      await context.close();
    }
  }
  // First visit has an honest example and empty recents, rather than inventing history.
  const fresh = await browser.newContext({
    viewport: { width: 1200, height: 1000 },
  });
  const page = await fresh.newPage();
  await page.goto(`${base}/#home`);
  await expect(
    page.getByRole("heading", { name: "Welcome to Atlas", exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-slot="home-landing"]')).toContainText(
    "Diagrams and components you open will appear here.",
  );
  await page.screenshot({ path: `${evidence}/first-visit.png` });
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    `${evidence}/home-results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(JSON.stringify({ passed: results.length, errors, writes }));
} finally {
  await browser.close();
}
