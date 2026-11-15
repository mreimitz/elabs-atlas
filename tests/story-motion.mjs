/** Read-only story motion checks with full and reduced motion in both themes. */
/* global process, console, document, localStorage, getComputedStyle, requestAnimationFrame, performance */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { PACK_INIT_SCRIPT, THEMES, packFixture } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";
const packSample = packFixture("starters.json");
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().devPort}`;
const evidence = process.env.MOTION_EVIDENCE ?? ".evidence/story-motion";
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [];
try {
  for (const theme of THEMES) {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const context = await browser.newContext({
        viewport: { width: 1600, height: 1000 },
        reducedMotion,
      });
      await context.addInitScript(PACK_INIT_SCRIPT);
      await context.addInitScript((theme) => {
        localStorage.setItem(globalThis.__atlasPack.themeKey, theme);
        localStorage.removeItem("brand-ui-theme-system");
      }, theme);
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (
          ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
          request.url().includes("/api/workspace")
        )
          writes.push(request.url());
      });
      await page.goto(`${base}/#d/${packSample.files.gateway}`);
      const trigger = page.getByRole("button", {
        name: "Step 1: CDC",
        exact: true,
      });
      await expect(trigger).toBeVisible();
      await page.waitForTimeout(650);
      const samplesPromise = page.evaluate(
        () =>
          new Promise((resolve) => {
            const samples = [];
            let start;
            const frame = () => {
              const card = document.querySelector(
                '[data-slot="edge-story-card"][data-state="open"]',
              );
              if (card) {
                start ??= performance.now();
                const chip = card.querySelector(
                  '[data-slot="edge-story-chip"]',
                );
                const body = card.querySelector(
                  '[data-slot="edge-story-body"]',
                );
                const r = card.getBoundingClientRect();
                samples.push({
                  time: performance.now() - start,
                  opacity: Number(getComputedStyle(card).opacity),
                  width: chip.getBoundingClientRect().width,
                  x: r.x,
                  y: r.y,
                  bodyTransform: getComputedStyle(body).transform,
                  duration: getComputedStyle(card).animationDuration,
                });
                if (performance.now() - start > 450) {
                  resolve(samples);
                  return;
                }
              }
              requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          }),
      );
      await trigger.hover();
      const samples = await samplesPromise;
      assert.ok(samples.length > 5);
      const opacity = samples.filter((s) => s.opacity > 0 && s.opacity < 1);
      const finalWidth = samples.at(-1).width;
      const width = samples.filter(
        (s) => s.width > 24.1 && s.width < finalWidth - 0.1,
      );
      if (reducedMotion === "no-preference") {
        assert.ok(
          opacity.length >= 3,
          "surface fades across multiple rendered frames",
        );
        assert.ok(
          width.length >= 3,
          "chip expands across multiple rendered frames",
        );
        assert.ok(
          samples.some(
            (s) =>
              s.bodyTransform !== "none" &&
              !s.bodyTransform.endsWith(", 0, 0)"),
          ),
          "inner body gently settles",
        );
        assert.ok(
          parseFloat(samples[0].duration) >= 0.16,
          "motion uses shared full durations",
        );
      } else {
        assert.ok(
          parseFloat(samples[0].duration) < 0.001,
          "OS reduced motion minimizes duration",
        );
      }
      const settled = samples.slice(2);
      assert.ok(
        Math.max(...settled.map((s) => s.x)) -
          Math.min(...settled.map((s) => s.x)) <
          0.5,
        "card horizontal anchor is stationary while animating",
      );
      assert.ok(
        Math.max(...settled.map((s) => s.y)) -
          Math.min(...settled.map((s) => s.y)) <
          0.5,
        "card vertical anchor is stationary while animating",
      );
      const card = page.locator(
        '[data-slot="edge-story-card"][data-state="open"]',
      );
      await card.hover();
      await page.waitForTimeout(250);
      await expect(card).toBeVisible();
      const chip = page.getByRole("button", {
        name: "Keep step 1 details open",
        exact: true,
      });
      await chip.focus();
      await page.keyboard.press("Enter");
      await page.mouse.move(350, 320);
      await page.waitForTimeout(350);
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await page.waitForTimeout(350);
      await expect(page.locator('[data-slot="edge-story-card"]')).toHaveCount(
        0,
      );
      await trigger.blur();
      await page.mouse.move(350, 320);
      await trigger.hover();
      await expect(card).toBeVisible();
      await page.waitForTimeout(350);
      await page.mouse.move(350, 320);
      if (reducedMotion === "no-preference")
        await expect(
          page.locator('[data-slot="edge-story-card"][data-state="closed"]'),
        ).toBeVisible();
      await expect(page.locator('[data-slot="edge-story-card"]')).toHaveCount(
        0,
      );
      await page.screenshot({
        path: `${evidence}/${theme}-${reducedMotion}.png`,
      });
      results.push({
        theme,
        reducedMotion,
        samples,
        opacityFrames: opacity.length,
        expansionFrames: width.length,
      });
      for (const viewportWidth of [390, 1600]) {
        await page.setViewportSize({ width: viewportWidth, height: 1000 });
        await page.waitForTimeout(650);
        await page
          .getByRole("button", {
            name: "Step 5: Direct Query / reload",
            exact: true,
          })
          .focus();
        await expect(card).toBeVisible();
        await page.waitForTimeout(350);
        const geometry = await page.evaluate(() => {
          const card = document.querySelector('[data-slot="edge-story-card"]');
          const r = card.getBoundingClientRect();
          const chip = card
            .querySelector('[data-slot="edge-story-chip"]')
            .getBoundingClientRect();
          return {
            left: chip.left - r.left,
            right: r.right - chip.right,
            overlap: Math.abs(
              (card.dataset.side === "top" ? r.bottom : r.top) -
                chip.top -
                chip.height / 2,
            ),
          };
        });
        assert.ok(
          geometry.left >= 0 && geometry.right >= 0,
          "long expanded chip remains inside card",
        );
        assert.ok(
          geometry.overlap <= 1,
          "long chip retains exact half overlap",
        );
        await page.screenshot({
          path: `${evidence}/${theme}-${reducedMotion}-${viewportWidth}-long.png`,
        });
        await page.keyboard.press("Escape");
        await expect(page.locator('[data-slot="edge-story-card"]')).toHaveCount(
          0,
        );
      }
      const pane = await page
        .locator('[data-lens-pane="technical"] .react-flow__pane')
        .boundingBox();
      await page.mouse.move(pane.x + pane.width / 2, pane.y + 160);
      await page.mouse.down();
      await page.mouse.move(pane.x + pane.width / 2, pane.y + 300, {
        steps: 10,
      });
      await page.mouse.up();
      await page
        .getByRole("button", {
          name: "Step 3: Transform in Snowflake",
          exact: true,
        })
        .focus();
      await expect(card).toHaveAttribute("data-side", "top");
      await page.waitForTimeout(350);
      const flipOverlap = await page.evaluate(() => {
        const r = document
          .querySelector('[data-slot="edge-story-card"]')
          .getBoundingClientRect();
        const chip = document
          .querySelector('[data-slot="edge-story-chip"]')
          .getBoundingClientRect();
        return Math.abs(r.bottom - chip.top - chip.height / 2);
      });
      assert.ok(
        flipOverlap <= 1,
        "upward collision retains exact half overlap",
      );
      await page.screenshot({
        path: `${evidence}/${theme}-${reducedMotion}-flipped.png`,
      });
      await page.keyboard.press("Escape");
      await context.close();
    }
  }
  assert.deepEqual(errors, [], "no browser runtime errors");
  assert.deepEqual(writes, [], "no workspace mutation requests");
  await writeFile(
    `${evidence}/results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(
    "PASS: story motion, stationary geometry, pointer handoff, pinning, Escape and reduced motion in both themes.",
  );
} finally {
  await browser.close();
}
