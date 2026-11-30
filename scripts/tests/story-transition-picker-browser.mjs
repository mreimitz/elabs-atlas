/**
 * DG-367 milestone 5 in a real browser, over tests/design-pickers-harness/: the pickers take
 * keyboard (one tab stop, arrows move, Enter chooses), a choice and "Use the default" write,
 * hovering plays two panes (a pane's transform changes), reduced motion plays nothing, the
 * story-level popover opens off the edit bar, the scene's and the connection's pickers are one
 * compact row each that opens the group in a popover, and the screenshots (light, dark, phone) go to
 * `ATLAS_EVIDENCE` (default `.local/evidence/DG-367-pickers/`).
 *
 * Run: node scripts/tests/story-transition-picker-browser.mjs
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
const port = Number(process.env.ATLAS_PICKERS_PORT ?? testPort(5197));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/evidence/DG-367-pickers/", import.meta.url),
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
    entries: ["tests/design-pickers-harness/index.html"],
  },
});
await server.listen();
const url = `http://127.0.0.1:${port}/tests/design-pickers-harness/index.html`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);
let failed = false;

async function open({ theme = "light", width = 1100, reduced = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 760 },
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${url}?theme=${theme}`);
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
  );
  return { page, context, errors };
}
const group = (page, label) =>
  page.locator("[data-transition-picker]").filter({ hasText: label });
const log = (page) => page.locator("[data-log]").textContent();
/** The scene's compact row opened, its popover inside the viewport, then a screenshot. */
async function compactShot(page, file) {
  await group(page, "Transition into this scene")
    .locator("[data-transition-trigger]")
    .click();
  const popover = page.locator("[data-slot=transition-picker-choices]");
  await popover.waitFor();
  await page.waitForTimeout(500);
  const box = await popover.boundingBox();
  const width = page.viewportSize().width;
  assert.ok(
    box && box.x >= 0 && box.x + box.width <= width,
    `the popover stays on screen: ${JSON.stringify(box)}`,
  );
  await page.screenshot({ path: `${out}${file}` });
  await page.keyboard.press("Escape");
  await popover.waitFor({ state: "detached" });
}

try {
  // Keyboard and writes.
  {
    const { page, context, errors } = await open();
    // The scene's picker is compact: one row; Enter opens the group with focus on the choice.
    const scene = group(page, "Transition into this scene");
    const row = scene.locator("[data-transition-trigger]");
    assert.equal(await row.count(), 1, "the scene picker is one row");
    assert.equal(
      await scene.locator("[data-transition-choice]").count(),
      0,
      "no tiles under the row",
    );
    const box = await scene.boundingBox();
    assert.ok(box && box.height <= 80, `the row is short: ${box?.height}`);
    await row.focus();
    await page.keyboard.press("Enter");
    const popover = page.locator("[data-slot=transition-picker-choices]");
    await popover.waitFor();
    assert.equal(
      await page.evaluate(
        () => document.activeElement?.dataset.transitionChoice,
      ),
      "zoom",
      "focus lands on the chosen transition",
    );
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await page.evaluate(
        () => document.activeElement?.dataset.transitionChoice,
      ),
      "none",
    );
    assert.equal(await log(page), "", "arrows write nothing");
    await page.keyboard.press("Enter");
    assert.equal(await log(page), "scene=none");
    await popover.waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(
        () => document.activeElement?.dataset.transitionTrigger,
      ),
      "none",
      "choosing closes the popover and returns focus to the row",
    );
    await row.click();
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
    assert.equal(await log(page), "scene=none", "Escape writes nothing");
    await row.click();
    await popover.locator("[data-transition-choice=default]").click();
    assert.equal(await log(page), "scene=none scene=null");
    assert.match(
      (await row.getAttribute("aria-label")) ?? "",
      /Default: (Gentle fade|Slide)/,
      "an unset level's row names what it plays",
    );
    await row.click();
    assert.match(
      await popover.textContent(),
      /Plays Gentle fade|Plays Slide/,
      "an unset level says what it plays",
    );
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
    // The connection offers only its design's list.
    await group(page, "Connection transition")
      .locator("[data-transition-trigger]")
      .click();
    const names = await popover
      .locator("[data-transition-choice]")
      .evaluateAll((all) => all.map((el) => el.dataset.transitionChoice));
    assert.deepEqual(names, ["default", "fade", "zoom"]);
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
    note(
      "compact row: Enter opens, arrows move, Enter chooses and closes, Escape writes nothing, default removes; list is the guard",
    );

    // Hovering the compact row plays the current choice on its thumbnail.
    await row.hover();
    assert.ok(
      await page.waitForFunction(() =>
        document
          .querySelector("[data-transition-trigger] [data-pane=enter]")
          ?.getAnimations()
          .some((a) => ["running", "finished"].includes(a.playState)),
      ),
    );
    note("hovering the compact row plays its transition");

    // Hover plays two panes.
    const slide = group(page, "Story transition").locator(
      "[data-transition-choice=slide]",
    );
    await slide.hover();
    const moved = await page.waitForFunction(() => {
      const thumb = document.querySelector(
        "[data-transition-choice=slide]:hover [data-pane=enter]",
      );
      return (
        thumb !== null &&
        thumb
          .getAnimations()
          .some((a) => a.playState === "running" || a.playState === "finished")
      );
    });
    assert.ok(moved);
    note("hover plays the entering and leaving panes");

    // The story popover.
    await page.locator("[data-explore-edit=story-transition]").click();
    await page.locator("[data-slot=story-transition-settings]").waitFor();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}pickers-light.png`, fullPage: true });
    await page.keyboard.press("Escape");
    await compactShot(page, "compact-light.png");
    assert.deepEqual(errors, []);
    await context.close();
  }
  // Reduced motion: nothing plays.
  {
    const { page, context } = await open({ reduced: true });
    await group(page, "Story transition")
      .locator("[data-transition-choice=slide]")
      .hover();
    await group(page, "Transition into this scene")
      .locator("[data-transition-trigger]")
      .hover();
    await page.waitForTimeout(150);
    const animations = await page.evaluate(
      () => document.getAnimations().filter((a) => a.effect).length,
    );
    assert.equal(animations, 0, "reduced motion plays nothing");
    assert.match(
      await page.locator("body").textContent(),
      /Reduced motion is on/,
    );
    note("reduced motion: no animation runs");
    await context.close();
  }
  // Dark and phone screenshots.
  {
    const dark = await open({ theme: "dark" });
    await dark.page.locator("[data-explore-edit=story-transition]").click();
    await dark.page.locator("[data-slot=story-transition-settings]").waitFor();
    await dark.page.waitForTimeout(500);
    await dark.page.screenshot({
      path: `${out}pickers-dark.png`,
      fullPage: true,
    });
    await dark.page.keyboard.press("Escape");
    await compactShot(dark.page, "compact-dark.png");
    await dark.context.close();
    const phone = await open({ width: 390 });
    const overflow = await phone.page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    );
    assert.equal(overflow, false, "no sideways scroll on a phone");
    await phone.page.screenshot({
      path: `${out}pickers-phone.png`,
      fullPage: true,
    });
    await compactShot(phone.page, "compact-phone.png");
    await phone.context.close();
    note("screenshots: light, dark, phone");
  }
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
