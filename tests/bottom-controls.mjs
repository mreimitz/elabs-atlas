/** Read-only responsive bottom-row proof against the local managed app. */
/* global localStorage, sessionStorage, document, getComputedStyle, window */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { PACK_INIT_SCRIPT, THEMES } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";

const manifest = JSON.parse(
  await readFile(process.env.REVIEW_MANIFEST, "utf8"),
);
const out = process.env.UI_EVIDENCE ?? "/tmp/atlas-bottom-controls";
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().dockerPort}`;
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const errors = [],
  writes = [],
  results = [];
let activePage;
const slot = (page, name) =>
  page.locator(`[data-slot="${name}"]:visible`).first();
async function row(page, active, open = false) {
  // One legend panel: its header row is the toggle and it opens upward.
  const legend = slot(page, "diagram-legend");
  const middle = active
    ? slot(page, "story-controls")
    : slot(page, "story-start");
  const zoom = slot(page, "zoom-controls");
  await expect(legend).toBeVisible();
  await expect(middle).toBeVisible();
  await expect(zoom).toBeVisible();
  await expect
    .poll(async () => {
      const [a, b, c, lift] = await Promise.all([
        legend.boundingBox(),
        middle.boundingBox(),
        zoom.boundingBox(),
        legend.evaluate((el) => parseFloat(getComputedStyle(el).bottom) || 0),
      ]);
      if (!a || !b || !c) return false;
      return (
        Math.abs(a.y + a.height + lift - b.y - b.height) < 2 &&
        Math.abs(c.y + c.height - b.y - b.height) < 2 &&
        (open || Math.abs(a.height - 40) < 2) &&
        Math.abs(b.height - 40) < 2 &&
        Math.abs(c.height - 40) < 2 &&
        // A crowding legend steps up a row; otherwise it sits beside playback.
        (lift > 0 ? a.y + a.height <= b.y - 3 : b.x >= a.x + a.width + 3) &&
        b.x + b.width <= c.x - 3
      );
    })
    .toBe(true);
  const bounds = await middle.boundingBox();
  assert.ok(
    bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width,
  );
  for (const button of await zoom.locator("button").all())
    assert.ok(Math.abs((await button.boundingBox()).height - 40) < 2);
  if (active) {
    for (const label of ["Previous step", "Play story", "Next step"])
      await expect(
        page.getByRole("button", { name: label, exact: true }),
      ).toBeInViewport();
    const actions = page.getByRole("button", {
      name: "Story actions",
      exact: true,
    });
    if (await actions.isVisible()) await expect(actions).toBeInViewport();
    await expect(
      slot(page, "story-reading-panel").locator("button"),
    ).toHaveCount(0);
    const caption = await slot(page, "story-caption").boundingBox();
    assert.ok(
      caption && caption.y + caption.height <= bounds.y + 1,
      "caption opens above controls",
    );
  }
  return bounds;
}
try {
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(PACK_INIT_SCRIPT);
    await context.addInitScript((theme) => {
      localStorage.setItem(globalThis.__atlasPack.preferenceKey, theme);
      sessionStorage.setItem("diagram-legend-open", "false");
    }, theme);
    const page = await context.newPage();
    activePage = page;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) &&
        /\/api\/v1\/documents(?:\/|\?)/.test(r.url())
      )
        writes.push(r.url());
    });
    for (const entry of manifest) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${base}/#m/doc/${entry.documentId}`);
      await expect(slot(page, "diagram-title")).toBeVisible({ timeout: 30000 });
      await expect(slot(page, "diagram-title")).toContainText(
        entry.title.split("—").at(-1).trim(),
        { timeout: 30000 },
      );
      await expect(
        page.locator(".react-flow__node:visible").first(),
      ).toBeVisible({ timeout: 30000 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [1440, 900, 500, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const idle = await row(page, false);
        const nav = slot(page, "canvas-navigation");
        const map = nav.locator(".react-flow__minimap");
        // Owner, 2026-10-11: no 100% row, and no map while the whole diagram shows.
        await expect(
          page.getByRole("button", { name: "Read at 100 percent" }),
        ).toHaveCount(0);
        // A resize keeps the camera, so fit before expecting the whole diagram.
        await nav.getByRole("button", { name: "Fit view" }).click();
        await expect(map).toBeHidden();
        if (width >= 900) {
          await expect(async () => {
            await nav.getByRole("button", { name: "Zoom in" }).click();
            await expect(map).toBeVisible({ timeout: 1000 });
          }).toPass({ timeout: 15000 });
          await nav.getByRole("button", { name: "Fit view" }).click();
          await expect(map).toBeHidden();
          await row(page, false);
        }
        const header = await slot(page, "diagram-legend-trigger").evaluate(
          (el) => {
            const rect = el.getBoundingClientRect(),
              style = getComputedStyle(el);
            return (
              el.textContent.trim() === "Legend" &&
              el.querySelector("svg") !== null &&
              style.justifyContent === "space-between" &&
              style.alignItems === "center" &&
              rect.height === 40
            );
          },
        );
        assert.ok(header, "legend header names it and holds the arrow");
        // With the documentation open, the legend takes the title's width where it
        // fits beside the navigation corner.
        await page
          .getByRole("button", { name: "Expand documentation", exact: true })
          .click();
        await expect
          .poll(async () => {
            const [l, t, n] = await Promise.all([
              slot(page, "diagram-legend").boundingBox(),
              slot(page, "diagram-title").boundingBox(),
              nav.boundingBox(),
            ]);
            return (
              Boolean(l && t && n) &&
              l.x + l.width <= n.x - 3 &&
              (width < 900 || Math.abs(l.width - t.width) < 2)
            );
          })
          .toBe(true);
        await page
          .getByRole("button", { name: "Collapse documentation", exact: true })
          .click();
        await slot(page, "story-start").click();
        const playing = await row(page, true);
        assert.ok(
          Math.abs(idle.y - playing.y) < 2,
          "starting story never lifts controls",
        );
        const legend = slot(page, "diagram-legend-trigger");
        await legend.click();
        await expect(legend).toHaveAttribute("aria-expanded", "true");
        await expect(slot(page, "diagram-legend-content")).toBeVisible();
        await expect(
          slot(page, "diagram-legend").getByText("Symbols", { exact: true }),
        ).toHaveCount(0);
        await row(page, true, true);
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
          )
          .toBe(true);
        await page.screenshot({
          path: `${out}/${entry.kind}-${theme}-${width}.png`,
        });
        await legend.click();
        const end = page.getByRole("button", {
          name: "End story",
          exact: true,
        });
        if (await end.isVisible()) await end.click();
        else {
          await page
            .getByRole("button", { name: "Story actions", exact: true })
            .click();
          await page
            .getByRole("menuitem", { name: "End story", exact: true })
            .click();
        }
        await row(page, false);
        results.push({ kind: entry.kind, theme, width, aligned: true });
      }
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
} catch (error) {
  await activePage?.screenshot({ path: `${out}/failure.png` }).catch(() => {});
  await writeFile(
    `${out}/failure.json`,
    JSON.stringify({ message: error.message, errors, writes }, null, 2),
  );
  throw error;
} finally {
  await browser.close();
}
