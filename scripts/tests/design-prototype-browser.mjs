// DG-322: the Design area prototype in a real browser, on the harness tests/design-prototype/
// served by a throwaway Vite server (port 5303 + the local testPortOffset, ATLAS_DESIGN_PROTO_PORT). No Docker, no server.
//
// - The four surfaces are clickable end to end: overview, section lists, theme editor, story
//   design editor, design picker (New story and Properties › Design).
// - Every §6 state on every surface: empty, loading, error (with Retry), restricted (the owners
//   named, no editing control present), conflict (compare and resolve), read-only.
// - §6 latency: a colour edit repaints the preview in under 100 ms at the 95th percentile.
// - Keyboard: a zone moves 1 px with an arrow, 10 with Shift, resizes with Alt; Escape cancels a
//   drag; Duplicate layout adds `<name>-copy`.
// - At 390 wide, no surface scrolls sideways, in light and dark.
// - Fix round 1 (critic ledger, DG-322 @ a5af45e5): a phone never shows editing controls in the
//   theme and document editors; the slide canvas fits its pane by min(w/1920, h/1080), centred,
//   also with Source open; no disabled Propose at rest (a "no changes" badge until an edit); one
//   hex field and a swatch-only trigger per scheme; status and contrast once per role; counts
//   in correct plurals on their own line; a part failure shows an inline alert and keeps the
//   draft; dialogs hand focus back; card lifts stop under reduced motion.
// - Fix round 2 (critic ledger, DG-322 @ fcc814d0): Mod+Z and the toolbar Undo take back a run
//   of nudges, a drag, a swatch pick and a setting as one step each and restore the selection;
//   Mod+Shift+Z and Ctrl+Y redo; Escape on a part keeps focus on it; the theme editor's phone
//   badge reads "Version"; the phone rail's thumbnails run the column's width; the document
//   preview is a whole A4 portrait page filling its column; the overview's Artwork picture has
//   no empty band.
// - No page or console error (avatar look-ups answer 404 here, as for a person without a picture).
// - ATLAS_DESIGN_PROTO_SHOTS=<dir> saves every surface (1280 and 390, light and dark) and every
//   state of the editors.
// - ATLAS_DESIGN_PROTO_ONLY=<text> runs only the checks whose name contains it.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_DESIGN_PROTO_PORT ?? testPort(5303));
const shots = process.env.ATLAS_DESIGN_PROTO_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });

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
    entries: ["tests/design-prototype/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/design-prototype/index.html`;
const browser = await chromium.launch();
let failed = false;

const only = process.env.ATLAS_DESIGN_PROTO_ONLY ?? null;
/**
 * The design area's content column (it used to be a `<main>`; the area now draws a focusable
 * `div` beside the rail, design-area.tsx). Every check that read `main` reads this.
 */
const AREA_CONTENT = '[data-design-area] > div > div[tabindex="-1"]';

async function check(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}`);
    console.log(
      `  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 6)
        .join("\n  ")}`,
    );
  }
}

const IGNORED = [
  /\/api\/avatars\//,
  /Failed to load resource: the server responded with a status of 404/,
];

async function open({ width = 1280, height = 820, query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (IGNORED.some((pattern) => pattern.test(text))) return;
    errors.push(text);
  });
  await page.route("**/api/avatars/**", (route) =>
    route.fulfill({ status: 404, body: "" }),
  );
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector("[data-design-area]");
  return {
    page,
    errors,
    close: () => context.close(),
  };
}

async function noSidewaysScroll(page, where) {
  const { scroll, width, wide } = await page.evaluate(() => {
    const limit = window.innerWidth;
    const wide = [...document.querySelectorAll("body *")]
      .filter((node) => node.getBoundingClientRect().right > limit + 1)
      .filter(
        (node) =>
          !node.parentElement ||
          node.parentElement.getBoundingClientRect().right <= limit + 1,
      )
      .slice(0, 4)
      .map(
        (node) =>
          `${node.tagName.toLowerCase()}.${String(node.className).slice(0, 80)}`,
      );
    return { scroll: document.documentElement.scrollWidth, width: limit, wide };
  });
  assert.ok(
    scroll <= width + 1,
    `${where} scrolls sideways: ${scroll} > ${width} (${wide.join(" | ")})`,
  );
}

// The preview samples are hand-drawn stand-ins until the real renderers read the theme roles
// (theme-preview.tsx). Their regions are listed per screenshot so no reference is taken there.
const standIns = {};

async function shot(page, name) {
  if (!shots) return;
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
  const regions = await page.locator("[data-stand-in]").evaluateAll((nodes) =>
    nodes
      .map((node) => {
        const box = node.getBoundingClientRect();
        return {
          kind: node.getAttribute("data-stand-in"),
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        };
      })
      .filter(
        (box) =>
          box.width > 0 &&
          box.height > 0 &&
          box.x < window.innerWidth &&
          box.y < window.innerHeight,
      ),
  );
  if (regions.length) standIns[`${name}.png`] = regions;
}

const SURFACES = [
  ["overview", "", "[data-surface=overview]"],
  ["themes", "", "[data-surface=section]"],
  ["theme", "event", "[data-surface=theme-editor]"],
  ["artwork", "", "[data-surface=section]"],
  ["stories", "", "[data-surface=section]"],
  ["story", "corporate", "[data-surface=story-design-editor]"],
  ["documents", "", "[data-surface=section]"],
  ["document", "plain", "[data-surface=document-design-editor]"],
  ["theme-artwork", "event", "[data-surface=artwork-editor]"],
  ["picker", "", "[data-surface=picker]"],
];
const STATES = [
  "filled",
  "empty",
  "loading",
  "error",
  "restricted",
  "conflict",
  "readonly",
  "part-error",
];

/** A part's guide against the slide under it (sRGB, as a canvas draws them) and its screen width. */
async function guideContrast(zone) {
  return zone.evaluate((node) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    let ground = null;
    for (let at = node.parentElement; at && !ground; at = at.parentElement) {
      const colour = rgba(getComputedStyle(at).backgroundColor);
      if (colour[3] === 255) ground = colour;
    }
    const lum = ([r, g, b]) => {
      const f = (v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const style = getComputedStyle(node);
    const [hi, lo] = [lum(rgba(style.outlineColor)), lum(ground)].sort(
      (x, y) => y - x,
    );
    // A zone's box on screen against its box in canvas units gives the canvas's scale.
    const scale = node.getBoundingClientRect().width / node.offsetWidth;
    return {
      ratio: (hi + 0.05) / (lo + 0.05),
      screenWidth: parseFloat(style.outlineWidth) * scale,
    };
  });
}

/**
 * The guide as painted: a band of real screenshot pixels across a zone's top edge, its strongest
 * pixel against the band's commonest one, the ground. A thin dashed line loses contrast to
 * antialiasing, which the computed colour cannot show.
 */
async function guidePixels(page, zone) {
  const box = await zone.boundingBox();
  const shot = await page.screenshot({
    clip: {
      x: box.x + 2,
      y: box.y - 2,
      width: Math.min(box.width - 4, 120),
      height: 4,
    },
  });
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    );
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const pixels = [];
    for (let i = 0; i < data.length; i += 4)
      pixels.push([data[i], data[i + 1], data[i + 2]]);
    const counts = new Map();
    for (const pixel of pixels) {
      const key = pixel.join();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ground = [...counts]
      .sort((a, b) => b[1] - a[1])[0][0]
      .split(",")
      .map(Number);
    const lum = ([r, g, b]) => {
      const f = (v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    return {
      ground,
      strongest: Math.max(...pixels.map((pixel) => ratio(pixel, ground))),
    };
  }, shot.toString("base64"));
}

/** The canvas box against the pane it fits in, and its heading row (viewport pixels). */
async function canvasFit(page) {
  return page.evaluate(() => {
    const pane = document.querySelector("[data-canvas-pane]");
    const canvas = pane.firstElementChild;
    const heading = pane.parentElement.querySelector("h2").parentElement;
    const p = pane.getBoundingClientRect();
    const c = canvas.getBoundingClientRect();
    const style = getComputedStyle(pane);
    const inner = {
      left: p.left + parseFloat(style.paddingLeft),
      right: p.right - parseFloat(style.paddingRight),
      top: p.top + parseFloat(style.paddingTop),
      bottom: p.bottom - parseFloat(style.paddingBottom),
    };
    return {
      fill: Math.max(
        c.width / (inner.right - inner.left),
        c.height / (inner.bottom - inner.top),
      ),
      left: c.left - inner.left,
      right: inner.right - c.right,
      top: c.top - inner.top,
      bottom: inner.bottom - c.bottom,
      aspect: c.width / c.height,
      headingGap: c.top - heading.getBoundingClientRect().bottom,
    };
  });
}

function assertFits(fit, where) {
  for (const side of ["left", "right", "top", "bottom"])
    assert.ok(
      fit[side] >= -1,
      `${where}: canvas spills ${side} (${fit[side]})`,
    );
  assert.ok(fit.fill > 0.97, `${where}: canvas fills ${fit.fill} of its pane`);
  // Round 3, finding 2: centred across, anchored under its heading (no band above it).
  assert.ok(
    Math.abs(fit.left - fit.right) <= 2,
    `${where}: canvas not centred across ${JSON.stringify(fit)}`,
  );
  assert.ok(
    fit.top <= 1,
    `${where}: canvas floats ${fit.top} px below the top of its pane`,
  );
  assert.ok(
    fit.headingGap >= 0 && fit.headingGap <= 24,
    `${where}: ${fit.headingGap} px between the heading and the slide`,
  );
  assert.ok(Math.abs(fit.aspect - 1920 / 1080) < 0.02, `${where}: aspect`);
}

try {
  await check(
    "the overview opens each section, and each section opens its editor",
    async () => {
      const { page, errors, close } = await open();
      assert.equal(
        await page
          .locator("[data-surface=overview] [data-open^=section-]")
          .count(),
        4,
      );
      assert.ok(await page.getByText("Waiting for review").isVisible());
      await page.click("[data-open=section-themes]");
      await page.click("[data-open=theme-event]");
      await page.waitForSelector(
        "[data-surface=theme-editor] [data-theme-preview]",
      );
      await page.getByRole("button", { name: "Themes" }).first().click();
      await page.waitForSelector("[data-open=theme-corporate]");
      await page.getByRole("button", { name: "Design", exact: true }).click();
      await page.click("[data-open=section-stories]");
      await page.click("[data-open=story-corporate]");
      await page.waitForSelector(
        "[data-surface=story-design-editor] [data-canvas]",
      );
      await page.getByRole("button", { name: "Design", exact: true }).click();
      await page.click("[data-open=section-documents]");
      await page.click("[data-open=document-plain]");
      await page.waitForSelector("[data-surface=document-design-editor]");
      // Below 1440 wide an editor starts with the section rail folded away.
      const toggle = page.locator("[data-sections-toggle]");
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await page.locator("aside[aria-label=Design]").count(), 0);
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      await page.getByRole("treeitem", { name: "Design picker" }).click();
      await page.waitForSelector("[data-surface=picker]");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a colour edit repaints the preview in under 100 ms (p95)",
    async () => {
      const { page, errors, close } = await open({
        query: "view=theme&name=event&controls=0",
      });
      const input = "[data-hex-input='brand.accent:light']";
      await page.waitForSelector(input);
      const times = await page.evaluate(async (selector) => {
        const field = document.querySelector(selector);
        const dot = document.querySelector("[data-preview=slide] circle");
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        const samples = [];
        for (let index = 0; index < 20; index += 1) {
          const hex = `#${(0x204060 + index * 0x0a0503).toString(16).padStart(6, "0").slice(-6)}`;
          const start = performance.now();
          setter.call(field, hex);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          await new Promise((resolve) =>
            requestAnimationFrame(() => setTimeout(resolve, 0)),
          );
          const painted = getComputedStyle(dot).fill;
          const [r, g, b] = [1, 3, 5].map((at) =>
            parseInt(hex.slice(at, at + 2), 16),
          );
          if (painted !== `rgb(${r}, ${g}, ${b})`)
            throw new Error(`preview shows ${painted}, not ${hex}`);
          samples.push(performance.now() - start);
        }
        return samples;
      }, input);
      const sorted = [...times].sort((a, b) => a - b);
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
      console.log(
        `  repaint p95 ${p95.toFixed(1)} ms (median ${sorted[10].toFixed(1)} ms)`,
      );
      assert.ok(p95 < 100, `p95 ${p95} ms`);
      assert.ok(await page.locator("[data-draft-badge]").isVisible());
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // DG-328 deliverable C: the document design editor's sample page repaints within the same
  // budget. Each edit is timed between performance marks, from the field's input to the frame
  // after it, and the page's own background must show the new colour by then.
  await check(
    "DG-328: a colour edit repaints the document design's sample page in under 100 ms (p95)",
    async () => {
      const { page, errors, close } = await open({
        query: "view=document&name=whitepaper&controls=0",
      });
      const input = "[data-hex-input='brand.surface:light']";
      await page.waitForSelector(input);
      const times = await page.evaluate(async (selector) => {
        const field = document.querySelector(selector);
        const sample = () =>
          document.querySelector(
            "[data-document-preview] [data-document-page]",
          );
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        const samples = [];
        for (let index = 0; index < 20; index += 1) {
          const hex = `#${(0xf0e8d0 + index * 0x000102).toString(16).padStart(6, "0").slice(-6)}`;
          performance.mark(`dg328-edit-${index}`);
          setter.call(field, hex);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          await new Promise((resolve) =>
            requestAnimationFrame(() => setTimeout(resolve, 0)),
          );
          const painted = getComputedStyle(sample()).backgroundColor;
          const [r, g, b] = [1, 3, 5].map((at) =>
            parseInt(hex.slice(at, at + 2), 16),
          );
          if (painted !== `rgb(${r}, ${g}, ${b})`)
            throw new Error(`sample page shows ${painted}, not ${hex}`);
          performance.mark(`dg328-painted-${index}`);
          samples.push(
            performance.measure(
              `dg328-repaint-${index}`,
              `dg328-edit-${index}`,
              `dg328-painted-${index}`,
            ).duration,
          );
        }
        return samples;
      }, input);
      const sorted = [...times].sort((a, b) => a - b);
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
      console.log(
        `  document sample page repaint p95 ${p95.toFixed(1)} ms (median ${sorted[10].toFixed(1)} ms)`,
      );
      assert.ok(p95 < 100, `p95 ${p95} ms`);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "the theme editor names inherited values, overrides and failing contrast",
    async () => {
      const { page, errors, close } = await open({
        query: "view=theme&name=corporate&controls=0",
      });
      await page.waitForSelector("[data-role]");
      assert.ok(
        (await page.locator("[data-role][data-overridden]").count()) > 0,
      );
      assert.ok(
        await page
          .getByText(/Inherited from Base/)
          .first()
          .isVisible(),
      );
      await page
        .locator("section[aria-label=Preview]")
        .getByText("Dark", { exact: true })
        .click();
      assert.equal(
        await page.locator("[data-theme-preview]").getAttribute("data-scheme"),
        "dark",
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a zone moves and resizes with the keyboard; Escape cancels a drag",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&controls=0",
      });
      const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
      await zone.focus();
      const label = async () => zone.getAttribute("aria-label");
      const read = async () =>
        (await label())
          .match(/left (\d+), top (\d+), (\d+) by (\d+)/)
          .slice(1)
          .map(Number);
      const [x, y, w] = await read();
      await page.keyboard.press("ArrowRight");
      assert.equal((await read())[0], x + 1);
      await page.keyboard.press("Shift+ArrowDown");
      assert.equal((await read())[1], y + 10);
      await page.keyboard.press("Alt+ArrowRight");
      assert.equal((await read())[2], w + 1);
      const before = await label();
      const box = await zone.boundingBox();
      await page.mouse.move(box.x + 20, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + 80, box.y + 60, { steps: 4 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.equal(
        await label(),
        before,
        "Escape leaves the zone where it was",
      );
      await page.getByRole("button", { name: "Duplicate layout" }).click();
      await page.waitForSelector(
        "[data-layout=two-column-copy][aria-current=true]",
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "Duplicate layout ends at its slide's right edge in a wide, short window",
    async () => {
      const { page, errors, close } = await open({
        width: 1920,
        height: 820,
        query: "view=story&name=corporate&controls=0",
      });
      const button = page.getByRole("button", { name: "Duplicate layout" });
      await button.waitFor();
      await page.waitForTimeout(250);
      const action = await button.boundingBox();
      const slide = await page
        .locator("[data-canvas-pane] > div")
        .boundingBox();
      const heading = await page
        .locator(`${AREA_CONTENT} h2.text-subtitle`)
        .first()
        .boundingBox();
      assert.ok(
        Math.abs(action.x + action.width - slide.x - slide.width) <= 1,
        `the button ends ${action.x + action.width}, the slide ${slide.x + slide.width}`,
      );
      assert.ok(
        Math.abs(heading.x - slide.x) <= 1,
        `the heading ${heading.x}, the slide ${slide.x}`,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check("a drag snaps and commits", async () => {
    const { page, errors, close } = await open({
      query: "view=story&name=corporate&controls=0",
    });
    const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
    const before = await zone.getAttribute("aria-label");
    const badge = page.locator("[data-draft-badge]");
    assert.match(await badge.innerText(), /no changes$/);
    const box = await zone.boundingBox();
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 47, box.y + 33, { steps: 5 });
    await page.mouse.up();
    assert.notEqual(await zone.getAttribute("aria-label"), before);
    assert.match(await badge.innerText(), /^Draft .* · 1 changed$/);
    assert.ok(await page.getByRole("button", { name: /^Propose/ }).isVisible());
    assert.deepEqual(errors, []);
    await close();
  });

  await check(
    "fix 2.1: Mod+Z undoes a run of nudges as one step and restores the selection; redo brings it back",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&controls=0",
      });
      const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
      const read = async () =>
        (await zone.getAttribute("aria-label"))
          .match(/left (\d+), top (\d+), (\d+) by (\d+)/)
          .slice(1)
          .map(Number);
      const undo = page.locator("[data-undo]");
      const redo = page.locator("[data-redo]");
      assert.ok(
        await undo.isDisabled(),
        "Undo is disabled with nothing to undo",
      );
      assert.ok(
        await redo.isDisabled(),
        "Redo is disabled with nothing to redo",
      );
      await zone.focus();
      const start = await read();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Shift+ArrowDown");
      const moved = await read();
      assert.deepEqual(moved, [
        start[0] + 2,
        start[1] + 10,
        start[2],
        start[3],
      ]);
      assert.ok(await undo.isEnabled(), "Undo is enabled after a nudge");
      // Leave the part, so the selection is gone before Undo brings it back.
      await page.keyboard.press("Escape");
      assert.equal(await zone.getAttribute("aria-pressed"), "false");
      await page.keyboard.press("Meta+z");
      assert.deepEqual(await read(), start, "Meta+Z restores the position");
      assert.equal(
        await zone.getAttribute("aria-pressed"),
        "true",
        "Undo restores the selected part",
      );
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /no changes$/,
      );
      assert.ok(await undo.isDisabled(), "one run of nudges is one step");
      assert.ok(await redo.isEnabled());
      await page.keyboard.press("Meta+Shift+z");
      assert.deepEqual(await read(), moved, "Meta+Shift+Z redoes");
      await page.keyboard.press("Control+z");
      assert.deepEqual(await read(), start, "Control+Z undoes");
      await page.keyboard.press("Control+y");
      assert.deepEqual(await read(), moved, "Control+Y redoes");
      await undo.click();
      assert.deepEqual(await read(), start, "the toolbar Undo undoes");
      await redo.click();
      assert.deepEqual(await read(), moved, "the toolbar Redo redoes");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 2.1: a drag is one undo step; nudges after a pause are a new one",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&controls=0",
      });
      const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
      const before = await zone.getAttribute("aria-label");
      const box = await zone.boundingBox();
      await page.mouse.move(box.x + 20, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + 60, box.y + 45, { steps: 6 });
      await page.mouse.up();
      const dragged = await zone.getAttribute("aria-label");
      assert.notEqual(dragged, before);
      await page.waitForTimeout(700);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Meta+z");
      assert.equal(await zone.getAttribute("aria-label"), dragged);
      await page.keyboard.press("Meta+z");
      assert.equal(await zone.getAttribute("aria-label"), before);
      assert.ok(await page.locator("[data-undo]").isDisabled());
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 2.2: Escape on a selected part keeps focus off the page body",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&controls=0",
      });
      const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
      await zone.focus();
      assert.equal(await zone.getAttribute("aria-pressed"), "true");
      await page.keyboard.press("Escape");
      const active = await page.evaluate(() => ({
        tag: document.activeElement?.tagName,
        zone: document.activeElement?.getAttribute("data-zone"),
      }));
      assert.notEqual(active.tag, "BODY", "focus stays off the body");
      assert.equal(active.zone, await zone.getAttribute("data-zone"));
      assert.equal(await zone.getAttribute("aria-pressed"), "false");
      await page.keyboard.press("ArrowDown");
      assert.equal(await zone.getAttribute("aria-pressed"), "true");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 2.1: the theme and document editors undo a colour and a setting",
    async () => {
      const theme = await open({ query: "view=theme&name=event&controls=0" });
      const field = theme.page.locator("[data-hex-input='brand.accent:light']");
      const was = await field.inputValue();
      await theme.page.locator("[data-swatch-trigger]").first().click();
      await theme.page
        .locator("[data-radix-popper-content-wrapper] button")
        .last()
        .click();
      const picked = await field.inputValue();
      assert.notEqual(picked, was);
      await theme.page.locator("[data-role-hint]").first().click();
      await theme.page.keyboard.press("Meta+z");
      await theme.page
        .locator("[data-hex-input='brand.accent:light']")
        .waitFor();
      assert.equal(
        await theme.page
          .locator("[data-hex-input='brand.accent:light']")
          .inputValue(),
        was,
        "Undo restores the colour and reopens its role",
      );
      await theme.page.locator("[data-role-hint]").first().click();
      await theme.page.keyboard.press("Meta+Shift+z");
      await field.waitFor();
      assert.equal(
        await field.inputValue(),
        picked,
        "Redo puts the colour back and reopens its role",
      );
      assert.deepEqual(theme.errors, []);
      await theme.close();

      const doc = await open({ query: "view=document&name=plain&controls=0" });
      // DG-328: the family chooser replaces the removed Page, Margins, Header and Footer settings.
      const family = doc.page.getByRole("radio", { name: /Whitepaper/ });
      assert.equal(await family.getAttribute("aria-checked"), "false");
      await family.click();
      assert.equal(await family.getAttribute("aria-checked"), "true");
      await doc.page.locator("[data-undo]").click();
      assert.equal(await family.getAttribute("aria-checked"), "false");
      await doc.page.locator("[data-redo]").click();
      assert.equal(await family.getAttribute("aria-checked"), "true");
      assert.deepEqual(doc.errors, []);
      await doc.close();
    },
  );

  await check(
    "fix 2.5 and 2.6: a phone shows Version in the theme editor and full-width rail thumbnails",
    async () => {
      const { page, errors, close } = await open({
        width: 390,
        height: 844,
        query: "phone=1&view=theme&name=event&controls=0",
      });
      const status = page.locator("[data-design-bar] [aria-label$=status]");
      assert.match(await status.innerText(), /^Version \d/);
      assert.equal(await page.locator("[data-draft-badge]").count(), 0);
      await page.goto(
        `${harness}?phone=1&view=story&name=corporate&controls=0`,
      );
      await page.waitForSelector("[data-rail-thumbnail]");
      const widths = await page.evaluate(() => {
        const rail = document.querySelector(
          "nav[aria-label='Master and layouts']",
        );
        return {
          rail: rail.getBoundingClientRect().width,
          thumbs: [...rail.querySelectorAll("[data-rail-thumbnail]")].map(
            (node) => node.getBoundingClientRect().width,
          ),
        };
      });
      for (const width of widths.thumbs)
        assert.ok(
          width >= widths.rail - 16,
          `thumbnail ${width} in a ${widths.rail} column`,
        );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 2.7 and 2.4: an A4 portrait page fills its column; the Artwork picture has no empty band",
    async () => {
      const { page, errors, close } = await open({
        query: "view=document&name=plain&controls=0",
      });
      const measure = () =>
        page.evaluate(() => {
          // DG-328: the page is the real document page; its column is the box it sits in.
          const sheet = document.querySelector("[data-document-page=cover]");
          const column = sheet.parentElement;
          const s = sheet.getBoundingClientRect();
          const c = column.getBoundingClientRect();
          return {
            ratio: s.height / s.width,
            fill: Math.max(s.width / c.width, s.height / c.height),
          };
        });
      for (const [width, query] of [
        [1280, "view=document&name=plain&controls=0"],
        [390, "phone=1&view=document&name=plain&controls=0"],
      ]) {
        await page.setViewportSize({ width, height: width > 400 ? 820 : 844 });
        await page.goto(`${harness}?${query}`);
        await page.waitForSelector("[data-document-page=cover]");
        const fit = await measure();
        assert.ok(
          Math.abs(fit.ratio - 297 / 210) < 0.01,
          `at ${width} the page ratio is ${fit.ratio}`,
        );
        assert.ok(
          fit.fill > 0.97,
          `at ${width} the page fills ${fit.fill} of its column`,
        );
      }
      await page.goto(`${harness}?view=overview&controls=0`);
      await page.waitForSelector("[data-artwork-mosaic]");
      const cover = await page.evaluate(() => {
        const mosaic = document.querySelector("[data-artwork-mosaic]");
        const m = mosaic.getBoundingClientRect();
        const area = [...mosaic.children]
          .map((node) => node.getBoundingClientRect())
          .reduce((sum, r) => sum + r.width * r.height, 0);
        return area / (m.width * m.height);
      });
      assert.ok(cover > 0.97, `the artwork covers ${cover} of its picture`);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check("the source split shows the design's YAML", async () => {
    const { page, errors, close } = await open({
      query: "view=story&name=corporate&controls=0",
    });
    await page.getByRole("button", { name: "Show source" }).click();
    await page.waitForSelector("[data-source-pane] .monaco-editor", {
      timeout: 30_000,
    });
    await page
      .locator("[data-source-pane] .view-lines")
      .getByText("layouts:")
      .first()
      .waitFor({ timeout: 15_000 });
    await page.waitForTimeout(300);
    assertFits(await canvasFit(page), "with Source open");
    const cut = await page.evaluate(() => {
      const editor = document
        .querySelector("[data-source-pane] .monaco-editor")
        .getBoundingClientRect();
      return [...document.querySelectorAll("[data-source-pane] .view-line")]
        .map((line) => line.firstElementChild?.getBoundingClientRect().right)
        .filter((right) => right > editor.right + 1).length;
    });
    assert.equal(cut, 0, "YAML lines run past the source pane");
    assert.deepEqual(errors, []);
    await close();
  });

  await check(
    "fix 3: the slide canvas fits its pane, centred across and right under its heading, at laptop and wide sizes",
    async () => {
      for (const [width, height] of [
        [1280, 820],
        [1366, 768],
        [1440, 900],
        [1920, 1080],
      ]) {
        const { page, errors, close } = await open({
          width,
          height,
          query: "view=story&name=corporate&controls=0",
        });
        await page.waitForSelector("[data-canvas-pane] [data-canvas]");
        await page.waitForTimeout(200);
        assertFits(await canvasFit(page), `${width}x${height}`);
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  // DG-325 (critic r5): a long name with the editor's actions showing. The name truncates and the
  // bar keeps one row, on the widths the bar's group basis was chosen for.
  for (const width of [1280, 1024])
    await check(
      `a long name with the editor's actions keeps the bar on one row at ${width}`,
      async () => {
        const { page, errors, close } = await open({
          width,
          query: "view=story&name=corporate&controls=0&longName=1",
        });
        const edits = {
          story: async () => {
            await page.locator("[data-canvas] [data-zone]").first().focus();
            await page.keyboard.press("ArrowRight");
          },
          theme: async () => {
            await page
              .locator("[data-role='brand.accent'] button")
              .first()
              .click();
            const input = page.locator("[data-hex-input='brand.accent:light']");
            await input.fill("#123456");
            await input.press("Enter");
          },
          document: () =>
            page.getByRole("radio", { name: /Whitepaper/ }).click(),
        };
        for (const [view, name] of [
          ["story", "corporate"],
          ["theme", "corporate"],
          ["document", "plain"],
        ]) {
          await page.goto(
            `${harness}?view=${view}&name=${name}&controls=0&longName=1`,
          );
          await page.waitForSelector("[data-design-bar]");
          await edits[view]();
          const propose = page.getByRole("button", { name: /^Propose/ });
          await propose.waitFor();
          const bar = await page.evaluate(() => {
            const header = document.querySelector("[data-design-bar]");
            const last = header.querySelector("nav li:last-child span");
            return {
              height: header.getBoundingClientRect().height,
              crumbs: [
                ...header.querySelectorAll("nav li:not([role=presentation])"),
              ].map((item) => item.getBoundingClientRect().height),
              long: last.textContent.includes("for the northern region"),
              truncated: last.scrollWidth > last.clientWidth,
              right: header.scrollWidth - header.clientWidth,
            };
          });
          assert.ok(bar.long, `${view}: the long name is in the bar`);
          assert.ok(bar.truncated, `${view}: the long name truncates`);
          assert.equal(bar.right, 0, `${view}: the bar overflows`);
          assert.ok(
            bar.height <= 49,
            `${view}: the bar is ${bar.height} px tall at ${width}`,
          );
          assert.ok(
            bar.crumbs.every((height) => height <= 24),
            `${view}: a crumb wraps (${bar.crumbs})`,
          );
          await shot(page, `${view}-long-name-actions-light-${width}`);
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // DG-325 (critic r6): a long parent theme's name gives way in a role row; the row keeps saying
  // what it is. Hosted rows cannot show this: every one there is Overridden.
  for (const width of [1280, 1024])
    await check(
      `a long parent theme keeps each role row's name and hint at ${width}`,
      async () => {
        const { page, errors, close } = await open({
          width,
          query: "view=theme&name=corporate&controls=0&longName=1",
        });
        await page.waitForSelector("[data-role]");
        const rows = await page
          .locator("[data-role] > button")
          .evaluateAll((buttons) =>
            buttons.map((button) => {
              const status = button.querySelector("[data-row-status]");
              const hint = button.querySelector("[data-role-hint]");
              const label = hint.previousElementSibling;
              return {
                role: button.parentElement.dataset.role,
                label: label.getBoundingClientRect().width,
                hint: hint.getBoundingClientRect().width,
                long: status.textContent.includes("for the northern region"),
                statusCut: status.scrollWidth > status.clientWidth,
                statusRight: status.getBoundingClientRect().right,
                buttonRight: button.getBoundingClientRect().right,
                overflow: button.scrollWidth - button.clientWidth,
              };
            }),
          );
        const long = rows.filter((row) => row.long);
        assert.ok(long.length > 0, "a row names the long parent");
        for (const row of rows) {
          assert.ok(row.label > 40, `${row.role}: label ${row.label} px`);
          assert.ok(row.hint > 40, `${row.role}: hint ${row.hint} px`);
          assert.equal(row.overflow, 0, `${row.role}: the row overflows`);
          assert.ok(row.statusRight <= row.buttonRight, row.role);
        }
        assert.ok(
          long.every((row) => row.statusCut),
          "the status truncates",
        );
        assert.deepEqual(errors, []);
        await close();
      },
    );

  await check(
    "fix 4 and 5: no disabled Propose at rest; Propose appears with the first change",
    async () => {
      const { page, errors, close } = await open({
        query: "view=theme&name=corporate&controls=0",
      });
      await page.waitForSelector("[data-role]");
      const propose = page.getByRole("button", { name: /^Propose/ });
      assert.equal(await propose.count(), 0, "theme: no Propose at rest");
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /^Draft \d+\.\d+ · no changes$/,
      );
      await page.locator("[data-role='brand.accent'] button").first().click();
      const input = page.locator("[data-hex-input='brand.accent:light']");
      await input.fill("#123456");
      await input.press("Enter");
      await propose.waitFor();
      assert.equal(await propose.isEnabled(), true);
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /· 1 changed$/,
      );
      await page.goto(`${harness}?view=document&name=plain&controls=0`);
      await page.waitForSelector("[data-surface=document-design-editor]");
      assert.equal(await propose.count(), 0, "document: no Propose at rest");
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /no changes$/,
      );
      await page.getByRole("radio", { name: /Whitepaper/ }).click();
      await propose.waitFor();
      assert.match(await propose.innerText(), /^Propose version \d+\.\d+$/);
      assert.equal(
        await page.locator("button[disabled]", { hasText: /^Propose/ }).count(),
        0,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 6 and 7: one hex field and a swatch-only trigger; status and contrast once per role",
    async () => {
      const { page, errors, close } = await open({
        query: "view=theme&name=event&controls=0",
      });
      await page.waitForSelector("[data-scheme-field]");
      const fields = await page
        .locator("[data-scheme-field]")
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            hex: node.querySelectorAll("[data-hex-input]").length,
            inputs: node.querySelectorAll("input[type=text], input:not([type])")
              .length,
            trigger: node.querySelector("[data-swatch-trigger]")
              ? node.querySelector("[data-swatch-trigger]").textContent.trim()
              : null,
          })),
        );
      assert.ok(fields.length >= 2, "an open role shows its scheme fields");
      for (const field of fields) {
        assert.equal(field.hex, 1, "one hex field");
        assert.equal(field.inputs, 1, "no second text field");
        assert.equal(field.trigger, "", "the swatch trigger shows no hex");
      }
      const roles = await page.locator("[data-role]").evaluateAll((nodes) =>
        nodes.map((node) => {
          const status = node
            .querySelector("[data-row-status]")
            ?.textContent.trim();
          const text = node.textContent;
          return {
            id: node.getAttribute("data-role"),
            open: Boolean(node.querySelector("[data-scheme-field]")),
            fields: node.querySelectorAll("[data-scheme-field]").length,
            contrast: node.querySelectorAll("[data-contrast]").length,
            status,
            repeats: status ? text.split(status).length - 1 : 0,
          };
        }),
      );
      for (const role of roles) {
        assert.ok(
          role.contrast <= (role.open ? role.fields : 1),
          `${role.id}: contrast shown ${role.contrast} times`,
        );
        assert.ok(role.repeats <= 1, `${role.id}: "${role.status}" repeats`);
      }
      const accent = roles.find((role) => role.id === "brand.accent");
      assert.equal(accent.status, "Changed in this draft");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check("fix 13: counts read in correct plurals", async () => {
    const { page, errors, close } = await open({ query: "controls=0" });
    for (const [view, ready] of [
      ["overview", "[data-surface=overview]"],
      ["themes", "[data-open=theme-corporate]"],
      ["artwork", "[data-artwork]"],
      ["stories", "[data-open^=story-]"],
      ["documents", "[data-open^=document-]"],
      ["picker", "[data-surface=picker]"],
    ]) {
      await page.goto(`${harness}?view=${view}&controls=0`);
      await page.waitForSelector(ready);
      const text = await page.locator(AREA_CONTENT).innerText();
      assert.doesNotMatch(
        text,
        /(^|\D)1 (documents|stories|themes|pieces|designs|layouts|parts)\b/,
        `${view}: singular count with a plural noun`,
      );
      assert.doesNotMatch(
        text,
        /(^|\D)(0|[2-9]|\d{2,}) (document|story|theme|piece|design|layout)\b(?! design)/,
        `${view}: plural count with a singular noun`,
      );
    }
    await page.goto(`${harness}?view=themes&controls=0`);
    assert.match(
      await page.locator("[data-open=theme-event]").innerText(),
      /1 document(?!s)/,
    );
    await page.goto(`${harness}?view=overview&controls=0`);
    const counts = await page.locator("[data-card-count]").allInnerTexts();
    assert.equal(counts.length, 4, "each section card has its count line");
    for (const count of counts) assert.match(count.trim(), /^\d+ [a-z]+$/);
    assert.deepEqual(errors, []);
    await close();
  });

  await check(
    "a part failure shows an inline alert and keeps the draft",
    async () => {
      const { page, errors, close } = await open({ query: "controls=0" });
      for (const [view, name] of [
        ["theme", "event"],
        ["story", "corporate"],
        ["document", "plain"],
        ["overview", ""],
      ]) {
        await page.goto(
          `${harness}?view=${view}&name=${name}&state=part-error&controls=0`,
        );
        const alert = page.locator("[data-part-error]");
        await alert.waitFor();
        assert.equal(await alert.getAttribute("role"), "alert");
        assert.equal(
          await page.locator("[data-design-error]").count(),
          0,
          `${view}: the whole screen did not fail`,
        );
        if (view !== "overview")
          assert.match(
            await page.locator("[data-draft-badge]").innerText(),
            /\d+ changed$/,
            `${view}: the draft is kept`,
          );
        await alert.getByRole("button", { name: "Try again" }).click();
        await alert.waitFor({ state: "detached" });
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 1: a phone reads the theme and document editors, with no editing controls",
    async () => {
      const { page, errors, close } = await open({
        width: 390,
        height: 844,
        query: "phone=1",
      });
      for (const [view, name, ready] of [
        ["theme", "event", "[data-surface=theme-editor]"],
        ["document", "plain", "[data-surface=document-design-editor]"],
        ["story", "corporate", "[data-surface=story-design-editor]"],
      ]) {
        await page.goto(
          `${harness}?phone=1&view=${view}&name=${name}&controls=0`,
        );
        await page.waitForSelector(ready);
        const main = page.locator(AREA_CONTENT);
        for (const [what, locator] of [
          ["hex field", main.locator("[data-hex-input]")],
          ["swatch trigger", main.locator("[data-swatch-trigger]")],
          ["Propose", main.getByRole("button", { name: /^Propose/ })],
          ["Discard", main.getByRole("button", { name: /^Discard/ })],
          ["switch", main.getByRole("switch")],
          ["select", main.getByRole("combobox")],
          [
            "Duplicate layout",
            main.getByRole("button", { name: "Duplicate layout" }),
          ],
        ])
          assert.equal(await locator.count(), 0, `${view} on a phone: ${what}`);
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "dialogs hand focus back to their opener; card lifts stop under reduced motion",
    async () => {
      const { page, errors, close } = await open({
        query: "view=theme&name=event&controls=0",
      });
      const propose = page.getByRole("button", { name: /^Propose/ });
      await propose.click();
      await page.locator("[data-dialog=propose]").waitFor();
      await page.keyboard.press("Escape");
      await page
        .locator("[data-dialog=propose]")
        .waitFor({ state: "detached" });
      assert.equal(
        await propose.evaluate((node) => node === document.activeElement),
        true,
        "Propose has focus again",
      );
      await page.goto(`${harness}?view=picker&controls=0`);
      const opener = page.locator("[data-action=new-story]");
      await opener.click();
      await page.locator("[data-dialog=new-story]").waitFor();
      await page.keyboard.press("Escape");
      await page
        .locator("[data-dialog=new-story]")
        .waitFor({ state: "detached" });
      assert.equal(
        await opener.evaluate((node) => node === document.activeElement),
        true,
        "New story has focus again",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`${harness}?view=overview&controls=0`);
      const motion = await page
        .locator("[data-open^=section-]")
        .first()
        .evaluate((node) => {
          const style = getComputedStyle(node);
          return {
            property: style.transitionProperty,
            duration: style.transitionDuration,
          };
        });
      assert.ok(
        motion.property === "none" ||
          motion.duration.split(",").every((d) => parseFloat(d) <= 0.01),
        `card still moves: ${JSON.stringify(motion)}`,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "New story preselects the default design; Properties › Design follows or pins",
    async () => {
      const { page, errors, close } = await open({
        query: "view=picker&controls=0",
      });
      await page.click("[data-action=new-story]");
      const dialog = page.locator("[data-dialog=new-story]");
      await dialog.waitFor();
      assert.equal(
        await dialog.getByRole("radio", { checked: true }).count(),
        1,
      );
      assert.equal(
        await dialog
          .locator("#design-choice-corporate")
          .getAttribute("aria-checked"),
        "true",
      );
      await dialog.locator("#design-choice-summit").click();
      await dialog.getByRole("button", { name: "Create story" }).click();
      await page
        .getByRole("status")
        .getByText(/Summit/)
        .waitFor();
      assert.match(
        await page.locator("[data-design-line]").innerText(),
        /following latest/,
      );
      await page
        .getByRole("radio", { name: /Pin/ })
        .or(page.getByRole("button", { name: /^Pin/ }))
        .first()
        .click();
      assert.match(
        await page.locator("[data-design-line]").innerText(),
        /pinned to/,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "every state shows on every surface, and readers never see editing controls",
    async () => {
      const { page, errors, close } = await open();
      for (const [view, name, ready] of SURFACES) {
        for (const state of STATES) {
          await page.goto(
            `${harness}?view=${view}&name=${name}&state=${state}&controls=0`,
          );
          await page.waitForSelector(
            state === "loading" || state === "error"
              ? `${AREA_CONTENT} > *`
              : ready,
          );
          const where = `${view} ${state}`;
          if (state === "loading")
            assert.ok(
              (await page.locator("[aria-busy=true]").count()) > 0 ||
                view === "picker",
              `${where}: busy`,
            );
          if (state === "error" && view !== "picker") {
            assert.ok(
              await page
                .getByText(/did not load/)
                .first()
                .isVisible(),
              `${where}: error`,
            );
            assert.ok(
              await page.getByRole("button", { name: "Retry" }).isVisible(),
              `${where}: retry`,
            );
          }
          if (
            state === "restricted" &&
            !["picker", "artwork"].includes(view) &&
            view !== "overview"
          )
            assert.ok(
              await page.locator("[data-design-notice=restricted]").isVisible(),
              `${where}: notice`,
            );
          if (state === "restricted" || state === "readonly") {
            assert.equal(
              await page.locator("[data-hex-input]").count(),
              0,
              `${where}: no hex input`,
            );
            assert.equal(
              await page.getByRole("button", { name: /^Propose/ }).count(),
              0,
              `${where}: no propose`,
            );
            assert.equal(
              await page
                .getByRole("button", { name: "Duplicate layout" })
                .count(),
              0,
              `${where}: no duplicate`,
            );
          }
          if (
            state === "conflict" &&
            (view === "theme" || view === "story" || view === "document")
          )
            assert.ok(
              await page.locator("[data-design-notice=conflict]").isVisible(),
              `${where}: conflict`,
            );
          if (state === "empty" && view === "overview") {
            assert.equal(
              await page.locator("[data-empty-section]").count(),
              4,
              `${where}: empty section cards`,
            );
            assert.equal(
              await page
                .locator(`${AREA_CONTENT} [data-open], ${AREA_CONTENT} img`)
                .count(),
              0,
              `${where}: no thumbnails`,
            );
            assert.equal(
              await page.locator("aside [role=treeitem]").count(),
              6,
              `${where}: the rail lists sections only`,
            );
          }
          if (
            state === "empty" &&
            [
              "themes",
              "artwork",
              "stories",
              "documents",
              "story",
              "theme",
              "document",
              "theme-artwork",
            ].includes(view)
          )
            assert.ok(
              await page.locator("[data-design-empty]").first().isVisible(),
              `${where}: empty`,
            );
        }
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 fix 2: a document design's draft stops on a colleague's version and resolves through Compare",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          query: `view=document&name=plain&state=conflict&controls=0&theme=${theme}`,
        });
        const notice = page.locator("[data-design-notice=conflict]");
        await notice.waitFor();
        const text = await notice.innerText();
        assert.match(
          text,
          /Dana .*published\s+version 1\.2 while you were editing/s,
        );
        assert.match(text, /proposed as 1\.3/);
        const propose = page.getByRole("button", {
          name: "Propose version 1.3",
        });
        assert.equal(
          await propose.isDisabled(),
          true,
          "Propose waits for Compare",
        );
        await shot(page, `document-conflict-${theme}-1280`);
        await notice.getByRole("button", { name: "Compare versions" }).click();
        const dialog = page.locator("[data-dialog=document-compare]");
        await dialog.waitFor();
        assert.deepEqual(
          await dialog
            .locator("[data-compare-setting]")
            .evaluateAll((rows) =>
              rows.map((row) => row.dataset.compareSetting),
            ),
          ["Accent colour", "Cover art position"],
        );
        const margins = dialog.locator(
          "[data-compare-setting='Accent colour']",
        );
        assert.match(await margins.innerText(), /Yours\s*#7C3AED/);
        assert.match(await margins.innerText(), /Version 1\.2\s*#0B6B3A/);
        await shot(page, `document-compare-${theme}-1280`);
        await margins.getByRole("radio").nth(1).click();
        await dialog.getByRole("button", { name: "Apply choices" }).click();
        await dialog.waitFor({ state: "hidden" });
        await page.getByText("Your draft now builds on version 1.2").waitFor();
        assert.equal(await notice.count(), 0, "the notice goes");
        assert.equal(await propose.isEnabled(), true);
        assert.match(
          await page
            .locator(
              "[data-setting-row='colour:brand.accent'] [data-hex-input]",
            )
            .inputValue(),
          /#0B6B3A/i,
          "the chosen colour reaches the settings",
        );
        assert.deepEqual(errors, []);
        await close();
        const phone = await open({
          width: 390,
          height: 844,
          query: `view=document&name=plain&state=conflict&controls=0&theme=${theme}`,
        });
        await phone.page.locator("[data-design-notice=conflict]").waitFor();
        await shot(phone.page, `document-conflict-${theme}-390`);
        // Critic fix 4 (DG-328): a phone reads the conflict as text; comparing is for a larger screen.
        assert.equal(
          await phone.page
            .getByRole("button", { name: "Compare versions" })
            .count(),
          0,
          "a phone has no Compare button",
        );
        const sideways = await phone.page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        assert.ok(sideways <= 0, `390 ${theme}: ${sideways} px sideways`);
        assert.deepEqual(phone.errors, []);
        await phone.close();
      }
    },
  );

  await check(
    "critic r8 polish 1: a notice keeps its distance from the panes under it",
    async () => {
      const { page, errors, close } = await open();
      for (const [view, name, state] of [
        ["theme", "event", "conflict"],
        ["theme", "event", "restricted"],
        ["theme", "event", "readonly"],
      ]) {
        await page.goto(
          `${harness}?view=${view}&name=${name}&state=${state}&controls=0`,
        );
        const notice = page.locator("[data-design-notice]").first();
        await notice.waitFor();
        await shot(page, `notice-${view}-${state}-1280`);
        const gap = await notice.evaluate((node) => {
          const column = node.parentElement;
          const below = column.nextElementSibling;
          return (
            below.getBoundingClientRect().top -
            node.getBoundingClientRect().bottom
          );
        });
        assert.ok(gap >= 12, `${view} ${state}: ${gap} px under the notice`);
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 polish 2: a document design's loading and error are the other editors'",
    async () => {
      const { page, errors, close } = await open();
      const cardHeight = async (view, name) => {
        await page.goto(
          `${harness}?view=${view}&name=${name}&state=error&controls=0`,
        );
        const card = page.locator("[data-design-error]");
        await card.waitFor();
        return (await card.boundingBox()).height;
      };
      const story = await cardHeight("story", "corporate");
      const document = await cardHeight("document", "plain");
      assert.ok(
        Math.abs(story - document) <= 1,
        `error card: story ${story} px, document ${document} px`,
      );
      for (const state of ["error", "loading"]) {
        await page.goto(
          `${harness}?view=document&name=plain&state=${state}&controls=0`,
        );
        await page.locator("[data-design-bar]").waitFor();
        assert.equal(
          await page.locator("[data-draft-badge]").count(),
          0,
          `${state}: no draft badge while nothing loaded`,
        );
        assert.equal(
          await page.getByRole("button", { name: /^(Undo|Redo)/ }).count(),
          0,
          `${state}: no undo or redo`,
        );
      }
      assert.equal(
        await page.locator("[data-skeleton-page]").count(),
        1,
        "loading draws the page",
      );
      const page210 = await page.locator("[data-skeleton-page]").boundingBox();
      assert.ok(
        Math.abs(page210.width / page210.height - 210 / 297) < 0.02,
        `the skeleton page is A4: ${page210.width} by ${page210.height}`,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 polish 3: the theme skeleton's tiles sit where the tiles arrive",
    async () => {
      const { page, errors, close } = await open();
      const tops = async (selector) =>
        page
          .locator(selector)
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getBoundingClientRect().top),
          );
      await page.goto(
        `${harness}?view=theme&name=corporate&state=loading&controls=0`,
      );
      await page.locator("[data-skeleton-tile]").first().waitFor();
      const skeleton = await tops("[data-skeleton-tile]");
      await page.goto(`${harness}?view=theme&name=corporate&controls=0`);
      await page.locator("[data-preview=slide]").first().waitFor();
      const loaded = await page
        .locator("[data-preview=slide]")
        .first()
        .evaluate((node) => {
          const grid = node.closest("figure").parentElement;
          return [...grid.querySelectorAll(":scope > figure")].map(
            (figure) => figure.lastElementChild.getBoundingClientRect().top,
          );
        });
      assert.equal(skeleton.length, loaded.length);
      loaded.forEach((top, index) =>
        assert.ok(
          Math.abs(top - skeleton[index]) <= 8,
          `tile ${index}: skeleton ${skeleton[index]}, loaded ${top}`,
        ),
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r10 polish 3: the story skeleton's rail, canvas and inspector sit where they land",
    async () => {
      const { page, errors, close } = await open();
      const measure = async (probes) => {
        const boxes = {};
        for (const [label, selector, index] of probes)
          boxes[label] = await page.locator(selector).nth(index).boundingBox();
        return boxes;
      };
      await page.goto(
        `${harness}?view=story&name=corporate&state=loading&controls=0`,
      );
      await page.locator("[data-skeleton-canvas]").waitFor();
      const skeleton = await measure([
        ["master", "[data-skeleton-thumbnail]", 0],
        ["first layout", "[data-skeleton-thumbnail]", 1],
        ["heading", "[data-skeleton-heading]", 0],
        ["canvas", "[data-skeleton-canvas]", 0],
        ["inspector", "[data-skeleton-inspector]", 0],
      ]);
      await page.goto(`${harness}?view=story&name=corporate&controls=0`);
      await page.locator("[data-canvas-pane] > div").first().waitFor();
      await page.waitForTimeout(250);
      const landed = await measure([
        ["master", "[data-rail-thumbnail]", 0],
        ["first layout", "[data-rail-thumbnail]", 1],
        ["heading", `${AREA_CONTENT} h2.text-subtitle`, 0],
        ["canvas", "[data-canvas-pane] > div", 0],
        ["inspector", "[data-inspector-slot]", 0],
      ]);
      for (const label of Object.keys(skeleton))
        for (const edge of ["x", "y", "width"])
          assert.ok(
            label === "heading" && edge === "width"
              ? true
              : Math.abs(skeleton[label][edge] - landed[label][edge]) <= 8,
            `${label} ${edge}: skeleton ${skeleton[label][edge]}, loaded ${landed[label][edge]}`,
          );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 polish 4: the new story dialog's design names share one line",
    async () => {
      const { page, errors, close } = await open({
        query: "view=picker&controls=0",
      });
      await page.click("[data-action=new-story]");
      const dialog = page.locator("[data-dialog=new-story]");
      await dialog.waitFor();
      // The words themselves: a badge makes its row taller and centres them lower in it, so the
      // rows' own tops agree either way.
      const tops = await dialog
        .locator("[data-picker-name]")
        .evaluateAll((names) =>
          names.map((name) => {
            const words = document.createRange();
            words.selectNodeContents(name.firstChild);
            return words.getBoundingClientRect().top;
          }),
        );
      assert.ok(tops.length >= 2, "at least two designs");
      assert.deepEqual(new Set(tops).size, 1, `name tops: ${tops}`);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 polish 5: a role opens by itself only because the draft changed it",
    async () => {
      const { page, errors, close } = await open();
      const open_ = async (query) => {
        await page.goto(`${harness}?${query}&controls=0`);
        await page.locator("[data-role]").first().waitFor();
        return page
          .locator("[data-role]")
          .evaluateAll((rows) =>
            rows
              .filter(
                (row) =>
                  row
                    .querySelector("button[aria-expanded]")
                    .getAttribute("aria-expanded") === "true",
              )
              .map((row) => row.dataset.role),
          );
      };
      assert.deepEqual(await open_("view=theme&name=corporate"), []);
      assert.deepEqual(await open_("view=theme&name=event"), ["brand.accent"]);
      assert.deepEqual(
        await open_("view=theme&name=event&state=restricted"),
        [],
      );
      assert.deepEqual(await open_("view=theme&name=event&state=readonly"), []);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "critic r8 polish 6: a part's guide is 3:1 against its slide, on either ground in either app theme",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          query: `view=story&name=corporate&controls=0&theme=${theme}`,
        });
        await page
          .locator("[data-canvas-pane] [data-canvas] [data-zone]")
          .first()
          .waitFor();
        const names = await page
          .locator("button[data-layout]")
          .evaluateAll((buttons) =>
            buttons.map((button) => button.dataset.layout),
          );
        const seen = new Set();
        for (const name of names) {
          await page.locator(`button[data-layout='${name}']`).first().click();
          const canvas = page.locator(
            `[data-canvas-pane] [data-canvas='${name}']`,
          );
          await canvas.waitFor();
          const ground = await canvas.getAttribute("data-slide-ground");
          if (seen.has(ground)) continue;
          seen.add(ground);
          // The first drawn guide (`data-guide`, in paint order) of a part that is not
          // selected; the layer's keyboard frame over it (`data-box-frame`, invisible at
          // rest) takes the pointer.
          const part = await canvas.evaluate((root) =>
            [...root.querySelectorAll("[data-guide]")]
              .map((guide) => guide.dataset.part)
              .find(
                (id) =>
                  root
                    .querySelector(`[data-box-frame="${CSS.escape(id)}"]`)
                    ?.getAttribute("aria-pressed") === "false",
              ),
          );
          const frame = canvas.locator(`[data-box-frame="${part}"]`);
          const zone = canvas.locator(`[data-guide][data-part="${part}"]`);
          await page.mouse.move(0, 0);
          const rest = await guideContrast(zone);
          assert.ok(
            rest.ratio >= 3,
            `${theme} app, ${ground} slide: guide ${rest.ratio.toFixed(2)}:1`,
          );
          assert.ok(
            rest.screenWidth >= 1 && rest.screenWidth < 2,
            `${theme} app, ${ground} slide: guide is ${rest.screenWidth} px on screen`,
          );
          const painted = await guidePixels(page, zone);
          assert.ok(
            painted.strongest >= 3,
            `${theme} app, ${ground} slide: painted guide ${painted.strongest.toFixed(2)}:1 on ${painted.ground}`,
          );
          console.log(
            `    ${theme} app, ${ground} slide: computed ${rest.ratio.toFixed(2)}:1, painted ${painted.strongest.toFixed(2)}:1, ${rest.screenWidth.toFixed(2)} px wide`,
          );
          const box = await frame.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await canvas
            .locator(`[data-guide][data-hover][data-part="${part}"]`)
            .waitFor();
          const hover = await guideContrast(zone);
          assert.ok(
            hover.ratio > rest.ratio,
            `${theme} app, ${ground} slide: hover steps up (${rest.ratio} to ${hover.ratio})`,
          );
          await page.mouse.move(0, 0);
          await shot(page, `story-guides-${ground}-slide-${theme}-1280`);
        }
        assert.deepEqual(
          [...seen].sort(),
          ["dark", "light"],
          "both grounds reached",
        );
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "critic r8 polish 7: every editor lets a reader suggest a change, and the overview offers no review",
    async () => {
      const { page, errors, close } = await open();
      for (const [view, name, title, noun] of [
        ["theme", "event", /^Suggest a change to /, "theme"],
        ["story", "corporate", /^Suggest a change to /, "story design"],
        ["document", "plain", /^Suggest a change to /, "document design"],
      ]) {
        await page.goto(
          `${harness}?view=${view}&name=${name}&state=restricted&controls=0`,
        );
        const action = page
          .locator("[data-design-notice=restricted]")
          .getByRole("button", { name: "Suggest a change" });
        await action.click();
        const dialog = page.locator("[data-dialog=suggest]");
        await dialog.waitFor();
        assert.match(await dialog.getByRole("heading").innerText(), title);
        assert.ok(
          (await dialog.innerText()).includes(`change the ${noun}.`),
          `${view}: says what the owners decide about`,
        );
        await dialog.getByLabel("What should change").waitFor();
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(
          await action.evaluate((node) => node === document.activeElement),
          true,
          `${view}: focus returns to the action`,
        );
      }
      await page.goto(`${harness}?view=overview&state=restricted&controls=0`);
      await page.locator("[data-surface=overview]").waitFor();
      const main = page.locator(AREA_CONTENT);
      assert.equal(
        await main.getByRole("button", { name: "Review", exact: true }).count(),
        0,
      );
      assert.ok(
        (await main
          .getByRole("button", { name: "View", exact: true })
          .count()) > 0,
      );
      await page.goto(`${harness}?view=overview&controls=0`);
      await page.locator("[data-surface=overview]").waitFor();
      assert.ok(
        (await main
          .getByRole("button", { name: "Review", exact: true })
          .count()) > 0,
        "a design owner still reviews",
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check("Retry brings an error back to the filled surface", async () => {
    const { page, errors, close } = await open({
      query: "view=themes&state=error&controls=0",
    });
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForSelector("[data-open=theme-corporate]", {
      timeout: 5_000,
    });
    assert.deepEqual(errors, []);
    await close();
  });

  await check("conflicts resolve through Compare", async () => {
    const { page, errors, close } = await open({
      query: "view=theme&name=event&state=conflict&controls=0",
    });
    await page.getByRole("button", { name: "Compare versions" }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: /Apply/ }).click();
    await page
      .locator("[data-design-notice=conflict]")
      .waitFor({ state: "detached" });
    await page.goto(
      `${harness}?view=story&name=corporate&state=conflict&controls=0`,
    );
    await page.getByRole("button", { name: "Compare versions" }).click();
    await page.getByRole("button", { name: /Keep mine/ }).click();
    await page
      .locator("[data-design-notice=conflict]")
      .waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await close();
  });

  await check(
    "fix 3.1: the tooltip's shortcut text reads at 4.5:1 or more, light and dark",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          width: 1440,
          height: 900,
          query: `theme=${theme}&view=story&name=corporate&controls=0`,
        });
        await page
          .locator("[data-canvas=two-column] [data-zone]")
          .first()
          .click();
        await page.keyboard.press("ArrowRight");
        await page.locator("[data-undo]").hover();
        const tip = page.locator("[data-slot=tooltip-content]").first();
        await tip.waitFor();
        await page.waitForTimeout(250);
        const ratios = await tip.evaluate((node) => {
          // Paint each colour over the tooltip's ground on a canvas, so alpha and oklch resolve
          // the way the browser draws them, then take the WCAG ratio of the two pixels.
          const ctx = document.createElement("canvas").getContext("2d");
          const pixel = (ground, ink) => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = ground;
            ctx.fillRect(0, 0, 1, 1);
            if (ink) {
              ctx.fillStyle = ink;
              ctx.fillRect(0, 0, 1, 1);
            }
            return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
          };
          const lum = (rgb) => {
            const [r, g, b] = rgb.map((v) => {
              const c = v / 255;
              return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const ratio = (a, b) => {
            const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
            return (hi + 0.05) / (lo + 0.05);
          };
          const groundColour = getComputedStyle(node).backgroundColor;
          const ground = pixel(groundColour);
          const shortcut = node.querySelector("[data-tooltip-shortcut]");
          return {
            label: ratio(
              pixel(groundColour, getComputedStyle(node).color),
              ground,
            ),
            shortcut: shortcut
              ? ratio(
                  pixel(groundColour, getComputedStyle(shortcut).color),
                  ground,
                )
              : 0,
            text: shortcut?.textContent ?? "",
          };
        });
        assert.ok(
          ratios.text.length > 0,
          `${theme}: the tooltip shows a shortcut`,
        );
        assert.ok(
          ratios.shortcut >= 4.5,
          `${theme}: the shortcut reads at ${ratios.shortcut.toFixed(2)}:1`,
        );
        assert.ok(
          ratios.label >= 4.5,
          `${theme}: the label reads at ${ratios.label}`,
        );
        console.log(
          `  ${theme}: label ${ratios.label.toFixed(1)}:1, shortcut ${ratios.shortcut.toFixed(1)}:1`,
        );
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "fix 3.3 and 3.4: the overview cards span the panels' width; the Artwork card shows whole pieces with a dark tile",
    async () => {
      for (const [width, height] of [
        [1280, 820],
        [1440, 900],
        [1920, 1080],
      ]) {
        const { page, errors, close } = await open({
          width,
          height,
          query: "view=overview&controls=0",
        });
        await page.waitForSelector("[data-overview-panels]");
        const edges = await page.evaluate(() => {
          const cards = [
            ...document.querySelectorAll("[data-section-cards] > li"),
          ].map((node) => node.getBoundingClientRect());
          const panels = document
            .querySelector("[data-overview-panels]")
            .getBoundingClientRect();
          return {
            cardsLeft: Math.min(...cards.map((r) => r.left)),
            cardsRight: Math.max(...cards.map((r) => r.right)),
            rows: new Set(cards.map((r) => Math.round(r.top))).size,
            panelsLeft: panels.left,
            panelsRight: panels.right,
          };
        });
        assert.ok(
          Math.abs(edges.cardsRight - edges.panelsRight) <= 1,
          `at ${width} the cards end at ${edges.cardsRight}, the panels at ${edges.panelsRight}`,
        );
        assert.ok(Math.abs(edges.cardsLeft - edges.panelsLeft) <= 1);
        if (width >= 1440) assert.equal(edges.rows, 1, `at ${width}: one row`);
        const mosaic = await page.evaluate(() =>
          [...document.querySelectorAll("[data-artwork-mosaic] > *")].map(
            (tile) => {
              const image = getComputedStyle(tile.querySelector("img"));
              return {
                ground: tile.getAttribute("data-artwork-ground"),
                fit: image.objectFit,
                inset: parseFloat(image.paddingTop),
              };
            },
          ),
        );
        assert.equal(mosaic.length, 3);
        assert.equal(
          mosaic[0].ground,
          "dark",
          "the cover leads on the dark surface",
        );
        assert.ok(
          mosaic.some((tile) => tile.ground !== "dark"),
          `one dark tile beside a light one: ${JSON.stringify(mosaic)}`,
        );
        // DG-325 (critic r5): the lead cover runs to its tile's edge, as it runs off a slide; the
        // logos beside it keep their clear space.
        for (const tile of mosaic)
          assert.equal(tile.fit, "contain", "every piece shows whole");
        assert.equal(mosaic[0].inset, 0, "the lead cover bleeds");
        for (const tile of mosaic.slice(1))
          assert.ok(tile.inset > 0, "a logo keeps its clear space");
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "fix 3.5 and 3.6: the theme editor's statuses form one column; contrast chips read one level and one ratio",
    async () => {
      for (const [width, height] of [
        [1280, 820],
        [1440, 900],
      ]) {
        const { page, errors, close } = await open({
          width,
          height,
          query: "view=theme&name=corporate&controls=0",
        });
        await page.waitForSelector("[data-role] [data-row-status]");
        const rows = await page.locator("[data-role]").evaluateAll((nodes) =>
          nodes.map((node) => {
            const status = node.querySelector("[data-row-status]");
            const slot = node.querySelector("[data-chip-slot]");
            const list = node.closest("ul");
            return {
              list: [...document.querySelectorAll("ul")].indexOf(list),
              statusRight: status.getBoundingClientRect().right,
              chipRight: slot?.getBoundingClientRect().right ?? null,
              chip: Boolean(slot?.querySelector("[data-contrast]")),
            };
          }),
        );
        assert.ok(
          rows.some((row) => row.chip) && rows.some((row) => !row.chip),
          "rows with and without a chip",
        );
        for (const list of new Set(rows.map((row) => row.list))) {
          const inList = rows.filter((row) => row.list === list);
          const rights = inList.map((row) => row.statusRight);
          const chipRights = inList
            .filter((row) => row.chip)
            .map((row) => row.chipRight);
          assert.ok(
            Math.max(...rights) - Math.min(...rights) <= 1,
            `at ${width} the statuses end at ${[...new Set(rights.map(Math.round))].join(", ")}`,
          );
          assert.ok(
            Math.max(...chipRights) - Math.min(...chipRights) <= 1,
            `at ${width} the chips end at ${[...new Set(chipRights.map(Math.round))].join(", ")}`,
          );
        }
        const fits = await page
          .locator("[data-chip-slot] [data-contrast]")
          .evaluateAll((nodes) =>
            nodes.map(
              (node) =>
                node.getBoundingClientRect().width <=
                node.parentElement.getBoundingClientRect().width + 0.5,
            ),
          );
        assert.ok(fits.every(Boolean), "every chip fits its slot");
        const chips = (
          await page.locator("[data-contrast]").allInnerTexts()
        ).map((text) => text.replace(/^(Light|Dark):\s*/, "").trim());
        assert.ok(
          chips.some((text) => text.includes("graphics")),
          "a graphics chip is on screen",
        );
        for (const text of chips) {
          assert.match(
            text,
            /^(AAA|AAA large|AA|AA large|AA graphics|Below AA|Below AA graphics) \d+\.\d:1$/,
          );
          assert.equal(
            text.match(/:1/g).length,
            1,
            `"${text}" shows one ratio`,
          );
        }
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "fix 5: the theme role rows - one-line hints, one height, status and chip on the row's right edge at 1280-1920 on every tab, light and dark; phone geometry",
    async () => {
      const TABS = [
        "Brand",
        "Slides",
        "Documents",
        "Diagrams",
        "Illustrations",
      ];
      const measure = (page) =>
        page
          .locator("[data-role]:has(> button[aria-expanded=false])")
          .evaluateAll((nodes) =>
            nodes.map((node) => {
              const button = node.querySelector(":scope > button");
              const edge =
                button.getBoundingClientRect().right -
                parseFloat(getComputedStyle(button).paddingRight);
              const hint = node.querySelector("[data-role-hint]");
              const chip = node.querySelector("[data-chip-slot]");
              return {
                id: node.getAttribute("data-role"),
                height: node.getBoundingClientRect().height,
                status: node
                  .querySelector("[data-row-status]")
                  .getBoundingClientRect().right,
                chip: chip ? chip.getBoundingClientRect().right : null,
                edge,
                hintLines: Math.round(
                  hint.getBoundingClientRect().height /
                    parseFloat(getComputedStyle(hint).lineHeight),
                ),
                hintCut: hint.scrollWidth > hint.clientWidth,
              };
            }),
          );
      const near = (values, what) =>
        assert.ok(
          Math.max(...values) - Math.min(...values) <= 1,
          `${what}: ${[...new Set(values.map(Math.round))].join(", ")}`,
        );
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1280, 820],
          [1366, 768],
          [1440, 900],
          [1920, 1080],
        ]) {
          const { page, errors, close } = await open({
            width,
            height,
            query: `theme=${theme}&view=theme&name=corporate&controls=0`,
          });
          await page.waitForSelector("[data-role] [data-row-status]");
          for (const tab of TABS) {
            const where = `${theme} ${width} ${tab}`;
            await page.getByRole("tab", { name: tab }).click();
            await page.waitForSelector("[data-role] [data-row-status]");
            for (const injected of [false, true]) {
              if (injected) {
                // The longest failing chip text, in the first chip.
                const has = await page
                  .locator("[data-chip-slot] [data-contrast]")
                  .count();
                if (!has) continue;
                await page
                  .locator("[data-chip-slot] [data-contrast]")
                  .first()
                  .evaluate((chip) => {
                    [...chip.childNodes]
                      .filter((node) => node.nodeType === Node.TEXT_NODE)
                      .at(-1).textContent = "Below AA graphics 2.1:1";
                  });
                const chip = await page
                  .locator("[data-chip-slot] [data-contrast]")
                  .first()
                  .evaluate((node) => ({
                    height: node.getBoundingClientRect().height,
                    overflow: node.scrollWidth > node.clientWidth,
                  }));
                assert.ok(
                  chip.height < 26,
                  `${where}: the long chip is one line`,
                );
                assert.ok(!chip.overflow, `${where}: the long chip fits`);
              }
              const tag = `${where}${injected ? " (long chip)" : ""}`;
              const rows = await measure(page);
              assert.ok(rows.length >= 3, `${tag}: rows are listed`);
              assert.ok(
                rows.every((row) => row.hintLines === 1 && !row.hintCut),
                `${tag}: every hint is one line, none cut (${rows
                  .filter((row) => row.hintLines !== 1 || row.hintCut)
                  .map((row) => row.id)
                  .join(", ")})`,
              );
              near(
                rows.map((row) => row.height),
                `${tag}: row heights`,
              );
              for (const row of rows) {
                assert.ok(
                  Math.abs(row.status - row.edge) <= 1,
                  `${tag}: ${row.id} status ends ${row.status} vs row edge ${row.edge}`,
                );
                if (row.chip !== null)
                  assert.ok(
                    Math.abs(row.chip - row.edge) <= 1,
                    `${tag}: ${row.id} chip ends ${row.chip} vs row edge ${row.edge}`,
                  );
              }
            }
          }
          assert.deepEqual(errors, []);
          await close();
        }
      }
    },
  );

  await check(
    "fix 5 phone: below md the theme editor stacks; the role list is full width, no chip or hint overflows",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&view=theme&name=corporate&controls=0`,
        });
        await page.waitForSelector(
          "[data-role] [data-row-status], [data-role]",
        );
        const listWidth = await page
          .locator("ul[aria-label$=' roles']")
          .evaluate((ul) => ul.getBoundingClientRect().width);
        assert.ok(
          listWidth >= 340,
          `${theme} phone: role list is ${listWidth} px wide`,
        );
        assert.equal(
          await page.getByRole("separator").count(),
          0,
          "no resize handle on a phone",
        );
        const fit = await page.locator("[data-role]").evaluateAll((nodes) =>
          nodes.map((node) => {
            const button = node.querySelector(":scope > button");
            const edge =
              button.getBoundingClientRect().right -
              parseFloat(getComputedStyle(button).paddingRight);
            const chip = node.querySelector("[data-chip-slot]");
            const hint = node.querySelector("[data-role-hint]");
            return {
              chipOut: chip ? chip.getBoundingClientRect().right - edge : 0,
              cut: hint.scrollWidth > hint.clientWidth,
              titled: hint.getAttribute("title") === hint.textContent,
            };
          }),
        );
        for (const row of fit) {
          assert.ok(
            row.chipOut <= 1,
            `${theme} phone: a chip runs ${row.chipOut} px past its row`,
          );
          assert.ok(
            !row.cut || row.titled,
            `${theme} phone: a cut hint carries its full text in title`,
          );
        }
        const rows = await page.locator("[data-role]").evaluateAll((nodes) =>
          nodes.map((node) => {
            const swatches = node.querySelector("button > span");
            const label = swatches.nextElementSibling;
            const chip = node.querySelector("[data-chip-slot]");
            return {
              gap:
                label.getBoundingClientRect().left -
                swatches.getBoundingClientRect().right,
              chipDelta: chip
                ? chip.getBoundingClientRect().left -
                  label.getBoundingClientRect().left
                : 0,
              chip: Boolean(chip),
            };
          }),
        );
        assert.ok(rows.length >= 3 && rows.some((row) => row.chip));
        for (const row of rows) {
          assert.ok(
            Math.abs(row.gap - 12) <= 1,
            `${theme} phone: swatch-to-label gap ${row.gap}`,
          );
          assert.ok(
            Math.abs(row.chipDelta) <= 1,
            `${theme} phone: chip starts ${row.chipDelta} px from the label`,
          );
        }
        await noSidewaysScroll(page, `${theme} phone role list`);
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "fix 7: the document never scrolls under an editor, a phone's story Layouts tab is one scroller that shows its slide, version notes keep their width",
    async () => {
      const TABS = {
        theme: ["Brand", "Slides", "Documents", "Diagrams", "Illustrations"],
        story: ["Edit", "Preview", "Versions"],
      };
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1440, 900],
          [390, 844],
        ]) {
          const { page, errors, close } = await open({
            width,
            height,
            query: `theme=${theme}`,
          });
          for (const [view, name, ready] of SURFACES) {
            await page.goto(
              `${harness}?theme=${theme}&view=${view}&name=${name}&controls=0`,
            );
            await page.waitForSelector(ready);
            for (const tab of TABS[view] ?? [null]) {
              const where = `${theme} ${width} ${view}${tab ? ` ${tab}` : ""}`;
              if (tab) {
                await page
                  .getByRole("tab", {
                    name: tab === "Edit" ? new RegExp("^(Edit|Layouts)$") : tab,
                  })
                  .first()
                  .click();
                await page.waitForTimeout(150);
              }
              const doc = await page.evaluate(() => ({
                scroll: document.documentElement.scrollHeight,
                inner: innerHeight,
              }));
              assert.equal(doc.scroll, doc.inner, `${where}: the page scrolls`);
              const top = () =>
                page
                  .locator("[data-surface]")
                  .first()
                  .evaluate((node) => node.getBoundingClientRect().top);
              const before = await top();
              await page.mouse.move(width / 2, height / 2);
              for (let step = 0; step < 4; step++) {
                await page.mouse.wheel(0, 2000);
                await page.waitForTimeout(40);
              }
              assert.equal(
                await top(),
                before,
                `${where}: a wheel moved the header`,
              );
            }
          }
          assert.deepEqual(errors, []);
          await close();
        }
      }
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&view=story&name=corporate&controls=0`,
        });
        await page.waitForSelector("[data-phone-edit]");
        const caption = await page
          .locator("[data-phone-edit] p")
          .first()
          .evaluate((node) => {
            const box = node.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, text: node.textContent };
          });
        assert.match(caption.text, /larger screen/);
        assert.ok(
          caption.top >= 0 && caption.bottom <= 844,
          `${theme}: the caption is on the first screen`,
        );
        const small = await page
          .locator("[role=tabpanel][data-state=active] *")
          .evaluateAll((nodes) =>
            nodes
              .filter((node) =>
                ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
              )
              .filter(
                (node) => node.clientHeight < 100 && node.scrollHeight > 0,
              )
              .map((node) => node.className),
          );
        assert.deepEqual(small, [], `${theme}: a tiny scroller in the tab`);
        // A tap marks the thumbnail, moves nothing, and draws no second copy (round 8).
        assert.equal(
          await page.locator("[data-phone-edit] [data-canvas-pane]").count(),
          0,
          `${theme}: no duplicate canvas on a phone`,
        );
        const marked = () =>
          page
            .locator("[data-phone-edit] [data-layout][aria-current=true]")
            .getAttribute("data-layout");
        const scrollOf = () =>
          page.locator("[data-phone-edit]").evaluate((node) => node.scrollTop);
        const wasMarked = await marked();
        const wasAt = await scrollOf();
        // A thumbnail on screen that is not the marked one, as a thumb would tap.
        await page
          .locator(
            "[data-phone-edit] button[data-layout]:not([aria-current=true])",
          )
          .evaluateAll((nodes) => {
            const target = nodes.find((node) => {
              const box = node.getBoundingClientRect();
              return box.top > 120 && box.bottom < innerHeight;
            });
            target.dataset.tapTarget = "";
          });
        await page.locator("[data-tap-target]").click();
        await page.waitForTimeout(500);
        assert.notEqual(
          await marked(),
          wasMarked,
          `${theme}: a tap marks the thumbnail`,
        );
        assert.equal(
          await scrollOf(),
          wasAt,
          `${theme}: a tap leaves the scroll position`,
        );
        const docNow = await page.evaluate(() => [
          document.documentElement.scrollHeight,
          innerHeight,
          document.documentElement.scrollWidth,
          innerWidth,
        ]);
        assert.equal(docNow[0], docNow[1], `${theme}: the page scrolls`);
        assert.equal(
          docNow[2],
          docNow[3],
          `${theme}: the page scrolls sideways`,
        );
        await page.getByRole("tab", { name: "Versions" }).click();
        const notes = await page
          .locator("[role=tabpanel][data-state=active] ol li")
          .evaluateAll((items) =>
            items.map(
              (item) =>
                item.querySelector("span.grow").getBoundingClientRect().width,
            ),
          );
        assert.ok(
          notes.length > 1 && notes.every((w) => w >= 300),
          `${theme}: version notes are ${notes.map(Math.round)} px wide at 390`,
        );
        assert.deepEqual(errors, []);
        await close();
      }
      const desk = await open({
        width: 1280,
        height: 820,
        query: "view=story&name=corporate&controls=0",
      });
      await desk.page.getByRole("tab", { name: "Versions" }).click();
      const oneLine = await desk.page
        .locator("[role=tabpanel][data-state=active] ol li")
        .first()
        .evaluate((item) => {
          const note = item.querySelector("span.grow").getBoundingClientRect();
          const version = item.firstElementChild.getBoundingClientRect();
          return Math.abs(note.top - version.top) <= 4;
        });
      assert.ok(oneLine, "at 1280 the version row stays on one line");
      await desk.close();
    },
  );

  await check(
    "fix 8: one rule under the story tabs, Latest beside its number, an aligned person column, no cut tab word, a capped role list",
    async () => {
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1280, 820],
          [390, 844],
        ]) {
          const { page, errors, close } = await open({
            width,
            height,
            query: `theme=${theme}&view=story&name=corporate&controls=0`,
          });
          await page.waitForSelector("[data-surface=story-design-editor]");
          const rules = (selector) =>
            page.locator(selector).evaluate((list) => {
              const bottom = list.getBoundingClientRect().bottom;
              const panel = document.querySelector(
                "[role=tabpanel][data-state=active]",
              );
              const lines = [];
              for (const node of [
                list,
                panel,
                ...panel.querySelectorAll("*"),
              ]) {
                const style = getComputedStyle(node);
                const box = node.getBoundingClientRect();
                if (box.height === 0 || box.width < 100) continue;
                if (
                  parseFloat(style.borderTopWidth) > 0 &&
                  parseFloat(style.borderBottomWidth) === 0 &&
                  parseFloat(style.borderLeftWidth) === 0 &&
                  box.top >= bottom - 1 &&
                  box.top < bottom + 16
                )
                  lines.push(Math.round(box.top));
              }
              return lines;
            });
          for (const tab of ["Layouts", "Preview", "Versions"]) {
            await page
              .getByRole("tab", {
                name: tab === "Layouts" ? new RegExp("^(Edit|Layouts)$") : tab,
              })
              .click();
            assert.deepEqual(
              await rules("[aria-label='Story design views']"),
              [],
              `${theme} ${width} ${tab}: a second rule sits under the tab list`,
            );
          }
          await page.getByRole("tab", { name: "Versions" }).click();
          const rows = await page
            .locator("[role=tabpanel][data-state=active] ol li")
            .evaluateAll((items) =>
              items.map((item) => {
                const number = item.firstElementChild.getBoundingClientRect();
                const text = document.createRange();
                text.selectNodeContents(item.firstElementChild);
                const badge = item.querySelector("span.order-2 > *");
                return {
                  numberRight: text.getBoundingClientRect().right,
                  badgeLeft: badge ? badge.getBoundingClientRect().left : null,
                  personLeft:
                    item
                      .querySelector("span.order-4 > *")
                      ?.getBoundingClientRect().left ?? null,
                  numberWidth: number.width,
                };
              }),
            );
          if (width < 768) {
            const first = rows[0];
            assert.ok(
              first.badgeLeft - first.numberRight <= 17,
              `${theme}: Latest sits ${first.badgeLeft - first.numberRight} px after the number`,
            );
          } else {
            assert.ok(
              rows.every((row) => Math.abs(row.numberWidth - 56) <= 1),
              "the number column is 56 px",
            );
            const lefts = rows.map((row) => row.personLeft);
            assert.ok(
              lefts.every((left) => left !== null) &&
                Math.max(...lefts) - Math.min(...lefts) <= 1,
              `${theme}: person column starts at ${lefts.map(Math.round)}`,
            );
          }
          assert.deepEqual(errors, []);
          await close();
        }
        const phone = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&view=theme&name=corporate&controls=0`,
        });
        await phone.page.waitForSelector(
          "[role=tablist][aria-label='Role groups']",
        );
        const strip = await phone.page
          .locator("[role=tablist][aria-label='Role groups']")
          .evaluate((list) => {
            const box = list.getBoundingClientRect();
            return [...list.children].map((tab) => {
              const rect = tab.getBoundingClientRect();
              return {
                inside:
                  rect.left >= box.left - 1 && rect.right <= box.right + 1,
                text: tab.scrollWidth <= tab.clientWidth + 1,
              };
            });
          });
        assert.ok(
          strip.every((tab) => tab.inside && tab.text),
          `${theme}: a role tab is cut at 390`,
        );
        await phone.close();
        const wide = await open({
          width: 1920,
          height: 1080,
          query: `theme=${theme}&view=theme&name=corporate&controls=0`,
        });
        await wide.page.waitForSelector("[data-role]");
        const span = await wide.page
          .locator("[data-role]")
          .first()
          .evaluate((row) => {
            const label = row
              .querySelector("button > span:nth-of-type(2)")
              .getBoundingClientRect();
            const status = row
              .querySelector("[data-row-status]")
              .getBoundingClientRect();
            return status.right - label.left;
          });
        assert.ok(
          span <= 600,
          `${theme}: a role row spans ${Math.round(span)} px at 1920`,
        );
        await wide.close();
      }
    },
  );

  await check(
    "fix 9: the story tab rule spans the editor and the dividers meet it; phone role tabs have 8 px padding and even gaps",
    async () => {
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1280, 820],
          [1440, 900],
        ]) {
          const { page, errors, close } = await open({
            width,
            height,
            query: `theme=${theme}&view=story&name=corporate&controls=0`,
          });
          await page.waitForSelector("[data-surface=story-design-editor]");
          const seam = await page.evaluate(() => {
            const surface = document
              .querySelector("[data-surface=story-design-editor]")
              .getBoundingClientRect();
            const list = document
              .querySelector("[aria-label='Story design views']")
              .getBoundingClientRect();
            const panel = document.querySelector(
              "[role=tabpanel][data-state=active]",
            );
            const tops = [
              ...panel.querySelectorAll(
                "aside, .border-l, [data-slot=inspector-panel-container]",
              ),
            ]
              .filter((node) => getComputedStyle(node).display !== "none")
              .map((node) => node.getBoundingClientRect().top);
            return {
              left: list.left - surface.left,
              right: surface.right - list.right,
              rule: list.bottom,
              tops,
            };
          });
          assert.ok(
            Math.abs(seam.left) <= 1 && Math.abs(seam.right) <= 1,
            `${theme} ${width}: the rule is inset ${seam.left} / ${seam.right} px`,
          );
          assert.ok(seam.tops.length >= 2, "a rail and an inspector are drawn");
          for (const top of seam.tops)
            assert.ok(
              Math.abs(top - seam.rule) <= 1,
              `${theme} ${width}: a divider starts at ${top}, the rule is at ${seam.rule}`,
            );
          assert.deepEqual(errors, []);
          await close();
        }
        const phone = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&view=theme&name=corporate&controls=0`,
        });
        await phone.page.waitForSelector(
          "[role=tablist][aria-label='Role groups']",
        );
        const strip = await phone.page
          .locator("[role=tablist][aria-label='Role groups']")
          .evaluate((list) => {
            const tabs = [...list.children];
            const words = tabs.map((tab) => {
              const range = document.createRange();
              range.selectNodeContents(tab);
              return range.getBoundingClientRect();
            });
            return {
              padding: tabs.map((tab) => [
                parseFloat(getComputedStyle(tab).paddingLeft),
                parseFloat(getComputedStyle(tab).paddingRight),
              ]),
              gaps: words.slice(1).map((box, i) => box.left - words[i].right),
              scroll: list.scrollWidth - list.clientWidth,
            };
          });
        assert.ok(
          strip.padding.every(([a, b]) => a === 8 && b === 8),
          `${theme}: tab padding ${JSON.stringify(strip.padding)}`,
        );
        assert.ok(
          Math.min(...strip.gaps) >= 14 &&
            Math.max(...strip.gaps) - Math.min(...strip.gaps) <= 4,
          `${theme}: label gaps ${strip.gaps.map(Math.round)}`,
        );
        assert.ok(strip.scroll <= 0, `${theme}: the tab strip scrolls`);
        await phone.close();
      }
    },
  );

  await check(
    "fix 10: on a phone the layout cards and the Layouts heading start where the caption starts",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&view=story&name=corporate&controls=0&phone=1`,
        });
        await page.waitForSelector("[data-phone-edit]");
        const edges = await page.evaluate(() => {
          const root = document.querySelector("[data-phone-edit]");
          const left = (node) => node.getBoundingClientRect().left;
          return {
            caption: left(root.querySelector("p")),
            heading: left(root.querySelector("h3")),
            cards: [
              ...root.querySelectorAll("[data-layout] > span:first-child"),
            ].map(left),
          };
        });
        assert.ok(edges.cards.length >= 2, "layout cards are drawn");
        for (const card of edges.cards)
          assert.ok(
            Math.abs(card - edges.caption) <= 1,
            `${theme}: a card starts at ${card}, the caption at ${edges.caption}`,
          );
        assert.ok(
          Math.abs(edges.heading - edges.caption) <= 1,
          `${theme}: the heading starts at ${edges.heading}, the caption at ${edges.caption}`,
        );
        await noSidewaysScroll(page, `${theme} phone Layouts`);
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "fix 3.7 and 3.8: after someone else publishes N, the draft reads N+1, and the banner names them with an avatar",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&state=conflict&controls=0",
      });
      const minor = (text) => Number(text.split(".")[1]);
      const word = (version) =>
        new RegExp(`version ${version.replace(".", "\\.")}(?![\\d.])`);
      for (const [view, name, resolve] of [
        ["story", "corporate", /Keep mine/],
        ["theme", "event", /Apply/],
      ]) {
        await page.goto(
          `${harness}?view=${view}&name=${name}&state=conflict&controls=0`,
        );
        const notice = page.locator("[data-design-notice=conflict]");
        await notice.waitFor();
        const title = await notice.locator("h5").innerText();
        const theirs = title.match(/published version (\d+\.\d+)/)[1];
        const person = notice.locator("h5 [data-person-name]");
        assert.equal(
          await person.count(),
          1,
          `${view}: the person is named once`,
        );
        assert.ok(
          await person.evaluate(
            (node) =>
              node.firstElementChild?.getAttribute("data-slot") ===
              "person-avatar",
          ),
          `${view}: the avatar comes before the name`,
        );
        const badge = await page.locator("[data-draft-badge]").innerText();
        const draft = badge.match(/^Draft (\d+\.\d+)/)[1];
        assert.equal(
          minor(draft),
          minor(theirs) + 1,
          `${view}: "${badge}" after someone published ${theirs}`,
        );
        assert.ok(
          (await notice.innerText()).includes(`proposed as ${draft}.`),
          `${view}: the banner says the draft moves to ${draft}`,
        );
        const propose = page.getByRole("button", { name: /^Propose/ });
        assert.equal(await propose.innerText(), `Propose version ${draft}`);
        await notice.getByRole("button", { name: "Compare versions" }).click();
        const compare = page.getByRole("dialog");
        assert.match(await compare.innerText(), word(theirs));
        await compare.getByRole("button", { name: resolve }).click();
        await compare.waitFor({ state: "detached" });
        await propose.click();
        const dialog = page.locator("[data-dialog=propose]");
        await dialog.waitFor();
        assert.match(await dialog.innerText(), word(draft));
        assert.doesNotMatch(
          await dialog.innerText(),
          word(theirs),
          `${view}: the dialog does not reuse ${theirs}`,
        );
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "fix 3.9: a read-only inspector says what it is for, and never asks to select",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&state=readonly&controls=0",
      });
      for (const [state, expected] of [
        ["readonly", /^Published versions are read-only\./],
        ["restricted", /^Only design owners place parts\./],
      ]) {
        await page.goto(
          `${harness}?view=story&name=corporate&state=${state}&controls=0`,
        );
        const note = page.locator("[data-inspector-note]");
        await note.waitFor();
        const text = await note.innerText();
        assert.match(text, expected, `${state}: ${text}`);
        assert.doesNotMatch(
          await page.locator(AREA_CONTENT).innerText(),
          /Select a part/,
          `${state}: asks the reader to select`,
        );
      }
      await page.goto(`${harness}?view=story&name=corporate&controls=0`);
      assert.match(
        await page.locator("[data-inspector-note]").innerText(),
        /^Select a part/,
        "the draft still invites a selection",
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "notes: position fields step with arrow keys; the propose dialog shows each colour's value",
    async () => {
      const { page, errors, close } = await open({
        query: "view=story&name=corporate&controls=0",
      });
      const zone = page.locator("[data-canvas=two-column] [data-zone]").first();
      await zone.focus();
      assert.equal(await zone.getAttribute("aria-pressed"), "true");
      const field = page.locator("[data-geometry-field='Left edge']");
      const x = Number(await field.inputValue());
      const left = async () =>
        Number((await zone.getAttribute("aria-label")).match(/left (\d+)/)[1]);
      await field.focus();
      // Every read is immediate: the field shows the new value before the next press can come.
      await page.keyboard.press("ArrowUp");
      assert.equal(Number(await field.inputValue()), x + 1);
      assert.equal(await left(), x + 1, "the part moves with its field");
      assert.ok(
        await field.evaluate((node) => node === document.activeElement),
        "the field keeps focus after a step",
      );
      await page.keyboard.press("Shift+ArrowUp");
      assert.equal(Number(await field.inputValue()), x + 11);
      await page.keyboard.press("ArrowDown");
      assert.equal(Number(await field.inputValue()), x + 10);
      await page.keyboard.press("Shift+ArrowDown");
      assert.equal(Number(await field.inputValue()), x);
      assert.equal(await left(), x);

      await page.goto(`${harness}?view=theme&name=event&controls=0`);
      await page.getByRole("button", { name: /^Propose/ }).click();
      const dialog = page.locator("[data-dialog=propose]");
      await dialog.waitFor();
      const values = await dialog
        .locator("[data-change-value]")
        .evaluateAll((nodes) =>
          nodes.map((node) => [
            node.getAttribute("data-change-value"),
            node.textContent.trim(),
          ]),
        );
      assert.ok(values.length >= 2, "each change shows its values");
      for (const [, value] of values) assert.match(value, /^#[0-9A-F]{6}$/);
      for (let index = 0; index < values.length; index += 2) {
        assert.equal(values[index][0], "was");
        assert.equal(values[index + 1][0], "now");
        assert.notEqual(values[index][1], values[index + 1][1]);
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  for (const theme of ["light", "dark"]) {
    await check(
      `at 390 wide (${theme}) no surface scrolls sideways; the sections open in a sheet`,
      async () => {
        const { page, errors, close } = await open({
          width: 390,
          height: 844,
          query: `theme=${theme}&phone=1`,
        });
        for (const [view, name, ready] of SURFACES) {
          await page.goto(
            `${harness}?theme=${theme}&phone=1&view=${view}&name=${name}&controls=0`,
          );
          await page.waitForSelector(ready);
          await noSidewaysScroll(page, view);
          await shot(page, `${view}-${theme}-390`);
        }
        await page.getByRole("button", { name: "Design sections" }).click();
        await page
          .getByRole("dialog")
          .getByRole("treeitem", { name: "Overview" })
          .click();
        await page.waitForSelector("[data-surface=overview]");
        assert.deepEqual(errors, []);
        await close();
      },
    );
  }

  if (shots)
    await check(
      "review screenshots: every surface at 1280, the editors at 1366 and 1440, and every editor state",
      async () => {
        for (const theme of ["light", "dark"]) {
          const { page, errors, close } = await open({
            query: `theme=${theme}`,
          });
          for (const [view, name, ready] of SURFACES) {
            await page.goto(
              `${harness}?theme=${theme}&view=${view}&name=${name}`,
            );
            await page.waitForSelector(ready);
            await shot(page, `${view}-${theme}-1280`);
          }
          for (const view of [
            "overview",
            "themes",
            "theme",
            "story",
            "document",
            "picker",
          ]) {
            const name =
              view === "theme"
                ? "event"
                : view === "story"
                  ? "corporate"
                  : view === "document"
                    ? "plain"
                    : "";
            for (const state of STATES.slice(1)) {
              await page.goto(
                `${harness}?theme=${theme}&view=${view}&name=${name}&state=${state}`,
              );
              await page.waitForSelector("[data-design-area]");
              await shot(page, `${view}-${state}-${theme}-1280`);
            }
          }
          await page.goto(
            `${harness}?theme=${theme}&view=story&name=corporate&controls=0`,
          );
          await page.getByRole("button", { name: "Show source" }).click();
          await page.waitForSelector("[data-source-pane] .monaco-editor", {
            timeout: 30_000,
          });
          await shot(page, `story-source-${theme}-1280`);
          await page.goto(`${harness}?theme=${theme}&view=picker&controls=0`);
          await page.click("[data-action=new-story]");
          await shot(page, `picker-new-story-${theme}-1280`);
          await page.goto(
            `${harness}?theme=${theme}&view=theme&name=event&state=conflict&controls=0`,
          );
          await page.getByRole("button", { name: "Compare versions" }).click();
          await shot(page, `theme-compare-${theme}-1280`);
          await page.goto(`${harness}?theme=${theme}&view=theme&name=event`);
          await page.getByRole("button", { name: /^Propose/ }).click();
          await page.locator("[data-dialog=propose]").waitFor();
          await shot(page, `theme-propose-${theme}-1280`);
          await page.goto(`${harness}?theme=${theme}&view=theme&name=event`);
          await page.locator("[data-swatch-trigger]").first().click();
          await shot(page, `theme-swatches-${theme}-1280`);
          await page.goto(
            `${harness}?theme=${theme}&view=document&name=plain&state=restricted&controls=0`,
          );
          await page.getByRole("button", { name: "Suggest a change" }).click();
          await page.locator("[data-dialog=suggest]").waitFor();
          await shot(page, `document-suggest-${theme}-1280`);
          assert.deepEqual(errors, []);
          await close();
          const laptop = await open({
            width: 1366,
            height: 768,
            query: `theme=${theme}`,
          });
          for (const [view, name, ready] of SURFACES.filter(([view]) =>
            ["theme", "story", "document"].includes(view),
          )) {
            await laptop.page.goto(
              `${harness}?theme=${theme}&view=${view}&name=${name}&controls=0`,
            );
            await laptop.page.waitForSelector(ready);
            await shot(laptop.page, `${view}-${theme}-1366`);
          }
          await laptop.page.goto(
            `${harness}?theme=${theme}&view=story&name=corporate&controls=0`,
          );
          await laptop.page
            .getByRole("button", { name: "Show source" })
            .click();
          await laptop.page.waitForSelector(
            "[data-source-pane] .monaco-editor",
            {
              timeout: 30_000,
            },
          );
          await laptop.page.waitForTimeout(400);
          await shot(laptop.page, `story-source-${theme}-1366`);
          assert.deepEqual(laptop.errors, []);
          await laptop.close();
          const wide = await open({
            width: 1440,
            height: 900,
            query: `theme=${theme}`,
          });
          for (const [view, name, ready] of SURFACES.filter(([view]) =>
            ["overview", "theme", "story", "document"].includes(view),
          )) {
            await wide.page.goto(
              `${harness}?theme=${theme}&view=${view}&name=${name}&controls=0`,
            );
            await wide.page.waitForSelector(ready);
            await shot(wide.page, `${view}-${theme}-1440`);
          }
          // Undo state: a nudged part, Undo enabled and its tooltip showing.
          await wide.page.goto(
            `${harness}?theme=${theme}&view=story&name=corporate&controls=0`,
          );
          await wide.page
            .locator("[data-canvas=two-column] [data-zone]")
            .first()
            .click();
          await wide.page.keyboard.press("ArrowRight");
          await wide.page.keyboard.press("ArrowRight");
          await wide.page.locator("[data-undo]").hover();
          await wide.page.getByRole("tooltip").first().waitFor();
          await shot(wide.page, `story-undo-${theme}-1440`);
          assert.deepEqual(wide.errors, []);
          await wide.close();
        }
        await writeFile(
          `${shots}/reference-set.json`,
          `${JSON.stringify({ excluded: "stand-in drawings (theme-preview.tsx)", standIns }, null, 2)}\n`,
        );
      },
    );

  // ---------------------------------------------------------------------------------------------
  // DG-328: the document design editor and the artwork editor of a theme draft.
  // ---------------------------------------------------------------------------------------------

  /** A tiny valid SVG and PNG, for the artwork file field. */
  const SVG = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#19416C"/></svg>',
  );
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );
  const DOC = "view=document&name=plain&controls=0";
  const ART = "view=theme-artwork&name=event&controls=0";
  const DG328_STATES = [
    "empty",
    "loading",
    "error",
    "restricted",
    "conflict",
    "readonly",
    "part-error",
  ];

  await check(
    "DG-328 document editor: family, colours, fonts, logo and art positions replace the old settings",
    async () => {
      const { page, errors, close } = await open({ query: DOC });
      await page.waitForSelector("[data-surface=document-design-editor]");
      // The out-of-scope settings are gone (item DG-328: no page, margin, header or footer editing).
      const main = await page.locator("[data-design-area]").innerText();
      for (const word of ["Margins", "Heading numbers", "Footer", "Header"])
        assert.ok(!main.includes(word), `${word} is not a setting any more`);
      assert.deepEqual(
        await page
          .locator("[data-setting=family] [data-family]")
          .evaluateAll((nodes) => nodes.map((n) => n.dataset.family)),
        ["plain", "whitepaper"],
      );
      const accent = page.locator("[data-setting-row='colour:brand.accent']");
      assert.match(await accent.innerText(), /Set here/);
      const heading = page.locator(
        "[data-setting-row='colour:brand.ink-strong']",
      );
      assert.match(await heading.innerText(), /Inherited from/);
      assert.equal(
        await heading.getByRole("button", { name: "Reset to theme" }).count(),
        0,
      );
      await heading.locator("[data-hex-input]").fill("#0A5C36");
      await heading.locator("[data-hex-input]").press("Enter");
      assert.match(await heading.innerText(), /Set here/);
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /1 changed$/,
      );
      await heading.getByRole("button", { name: "Reset to theme" }).click();
      assert.match(await heading.innerText(), /Inherited from/);
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /no changes$/,
      );
      await page.getByRole("combobox", { name: "Headings font" }).click();
      await page.getByRole("option", { name: "Inter" }).click();
      assert.match(
        await page.locator("[data-setting-row='font:display']").innerText(),
        /Set here/,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 document editor: art moves by keyboard and drag, Escape cancels, Reset position restores",
    async () => {
      const { page, errors, close } = await open({ query: DOC });
      const frame = page.locator("[data-box-frame='cover-art']");
      await frame.waitFor();
      const row = page.locator("[data-zone-row='cover-art']");
      const read = async () =>
        ((await row.innerText()).match(/\d+% across[^\n]*/) ?? [""])[0];
      const before = await read();
      await frame.focus();
      await page.keyboard.press("Shift+ArrowDown");
      assert.notEqual(await read(), before);
      assert.match(
        await page.locator("[data-draft-badge]").innerText(),
        /1 changed$/,
        "moving one piece changes one setting",
      );
      await page.getByRole("button", { name: /^Undo/ }).click();
      assert.equal(await read(), before);
      const box = await frame.boundingBox();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx - 60, cy + 40, { steps: 6 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.equal(await read(), before, "Escape cancels the drag");
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx - 60, cy + 40, { steps: 6 });
      await page.mouse.up();
      assert.notEqual(await read(), before);
      await row.getByRole("button", { name: /^Reset position/ }).click();
      assert.equal(await read(), before);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 document editor: every state; a phone and a reader see no editing controls",
    async () => {
      const { page, errors, close } = await open();
      for (const state of DG328_STATES) {
        await page.goto(`${harness}?${DOC}&state=${state}`);
        await page.waitForSelector("[data-design-bar]");
        if (state === "restricted" || state === "readonly") {
          const main = page.locator("[data-design-area]");
          for (const [what, locator] of [
            ["radio", main.getByRole("radio")],
            ["combobox", main.getByRole("combobox")],
            ["hex", main.locator("[data-hex-input]")],
            ["frame", main.locator("[data-box-frame]")],
          ])
            assert.equal(await locator.count(), 0, `${state}: ${what}`);
        }
      }
      assert.deepEqual(errors, []);
      await close();
      const phone = await open({
        width: 390,
        height: 844,
        query: `phone=1&${DOC}`,
      });
      await phone.page.waitForSelector("[data-document-page=cover]");
      for (const [what, locator] of [
        ["radio", phone.page.locator("[data-design-area]").getByRole("radio")],
        ["frame", phone.page.locator("[data-design-area] [data-box-frame]")],
        [
          "combobox",
          phone.page.locator("[data-design-area]").getByRole("combobox"),
        ],
      ])
        assert.equal(await locator.count(), 0, `phone: ${what}`);
      assert.deepEqual(phone.errors, []);
      await phone.close();
    },
  );

  await check(
    "DG-328 artwork editor: add, replace and retire in a theme draft",
    async () => {
      const { page, errors, close } = await open({ query: ART });
      await page.waitForSelector("[data-surface=artwork-editor]");
      const cards = () => page.locator("[data-artwork]").count();
      const was = await cards();
      await page.getByRole("button", { name: "Add artwork" }).click();
      const dialog = page.locator("[data-dialog=artwork-piece]");
      await dialog.waitFor();
      await dialog.getByLabel("Name").fill("Harbour band");
      await dialog.locator("input[type=file]").setInputFiles({
        name: "band.svg",
        mimeType: "image/svg+xml",
        buffer: SVG,
      });
      await dialog.getByRole("button", { name: "Add to draft" }).click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await cards(), was + 1);
      await page
        .getByRole("button", { name: /^Replace picture/ })
        .first()
        .click();
      await dialog.waitFor();
      await dialog.locator("input[type=file]").setInputFiles({
        name: "new.png",
        mimeType: "image/png",
        buffer: PNG,
      });
      await dialog.getByRole("button", { name: /^Replace picture/ }).click();
      await dialog.waitFor({ state: "detached" });
      assert.match(
        await page.locator("[data-change-badge]").first().innerText(),
        /replaced/i,
      );
      await page
        .getByRole("button", { name: /^Retire/ })
        .first()
        .click();
      await page.locator("[data-dialog=retire]").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("[data-dialog=retire]").waitFor({ state: "detached" });
      assert.equal(await page.locator("[data-retired]").count(), 0);
      await page
        .getByRole("button", { name: /^Retire/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Retire piece" }).click();
      assert.equal(await page.locator("[data-retired]").count(), 1);
      assert.equal(await cards(), was + 1, "the retired card stays");
      await page.getByRole("button", { name: /^Undo retire/ }).click();
      assert.equal(await page.locator("[data-retired]").count(), 0);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 artwork editor: every state; a phone and a reader see no editing controls",
    async () => {
      const { page, errors, close } = await open();
      for (const state of DG328_STATES) {
        await page.goto(`${harness}?${ART}&state=${state}`);
        await page.waitForSelector("[data-design-bar]");
        if (state === "restricted" || state === "readonly")
          for (const name of [/Add artwork/, /Replace/, /Retire/])
            assert.equal(
              await page.getByRole("button", { name }).count(),
              0,
              `${state}: ${name}`,
            );
      }
      assert.deepEqual(errors, []);
      await close();
      const phone = await open({
        width: 390,
        height: 844,
        query: `phone=1&${ART}`,
      });
      await phone.page.waitForSelector("[data-surface=artwork-editor]");
      for (const name of [/Add artwork/, /Replace/, /Retire/])
        assert.equal(
          await phone.page.getByRole("button", { name }).count(),
          0,
          `phone: ${name}`,
        );
      assert.deepEqual(phone.errors, []);
      await phone.close();
    },
  );

  // DG-328 fix round 1 (design critic): pictures, frames at rest, the empty page, phone conflict,
  // the conflict's retired piece, the file field, and the polish items.

  const brokenPictures = (page) =>
    page.evaluate(
      () =>
        [...document.querySelectorAll("[data-design-area] img")].filter(
          (img) => img.complete && img.naturalWidth === 0,
        ).length,
    );

  await check(
    "DG-328 fix 1: the fixtures draw real pictures, and a picture that will not load becomes a named tile",
    async () => {
      for (const query of [
        ART,
        DOC,
        "view=theme-artwork&name=event&controls=0&theme=dark",
      ]) {
        const { page, errors, close } = await open({ query });
        await page.waitForSelector("[data-design-bar]");
        await page.waitForTimeout(400);
        assert.equal(await brokenPictures(page), 0, `${query}: broken images`);
        // No tile at all: Plain's logo (its theme sets no logo) draws the base lockup now.
        const tiles = await page
          .locator("[data-picture-fallback]")
          .evaluateAll((nodes) => nodes.length);
        assert.equal(tiles, 0, `${query}: every fixture picture exists`);
        assert.deepEqual(errors, []);
        await close();
      }
      // Plain's cover has a logo zone and the theme sets no logo: the base lockup the print
      // draws, never a tile and never nothing.
      const { page, close } = await open({ query: DOC });
      await page.waitForSelector("[data-document-page=cover]");
      const logoZone =
        "[data-document-page=cover] [data-document-zone=cover-logo]";
      assert.ok(
        await page
          .locator(`${logoZone} [data-document-lockup]`)
          .first()
          .isVisible(),
        "the logo zone draws the lockup",
      );
      assert.equal(
        await page.locator(`${logoZone} [data-picture-fallback]`).count(),
        0,
        "the logo zone draws no stand-in tile",
      );
      await close();
      // A picture that fails to load shows the piece's name.
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 820 },
      });
      const page2 = await ctx.newPage();
      // The module that names the file loads; the picture itself (an image request) does not.
      await page2.route("**/placeholder-cover-a.svg*", (route) =>
        route.request().resourceType() === "image"
          ? route.abort()
          : route.continue(),
      );
      await page2.goto(`${harness}?${ART}`);
      await page2.waitForSelector("[data-artwork=cover-a]");
      const tile = page2.locator(
        "[data-artwork=cover-a] [data-picture-fallback]",
      );
      await tile.waitFor();
      assert.match(await tile.innerText(), /Cover, harbour/);
      assert.equal(await brokenPictures(page2), 0);
      await ctx.close();
    },
  );

  await check(
    "DG-328 fix 2: every movable piece has a labelled dashed frame at rest, and the list starts on screen",
    async () => {
      const { page, errors, close } = await open({ query: DOC });
      await page.waitForSelector("[data-zone-frame]");
      const frames = page.locator("[data-zone-frame]");
      assert.ok(
        (await frames.count()) >= 2,
        "a frame for each piece on the cover",
      );
      for (const id of ["cover-art", "cover-logo"]) {
        const frame = page.locator(`[data-zone-frame='${id}']`);
        assert.equal(
          await frame.evaluate((n) => getComputedStyle(n).borderTopStyle),
          "dashed",
        );
        assert.ok(
          (await frame.innerText()).trim().length > 0,
          `${id} is labelled`,
        );
      }
      const list = await page.locator("[data-zone-list]").boundingBox();
      assert.ok(list.y + 60 < 820, `the list starts on screen (y ${list.y})`);
      // Selecting a piece hands its frame to the editor's own handles.
      await page.locator("[data-box-frame='cover-art']").click();
      assert.equal(
        await page.locator("[data-zone-frame='cover-art']").count(),
        0,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 fix 3: the empty state keeps the sample page and says the rest as a note under it",
    async () => {
      const { page, errors, close } = await open({
        query: `${DOC}&state=empty`,
      });
      await page.waitForSelector("[data-design-empty]");
      assert.ok(await page.locator("[data-document-page=cover]").isVisible());
      const pageBox = await page
        .locator("[data-document-page=cover]")
        .boundingBox();
      const note = await page.locator("[data-design-empty]").boundingBox();
      assert.ok(
        note.y >= pageBox.y + pageBox.height - 1,
        "the note sits under the page",
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 fix 4 and 5: a phone's conflict names the published number in its notice as text; the retired piece is marked",
    async () => {
      for (const [query, number] of [
        [`phone=1&${DOC}&state=conflict`, "1.2"],
        [`phone=1&${ART}&state=conflict`, "1.1"],
      ]) {
        const { page, errors, close } = await open({
          width: 390,
          height: 844,
          query,
        });
        await page.locator("[data-design-notice=conflict]").waitFor();
        assert.match(
          await page.locator("[data-design-bar]").innerText(),
          /Draft \d+\.\d+ · \d+ changed/,
        );
        assert.match(
          await page.locator("[data-design-notice=conflict]").innerText(),
          new RegExp(`version ${number.replace(".", "\\.")}`, "i"),
        );
        for (const name of [/Compare versions/, /Build on version/])
          assert.equal(
            await page.getByRole("button", { name }).count(),
            0,
            `${query}: ${name}`,
          );
        assert.deepEqual(errors, []);
        await close();
      }
      const { page, errors, close } = await open({
        query: `${ART}&state=conflict`,
      });
      const badge = page.locator(
        "[data-artwork=streak] [data-change-badge=theirs]",
      );
      await badge.waitFor();
      assert.match(await badge.innerText(), /Retired in 1\.1/);
      await page.getByRole("button", { name: /^Build on version/ }).click();
      assert.equal(await page.locator("[data-change-badge=theirs]").count(), 0);
      assert.match(
        await page.locator("[data-artwork=streak]").innerText(),
        /Retired/,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 fix 6: the file field is a button with a preview, not the browser's Choose File input",
    async () => {
      const { page, errors, close } = await open({ query: ART });
      await page.getByRole("button", { name: "Add artwork" }).click();
      const dialog = page.locator("[data-dialog=artwork-piece]");
      await dialog.waitFor();
      assert.ok(
        (await dialog.locator("input[type=file]").boundingBox()).width <= 1,
        "the browser's own file input is not drawn",
      );
      await dialog.getByRole("button", { name: "Choose a file" }).focus();
      assert.ok(
        await dialog.getByRole("button", { name: "Choose a file" }).isVisible(),
      );
      await dialog.locator("input[type=file]").setInputFiles({
        name: "band.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#19416C"/></svg>',
        ),
      });
      assert.match(
        await dialog.locator("[data-file-name]").innerText(),
        /band\.svg/,
      );
      await dialog.locator("[data-file-preview] img").waitFor();
      assert.ok(
        await dialog
          .locator("[data-file-preview] img")
          .evaluate((img) => img.complete && img.naturalWidth > 0),
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      // It opens empty again.
      await page.getByRole("button", { name: "Add artwork" }).click();
      await dialog.waitFor();
      assert.equal(await dialog.locator("[data-file-preview]").count(), 0);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 fix 7 and polish: hints, labels, skeleton, error title, restricted note, retired wording, no jump",
    async () => {
      const { page, errors, close } = await open({ query: DOC });
      await page.waitForSelector("[data-surface=document-design-editor]");
      assert.match(
        await page
          .locator("[data-setting-row='colour:brand.ink-strong']")
          .innerText(),
        /Section headings and the Whitepaper title/,
      );
      assert.ok(
        (
          await page
            .locator("[data-setting-row^='colour:'] label")
            .first()
            .boundingBox()
        ).width <= 1,
        "no drawn Light label",
      );
      const loaded = await page.locator("[data-setting=family]").boundingBox();
      await page.goto(`${harness}?${DOC}&state=loading`);
      await page.waitForSelector("[data-skeleton-first]");
      const skeleton = await page
        .locator("[data-skeleton-first]")
        .boundingBox();
      assert.equal(
        Math.round(skeleton.width),
        Math.round(loaded.width),
        "the loading column is as wide as the loaded one",
      );
      assert.equal(Math.round(skeleton.x), Math.round(loaded.x));
      await page.goto(`${harness}?${DOC}&state=error`);
      await page.getByText("The Plain document design did not load").waitFor();
      await page.goto(`${harness}?${ART}&state=loading`);
      await page.waitForSelector("[data-surface=artwork-editor]");
      assert.equal(
        await page.locator("[data-surface=artwork-editor] p.invisible").count(),
        1,
        "the artwork skeleton holds the intro line",
      );
      await page.goto(`${harness}?${ART}&state=restricted`);
      await page.waitForSelector("[data-surface=artwork-editor]");
      assert.doesNotMatch(
        await page.locator("[data-design-area]").innerText(),
        /Changes here are a draft/,
      );
      await page.goto(`${harness}?${ART}`);
      assert.match(
        await page.locator("[data-design-area]").innerText(),
        /Changes here are a draft/,
      );
      // A badge on a card moves nothing under it; a retired piece says what happens to its layouts.
      const button = page
        .locator("[data-artwork=cover-a]")
        .getByRole("button", { name: /^Replace picture/ });
      const before = (await button.boundingBox()).y;
      await button.click();
      const dialog = page.locator("[data-dialog=artwork-piece]");
      await dialog.locator("input[type=file]").setInputFiles({
        name: "n.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>',
        ),
      });
      await dialog.getByRole("button", { name: /^Replace picture/ }).click();
      await dialog.waitFor({ state: "detached" });
      await page
        .locator("[data-artwork=cover-a] [data-change-badge]")
        .waitFor();
      assert.equal(
        (await button.boundingBox()).y,
        before,
        "the badge moves nothing",
      );
      await page
        .getByRole("button", { name: /^Retire/ })
        .nth(1)
        .click();
      await page.getByRole("button", { name: "Retire piece" }).click();
      assert.match(
        await page.locator("[data-retired]").innerText(),
        /layouts? will be flagged/,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // DG-328 fix round 2 (design critic): frames on paper, the tile caption, empty wording, wrapped
  // hints, and the loading skeleton's page.

  await check(
    "DG-328 round 2: resting frames and the cover lockup are drawn against the paper in both themes",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          query: `${DOC}&theme=${theme}`,
        });
        await page.waitForSelector("[data-zone-frame]");
        const read = await page.evaluate(() => {
          const rgb = (c) =>
            c
              .match(/[\d.]+/g)
              .slice(0, 3)
              .map(Number);
          const lum = (c) => {
            const [r, g, b] = rgb(c).map((v) => {
              const x = v / 255;
              return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const ratio = (a, b) => {
            const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
            return (hi + 0.05) / (lo + 0.05);
          };
          const paper = getComputedStyle(
            document.querySelector("[data-document-page=cover]"),
          ).backgroundColor;
          const frame = document.querySelector("[data-zone-frame='cover-art']");
          const label = frame.firstElementChild;
          const cs = getComputedStyle(frame);
          const ls = getComputedStyle(label);
          const lockup = document.querySelector(
            "[data-document-page=cover] [data-document-lockup]",
          );
          return {
            frame: ratio(cs.borderTopColor, paper),
            label: ratio(ls.color, ls.backgroundColor),
            lockup: lockup
              ? ratio(getComputedStyle(lockup).color, paper)
              : null,
            tiles: document.querySelectorAll(
              "[data-document-page=cover] [data-picture-fallback]",
            ).length,
          };
        });
        assert.ok(
          read.frame >= 3,
          `${theme}: frame ${read.frame.toFixed(1)}:1 on the paper`,
        );
        assert.ok(
          read.label >= 4.5,
          `${theme}: label ${read.label.toFixed(1)}:1`,
        );
        assert.equal(
          read.tiles,
          0,
          `${theme}: the cover draws no stand-in tile`,
        );
        assert.ok(
          read.lockup !== null && read.lockup >= 4.5,
          `${theme}: the lockup is ${read.lockup?.toFixed(1)}:1 on the paper`,
        );
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "DG-328 round 2: the empty page has its own wording; hints wrap on a phone; both hints match the drawing",
    async () => {
      const { page, errors, close } = await open({
        query: `${DOC}&state=empty`,
      });
      await page.waitForSelector("[data-design-empty]");
      const note = await page.locator("[data-design-area]").innerText();
      assert.doesNotMatch(note, /Choose a piece/);
      assert.deepEqual(errors, []);
      await close();
      const phone = await open({
        width: 390,
        height: 844,
        query: `phone=1&${DOC}`,
      });
      await phone.page.waitForSelector(
        "[data-setting-row='colour:brand.ink-strong']",
      );
      const cut = await phone.page.evaluate(() =>
        [...document.querySelectorAll("[data-setting-row] span.text-caption")]
          .filter((n) => getComputedStyle(n).textOverflow === "ellipsis")
          .map((n) => n.textContent),
      );
      assert.deepEqual(cut, [], "no hint is cut with an ellipsis");
      const rows = await phone.page.locator("[data-design-area]").innerText();
      assert.match(rows, /Section headings and the Whitepaper title/);
      assert.match(rows, /Body text and the Plain cover title/);
      await phone.close();
    },
  );

  await check(
    "DG-328 round 2: the loading skeleton's page, toggle and column sit where the loaded ones land",
    async () => {
      const { page, errors, close } = await open({ query: DOC });
      await page.waitForSelector("[data-document-page=cover]");
      const loadedPage = await page.locator("[data-art-canvas]").boundingBox();
      const loadedToggle = await page
        .locator("[aria-label='Page to edit']")
        .boundingBox();
      await page.goto(`${harness}?${DOC}&state=loading`);
      await page.waitForSelector("[data-skeleton-page]");
      const sk = await page.locator("[data-skeleton-page]").boundingBox();
      for (const key of ["x", "y", "width", "height"])
        assert.ok(
          Math.abs(sk[key] - loadedPage[key]) <= 2,
          `page ${key}: ${sk[key]} vs ${loadedPage[key]}`,
        );
      const toggle = await page.locator("[data-skeleton-toggle]").boundingBox();
      assert.ok(
        toggle.y + toggle.height < sk.y,
        "the toggle sits above the page",
      );
      for (const key of ["x", "y", "width", "height"])
        assert.ok(
          Math.abs(toggle[key] - loadedToggle[key]) <= 6,
          `toggle ${key}: ${toggle[key]} vs ${loadedToggle[key]}`,
        );
      assert.deepEqual(errors, []);
      await close();
    },
  );
  // DG-328 fix round 3 (design critic): paper-relative stand-in, the phone badge, phone wording,
  // one empty explanation, and the phone loading order.

  const rgbOf = (page, selector, prop) =>
    page.evaluate(
      ([sel, key]) => {
        const node = document.querySelector(sel);
        const probe = document.createElement("canvas");
        probe.width = probe.height = 1;
        const ctx = probe.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 1, 1);
        ctx.fillStyle = getComputedStyle(node)[key];
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      },
      [selector, prop],
    );
  const lum = ([r, g, b]) => {
    const f = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  await check(
    "DG-328 round 3: the cover lockup is drawn against the paper in dark mode",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          query: `theme=${theme}&${DOC}`,
        });
        const lockup = "[data-document-page=cover] [data-document-lockup]";
        await page.waitForSelector(lockup);
        const ink = await rgbOf(page, lockup, "color");
        const paper = await rgbOf(
          page,
          "[data-document-page=cover]",
          "backgroundColor",
        );
        assert.ok(lum(paper) > 0.6, `${theme}: the paper is light`);
        assert.ok(
          ratio(ink, paper) >= 4.5,
          `${theme}: the lockup holds 4.5:1 on the paper (${ratio(ink, paper).toFixed(2)})`,
        );
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "DG-328 E2g: the lockup's frame hugs the lockup, and no zone frame's label covers its piece",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({
          query: `theme=${theme}&${DOC}`,
        });
        await page.waitForSelector("[data-zone-frame=cover-logo]");
        await page.waitForTimeout(400);
        const read = await page.evaluate(() => {
          const box = (el) => {
            const r = el.getBoundingClientRect();
            return { l: r.left, t: r.top, r: r.right, b: r.bottom };
          };
          const lockup = document.querySelector(
            "[data-document-page=cover] [data-document-lockup]",
          );
          const frame = document.querySelector("[data-zone-frame=cover-logo]");
          const labels = [
            ...document.querySelectorAll("[data-zone-frame]"),
          ].map((f) => {
            const zone = document.querySelector(
              `[data-document-page=cover] [data-document-zone="${f.dataset.zoneFrame}"]`,
            );
            return {
              id: f.dataset.zoneFrame,
              label: box(f.firstElementChild),
              piece: zone ? box(zone) : null,
            };
          });
          return {
            // The drawn ink's width (its contents), not the block the lockup sits in.
            lockup: (() => {
              const range = document.createRange();
              range.selectNodeContents(lockup);
              return range.getBoundingClientRect().width;
            })(),
            frame: frame.getBoundingClientRect().width,
            labels,
          };
        });
        assert.ok(
          Math.abs(read.frame - read.lockup) <= 2,
          `${theme}: the frame is ${read.frame.toFixed(1)} px wide, the lockup ${read.lockup.toFixed(1)} px`,
        );
        assert.ok(
          read.labels.some((l) => l.id === "cover-logo" && l.piece),
          `${theme}: the logo frame is checked`,
        );
        for (const { id, label, piece } of read.labels) {
          if (!piece) continue;
          const overlap =
            label.l < piece.r &&
            label.r > piece.l &&
            label.t < piece.b &&
            label.b > piece.t;
          assert.ok(!overlap, `${theme}: the ${id} label covers its piece`);
        }
        const whole = await page.evaluate(() => {
          const sheet = document
            .querySelector("[data-document-page=cover]")
            .getBoundingClientRect();
          return [...document.querySelectorAll("[data-zone-label]")].map(
            (label) => {
              const r = label.getBoundingClientRect();
              return {
                id: label.dataset.zoneLabel,
                text: label.textContent,
                clipped: label.scrollWidth > label.clientWidth,
                inside:
                  r.left >= sheet.left - 0.5 &&
                  r.right <= sheet.right + 0.5 &&
                  r.top >= sheet.top - 0.5 &&
                  r.bottom <= sheet.bottom + 0.5,
              };
            },
          );
        });
        assert.ok(whole.length > 0, `${theme}: labels are drawn`);
        assert.equal(
          whole.find((l) => l.id === "cover-logo")?.text,
          "Logo",
          `${theme}: the logo label names the whole zone`,
        );
        for (const l of whole) {
          assert.ok(
            !l.clipped,
            `${theme}: the ${l.id} label "${l.text}" is cut`,
          );
          assert.ok(l.inside, `${theme}: the ${l.id} label leaves the page`);
        }
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  await check(
    "DG-328 round 3: the phone badge names the draft when there is one, as the desktop does; larger-screen wording is for phones only",
    async () => {
      for (const [view, name] of [
        ["document", "plain"],
        ["theme-artwork", "event"],
      ]) {
        const part = await open({
          width: 390,
          height: 844,
          query: `phone=1&view=${view}&name=${name}&state=part-error&controls=0`,
        });
        await part.page.waitForSelector("[data-design-bar]");
        assert.match(
          await part.page.locator("[data-design-bar]").innerText(),
          /Draft \d+\.\d+ · \d+ changed/,
          `${view} part-error`,
        );
        await part.close();
        const conflict = await open({
          width: 390,
          height: 844,
          query: `phone=1&view=${view}&name=${name}&state=conflict&controls=0`,
        });
        await conflict.page.waitForSelector("[data-design-notice=conflict]");
        const bar = await conflict.page
          .locator("[data-design-bar]")
          .innerText();
        assert.match(bar, /Draft \d+\.\d+ · \d+ changed/, `${view} conflict`);
        const text = await conflict.page
          .locator("[data-design-notice=conflict]")
          .innerText();
        assert.match(text, /published version 1\.\d/i, `${view} names theirs`);
        assert.match(
          text,
          /larger screen/,
          `${view} conflict asks for a larger screen`,
        );
        await conflict.close();
        const wide = await open({
          query: `view=${view}&name=${name}&state=conflict&controls=0`,
        });
        await wide.page.waitForSelector("[data-design-notice=conflict]");
        assert.doesNotMatch(
          await wide.page.locator("[data-design-notice=conflict]").innerText(),
          /larger screen/,
          `${view} desktop points at the button, not a larger screen`,
        );
        assert.match(
          await wide.page.locator("[data-design-bar]").innerText(),
          /Draft \d+\.\d+ · \d+ changed/,
        );
        await wide.close();
      }
    },
  );

  await check(
    "DG-328 round 3: an empty page is explained once, as what to do",
    async () => {
      const { page, errors, close } = await open({
        query: `${DOC}&state=empty`,
      });
      await page.waitForSelector("[data-design-empty]");
      assert.equal(await page.locator("[data-art-note]").count(), 0);
      const text = await page.locator("[data-design-area]").innerText();
      assert.doesNotMatch(text, /once the design places/);
      assert.doesNotMatch(text, /Nothing is placed/);
      assert.match(
        await page.locator("[data-design-empty]").innerText(),
        /places no pictures[\s\S]*nowhere to go in this design/,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 round 3: the phone loading layout opens with the note and the settings, as the loaded one does",
    async () => {
      const loaded = await open({
        width: 390,
        height: 844,
        query: `phone=1&${DOC}`,
      });
      await loaded.page.waitForSelector("[data-setting-row]");
      const noteY = (
        await loaded.page.locator("[data-phone-note]").boundingBox()
      ).y;
      const colourY = (
        await loaded.page.locator("[data-setting-row]").first().boundingBox()
      ).y;
      await loaded.close();
      const { page, errors, close } = await open({
        width: 390,
        height: 844,
        query: `phone=1&${DOC}&state=loading`,
      });
      await page.waitForSelector("[data-skeleton-phone-note]");
      const sNote = (
        await page.locator("[data-skeleton-phone-note]").boundingBox()
      ).y;
      const sRows = (await page.locator("[data-skeleton-first]").boundingBox())
        .y;
      const sPage = (await page.locator("[data-skeleton-page]").boundingBox())
        .y;
      assert.ok(Math.abs(sNote - noteY) <= 4, `note ${sNote} vs ${noteY}`);
      assert.ok(Math.abs(sRows - colourY) <= 24, `rows ${sRows} vs ${colourY}`);
      assert.ok(sPage > sRows, "the page comes after the settings");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // DG-328 fix round 4 (design critic): phone loading without the toggle, phone-true read-only
  // wording, no promise the empty state cannot keep.

  await check(
    "DG-328 round 4: the phone skeleton has no page toggle; phone read-only wording says a larger screen; a published artwork page claims no draft",
    async () => {
      const sk = await open({
        width: 390,
        height: 844,
        query: `phone=1&${DOC}&state=loading`,
      });
      await sk.page.waitForSelector("[data-skeleton-page]");
      assert.equal(
        await sk.page.locator("[data-skeleton-toggle]").isVisible(),
        false,
      );
      await sk.close();
      for (const [view, name] of [
        ["document", "plain"],
        ["theme-artwork", "event"],
      ]) {
        const phone = await open({
          width: 390,
          height: 844,
          query: `phone=1&view=${view}&name=${name}&state=readonly&controls=0`,
        });
        const notice = phone.page.locator("[data-design-notice=readonly]");
        await notice.waitFor();
        assert.match(await notice.innerText(), /larger screen/, view);
        if (view === "theme-artwork")
          assert.doesNotMatch(
            await phone.page.locator("[data-design-area]").innerText(),
            /Changes here are a draft/,
          );
        await phone.close();
        const wide = await open({
          query: `view=${view}&name=${name}&state=readonly&controls=0`,
        });
        const text = await wide.page
          .locator("[data-design-notice=readonly]")
          .innerText();
        assert.doesNotMatch(text, /larger screen/, `${view} desktop`);
        await wide.close();
      }
    },
  );

  // DG-328 code review round 1: one object URL per chosen file, and a labelled File field.

  await check(
    "DG-328 review: a chosen file makes one object URL that the piece keeps, and the File label names the button",
    async () => {
      const { page, errors, close } = await open({ query: ART });
      await page.waitForSelector("[data-surface=artwork-editor]");
      await page.evaluate(() => {
        window.__urls = { made: 0, revoked: [] };
        const make = URL.createObjectURL.bind(URL);
        const drop = URL.revokeObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          window.__urls.made += 1;
          return make(blob);
        };
        URL.revokeObjectURL = (url) => {
          window.__urls.revoked.push(url);
          drop(url);
        };
      });
      await page.getByRole("button", { name: "Add artwork" }).click();
      const dialog = page.locator("[data-dialog=artwork-piece]");
      await dialog.waitFor();
      assert.ok(
        await dialog
          .getByRole("button", { name: "File Choose a file" })
          .count(),
        "the File label is part of the button's name",
      );
      await dialog.getByLabel("Name").fill("Harbour band");
      await dialog.locator("input[type=file]").setInputFiles({
        name: "band.svg",
        mimeType: "image/svg+xml",
        buffer: SVG,
      });
      await dialog.getByRole("button", { name: "Add to draft" }).click();
      await dialog.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      const urls = await page.evaluate(() => window.__urls);
      assert.equal(urls.made, 1, "one object URL for one chosen file");
      assert.deepEqual(urls.revoked, [], "the kept picture is not revoked");
      const src = await page
        .locator("[data-artwork=harbour-band] img")
        .getAttribute("src");
      assert.match(src, /^blob:/);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "DG-328 shots: the document and artwork editors, light, dark and 390 px, filled and every state",
    async () => {
      if (!shots) return;
      const states = ["filled", ...DG328_STATES];
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1280, 820],
          [390, 844],
        ]) {
          const phone = width < 400 ? "&phone=1" : "";
          const ctx = await open({ width, height, query: `theme=${theme}` });
          for (const [view, name] of [
            ["document", "plain"],
            ["theme-artwork", "event"],
          ]) {
            for (const state of states) {
              await ctx.page.goto(
                `${harness}?theme=${theme}${phone}&view=${view}&name=${name}&state=${state}&controls=0`,
              );
              await ctx.page.waitForSelector("[data-design-bar]");
              await shot(ctx.page, `dg328-${view}-${state}-${theme}-${width}`);
            }
          }
          if (width < 400) {
            await ctx.page.goto(
              `${harness}?theme=${theme}&phone=1&view=document&name=plain&state=filled&controls=0`,
            );
            await ctx.page.waitForSelector("[data-document-page]");
            await ctx.page
              .locator("[data-document-preview]")
              .evaluate((node) => node.scrollIntoView({ block: "start" }));
            await shot(ctx.page, `dg328-document-filled-${theme}-390-page`);
          }
          if (width > 400) {
            await ctx.page.goto(`${harness}?theme=${theme}&${ART}`);
            await ctx.page.getByRole("button", { name: "Add artwork" }).click();
            await ctx.page.locator("[data-dialog=artwork-piece]").waitFor();
            await shot(ctx.page, `dg328-artwork-add-${theme}-${width}`);
            await ctx.page.keyboard.press("Escape");
            await ctx.page
              .getByRole("button", { name: /^Retire/ })
              .first()
              .click();
            await ctx.page.locator("[data-dialog=retire]").waitFor();
            await shot(ctx.page, `dg328-artwork-retire-${theme}-${width}`);
            await ctx.page
              .getByRole("button", { name: "Retire piece" })
              .click();
            await shot(ctx.page, `dg328-artwork-retired-${theme}-${width}`);
          }
          assert.deepEqual(ctx.errors, []);
          await ctx.close();
        }
      }
    },
  );
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
