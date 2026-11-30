/**
 * DG-364 browser test: the presenter view on the presenter harness (no audience window).
 * - One step to end: with `onClose`, one activation of End story (a click or the key on the
 *   focused control) ends the session and closes; without it the ended state stays.
 * - Diagrams fitted to the stage: on a diagram scene the live stage is a 16:9 box fitted inside
 *   its pane (the whole diagram, never cropped, at any pane shape), and the scene fills it.
 *
 * Run: node scripts/tests/story-present-fit-browser.mjs
 * Screenshots (light and dark, 1280 and 390) go to ATLAS_EVIDENCE (default .local/evidence/DG-364/presenter/).
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_PRESENT_FIT_PORT ?? testPort(5196));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/evidence/DG-364/presenter/", import.meta.url),
  )
).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/present-harness/presenter.html"],
  },
});
await server.listen();
const base = `http://127.0.0.1:${port}/tests/story-player/present-harness/`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

async function open(viewport, q = {}, hash = "#story/concept") {
  const ctx = await browser.newContext({ viewport });
  const errors = [];
  ctx.on("page", (p) =>
    p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`)),
  );
  const page = await ctx.newPage();
  const params = new URLSearchParams({ theme: "light", ...q });
  await page.goto(`${base}presenter.html?${params}${hash}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  await page.evaluate(() => window.presentHarness.idle());
  return { ctx, page, errors };
}
const snap = (page) => page.evaluate(() => window.presentHarness.snapshot());
const dataset = (page, key) =>
  page.evaluate((key) => document.documentElement.dataset[key], key);

try {
  // One step to end, by click and by key.
  for (const how of ["click", "key"]) {
    const { ctx, page, errors } = await open(
      { width: 1280, height: 800 },
      { close: "1" },
    );
    const end = page.locator('[data-present-control="end"]');
    assert.equal(await dataset(page, "closed"), undefined);
    if (how === "click") await end.click();
    else {
      await end.focus();
      await page.keyboard.press("Enter");
    }
    await page.evaluate(() => window.presentHarness.idle());
    assert.equal((await snap(page)).ended, true, `${how}: the session ended`);
    assert.equal(await dataset(page, "ended"), "1", `${how}: onEnd called`);
    assert.equal(
      await dataset(page, "closed"),
      "1",
      `${how}: one activation closes the presenter`,
    );
    assert.deepEqual(errors, []);
    await ctx.close();
    note(`one step to end by ${how}: ended and closed after one activation`);
  }
  {
    const { ctx, page } = await open({ width: 1280, height: 800 });
    await page.locator('[data-present-control="end"]').click();
    await page.evaluate(() => window.presentHarness.idle());
    assert.equal((await snap(page)).ended, true);
    assert.equal(await dataset(page, "closed"), undefined);
    assert.equal(
      await page.locator('[data-present-control="end"]').count(),
      1,
      "a host that cannot close keeps the ended state",
    );
    await ctx.close();
    note("without onClose the presenter stays in the ended state");
  }

  // Diagrams fitted to the stage.
  const sizes = [
    { width: 1280, height: 800 },
    { width: 1000, height: 1100 },
    { width: 1600, height: 560 },
  ];
  for (const viewport of sizes) {
    const { ctx, page, errors } = await open(
      viewport,
      {},
      "#story/concept/s-overview",
    );
    await page.evaluate(() => window.presentHarness.explore("cn-arch"));
    await page.evaluate(() => window.presentHarness.idle());
    assert.equal((await snap(page)).scene, "s-arch");
    const m = await page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      const frame = document.querySelector('[data-slot="present-stage-frame"]');
      const stage = document.querySelector('[data-slot="present-stage"]');
      const scene = stage.querySelector(
        '[data-slot="stand-in"][data-scene-type="diagram"]',
      );
      return {
        frame: box(frame),
        stage: box(stage),
        scene: scene ? box(scene) : null,
      };
    });
    const at = `${viewport.width}x${viewport.height}`;
    const tol = 1.5;
    assert.ok(m.stage.w > 200, `${at}: the stage has a size`);
    assert.ok(
      Math.abs(m.stage.w / m.stage.h - 16 / 9) < 0.02,
      `${at}: the stage is 16:9 (${m.stage.w}x${m.stage.h})`,
    );
    assert.ok(
      m.stage.x >= m.frame.x - tol &&
        m.stage.y >= m.frame.y - tol &&
        m.stage.x + m.stage.w <= m.frame.x + m.frame.w + tol &&
        m.stage.y + m.stage.h <= m.frame.y + m.frame.h + tol,
      `${at}: the whole stage sits inside its pane`,
    );
    assert.ok(
      Math.abs(m.stage.w - m.frame.w) < tol ||
        Math.abs(m.stage.h - m.frame.h) < tol,
      `${at}: the stage is as large as the pane allows`,
    );
    assert.ok(m.scene, `${at}: the diagram scene is drawn`);
    if (m.scene)
      assert.ok(
        Math.abs(m.scene.w - m.stage.w) < 2 + tol &&
          Math.abs(m.scene.h - m.stage.h) < 2 + tol,
        `${at}: the scene fills the stage`,
      );
    assert.deepEqual(errors, []);
    await ctx.close();
    note(
      `diagram scene at ${at}: the stage is 16:9, inside its pane, as large as fits`,
    );
  }

  // Evidence: the presenter on the diagram scene, light and dark, 1280 and 390.
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ]) {
      const { ctx, page } = await open(
        { width, height },
        { theme },
        "#story/concept/s-overview",
      );
      await page.evaluate(() => window.presentHarness.explore("cn-arch"));
      await page.evaluate(() => window.presentHarness.idle());
      await page.screenshot({
        path: `${out}presenter-diagram-${theme}-${width}.png`,
        animations: "disabled",
        mask: [page.locator('[data-slot="present-timer"]')],
      });
      await ctx.close();
    }
  note("evidence screenshots written");
} finally {
  await browser.close();
  await server.close();
}
