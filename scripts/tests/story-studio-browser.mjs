// DG-293 S1: the story studio in a real browser, on the harness tests/story-player/studio-harness/
// served by a throwaway Vite server (port 5302 + the local testPortOffset, ATLAS_STORY_STUDIO_PORT).
//
// - Gate 5 in the browser: dragging a card writes a layout move only (the slides are unchanged).
// - Criterion 14: at 360 x 740 the outline is the surface, the map is read-only with "Open on a
//   larger screen", and neither scrolls sideways.
// - The first view (B3): stop 1's card lies fully inside the map, at a readable size, on a laptop
//   pane and on a phone.
// - Edge lanes (B6): the go-to runs on its own lane, its path clear of every explore label; each
//   label's meaning word shows whole, and the author's label shows in full on hover.
// - Gate 9: a complete insertion, reorder and rename with the keyboard and the outline alone,
//   recorded (ATLAS_STORY_STUDIO_SHOTS=<dir> keeps the video as gate9-keyboard-outline.webm).
// - Criterion 14 (S3): at 360 x 740, light and dark, taps on the outline's row buttons insert,
//   reorder (at once, no Confirm: DG-365) and rename; no sideways page scroll.
// - Read only: every editing control disabled and labelled, no write.
// - No page or console error in light or dark.
// - ATLAS_STORY_STUDIO_SHOTS=<dir> saves the review set: empty, populated (pilot), focused
//   section, a reorder made, untitled scene, phone outline and map (390 wide), each in light
//   and dark.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_STUDIO_PORT ?? testPort(5302));
const shots = process.env.ATLAS_STORY_STUDIO_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const pilot = await readFile(
  testFixturePath("tests/fixtures/presentations/pilot-ai-analysis.md"),
  "utf8",
);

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
    entries: ["tests/story-player/studio-harness/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/index.html`;
const browser = await chromium.launch();
let failed = false;

async function open({
  width = 1440,
  height = 900,
  query = "",
  touch = false,
  video = null,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(touch ? { hasTouch: true } : {}),
    ...(video ? { recordVideo: { dir: video, size: { width, height } } } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // The first load waits for Vite's cold dependency optimisation.
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector('[data-slot="story-studio"]');
  await page.waitForTimeout(400);
  return { page, errors, context };
}

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

const body = (text) => text.slice(text.indexOf("\n---\n", 4));

await check(
  "gate 5: dragging a card writes only its layout entry",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    // The first view starts at stop 1; selecting the row frames the card, as an author would.
    await page.locator('[data-outline-id="s-layer"]').click();
    await page.waitForTimeout(400);
    const card = page.locator('.react-flow__node[data-id="s-layer"]');
    const box = await card.boundingBox();
    assert.ok(box, "the card is drawn");
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + 140, {
      steps: 8,
    });
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + 260, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const edits = await page.evaluate(() => window.harness.edits);
    assert.equal(edits.length, 1, "one write");
    assert.match(
      edits[0],
      /\n {2}layout:\n {4}s-layer: \{x: -?\d+, y: -?\d+\}\n---\n/,
    );
    assert.match(edits[0], /id: rt-default/);
    // DG-462: the first envelope moves the hidden slides to a Backup route; only their
    // hidden=true tokens leave the slides.
    assert.match(
      edits[0],
      /- id: rt-backup\n {6}title: "Backup"\n {6}stops:\n {8}- s-appendix\n {8}- s-reason-1\n {8}- s-reason-2\n {8}- s-cost\n {8}- s-estate\n {8}- s-paths\n/,
    );
    assert.equal(
      body(edits[0]),
      body(pilot).replaceAll(" hidden=true}", "}"),
      "the slides lose only hidden=true",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "outline: a click, Enter or Space on a row selects it and brings its card whole into view by the smallest move, its row's height unchanged (N4); the row keeps focus",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    /** The card's box in the map's own coordinates, in screen pixels. */
    const where = (id) =>
      page.evaluate((id) => {
        const map = document
          .querySelector('[data-slot="studio-map"] .react-flow')
          .getBoundingClientRect();
        const card = document
          .querySelector(`.react-flow__node[data-id="${id}"]`)
          .getBoundingClientRect();
        return {
          left: Math.round(card.left - map.left),
          right: Math.round(map.right - card.right),
          top: Math.round(card.top - map.top),
          bottom: Math.round(map.bottom - card.bottom),
        };
      }, id);
    const focused = () =>
      page.evaluate(
        () => document.activeElement?.getAttribute("data-outline-id") ?? null,
      );
    let moved = 0;
    for (const [id, act] of [
      ["s-end", (row) => row.click()],
      [
        "s-different",
        (row) => row.focus().then(() => page.keyboard.press("Enter")),
      ],
      ["s-yours", (row) => row.focus().then(() => page.keyboard.press(" "))],
    ]) {
      const row = page.locator(`[data-outline-id="${id}"]`);
      const before = await where(id);
      await act(row);
      await page.waitForTimeout(450);
      assert.equal(await row.getAttribute("aria-selected"), "true", id);
      assert.equal(await focused(), id, `the ${id} row keeps focus`);
      const after = await where(id);
      const whole =
        after.left >= 0 &&
        after.right >= 0 &&
        after.top >= 0 &&
        after.bottom >= 0;
      assert.ok(whole, `${id} shows whole: ${JSON.stringify(after)}`);
      // The row was in view top to bottom: only the sideways move it needed, never a re-centre
      // that opens a blank band above the row.
      if (before.top >= 0 && before.bottom >= 0)
        assert.ok(
          Math.abs(after.top - before.top) <= 2,
          `${id} keeps its height on screen: top ${before.top}px, then ${after.top}px`,
        );
      if (before.left < 0 || before.right < 0) {
        moved++;
        assert.ok(
          Math.min(after.left, after.right) <= 20,
          `${id} moved only as far as the 16px margin: ${JSON.stringify(after)}`,
        );
      }
    }
    assert.ok(moved > 0, "at least one row's card lay outside the view");
    assert.deepEqual(await page.evaluate(() => window.harness.edits), []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a selected card near the edge stays whole in view when the panel opens and narrows the map (P11)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=pilot" });
    const map = page.locator('[data-slot="studio-map"] .react-flow');
    const card = (id) => page.locator(`.react-flow__node[data-id="${id}"]`);
    // The card 1 frames is selected from the outline, the panel closed.
    const target = "s-layer";
    await page.locator(`[data-outline-id="${target}"]`).click();
    await page.waitForTimeout(450);
    if (await page.locator('[data-slot="studio-panel"]').count()) {
      await page.locator('[data-slot="studio-panel-toggle"]').click();
      await page.waitForTimeout(300);
    }
    assert.equal(await page.locator('[data-slot="studio-panel"]').count(), 0);
    // Drag the empty map until the card stands against the right edge, as an author pans.
    const box = await map.boundingBox();
    const at = await card(target).boundingBox();
    const grip = await page.evaluate(() => {
      const r = document
        .querySelector('[data-slot="studio-map"] .react-flow')
        .getBoundingClientRect();
      for (let y = r.bottom - 30; y > r.top + 30; y -= 20)
        for (let x = r.left + 30; x < r.left + 300; x += 20) {
          const hit = document.elementFromPoint(x, y);
          if (hit?.classList.contains("react-flow__pane")) return { x, y };
        }
      return null;
    });
    assert.ok(grip, "an empty spot of the map to drag");
    const shift = box.x + box.width - 24 - (at.x + at.width);
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + shift, grip.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const near = await card(target).boundingBox();
    assert.ok(
      near.x + near.width > box.x + box.width - 60,
      `the card stands against the right edge before the panel opens: ${Math.round(near.x + near.width)} of ${Math.round(box.x + box.width)}`,
    );
    assert.equal(
      await page
        .locator(`[data-outline-id="${target}"]`)
        .getAttribute("aria-selected"),
      "true",
    );
    await page.locator('[data-slot="studio-panel-toggle"]').click();
    await page.locator('[data-slot="studio-panel"]').waitFor();
    await page.waitForTimeout(700);
    const pane = await map.boundingBox();
    const shown = await card(target).boundingBox();
    assert.ok(
      shown.x + shown.width <= pane.x + pane.width + 1 && shown.x >= pane.x - 1,
      `the card stays whole beside the panel: card ${Math.round(shown.x)} to ${Math.round(shown.x + shown.width)}, map ${Math.round(pane.x)} to ${Math.round(pane.x + pane.width)}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const [name, size] of [
  ["laptop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
]) {
  await check(
    `first view (${name}): stop 1's card lies fully inside the map at a readable size`,
    async () => {
      const phone = name === "phone";
      const { page, errors, context } = await open({
        ...size,
        query: `fixture=pilot${phone ? "&phone=1" : ""}`,
      });
      if (phone)
        await page
          .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
          .click();
      await page.waitForTimeout(400);
      const map = await page
        .locator('[data-slot="studio-map"] .react-flow')
        .boundingBox();
      const card = await page
        .locator('.react-flow__node[data-id="s-cover"]')
        .boundingBox();
      assert.ok(map && card, "the map and stop 1 are drawn");
      assert.ok(
        card.x >= map.x &&
          card.y >= map.y &&
          card.x + card.width <= map.x + map.width &&
          card.y + card.height <= map.y + map.height,
        `stop 1 ${JSON.stringify(card)} inside the map ${JSON.stringify(map)}`,
      );
      // The map opens fitted, never below the studio's readable zoom (owner decision 2026-11-07:
      // 0.8, titles about 11px).
      // Rounded: at exactly 0.8 the browser measures 102.39996px for 102.4.
      assert.ok(
        Math.round(card.height) >= Math.round(286 * 0.8),
        `card ${card.height}px tall`,
      );
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
await check(
  "edge lanes: the go-to path clears every explore label; meanings show whole; hover shows the full label",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await page.locator('[data-slot="studio-edge-label"]').first().waitFor();
    const hits = await page.evaluate(() => {
      const path = document.querySelector(
        '.react-flow__edge[data-id="cn-short"] path.react-flow__edge-path',
      );
      if (!path) return "no go-to path";
      const labels = [
        ...document.querySelectorAll(
          '[data-slot="studio-edge-label"][data-edge-kind="explore"]',
        ),
      ].map((l) => l.getBoundingClientRect());
      if (!labels.length) return "no explore label";
      const matrix = path.getScreenCTM();
      const out = [];
      const length = path.getTotalLength();
      for (let at = 0; at <= length; at += 2) {
        const p = path.getPointAtLength(at).matrixTransform(matrix);
        for (const r of labels)
          if (
            p.x >= r.left - 2 &&
            p.x <= r.right + 2 &&
            p.y >= r.top - 2 &&
            p.y <= r.bottom + 2
          )
            out.push([Math.round(p.x), Math.round(p.y)]);
      }
      return out;
    });
    assert.deepEqual(hits, [], "the go-to path crosses no explore label");
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="studio-edge-meaning"]')]
        .filter((m) => m.scrollWidth > m.clientWidth + 1)
        .map((m) => m.textContent),
    );
    assert.deepEqual(clipped, [], "no meaning word is cut off");
    const label = page.locator(
      '[data-slot="studio-edge-label"][data-edge-id="cn-arch"]',
    );
    await label.hover();
    await page.waitForTimeout(100);
    const full = await label
      .locator('[data-slot="studio-edge-text"]')
      .evaluate((t) => t.scrollWidth <= t.clientWidth + 1);
    assert.equal(full, true, "the full label shows on hover");
    if (shots) await page.screenshot({ path: `${shots}/edge-hover-light.png` });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
for (const theme of ["light", "dark"]) {
  await check(
    `criterion 14 (${theme}): a phone shows the outline; the map is read-only; no sideways scroll`,
    async () => {
      const { page, errors, context } = await open({
        width: 360,
        height: 740,
        query: `fixture=pilot&phone=1&theme=${theme}`,
      });
      await page
        .locator('[data-slot="studio-outline-pane"] [role="tree"]')
        .waitFor();
      const wide = () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
      assert.equal(await wide(), false, "the outline does not scroll sideways");
      if (shots)
        await page.screenshot({ path: `${shots}/phone-outline-${theme}.png` });
      await page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .click();
      await page
        .locator('[data-slot="studio-map"][data-read-only="true"]')
        .waitFor();
      await page.locator('[data-slot="studio-map-notice"]').waitFor();
      assert.equal(await wide(), false, "the map does not scroll sideways");
      const card = page.locator('.react-flow__node[data-id="s-layer"]');
      const box = await card.boundingBox();
      if (box) {
        await page.mouse.move(box.x + 20, box.y + 20);
        await page.mouse.down();
        await page.mouse.move(box.x + 40, box.y + 120, { steps: 6 });
        await page.mouse.up();
      }
      assert.deepEqual(
        await page.evaluate(() => window.harness.edits),
        [],
        "the phone map never writes",
      );
      if (shots)
        await page.screenshot({ path: `${shots}/phone-map-${theme}.png` });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `review set (${theme}): empty, populated, focused section, a reorder made`,
    async () => {
      for (const [name, query] of [
        ["empty", "fixture=empty"],
        ["populated", "fixture=pilot"],
        ["mixed-expanded", "fixture=mixed"],
        ["focused-section", "fixture=nested&focus=se-core,se-inner"],
        ["reordered", "fixture=pilot&reorder=1"],
        ["untitled-scene", "fixture=pilot&select=s-end"],
        ["phone-390-outline", "fixture=pilot&phone=1&select=s-end"],
        ["phone-390-map", "fixture=pilot&phone=1"],
      ]) {
        const phone = name.startsWith("phone");
        const { page, errors, context } = await open({
          ...(phone ? { width: 390, height: 844 } : {}),
          query: `${query}&theme=${theme}`,
        });
        if (name === "phone-390-map")
          await page
            .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
            .click();
        if (name === "untitled-scene" || name === "phone-390-outline")
          await page.waitForTimeout(500);
        if (name === "focused-section")
          await page.locator('[data-slot="studio-breadcrumb"]').waitFor();
        if (name === "reordered")
          await page
            .locator('[role="treeitem"][data-outline-id="s-missing"]')
            .waitFor();
        if (name === "empty")
          await page.locator('[data-slot="studio-empty"]').waitFor();
        if (shots)
          await page.screenshot({ path: `${shots}/${name}-${theme}.png` });
        assert.deepEqual(errors, [], `${name}: no errors`);
        await context.close();
      }
    },
  );
}

const titles = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role="treeitem"][data-outline-id]')].map(
      (r) => r.getAttribute("data-outline-id"),
    ),
  );
const text = (page) => page.evaluate(() => window.harness.text());
const wideCheck = (page) =>
  page.evaluate(
    () => document.scrollingElement.scrollWidth > window.innerWidth,
  );

await check(
  "gate 9: insert, reorder and rename with the keyboard and the outline alone (recorded)",
  async () => {
    const dir = shots ?? `${root}node_modules/.cache/story-studio-video`;
    const { page, errors, context } = await open({
      query: "fixture=pilot",
      video: dir,
    });
    const focusedRow = () =>
      page.evaluate(
        () => document.activeElement?.getAttribute("data-outline-id") ?? null,
      );
    // Tab from the page start until a row of the outline (a group or a scene) has focus.
    const inOutline = () =>
      page.evaluate(
        () =>
          document.activeElement?.matches(
            '[data-slot="studio-outline"] [role="treeitem"]',
          ) ?? false,
      );
    for (let i = 0; i < 12 && !(await inOutline()); i += 1) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(80);
    }
    assert.ok(await inOutline(), "Tab reaches the outline");
    for (let i = 0; i < 12 && (await focusedRow()) !== "s-value"; i += 1) {
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(120);
    }
    assert.equal(await focusedRow(), "s-value", "arrow keys walk the rows");
    const before = await titles(page);
    // Insert: a new slide after the row.
    await page.keyboard.press("Insert");
    await page.waitForTimeout(250);
    const inserted = await titles(page);
    assert.equal(inserted.length, before.length + 1, "one scene was added");
    assert.equal(
      inserted[inserted.indexOf("s-value") + 1],
      "s-new",
      "after the row it was asked on",
    );
    // The new row has focus already (Add after moves it there).
    assert.equal(await focusedRow(), "s-new");
    // Reorder one earlier: made at once (DG-365: no preview, no Confirm), focus on the moved row.
    await page.keyboard.press("Alt+ArrowUp");
    await page.waitForTimeout(500);
    assert.equal(
      await page.locator('[data-slot="studio-pending"]').count(),
      0,
      "no preview waits for a Confirm",
    );
    assert.equal(await focusedRow(), "s-new", "the moved row keeps the focus");
    const reordered = await titles(page);
    assert.equal(
      reordered.indexOf("s-new"),
      before.indexOf("s-value"),
      "the new slide moved before s-value",
    );
    // Back into the outline with Tab, then rename with F2.
    for (let i = 0; i < 12 && (await focusedRow()) !== "s-new"; i += 1) {
      await page.keyboard.press((await focusedRow()) ? "ArrowUp" : "Tab");
      await page.waitForTimeout(100);
    }
    assert.equal(await focusedRow(), "s-new");
    await page.keyboard.press("F2");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Trust comes first", { delay: 40 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    assert.match(await text(page), /# Trust comes first/);
    assert.equal(
      (await page.evaluate(() => window.harness.edits)).length,
      3,
      "insert, reorder and rename are three writes",
    );
    assert.deepEqual(errors, []);
    const video = page.video();
    await context.close();
    if (video) {
      // Keep only the named copy: the raw page@<hash>.webm is removed either way, so a run
      // without ATLAS_STORY_STUDIO_SHOTS leaves no video behind.
      const raw = await video.path();
      if (shots) await video.saveAs(`${shots}/gate9-keyboard-outline.webm`);
      await video.delete();
      assert.equal(existsSync(raw), false, "no raw video stays behind");
    }
  },
);

for (const theme of ["light", "dark"]) {
  await check(
    `criterion 14 (${theme}): at 360 x 740 taps on the outline insert, reorder and rename; no sideways scroll`,
    async () => {
      const { page, errors, context } = await open({
        width: 360,
        height: 740,
        touch: true,
        query: `fixture=pilot&phone=1&theme=${theme}`,
      });
      await page
        .locator('[data-slot="studio-outline-pane"] [role="tree"]')
        .waitFor();
      const before = await titles(page);
      await page.locator('[data-outline-id="s-value"]').tap();
      assert.equal(
        await wideCheck(page),
        false,
        "selected row: no sideways scroll",
      );
      // The rows, the row's menu button and its actions are touch targets: at least 44 px
      // on a phone.
      for (const item of await page.locator('[role="treeitem"]').all()) {
        const box = await item.boundingBox();
        assert.ok(box && box.height >= 44, `row: ${box?.height} px high`);
      }
      const menuOf = (id) =>
        page.locator(
          `[data-outline-id="${id}"] [data-slot="studio-outline-more"]`,
        );
      const more = menuOf("s-value");
      const moreBox = await more.boundingBox();
      assert.ok(
        moreBox && moreBox.width >= 44 && moreBox.height >= 44,
        `menu button: ${moreBox?.width} x ${moreBox?.height}, at least 44 x 44`,
      );
      await more.tap();
      const menu = page.locator('[data-slot="studio-outline-actions"]');
      await menu.waitFor();
      // Measured once the menu's opening animation has settled (it scales in from 95 %).
      await menu.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const actions = menu.locator('[role="menuitem"]');
      assert.ok(
        (await actions.count()) >= 4,
        "the row's menu lists its actions",
      );
      for (const action of await actions.all()) {
        const box = await action.boundingBox();
        assert.ok(
          box && box.height >= 44,
          `${await action.textContent()}: ${box?.height} px high, at least 44`,
        );
      }
      if (shots)
        await page.screenshot({
          path: `${shots}/phone-360-actions-${theme}.png`,
        });
      // Insert after the row.
      await page.getByRole("menuitem", { name: /^Add after/ }).tap();
      await page.waitForTimeout(250);
      const inserted = await titles(page);
      assert.equal(inserted.length, before.length + 1);
      assert.equal(inserted[inserted.indexOf("s-value") + 1], "s-new");
      // Reorder: the new row is selected; its menu's Move earlier, made at once (DG-365).
      await menuOf("s-new").tap();
      await page
        .getByRole("menuitem", { name: /^Move earlier on the route/ })
        .tap();
      await page.waitForTimeout(300);
      assert.equal(
        await page.locator('[data-slot="studio-pending"]').count(),
        0,
        "no preview waits for a Confirm",
      );
      assert.equal(await wideCheck(page), false, "moved: no sideways scroll");
      if (shots)
        await page.screenshot({
          path: `${shots}/phone-360-moved-${theme}.png`,
        });
      const moved = await titles(page);
      assert.equal(moved.indexOf("s-new"), before.indexOf("s-value"));
      // Rename.
      await menuOf("s-new").tap();
      await page.getByRole("menuitem", { name: /^Rename/ }).tap();
      const field = page.locator('[data-slot="studio-outline-rename"]');
      await field.waitFor();
      await field.fill("Trust comes first");
      await field.press("Enter");
      await page.waitForTimeout(300);
      assert.match(await text(page), /# Trust comes first/);
      assert.equal(
        await wideCheck(page),
        false,
        "after renaming: no sideways scroll",
      );
      if (shots)
        await page.screenshot({
          path: `${shots}/phone-360-edited-${theme}.png`,
        });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

for (const theme of ["light", "dark"]) {
  await check(
    `read only (${theme}): editing controls disabled and labelled; nothing is written`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=pilot&readonly=1&theme=${theme}`,
      });
      const note = page.locator('[data-slot="studio-readonly"]');
      await note.waitFor();
      assert.equal(
        await note.textContent(),
        "You can view this story but not change it.",
      );
      const locked = page.locator('[data-locked="true"]');
      // The toolbar's actions are Undo and Redo; Add scene left it (owner review 2026-11-07).
      for (const action of ["studio-undo", "studio-redo"])
        assert.equal(
          await page
            .locator(`[data-slot="${action}"][data-locked="true"]`)
            .count(),
          1,
          `the toolbar's ${action} is locked`,
        );
      assert.equal(await page.locator('[data-slot="studio-add"]').count(), 0);
      for (const control of await locked.all()) {
        assert.equal(await control.getAttribute("aria-disabled"), "true");
        await control.click({ force: true });
      }
      // The row's actions sit in its menu (Shift+F10 opens it), each locked too. A click on a
      // row frames its card on the map, which takes the focus, so the row is focused first (as
      // for the keys below).
      await page.locator('[data-outline-id="s-value"]').click();
      await page.locator('[data-outline-id="s-value"]').focus();
      await page.keyboard.press("Shift+F10");
      const menu = page.locator('[data-slot="studio-outline-actions"]');
      await menu.waitFor();
      const rowLocked = menu.locator('[data-locked="true"]');
      assert.ok((await rowLocked.count()) >= 4, "the row's actions are locked");
      for (const control of await rowLocked.all()) {
        assert.equal(await control.getAttribute("aria-disabled"), "true");
        await control.click({ force: true });
      }
      await page.keyboard.press("Escape");
      await page.locator('[data-outline-id="s-value"]').focus();
      for (const k of ["Alt+ArrowUp", "F2", "Delete", "Insert"])
        await page.keyboard.press(k);
      assert.deepEqual(await page.evaluate(() => window.harness.edits), []);
      assert.equal(
        await page.locator('[data-slot="studio-pending"]').count(),
        0,
      );
      if (shots)
        await page.screenshot({ path: `${shots}/read-only-${theme}.png` });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
