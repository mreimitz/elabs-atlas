/** Read-only visual regressions against real examples; never creates or edits workspace data. */
/* global process, console, document, window, localStorage, getComputedStyle, DOMMatrix */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import {
  PACK_INIT_SCRIPT,
  THEMES,
  packFixture,
  packStarterFile,
} from "./pack-values.mjs";
const packSample = packFixture("starters.json");
const base = process.env.DIAGRAM_URL ?? "http://localhost:6181";
const evidence = process.env.UI_EVIDENCE ?? ".evidence/ui-refinement";
await mkdir(evidence, { recursive: true });
const sourcePath = packStarterFile(packSample.files.gateway);
const source = await readFile(sourcePath, "utf8");
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [];

// Canvas resolves oklch/color-mix into sRGB; alpha is composited through the real ancestors.
function contrast(selector) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (fg, bg) =>
    fg.slice(0, 3).map((c, i) => c * fg[3] + bg[i] * (1 - fg[3]));
  const luminance = (rgb) =>
    rgb
      .map((c) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      })
      .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
  return [...document.querySelectorAll(selector)]
    .filter(
      (el) => el.getBoundingClientRect().width > 0 && el.textContent.trim(),
    )
    .map((el) => {
      const chain = [];
      for (let parent = el; parent; parent = parent.parentElement)
        chain.unshift(parent);
      let bg = [255, 255, 255];
      for (const parent of chain)
        bg = over(rgba(getComputedStyle(parent).backgroundColor), bg);
      const fg = over(rgba(getComputedStyle(el).color), bg),
        l1 = luminance(fg),
        l2 = luminance(bg);
      return {
        text: el.textContent.trim().slice(0, 70),
        ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      };
    });
}
const checkContrast = async (page, selector) => {
  const pairs = await page.evaluate(contrast, selector);
  assert.ok(pairs.length > 0, "contrast sample exists");
  for (const pair of pairs)
    assert.ok(pair.ratio >= 4.5, `${pair.text}: contrast ${pair.ratio}`);
  return Math.min(...pairs.map((pair) => pair.ratio));
};
try {
  for (const theme of THEMES) {
    for (const width of [390, 900, 1600]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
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
          ["POST", "PUT", "DELETE", "PATCH"].includes(request.method()) &&
          request.url().includes("/api/workspace")
        )
          writes.push(request.url());
      });
      await page.goto(`${base}/#d/${packSample.files.gateway}`);
      await expect(
        page.getByRole("button", { name: "Step 1: CDC", exact: true }),
      ).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
        .toBe(theme);
      const frame = () =>
        page.evaluate(() => {
          const pane = document.querySelector(
              '[data-lens-pane="technical"] .react-flow',
            ),
            r = pane.getBoundingClientRect();
          const zoom = new DOMMatrix(
            pane.querySelector(".react-flow__viewport").style.transform,
          ).a;
          const rects = [
            ...pane.querySelectorAll(
              ".react-flow__node,.react-flow__edge-path",
            ),
          ]
            .map((el) => el.getBoundingClientRect())
            .filter((b) => b.width > 0 || b.height > 0);
          return {
            zoom,
            required: Math.max(32, 48 * zoom),
            margins: [
              Math.min(...rects.map((b) => b.left)) - r.left,
              r.right - Math.max(...rects.map((b) => b.right)),
              Math.min(...rects.map((b) => b.top)) - r.top,
              r.bottom - Math.max(...rects.map((b) => b.bottom)),
            ],
          };
        });
      await expect
        .poll(
          async () => {
            const f = await frame();
            return Math.min(...f.margins) - f.required;
          },
          { timeout: 15000 },
        )
        .toBeGreaterThanOrEqual(-1);
      const fitted = await frame();
      // A collapsed phone inspector is an invisible overlay; its wrapper must not paint.
      assert.equal(
        await page
          .locator('[data-slot="inspector-panel"]')
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgba(0, 0, 0, 0)",
      );
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-canvas.png`,
      });
      for (const title of ["Step 1: CDC", "Step 5: Direct Query / reload"]) {
        const trigger = page.getByRole("button", { name: title, exact: true });
        await trigger.focus();
        await expect(
          page.locator('[data-slot="edge-story-card"]'),
        ).toBeVisible();
        await page.waitForTimeout(180);
        const geometry = await page.evaluate(() => {
          const el = document.querySelector('[data-slot="edge-story-card"]'),
            card = el.getBoundingClientRect(),
            chip = el
              .querySelector('[data-slot="edge-story-chip"]')
              .getBoundingClientRect();
          const pane = document
            .querySelector('[data-lens-pane="technical"] .react-flow')
            .getBoundingClientRect();
          return {
            side: el.dataset.side,
            card: card.toJSON(),
            chip: chip.toJSON(),
            pane: pane.toJSON(),
          };
        });
        assert.ok(
          geometry.chip.left >= geometry.card.left &&
            geometry.chip.right <= geometry.card.right,
          "chip stays within card width",
        );
        const edge =
          geometry.side === "top" ? geometry.card.bottom : geometry.card.top;
        assert.ok(
          Math.abs(edge - (geometry.chip.top + geometry.chip.height / 2)) <= 1,
          "chip overlaps card by 50 percent",
        );
        assert.ok(
          geometry.card.left >= geometry.pane.left + 23 &&
            geometry.card.right <= geometry.pane.right - 23,
          "popup respects canvas boundary",
        );
        await checkContrast(
          page,
          '[data-slot="edge-story-body"] p,[data-slot="edge-story-chip"] span',
        );
        await page.screenshot({
          path: `${evidence}/${theme}-${width}-${title.startsWith("Step 1") ? "chip" : "long-chip"}.png`,
        });
        await page.locator('[data-slot="edge-story-chip"]').focus();
        await page.waitForTimeout(200);
        await expect(
          page.locator('[data-slot="edge-story-card"]'),
        ).toBeVisible();
        await page.keyboard.press("Enter");
        await page.mouse.move(width - 10, 200);
        await page.waitForTimeout(200);
        await expect(
          page.locator('[data-slot="edge-story-card"]'),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.locator('[data-slot="edge-story-card"]')).toHaveCount(
          0,
        );
        await expect(trigger).toBeFocused();
      }
      // Opening via hover must remain stable while crossing onto the overlapping card.
      if (width === 1600) {
        const trigger = page.getByRole("button", {
          name: "Step 1: CDC",
          exact: true,
        });
        await trigger.blur();
        await trigger.hover();
        await page.locator('[data-slot="edge-story-card"]').hover();
        await page.waitForTimeout(220);
        await expect(
          page.locator('[data-slot="edge-story-card"]'),
        ).toBeVisible();
        await page.keyboard.press("Escape");
      }
      if (width === 1600) {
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
        await expect(
          page.locator('[data-slot="edge-story-card"]'),
        ).toHaveAttribute("data-side", "top");
        await expect
          .poll(() =>
            page.evaluate(() => {
              const card = document
                .querySelector('[data-slot="edge-story-card"]')
                .getBoundingClientRect();
              const chip = document
                .querySelector('[data-slot="edge-story-chip"]')
                .getBoundingClientRect();
              return Math.abs(card.bottom - chip.top - chip.height / 2);
            }),
          )
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: `${evidence}/${theme}-flipped-chip.png`,
        });
        await page.keyboard.press("Escape");
        await page
          .getByRole("button", { name: "Fit view", exact: true })
          .click();
      }
      await page
        .getByRole("button", { name: "Walk through 5 steps", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "End story", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Next step", exact: true })
        .click();
      await page
        .getByRole("button", { name: "End story", exact: true })
        .click();
      await page.goto(
        `${base}/#catalog/aws/operations/cloudwatch&collection=catalog&sort=name`,
      );
      await expect(
        page
          .locator('[data-atlas-surface="preview-drawer"]')
          .getByRole("heading", { name: "Amazon CloudWatch", exact: true }),
      ).toBeVisible();
      const drawer = page.locator('[data-atlas-surface="preview-drawer"]');
      await expect(
        drawer.getByRole("button", { name: "Copy YAML", exact: true }),
      ).toBeVisible();
      const minimumContrast = await checkContrast(
        page,
        '[data-atlas-surface="preview-drawer"] p,[data-atlas-surface="preview-drawer"] h2,[data-atlas-surface="preview-drawer"] button:not([aria-label])',
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        "no horizontal page overflow",
      );
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-drawer.png`,
      });
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await page.goto(
        `${base}/#home&collection=catalog&layout=table&sort=name`,
      );
      await page
        .getByRole("button", { name: "Table view", exact: true })
        .click();
      await expect(page.locator('[data-slot="browser-table"]')).toBeVisible();
      await checkContrast(
        page,
        '[data-slot="browser-table"] p,[data-slot="browser-table"] th',
      );
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-table.png`,
      });
      await page.goto(`${base}/#settings`);
      await expect(
        page.getByRole("dialog", { name: "Settings", exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: `${evidence}/${theme}-${width}-settings.png`,
      });
      await page.keyboard.press("Escape");
      if (width === 1600) {
        for (const example of [
          "lakehouse-aws",
          packSample.ids.onprem,
          "clickhouse-cloud-stack",
        ]) {
          await page.goto(`${base}/#d/examples/${example}.yaml`);
          await expect(
            page
              .locator('[data-lens-pane="technical"] .react-flow__node')
              .first(),
          ).toBeVisible();
          for (const direction of [
            "Top to bottom (TB)",
            "Left to right (LR)",
          ]) {
            await page
              .getByRole("radio", { name: direction, exact: true })
              .click();
            await page.waitForTimeout(650);
            await expect
              .poll(async () => {
                const f = await frame();
                return Math.min(...f.margins) - f.required;
              })
              .toBeGreaterThanOrEqual(-1);
            await page
              .getByRole("button", { name: "Fit view", exact: true })
              .click();
            await expect
              .poll(async () => {
                const f = await frame();
                return Math.min(...f.margins) - f.required;
              })
              .toBeGreaterThanOrEqual(-1);
            await page.screenshot({
              path: `${evidence}/${theme}-${example}-${direction.includes("TB") ? "TB" : "LR"}.png`,
            });
          }
        }
      }
      await context.close();
      results.push({
        theme,
        width,
        fitted,
        minimumContrast,
        chipOverlap: 0.5,
        keyboard: true,
      });
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.equal(await readFile(sourcePath, "utf8"), source);
  console.log(
    `PASS ${results.length} theme/width combinations; overlap, frame clearance, contrast, keyboard, story, drawer, table and settings; no errors or writes.`,
  );
} finally {
  await writeFile(
    `${evidence}/results.json`,
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  await browser.close();
}
