/**
 * DG-225 D3 browser proof of the slide editor's box layer (milestone: "Box drag/resize with
 * snapping → exactly one line of the source changes per drop (byte-diff test)"), on its static
 * harness (tests/story-player/box-harness/) served by a throwaway Vite server on port 5303 + the local testPortOffset
 * (override with ATLAS_BOX_PORT). It writes nothing outside its evidence folder (default
 * `.local/review/story/DG-225-box`, override with ATLAS_EVIDENCE); needs no database, no `pnpm dev`.
 *
 * It proves, in Chromium, on a copy of the pilot's s-layer slide with two boxes:
 * - a drag and drop of a box changes exactly one source line, its `:::box` line, and only its
 *   `x` and `y`; every other byte of the source is unchanged;
 * - a resize from a corner handle changes exactly that line, only `w` and `h`;
 * - a snap guide appears when the dragged edge is within 8 screen px of a line, none at 14 px,
 *   and the drop lands on the guide;
 * - arrow keys nudge the focused box (1 per cent, Shift 10), one line per key;
 * - fixed chrome cannot be dragged (the source does not change) and shows its locked hint;
 * - each geometry field commit writes one line;
 * - keyboard only: Tab reaches a box, arrows move it, Escape clears the selection, Tab reaches
 *   the fields and Enter writes one line;
 * - a reader (`editable` false) gets no frames, handles, chrome targets or fields;
 * - light and dark, 1280 and 390 px wide (screenshots), with no page error.
 *
 * Run: node scripts/tests/story-box-edit-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_BOX_PORT ?? testPort(5303));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-225-box/", import.meta.url),
  );
await rm(out, { recursive: true, force: true });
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
    // A worktree's node_modules is a link to the main checkout's (the brand fonts live there).
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/box-harness/index.html"],
  },
});
await server.listen();
const harnessUrl = `http://127.0.0.1:${port}/tests/story-player/box-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

async function open({
  width = 1280,
  height = 800,
  theme = "light",
  query = "",
} = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // The first page waits for Vite to prepare the app's dependencies.
  await page.goto(`${harnessUrl}?theme=${theme}${query}`, {
    waitUntil: "domcontentloaded",
    timeout: 120000,
  });
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 120000 });
  if (!query.includes("readonly"))
    await page.waitForSelector("[data-box-frame]", { timeout: 20000 });
  return { page, errors };
}

const source = (page) => page.evaluate(() => window.harness.source());

/** The lines that differ between two sources with the same line count. */
function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  assert.equal(b.length, a.length, "the line count stays the same");
  const out = [];
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) out.push({ index: i, before: a[i], after: b[i] });
  return out;
}

/** `x y w h` of a `:::box` line. */
function geometry(line) {
  const out = {};
  for (const key of ["x", "y", "w", "h"]) {
    const m = new RegExp(`\\s${key}=("?)([\\d.]+)\\1`).exec(line);
    out[key] = m ? Number(m[2]) : undefined;
  }
  return out;
}

/** Exactly one line changed, the `:::box` line of `id`; returns its old and new geometry. */
function oneBoxLine(before, after, id) {
  const lines = changedLines(before, after);
  assert.equal(
    lines.length,
    1,
    `exactly one line changed: ${JSON.stringify(lines)}`,
  );
  assert.ok(
    lines[0].before.startsWith(`:::box{#${id} `),
    `the changed line is box ${id}'s: ${lines[0].before}`,
  );
  // Outside the changed line, the bytes are the same (byte diff).
  const a = before.split("\n");
  const b = after.split("\n");
  a.splice(lines[0].index, 1);
  b.splice(lines[0].index, 1);
  assert.equal(b.join("\n"), a.join("\n"));
  return { from: geometry(lines[0].before), to: geometry(lines[0].after) };
}

/** The stage's canvas on screen and its scale. */
const canvasInfo = (page) =>
  page.evaluate(() => {
    const host = document.querySelector("#stage [data-slide-id]");
    const canvas = host.shadowRoot.querySelector(".sv-layer .sv-canvas");
    const r = canvas.getBoundingClientRect();
    return { left: r.left, top: r.top, scale: r.width / 1920 };
  });

/** A rendered box's rectangle in canvas px. */
const boxRect = (page, id) =>
  page.evaluate((id) => {
    const host = document.querySelector("#stage [data-slide-id]");
    const canvas = host.shadowRoot.querySelector(".sv-layer .sv-canvas");
    const c = canvas.getBoundingClientRect();
    const s = c.width / 1920;
    const r = canvas
      .querySelector(`[data-box][data-id="${id}"]`)
      .getBoundingClientRect();
    return {
      x: (r.left - c.left) / s,
      y: (r.top - c.top) / s,
      w: r.width / s,
      h: r.height / s,
    };
  }, id);

const centre = async (locator) => {
  const b = await locator.boundingBox();
  assert.ok(b, "the element is on screen");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
};

/** Presses at `from`, moves by (dx, dy) in steps, runs `during`, then releases. */
async function drag(page, from, dx, dy, during) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  const seen = during ? await during() : undefined;
  await page.mouse.up();
  await page.evaluate(() => window.harness.frames());
  return seen;
}

const guides = (page) =>
  page.$$eval("[data-snap-guide]", (els) =>
    els.map((el) => ({
      axis: el.getAttribute("data-snap-guide"),
      at: Number(el.getAttribute("data-at")),
      target: el.getAttribute("data-target"),
    })),
  );

const regions = (page) => page.evaluate(() => window.harness.manifest.regions);

try {
  // ---- Pointer: drag, resize, snap, chrome, nudge, fields (light, 1280) ----
  {
    const { page, errors } = await open();
    const frameLeft = page.locator('[data-box-frame="b-left"]');

    // Drag and drop: one line, only x and y.
    let before = await source(page);
    await drag(page, await centre(frameLeft), 61, 37);
    let after = await source(page);
    let g = oneBoxLine(before, after, "b-left");
    assert.notEqual(g.to.x, g.from.x, "x moved");
    assert.notEqual(g.to.y, g.from.y, "y moved");
    assert.equal(g.to.w, g.from.w, "w kept");
    assert.equal(g.to.h, g.from.h, "h kept");
    assert.equal(
      await page.evaluate(() => window.harness.edits()),
      1,
      "one write per drop",
    );
    note(
      `drag and drop changes one line: ${changedLines(before, after)[0].after}`,
    );

    // The handles show on the selected box.
    assert.equal(
      await page.locator('[data-box-frame="b-left"] [data-box-handle]').count(),
      9,
    );
    await page.screenshot({ path: `${out}light-1280-selected.png` });

    // Resize from the bottom-right handle: one line, only w and h.
    before = after;
    await drag(
      page,
      await centre(
        page.locator('[data-box-frame="b-left"] [data-box-handle="se"]'),
      ),
      41,
      23,
    );
    after = await source(page);
    g = oneBoxLine(before, after, "b-left");
    assert.equal(g.to.x, g.from.x, "x kept");
    assert.equal(g.to.y, g.from.y, "y kept");
    assert.ok(g.to.w > g.from.w, "w grew");
    assert.ok(g.to.h > g.from.h, "h grew");
    note(`resize changes one line: ${changedLines(before, after)[0].after}`);

    // Snap: b-right's left edge near the content region's left edge.
    const content = (await regions(page)).content.at;
    const info = await canvasInfo(page);
    const regionLeft = info.left + content.x * info.scale;
    const frameRight = page.locator('[data-box-frame="b-right"]');
    const near = async (offset) => {
      const from = await centre(frameRight);
      return { from, dx: regionLeft + offset - from.box.x };
    };
    // 14 screen px away: no guide to the region's left edge.
    {
      const { from, dx } = await near(14);
      const seen = await drag(page, from, dx, 0, () => guides(page));
      assert.ok(
        !seen.some(
          (s) =>
            s.axis === "x" &&
            s.target === "region:content" &&
            s.at === content.x,
        ),
        `no x guide on the region edge at 14 px: ${JSON.stringify(seen)}`,
      );
      note(`no snap at 14 px: guides ${JSON.stringify(seen)}`);
    }
    // 5 screen px away: the guide shows, and the drop lands on it.
    {
      before = await source(page);
      const { from, dx } = await near(5);
      const seen = await drag(page, from, dx, 0, async () => {
        await page.screenshot({ path: `${out}light-1280-snap.png` });
        return guides(page);
      });
      const guide = seen.find((s) => s.axis === "x");
      assert.ok(guide, `an x guide while dragging: ${JSON.stringify(seen)}`);
      assert.equal(guide.target, "region:content");
      assert.equal(guide.at, content.x);
      assert.ok(
        seen.filter((s) => s.axis === "x").length <= 1,
        "one guide per axis",
      );
      assert.ok(
        seen.filter((s) => s.axis === "y").length <= 1,
        "one guide per axis",
      );
      after = await source(page);
      g = oneBoxLine(before, after, "b-right");
      assert.equal(g.to.x, 0, "the drop lands on the region edge: x=0");
      const rect = await boxRect(page, "b-right");
      assert.ok(
        Math.abs(rect.x - guide.at) < 0.5,
        `drawn on the guide: ${rect.x}`,
      );
      note(
        `snap guide at 5 px (${guide.target} x=${guide.at}), drop on it: ${changedLines(before, after)[0].after}`,
      );
    }

    // Fixed chrome: a drag moves nothing and shows the locked hint.
    {
      before = await source(page);
      const edits = await page.evaluate(() => window.harness.edits());
      const zone = page.locator('[data-chrome-zone="page-number"]');
      const start = await centre(zone);
      await drag(page, start, -120, -80);
      assert.equal(await source(page), before, "chrome drag leaves the source");
      assert.equal(await page.evaluate(() => window.harness.edits()), edits);
      const hint = page.locator('[data-box-notice="chrome"]');
      await hint.waitFor({ state: "visible" });
      assert.match(await hint.innerText(), /Fixed by the template/);
      const after2 = await centre(zone);
      assert.deepEqual(after2.box, start.box, "the zone stays where it is");
      await page.screenshot({ path: `${out}light-1280-chrome-hint.png` });
      note(`chrome is locked and hints: "${await hint.innerText()}"`);
    }

    // Nudge: arrow keys on the focused box, one line per key.
    {
      await frameLeft.focus();
      before = await source(page);
      await page.keyboard.press("ArrowRight");
      after = await source(page);
      g = oneBoxLine(before, after, "b-left");
      assert.equal(
        Math.round((g.to.x - g.from.x) * 100) / 100,
        1,
        "ArrowRight: x + 1",
      );
      assert.equal(g.to.y, g.from.y);
      before = after;
      await page.keyboard.press("Shift+ArrowUp");
      after = await source(page);
      g = oneBoxLine(before, after, "b-left");
      assert.equal(
        Math.round((g.from.y - g.to.y) * 100) / 100,
        10,
        "Shift+ArrowUp: y - 10",
      );
      note(
        `nudge changes one line per key: ${changedLines(before, after)[0].after}`,
      );
    }

    // Geometry fields: a commit writes one line.
    {
      await page.evaluate(() => window.harness.select("b-right"));
      const w = page.locator('[data-geometry-field="w"]');
      assert.equal(await w.inputValue(), "36", "the field reads the source");
      // Rescore 1: each field shows its unit on screen, after the value, inside the field.
      const units = await page.evaluate(() =>
        [...document.querySelectorAll("[data-geometry-field]")].map((input) => {
          const unit = input
            .closest("[data-geometry-unit-group]")
            ?.querySelector("[data-geometry-unit]");
          if (!unit) return null;
          const u = unit.getBoundingClientRect();
          const i = input.getBoundingClientRect();
          const group = unit
            .closest("[data-geometry-unit-group]")
            .getBoundingClientRect();
          return {
            text: unit.textContent.trim(),
            visible: unit.checkVisibility() && u.width > 0 && u.height > 0,
            after: u.left >= i.right - 0.5,
            inside: u.right <= group.right + 0.5,
          };
        }),
      );
      assert.equal(units.length, 4, "four geometry fields");
      for (const unit of units)
        assert.deepEqual(
          unit,
          { text: "%", visible: true, after: true, inside: true },
          "a visible % after each value",
        );
      before = await source(page);
      await w.fill("25");
      await w.press("Enter");
      after = await source(page);
      g = oneBoxLine(before, after, "b-right");
      assert.equal(g.to.w, 25);
      assert.deepEqual(
        [g.to.x, g.to.y, g.to.h],
        [g.from.x, g.from.y, g.from.h],
      );
      // An edit elsewhere (an undo) shows in the fields.
      await page.evaluate((text) => window.harness.setSource(text), before);
      assert.equal(await w.inputValue(), "36", "the field follows the source");
      note(
        `geometry field writes one line: ${changedLines(before, after)[0].after}`,
      );
    }

    // Escape clears the selection (the app's layer stack).
    await frameLeft.focus();
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => window.harness.selection()), null);
    assert.equal(await page.locator("[data-box-handle]").count(), 0);

    // Escape during a drag puts the box back and writes nothing.
    {
      before = await source(page);
      const from = await centre(frameLeft);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 30, { steps: 6 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.equal(
        await source(page),
        before,
        "a cancelled drag writes nothing",
      );
      note("Escape cancels a drag; Escape clears the selection");
    }

    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }

  // ---- Keyboard only ----
  {
    const { page, errors } = await open();
    let reached = null;
    for (let i = 0; i < 12 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate(() =>
        document.activeElement?.getAttribute("data-box-frame"),
      );
    }
    assert.equal(reached, "b-left", "Tab reaches the first box");
    assert.deepEqual(await page.evaluate(() => window.harness.selection()), {
      slideId: "s-layer",
      kind: "box",
      nodeId: "b-left",
    });
    let before = await source(page);
    await page.keyboard.press("ArrowDown");
    let after = await source(page);
    let g = oneBoxLine(before, after, "b-left");
    assert.equal(Math.round((g.to.y - g.from.y) * 100) / 100, 1);
    await page.screenshot({ path: `${out}light-1280-keyboard.png` });
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => window.harness.selection()), null);
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-box-frame"),
      ),
      "b-right",
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-geometry-field"),
      ),
      "x",
      "Tab reaches the geometry fields of the selected box",
    );
    before = await source(page);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    after = await source(page);
    g = oneBoxLine(before, after, "b-right");
    assert.equal(g.to.x, 10);
    note(
      "keyboard only: Tab to a box, arrow moves it, Escape, Tab to the fields, Enter writes one line",
    );
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }

  // ---- Reader: nothing to edit ----
  {
    const { page, errors } = await open({ query: "&readonly=1" });
    await page.waitForFunction(() =>
      document
        .querySelector("#stage [data-slide-id]")
        ?.shadowRoot?.querySelector("[data-box]"),
    );
    for (const selector of [
      "[data-story-box-layer]",
      "[data-box-frame]",
      "[data-box-handle]",
      "[data-chrome-zone]",
      "[data-geometry-fields]",
    ])
      assert.equal(
        await page.locator(selector).count(),
        0,
        `no ${selector} for a reader`,
      );
    await page.evaluate(() => window.harness.select("b-left"));
    assert.equal(
      await page.locator("[data-geometry-fields], [data-box-handle]").count(),
      0,
    );
    const before = await source(page);
    const r = await boxRect(page, "b-left");
    const info = await canvasInfo(page);
    const at = {
      x: info.left + (r.x + r.w / 2) * info.scale,
      y: info.top + (r.y + r.h / 2) * info.scale,
    };
    await drag(page, at, 50, 30);
    assert.equal(await source(page), before, "a reader's drag writes nothing");
    await page.screenshot({ path: `${out}light-1280-reader.png` });
    note(
      "reader: no layer, handles, chrome targets or fields; a drag writes nothing",
    );
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }

  // ---- Light and dark, 1280 and 390 ----
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const { page, errors } = await open({
        theme,
        width,
        height: width === 390 ? 844 : 800,
      });
      const frame = page.locator('[data-box-frame="b-right"]');
      const before = await source(page);
      const from = await centre(frame);
      await drag(page, from, -Math.round(from.box.width / 3), -8, async () => {
        await page.screenshot({ path: `${out}${theme}-${width}-drag.png` });
      });
      oneBoxLine(before, await source(page), "b-right");
      await page.screenshot({ path: `${out}${theme}-${width}-dropped.png` });
      // The frame and the drawn box agree after the drop.
      const info = await canvasInfo(page);
      const rect = await boxRect(page, "b-right");
      const fb = (await frame.boundingBox()) ?? {};
      assert.ok(
        Math.abs(fb.x - (info.left + rect.x * info.scale)) < 1.5,
        "frame on the box",
      );
      assert.ok(
        Math.abs(fb.width - rect.w * info.scale) < 1.5,
        "frame as wide as the box",
      );
      note(`${theme} ${width}px: drop writes one line, frame on the box`);
      assert.deepEqual(errors, [], "no page error");
      await page.close();
    }
  console.log(`evidence: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
