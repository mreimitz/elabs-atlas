/* DG-96 T3 browser proof: the tree kind drawn end to end, run from the root of an isolated
 * checkout (it creates one file through the Create dialog and removes it at the end).
 *   URL=http://localhost:5643 OUT=docs/findings/2026-10-06-dg96-tree-activation/ \
 *   node tests/tree-activation.mjs
 * Reduced motion throughout. ONLY=a,b,… runs some parts.
 *
 * (a) Create: Tree + the Capability tree starter writes `kind: tree` and opens drawn (60 cards,
 *     three dashed cross links).
 * (b) TB, LR and radial (switched with the top bar's shape control in edit mode), light and dark
 *     at 1440: no two cards overlap (DOM boxes), every card is drawn at its laid-out geometry,
 *     every cross link is dashed; for each picture the published viewer (Interactive HTML) draws
 *     the same picture as the canvas (cards, links, cross links, labels) with no external request.
 * (c) the story: all four steps, each lighting exactly its targets' subtrees (everything else
 *     dimmed) and framing every lit card inside the pane; the same in the published viewer; the
 *     text never changes.
 * (d) export: SVG and PNG cover the whole drawing (cards, link and cross routes, label pills) at
 *     zoom 1, light and dark.
 * (e) 390 wide, light and dark: drawn, no overlap.
 * (f) keyboard: Tab reaches a card and a cross link, each with its accessible name and a visible
 *     focus ring; parent → child links are never focused.
 * (g) drill-in (with DG-96 T4: each mark draws its target kind's own icon).
 * (h) DG-96 T4 sibling reorder on a manual capability tree, light and dark: a branch dragged to a
 *     new sibling slot in LR, TB and radial (held to its axis, its link hidden, an insertion bar),
 *     then Alt + arrow; each time the YAML on disk (only whole lines moved) and the redraw, and
 *     undo restores the text byte for byte; nothing drags in view mode or in the published viewer.
 *     Under auto layout the first drag and Alt + arrow ask; Put it back writes nothing.
 *     Round 2: every Alt + arrow on a card is claimed (the route never changes); two presses in
 *     one task (the second made on a stale drawing) write once and the second is refused with its
 *     reason; E pressed mid-drag puts the card and its link back and drops the bar; in edit mode a
 *     card's description names Alt + arrow. T4b: the undo loop is bounded; the second drag
 *     re-measures its points; a drag cut short by Escape, or by E then Tab, is put back on the
 *     release, not the blur. T4c: in view mode Alt + arrow on a card is left to the browser (not
 *     claimed) and moves nothing; in edit mode an off-axis one is claimed. T4c round 2: Alt+← held
 *     on a card under auto layout asks once; its repeats (on the prompt) are claimed, the route
 *     is kept and nothing is written until the prompt is answered.
 * (j) DG-96 T4c: Alt + arrow on a process step is the browser's in view mode and claimed off-axis
 *     in edit mode.
 * (k) DG-96 T4c: Alt + arrow on an architecture node in edit mode is the browser's.
 * (l) DG-96 T4e: a held key the canvas claimed stays claimed until its key-up: Alt+← held on a
 *     card under auto layout, the prompt answered by pointer while it is held, its repeats on the
 *     closing prompt, <body> and the workspace all claimed; the next press after the key-up is the
 *     browser's. On architecture, Alt+← inside the "Switch to manual layout?" prompt (opened by
 *     React Flow's own nudge) is claimed, Alt+↑ / ↓ there are not. Never claimed: held Alt+← and Alt+↓ that start on <body>,
 *     (view and edit mode), a fresh press after a swallowed key-up, and Alt+← inside another
 *     confirm dialog (Move to trash, dismissed).
 * Alt + arrow is recorded by `recordAltArrows`: whether the page claimed it, read after every page
 * handler; the script then prevents it itself, so a run never actually goes Back.
 * (i) DG-96 T4: a `ws/` target that appears without a text change re-lays out its card.
 * Every part fails on a console error. Every saved file is polled, never waited for blindly.
 */
/* global localStorage, document, window, process, console, getComputedStyle, DOMMatrixReadOnly */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { parse as parseYaml } from "yaml";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5643";
const out = process.env.OUT ?? "docs/findings/2026-10-06-dg96-tree-activation/";
const workspace = new URL("../workspace/", import.meta.url);
const scratch = "node_modules/.tree-activation/";
await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });

// Every file this run writes lives in one run-scoped workspace folder (no leading "_": a `ws/`
// ref segment may not start with one), which must not exist yet and is the only folder removed.
const RUN = `tree-activation-${process.pid}-${Date.now()}`;
const runDir = new URL(`${RUN}/`, workspace);
if (
  await stat(runDir).then(
    () => true,
    () => false,
  )
)
  throw new Error(`workspace/${RUN}/ already exists; refusing to run.`);
await mkdir(runDir);

// Launched inside the try that removes the run folder (DG-96 T4): a failed launch still cleans up.
let browser;
const failures = [];
const results = [];
let passed = 0;
const only = process.env.ONLY?.split(",");
async function check(label, run) {
  const part = /^\((\w)\)/.exec(label)?.[1];
  if (only && !only.includes(part)) return;
  try {
    const note = await run();
    passed += 1;
    results.push(`ok   ${label}${note ? ` (${note})` : ""}`);
    console.log(`ok   ${label}${note ? ` (${note})` : ""}`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    results.push(`FAIL ${label}: ${String(error.message).split("\n")[0]}`);
    console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
  }
}

async function newPage(theme, width, { height = 900, scale = 1 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  await context.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, themeValue(theme)],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const problems = [];
  page.on("console", (message) => {
    const text = message.text();
    if (/\.thumb\.png/.test(text)) return;
    if (message.type() === "error" || /React Flow/i.test(text))
      problems.push(`${message.type()}: ${text}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return {
    context,
    page,
    problems: () =>
      problems.filter(
        (p) => !/Failed to load resource/.test(p) || /HTTP/.test(p),
      ),
  };
}

async function assertTheme(page, theme) {
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    ),
    themeValue(theme),
    "the requested theme is applied",
  );
}

/**
 * The published viewer's theme as rendered, not as requested: it applies the theme the snapshot
 * was taken in (`snapshot.theme` on `<html data-theme>`), never this context's localStorage, so a
 * "dark" picture that rendered light fails here (the false-dark trap of older scripts).
 */
async function assertViewerTheme(view, theme) {
  const got = await view.evaluate(() => {
    const html = document.documentElement;
    // The first painted background from the canvas up (body itself is transparent). Computed
    // colours are oklch(), so each is painted on a 1 px canvas and read back as sRGB.
    const ink = document.createElement("canvas").getContext("2d");
    const srgb = (color) => {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = color;
      ink.fillRect(0, 0, 1, 1);
      return [...ink.getImageData(0, 0, 1, 1).data];
    };
    // Walk up from the canvas collecting every background until an opaque one, then blend the
    // translucent ones over it (a transparent layer never reads as black).
    const layers = [];
    let el = document.querySelector(".react-flow");
    let opaque = false;
    while (el) {
      const rgba = srgb(getComputedStyle(el).backgroundColor);
      if (rgba[3] > 0) layers.push(rgba);
      if (rgba[3] === 255) {
        opaque = true;
        break;
      }
      el = el.parentElement;
    }
    if (!opaque) return { attr: html.getAttribute("data-theme"), opaque };
    let [r, g, b] = layers.pop();
    while (layers.length) {
      const [lr, lg, lb, la] = layers.pop();
      const a = la / 255;
      r = lr * a + r * (1 - a);
      g = lg * a + g * (1 - a);
      b = lb * a + b * (1 - a);
    }
    return {
      attr: html.getAttribute("data-theme"),
      opaque,
      luminance: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255,
    };
  });
  assert.equal(got.attr, themeValue(theme), "viewer data-theme");
  assert.ok(got.opaque, "an opaque background behind the viewer's canvas");
  if (theme === "dark")
    assert.ok(got.luminance < 0.35, `viewer renders dark (${got.luminance})`);
  else
    assert.ok(got.luminance > 0.65, `viewer renders light (${got.luminance})`);
  return got;
}

let created = null;
async function openDoc(page, theme) {
  await page.goto(`${base}/#d/${created}`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(`.react-flow [data-slot="tree-node"]`).first().waitFor();
  await page.waitForTimeout(1500);
  await assertTheme(page, theme);
}

/**
 * The drawn tree from the DOM of `page`'s first canvas: every card's box in flow coordinates,
 * every edge's path, the cross links' dash and the label pills.
 */
const drawn = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    const viewport = pane.querySelector(".react-flow__viewport");
    const m = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
    const origin = pane.getBoundingClientRect();
    const flow = (r) => ({
      x: (r.left - origin.left - m.e) / m.a,
      y: (r.top - origin.top - m.f) / m.a,
      width: r.width / m.a,
      height: r.height / m.a,
    });
    const cards = [...pane.querySelectorAll(".react-flow__node")]
      .filter((n) => n.querySelector('[data-slot="tree-node"]'))
      .map((n) => {
        const t = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
          n.style.transform,
        );
        const cardEl = n.querySelector('[data-slot="tree-node"]');
        const overflow = cardEl.scrollHeight - cardEl.clientHeight;
        return {
          id: n.dataset.id,
          overflow,
          x: Number(t[1]),
          y: Number(t[2]),
          width: n.offsetWidth,
          height: n.offsetHeight,
          card: flow(
            n.querySelector('[data-slot="tree-node"]').getBoundingClientRect(),
          ),
        };
      });
    const cross = [...pane.querySelectorAll('[data-slot="tree-cross"]')].map(
      (p) => ({
        dash: getComputedStyle(p).strokeDasharray,
        box: (({ x, y, width, height }) => ({ x, y, width, height }))(
          p.getBBox(),
        ),
      }),
    );
    const links = [...pane.querySelectorAll('[data-slot="tree-link"]')].map(
      (p) => {
        const path = p.matches("path") ? p : p.querySelector("path");
        if (!path) return null;
        const { x, y, width, height } = path.getBBox();
        return { x, y, width, height };
      },
    );
    const pills = [
      ...document.querySelectorAll('[data-slot="tree-cross-pill"]'),
    ].map((p) => flow(p.getBoundingClientRect()));
    return { zoom: m.a, cards, cross, links: links.filter(Boolean), pills };
  });

/** Pairs of cards whose boxes overlap (more than a hair). */
function overlaps(cards) {
  const out = [];
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i];
      const b = cards[j];
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 0.5 && h > 0.5) out.push(`${a.id}×${b.id}`);
    }
  return out;
}

function assertDrawing(d, label) {
  assert.equal(d.cards.length, 60, `${label}: 60 cards`);
  assert.deepEqual(overlaps(d.cards), [], `${label}: no overlap`);
  // The card fills its laid-out box (the wrapper): drawn exactly as measured.
  for (const c of d.cards) {
    assert.ok(
      Math.abs(c.card.width - c.width) < 1.5 &&
        Math.abs(c.card.height - c.height) < 1.5,
      `${label}: ${c.id} card ${c.card.width}x${c.card.height} in ${c.width}x${c.height}`,
    );
  }
  // No title runs past its card (a card laid out narrower than measured would wrap its title).
  assert.deepEqual(
    d.cards.filter((c) => c.overflow > 1).map((c) => `${c.id} +${c.overflow}`),
    [],
    `${label}: no title overflows its card`,
  );
  assert.equal(d.cross.length, 3, `${label}: three cross links`);
  for (const c of d.cross)
    assert.notEqual(c.dash, "none", `${label}: cross link dashed`);
  assert.equal(d.links.length, 59, `${label}: 59 parent links`);
}

async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  downloading.catch(() => undefined); // a failed click must not leave it unhandled
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file);
}

const pictureModel = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    return {
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          n.textContent,
          n.getAttribute("aria-label"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
          e.getAttribute("aria-label"),
          e.getAttribute("aria-hidden"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      labels: [...document.querySelectorAll('[data-slot="tree-cross-label"]')]
        .map((l) => [l.dataset.edgeId, l.textContent, l.style.transform])
        .sort((a, b) => a[0].localeCompare(b[0])),
    };
  });

async function openViewer(file) {
  const viewer = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const view = await viewer.newPage();
  const url = pathToFileURL(file).href;
  const external = [];
  view.on("request", (r) => {
    if (r.url() !== url && !r.url().startsWith("data:")) external.push(r.url());
  });
  const problems = [];
  view.on("console", (m) => {
    if (m.type() === "error" || /React Flow/i.test(m.text()))
      problems.push(m.text());
  });
  view.on("pageerror", (e) => problems.push(e.message));
  await view.goto(url);
  await view.locator(`.react-flow [data-slot="tree-node"]`).first().waitFor();
  await view.waitForTimeout(1500);
  return { viewer, view, external, problems };
}

/** `path` (in workspace/) once `predicate` holds for its text, polled (never a fixed sleep). */
async function waitForDisk(path, predicate, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const text = await readFile(new URL(path, workspace), "utf8");
    if (predicate(text)) return text;
    if (Date.now() > end)
      throw new Error(`workspace/${path} never changed as expected`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

/**
 * DG-96 T4c: from now on, record for each Alt + arrow whether the page claimed it, and stop it
 * going Back whatever the page does. One window capture listener (the first to see the key)
 * records it, then gives the event its own `preventDefault` (which records the page's claim) and a
 * `defaultPrevented` that reads only that claim, so the page sees what it would without the
 * script; then it prevents the key itself, so a regression can never navigate even when a page
 * handler stops the event in capture. Each entry also says where the key landed (the prompt, a
 * card or elsewhere) and whether it was a held key's repeat. `altArrows` reads and clears the
 * claims; `altArrowEntries` the whole entries.
 */
const recordAltArrows = (page) =>
  page.evaluate(() => {
    window.__altArrows = [];
    window.addEventListener(
      "keydown",
      (e) => {
        if (!e.altKey || !e.key.startsWith("Arrow")) return;
        const at = e.target instanceof Element ? e.target : null;
        const entry = {
          prevented: e.defaultPrevented,
          repeat: e.repeat,
          on: at?.closest('[data-slot="confirm-dialog"], [role="alertdialog"]')
            ? "prompt"
            : at?.closest(".react-flow__node")
              ? "card"
              : "page",
        };
        window.__altArrows.push(entry);
        const prevent = Event.prototype.preventDefault;
        Object.defineProperty(e, "preventDefault", {
          configurable: true,
          value() {
            entry.prevented = true;
            prevent.call(e);
          },
        });
        Object.defineProperty(e, "defaultPrevented", {
          configurable: true,
          get: () => entry.prevented,
        });
        prevent.call(e);
      },
      true,
    );
  });
const altArrowEntries = (page) =>
  page.evaluate(() => {
    const seen = window.__altArrows;
    window.__altArrows = [];
    return seen;
  });
const altArrows = async (page) =>
  (await altArrowEntries(page)).map((e) => e.prevented);

/** Waits until the canvas's cards and edges hold still: two equal reads 250 ms apart. */
async function settled(page, ms = 15000) {
  const read = () =>
    page.evaluate(() => {
      const pane = document.querySelector(".react-flow");
      return JSON.stringify([
        [...pane.querySelectorAll(".react-flow__node")].map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          n.style.visibility,
        ]),
        [...pane.querySelectorAll("path.react-flow__edge-path")].map((p) =>
          p.getAttribute("d"),
        ),
        pane.querySelector(".react-flow__viewport").style.transform,
      ]);
    });
  const end = Date.now() + ms;
  let last = await read();
  for (;;) {
    await page.waitForTimeout(250);
    const now = await read();
    if (now === last) return;
    if (Date.now() > end) throw new Error("the canvas never settled");
    last = now;
  }
}

/** The shape control: Tidy or Radial, then (tidy) TB or LR; waits for the save and re-layout. */
async function setShape(page, variant, direction) {
  const shape = page.locator('[data-slot="tree-shape"]');
  const want = variant === "radial" ? "Radial" : "Tidy";
  const item = shape.getByRole("radio", { name: want });
  if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
  if (variant === "tidy") {
    const dir = page
      .locator('[data-slot="tree-direction"]')
      .getByRole("radio", {
        name: direction === "LR" ? "Left to right" : "Top to bottom",
      });
    if ((await dir.getAttribute("aria-checked")) !== "true") await dir.click();
  } else
    assert.equal(
      await page.locator('[data-slot="tree-direction"]').count(),
      0,
      "no direction control for a radial tree",
    );
  // DG-96 T4: the saved file says the shape (polled), then the drawing holds still.
  await waitForDisk(created, (text) =>
    variant === "radial"
      ? /^variant: radial$/m.test(text)
      : /^variant: tidy$/m.test(text) &&
        new RegExp(`^direction: ${direction}$`, "m").test(text),
  );
  await settled(page);
}

try {
  browser = await chromium.launch();
  // ── (a) Create ───────────────────────────────────────────────────────────────────────
  await check(
    "(a) Create: Tree + Capability tree writes kind tree and opens drawn",
    async () => {
      const { context, page, problems } = await newPage("light", 1440);
      try {
        await page.goto(`${base}/#home`);
        await page
          .getByRole("button", { name: /Create/ })
          .first()
          .click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        await dialog.getByRole("radio", { name: /Tree/ }).click();
        await dialog.locator("[data-slot=starter-field]").click();
        const lookup = page.getByRole("dialog", { name: "Choose a starter" });
        await lookup.getByRole("searchbox").fill("Capability");
        await lookup
          .getByRole("treeitem", { name: "Capability tree", exact: true })
          .click();
        await lookup.getByRole("button", { name: "Use this starter" }).click();
        await lookup.waitFor({ state: "hidden" });
        await page.screenshot({ path: `${out}a-create-dialog-light.png` });
        await dialog
          .getByRole("textbox", { name: /Name/ })
          .first()
          .fill("Tree capabilities");
        await dialog
          .getByRole("button", { name: /^Create/ })
          .last()
          .click();
        await page.waitForURL(/#d\/[^&]*tree-capabilities[^/&]*\.yaml/);
        // Recorded as soon as it exists, before any assertion (DG-96 T4): Create writes
        // exclusively (never over a file), so the file the route names is this run's own and the
        // cleanup removes it even when a check below fails.
        const path = decodeURIComponent(
          /#d\/([^&]+\.yaml)/.exec(new URL(page.url()).hash)[1],
        );
        created = path;
        await page
          .locator(`.react-flow [data-slot="tree-node"]`)
          .first()
          .waitFor();
        await page.waitForTimeout(2000);
        const disk = await readFile(new URL(path, workspace), "utf8");
        assert.match(disk, /^kind: tree$/m);
        assert.match(disk, /^title: "?Tree capabilities"?$/m);
        assert.match(
          disk,
          /^\s+- id: governance$/m,
          "the capability tree body",
        );
        assertDrawing(await drawn(page), "created");
        await page.screenshot({ path: `${out}a-created-light-1440.png` });
        assert.deepEqual(problems(), []);
        return `created ${path}, 60 cards drawn`;
      } finally {
        await context.close();
      }
    },
  );
  if (!created) {
    // The file the remaining parts open: the starter itself, in this run's folder.
    const text = await readFile(
      new URL("starters/tree/capability-tree.yaml", workspace),
      "utf8",
    );
    await writeFile(new URL("capabilities.yaml", runDir), text);
    created = `${RUN}/capabilities.yaml`;
  }

  // ── (b) TB, LR, radial; viewer parity ─────────────────────────────────────────────────
  const SHAPES = [
    ["tidy", "TB"],
    ["tidy", "LR"],
    ["radial", "TB"],
  ];
  for (const theme of ["light", "dark"])
    await check(
      `(b) TB, LR and radial: no overlap, dashed cross links, viewer parity ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        const notes = [];
        let editing = false;
        let restored = false;
        try {
          await openDoc(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          editing = true;
          await page.waitForTimeout(800);
          for (const [variant, direction] of SHAPES) {
            const name = variant === "radial" ? "radial" : direction;
            await setShape(page, variant, direction);
            const d = await drawn(page);
            assertDrawing(d, `${name} ${theme}`);
            await page.screenshot({
              path: `${out}b-${name}-edit-${theme}-1440.png`,
            });
            // Viewer parity for this picture.
            const published = `${scratch}${name}-${theme}.atlas.html`;
            await exportFile(page, "Interactive HTML", published);
            const canvas = await pictureModel(page);
            const {
              viewer,
              view,
              external,
              problems: vp,
            } = await openViewer(published);
            try {
              await assertViewerTheme(view, theme);
              const picture = await pictureModel(view);
              assert.deepEqual(picture.nodes, canvas.nodes, `${name}: cards`);
              assert.deepEqual(picture.edges, canvas.edges, `${name}: edges`);
              assert.deepEqual(
                picture.labels,
                canvas.labels,
                `${name}: labels`,
              );
              assert.deepEqual(external, [], `${name}: no external request`);
              assert.deepEqual(vp, [], `${name}: viewer console`);
              await view.screenshot({
                path: `${out}b-${name}-viewer-${theme}.png`,
              });
            } finally {
              await viewer.close();
            }
            notes.push(
              `${name} ${d.cards.length} cards zoom ${d.zoom.toFixed(2)}`,
            );
          }
          // Back to the authored shape: the starter's default, tidy left to right (owner
          // decision 2026-10-06), so the parts below open the file as created.
          await setShape(page, "tidy", "LR");
          restored = true;
          const disk = await readFile(new URL(created, workspace), "utf8");
          assert.match(disk, /^direction: LR$/m, "authored LR restored");
          assert.match(disk, /^variant: tidy$/m, "authored tidy restored");
          assert.deepEqual(problems(), []);
          return notes.join("; ");
        } finally {
          // DG-96 T4: a failure above still puts the authored shape back for the parts below.
          if (editing && !restored)
            await setShape(page, "tidy", "LR").catch((error) =>
              console.log(`(b) shape restore failed: ${error.message}`),
            );
          await context.close();
        }
      },
    );

  // ── (c) story ─────────────────────────────────────────────────────────────────────────
  async function storyState(page, index) {
    await page
      .locator(
        `[data-story-camera-step="story:${index}"][data-story-camera-ready="true"]`,
      )
      .first()
      .waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    return page.evaluate(() => {
      const pane = document.querySelector(".react-flow");
      const box = pane.getBoundingClientRect();
      const cards = [...pane.querySelectorAll(".react-flow__node")].filter(
        (n) => n.querySelector('[data-slot="tree-node"]'),
      );
      const lit = cards.filter((n) => !n.hasAttribute("data-dimmed"));
      const outside = lit
        .filter((n) => {
          const r = n.getBoundingClientRect();
          return !(
            r.left >= box.left - 1 &&
            r.right <= box.right + 1 &&
            r.top >= box.top - 1 &&
            r.bottom <= box.bottom + 1
          );
        })
        .map((n) => n.dataset.id);
      return {
        lit: lit.map((n) => n.dataset.id).sort(),
        dimmed: cards.length - lit.length,
        outside,
        caption:
          document.querySelector(`[data-slot="story-caption"]`)?.textContent ??
          "",
      };
    });
  }
  /** Each authored step's subtree ids, from the compiled scene (the oracle). */
  const subtrees = async (page, text) =>
    page.evaluate(async (source) => {
      const { compileText } = await import("/src/state/compile-text.ts");
      const { treeSubtree } = await import("/src/story/tree-story.ts");
      const compiled = compileText(source);
      return compiled.ast.story.steps.map((step) =>
        [
          ...new Set(
            step.targets.flatMap(
              (t) =>
                treeSubtree(t, compiled.spec.nodes, compiled.spec.edges)
                  .nodeIds,
            ),
          ),
        ].sort(),
      );
    }, text);
  async function playStory(page, want, shots) {
    await page.getByRole("button", { name: "Walk through 4 steps" }).click();
    const notes = [];
    for (let index = 0; index < 4; index++) {
      if (index > 0)
        await page.getByRole("button", { name: "Next step" }).click();
      const got = await storyState(page, index);
      assert.deepEqual(
        got.lit,
        want[index],
        `step ${index + 1}: lit = subtree`,
      );
      assert.equal(
        got.dimmed,
        60 - want[index].length,
        `step ${index + 1}: dimmed`,
      );
      assert.deepEqual(got.outside, [], `step ${index + 1}: framed`);
      if (shots)
        await page.screenshot({ path: `${shots}-step${index + 1}.png` });
      notes.push(`${index + 1}:${got.lit.length}`);
    }
    await page.getByRole("button", { name: "End story" }).click();
    await page.waitForTimeout(400);
    return notes.join(" ");
  }
  for (const theme of ["light", "dark"])
    await check(
      `(c) story: four steps, each frames its subtree, canvas and viewer ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, theme);
          const file = new URL(created, workspace);
          const before = await readFile(file, "utf8");
          const want = await subtrees(page, before);
          const canvas = await playStory(page, want, `${out}c-canvas-${theme}`);
          assert.equal(
            await readFile(file, "utf8"),
            before,
            "the story never changes the file",
          );
          const published = `${scratch}story-${theme}.atlas.html`;
          await exportFile(page, "Interactive HTML", published);
          const {
            viewer,
            view,
            external,
            problems: vp,
          } = await openViewer(published);
          let viewed;
          let viewerFit;
          try {
            await assertViewerTheme(view, theme);
            viewerFit = (await drawn(view)).zoom;
            viewed = await playStory(view, want, `${out}c-viewer-${theme}`);
            assert.deepEqual(external, []);
            assert.deepEqual(vp, []);
          } finally {
            await viewer.close();
          }
          assert.deepEqual(problems(), []);
          return `canvas ${canvas}; viewer ${viewed}; default LR viewer fit ${(viewerFit * 100).toFixed(1)} %`;
        } finally {
          await context.close();
        }
      },
    );

  // ── (d) export ────────────────────────────────────────────────────────────────────────
  for (const theme of ["light", "dark"])
    await check(
      `(d) export SVG and PNG cover the whole drawing ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, theme);
          const d = await drawn(page);
          let left = Infinity,
            top = Infinity,
            right = -Infinity,
            bottom = -Infinity;
          const add = (r) => {
            left = Math.min(left, r.x);
            top = Math.min(top, r.y);
            right = Math.max(right, r.x + r.width);
            bottom = Math.max(bottom, r.y + r.height);
          };
          d.cards.forEach((c) => add(c));
          d.links.forEach(add);
          d.cross.forEach((c) => add(c.box));
          d.pills.forEach(add);
          const width = right - left;
          const height = bottom - top;
          const svg = (
            await exportFile(page, "SVG", `${scratch}capabilities-${theme}.svg`)
          ).toString("utf8");
          const w = Number(/<svg[^>]*\swidth="([\d.]+)"/.exec(svg)[1]);
          const h = Number(/<svg[^>]*\sheight="([\d.]+)"/.exec(svg)[1]);
          assert.ok(
            w >= width - 1,
            `SVG width ${w} covers ${width.toFixed(1)}`,
          );
          assert.ok(
            h >= height - 1,
            `SVG height ${h} covers ${height.toFixed(1)}`,
          );
          assert.equal(
            (svg.match(/data-slot="tree-node"/g) ?? []).length,
            60,
            "60 cards in the SVG",
          );
          assert.equal(
            (svg.match(/data-slot="tree-cross-pill"/g) ?? []).length,
            3,
            "three labels in the SVG",
          );
          const png = await exportFile(
            page,
            "PNG 1×",
            `${out}d-capabilities-${theme}.png`,
          );
          const pw = png.readUInt32BE(16);
          const ph = png.readUInt32BE(20);
          assert.ok(
            pw >= w && ph >= h,
            `PNG ${pw}x${ph} at least the SVG ${w}x${h}`,
          );
          assert.deepEqual(problems(), []);
          assert.ok(
            height > width,
            `the default LR drawing is tall (${width}x${height})`,
          );
          return `default LR canvas fit ${(d.zoom * 100).toFixed(1)} %; drawing ${width.toFixed(0)}x${height.toFixed(0)}; SVG ${w}x${h}; PNG ${pw}x${ph}`;
        } finally {
          await context.close();
        }
      },
    );

  // ── (e) phone width ───────────────────────────────────────────────────────────────────
  for (const theme of ["light", "dark"])
    await check(`(e) 390 wide: drawn, no overlap ${theme}`, async () => {
      const { context, page, problems } = await newPage(theme, 390, {
        height: 844,
      });
      try {
        await openDoc(page, theme);
        const d = await drawn(page);
        assertDrawing(d, `390 ${theme}`);
        await page.screenshot({
          path: `${out}e-capabilities-${theme}-390.png`,
        });
        assert.deepEqual(problems(), []);
        return `zoom ${d.zoom.toFixed(3)}`;
      } finally {
        await context.close();
      }
    });

  // ── (g) drill-in ──────────────────────────────────────────────────────────────────────
  /** One drill target per kind (the longest kind names included), in this run's folder. */
  const DRILL_TARGETS = {
    architecture: [
      'diagram: "1"',
      "title: Platform",
      "nodes:",
      "  - { id: api, type: service, title: API }",
    ],
    marketecture: [
      'diagram: "2"',
      "kind: marketecture",
      "title: Overview slide",
      "regions: [{ type: row, children: [Analytics] }]",
    ],
    process: [
      'diagram: "2"',
      "kind: process",
      "title: Order flow",
      "steps:",
      "  - { id: start, type: start }",
      "  - { id: take, title: Take order }",
      "  - { id: done, type: end }",
      "next: [start -> take, take -> done]",
    ],
    sequence: [
      'diagram: "2"',
      "kind: sequence",
      "title: Sign in",
      "messages: [browser -> idp]",
    ],
    erd: [
      'diagram: "2"',
      "kind: erd",
      "title: Orders model",
      "entities:",
      "  - { name: orders, columns: [id int pk] }",
    ],
    tree: ['diagram: "2"', "kind: tree", "title: Sub tree", "nodes: [Root]"],
  };
  /** Card id → the kind its drill-in opens. */
  const DRILL_CARDS = {
    "platform-view": "architecture",
    "overview-slide": "marketecture",
    "order-flow": "process",
    "sign-in": "sequence",
    "orders-model": "erd",
    "sub-tree": "tree",
  };
  const DRILL_TREE = [
    'diagram: "2"',
    "kind: tree",
    "title: Drill tree",
    "nodes:",
    "  - title: Shop",
    "    children:",
    `      - { id: platform-view, title: Platform, ref: ws/${RUN}/architecture }`,
    `      - { id: overview-slide, title: Overview, ref: ws/${RUN}/marketecture }`,
    `      - { id: order-flow, title: Order flow, description: Taking orders end to end., ref: ws/${RUN}/process }`,
    `      - { id: sign-in, title: Sign in, ref: ws/${RUN}/sequence }`,
    `      - { id: orders-model, title: Orders, ref: ws/${RUN}/erd }`,
    `      - { id: sub-tree, title: Sub, ref: ws/${RUN}/tree }`,
    "      - Billing",
    "cross:",
    "  - billing -> order-flow: invoices",
    "story:",
    "  steps:",
    "    - { title: Orders, targets: [order-flow] }",
    "",
  ].join("\n");
  /** Every drill mark of `page`'s canvas, against its card's rect (screen px). */
  const drillMarks = (page) =>
    page.evaluate(() =>
      [...document.querySelectorAll(".react-flow .react-flow__node")]
        .map((n) => {
          const mark = n.querySelector('[data-slot="tree-node-drill"]');
          if (!mark) return null;
          const c = n
            .querySelector('[data-slot="tree-node"]')
            .getBoundingClientRect();
          const r = mark.getBoundingClientRect();
          return {
            id: n.dataset.id,
            kind: mark.dataset.kind,
            icon: mark.dataset.icon,
            inside:
              r.left >= c.left - 0.5 &&
              r.right <= c.right + 0.5 &&
              r.top >= c.top - 0.5 &&
              r.bottom <= c.bottom + 0.5,
            mark: [r.left, r.top, r.width, r.height].map(Math.round),
            card: [c.left, c.top, c.width, c.height].map(Math.round),
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.id.localeCompare(b.id)),
    );
  function assertMarks(marks, label) {
    assert.deepEqual(
      Object.fromEntries(marks.map((m) => [m.id, m.kind])),
      Object.fromEntries(
        Object.entries(DRILL_CARDS).sort(([a], [b]) => a.localeCompare(b)),
      ),
      `${label}: one mark per drill card, of its kind`,
    );
    // DG-96 T4: the targets set no icon, so each mark draws its kind's own (a visible cue).
    assert.deepEqual(
      Object.fromEntries(marks.map((m) => [m.kind, m.icon])),
      {
        architecture: "lucide/layers",
        marketecture: "lucide/layout-dashboard",
        process: "lucide/workflow",
        sequence: "lucide/arrow-left-right",
        erd: "lucide/table",
        tree: "lucide/folder-tree",
      },
      `${label}: each kind's own mark`,
    );
    assert.deepEqual(
      marks
        .filter((m) => !m.inside)
        .map((m) => `${m.id} ${m.mark} in ${m.card}`),
      [],
      `${label}: every mark inside its card`,
    );
  }
  async function drillAndBack(page, label) {
    const card = page.locator(
      `.react-flow__node[data-id="order-flow"]:visible`,
    );
    assert.equal(
      await card
        .locator('[data-slot="tree-node-drill"]')
        .getAttribute("data-kind"),
      "process",
      `${label}: mark`,
    );
    assert.match(
      (await card.getAttribute("aria-label")) ?? "",
      /opens the process diagram “Order flow”/,
      `${label}: name`,
    );
    await card.hover();
    const treeCard = page.locator('[data-slot="details-card"]');
    await expect(treeCard).toContainText("Taking orders end to end.");
    await expect(treeCard).toContainText("Process: Order flow");
    await page.mouse.move(0, 0);
    await expect(treeCard).toHaveCount(0);
    await card.dblclick();
    await page
      .locator('[data-slot="drill-canvas"][data-ready="true"]')
      .waitFor({ timeout: 20000 });
    await page.waitForTimeout(800);
    const nested = await page
      .locator('[data-slot="drill-canvas"] [data-slot="proc-step"]')
      .count();
    assert.equal(nested, 3, `${label}: the process opens (${nested} steps)`);
    assert.equal(
      await page.getByText("is no longer here").count(),
      0,
      `${label}: no broken-reference message`,
    );
    return nested;
  }
  async function back(page, label) {
    await page.keyboard.press("Escape");
    await page
      .locator('[data-slot="drill-canvas"]')
      .waitFor({ state: "detached", timeout: 20000 });
    await page.waitForTimeout(600);
    assert.equal(
      await page
        .locator(`.react-flow__node[data-id="order-flow"]:visible`)
        .count(),
      1,
      `${label}: back on the tree`,
    );
  }
  for (const theme of ["light", "dark"])
    await check(
      `(g) drill-in: a tree node opens its diagram and comes back, canvas and viewer ${theme}`,
      async () => {
        await writeFile(new URL("drill.yaml", runDir), DRILL_TREE);
        for (const [kind, lines] of Object.entries(DRILL_TARGETS))
          await writeFile(
            new URL(`${kind}.yaml`, runDir),
            [...lines, ""].join("\n"),
          );
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/drill.yaml`);
          await page
            .locator(`.react-flow [data-slot="tree-node-drill"]`)
            .first()
            .waitFor();
          await page.waitForTimeout(1500);
          await assertTheme(page, theme);
          const d = await drawn(page);
          assert.deepEqual(
            d.cards.filter((c) => c.overflow > 1).map((c) => c.id),
            [],
            "the drill card's title fits",
          );
          assertMarks(await drillMarks(page), "canvas");
          await page.screenshot({ path: `${out}g-drill-tree-${theme}.png` });
          // The export draws every mark: they are inside their cards, so inside its box.
          const svg = (
            await exportFile(page, "SVG", `${scratch}drill-${theme}.svg`)
          ).toString("utf8");
          assert.equal(
            (svg.match(/data-slot="tree-node-drill"/g) ?? []).length,
            6,
            "six marks in the SVG",
          );
          await drillAndBack(page, "canvas");
          assert.ok(
            page.url().includes("into=order-flow"),
            "into= on the route",
          );
          await page.screenshot({
            path: `${out}g-drilled-canvas-${theme}.png`,
          });
          await back(page, "canvas");
          assert.ok(!page.url().includes("into="), "back to the tree");
          const published = `${scratch}drill-${theme}.atlas.html`;
          await exportFile(page, "Interactive HTML", published);
          const html = await readFile(published, "utf8");
          assert.ok(!html.includes(`${RUN}/process`), "the target is embedded");
          const {
            viewer,
            view,
            external,
            problems: vp,
          } = await openViewer(published);
          try {
            await assertViewerTheme(view, theme);
            assertMarks(await drillMarks(view), "viewer");
            await drillAndBack(view, "viewer");
            await view.screenshot({
              path: `${out}g-drilled-viewer-${theme}.png`,
            });
            await back(view, "viewer");
            assert.deepEqual(external, []);
            assert.deepEqual(vp, []);
          } finally {
            await viewer.close();
          }
          assert.deepEqual(problems(), []);
          return "six kinds' marks inside their cards (canvas, viewer, SVG); canvas and viewer opened the process (3 steps) and returned";
        } finally {
          await context.close();
        }
      },
    );

  // ── (f) keyboard ──────────────────────────────────────────────────────────────────────
  await check(
    "(f) keyboard: Tab reaches a card and a cross link, never a link",
    async () => {
      const { context, page, problems } = await newPage("dark", 1440);
      try {
        await openDoc(page, "dark");
        await page
          .locator(".react-flow")
          .first()
          .click({ position: { x: 5, y: 5 } });
        const seen = { card: null, cross: null, link: 0 };
        for (let i = 0; i < 160 && !(seen.card && seen.cross); i++) {
          await page.keyboard.press("Tab");
          const focus = await page.evaluate(() => {
            const el = document.activeElement;
            const node = el?.closest(".react-flow__node");
            const edge = el?.closest(".react-flow__edge");
            return {
              node: node?.dataset.id ?? null,
              edge: edge?.dataset.id ?? null,
              label: el?.getAttribute("aria-label") ?? null,
              outline: el ? getComputedStyle(el).outlineStyle : "",
              shadow: el ? getComputedStyle(el).boxShadow : "",
            };
          });
          if (focus.edge?.startsWith("link:")) seen.link += 1;
          if (focus.node && !seen.card) {
            seen.card = focus;
            await page.screenshot({ path: `${out}f-keyboard-card-dark.png` });
          }
          if (focus.edge && !focus.edge.startsWith("link:") && !seen.cross) {
            seen.cross = focus;
            await page.screenshot({ path: `${out}f-keyboard-cross-dark.png` });
          }
        }
        assert.ok(seen.card, "a card takes focus");
        assert.match(seen.card.label ?? "", /root|branch|leaf/);
        assert.ok(seen.cross, "a cross link takes focus");
        assert.match(seen.cross.label ?? "", /cross link/);
        assert.equal(seen.link, 0, "no parent link is a tab stop");
        assert.deepEqual(problems(), []);
        return `card "${seen.card.label.slice(0, 40)}…"; cross "${seen.cross.label}"`;
      } finally {
        await context.close();
      }
    },
  );

  // ── (h) sibling reorder under layout: manual (DG-96 T4) ──────────────────────────────
  const STARTER = await readFile(
    new URL("starters/tree/capability-tree.yaml", workspace),
    "utf8",
  );
  const MANUAL = {
    LR: STARTER.replace(/^variant: tidy$/m, "variant: tidy\nlayout: manual"),
    TB: STARTER.replace(/^direction: LR$/m, "direction: TB").replace(
      /^variant: tidy$/m,
      "variant: tidy\nlayout: manual",
    ),
    radial: STARTER.replace(
      /^variant: tidy$/m,
      "variant: radial\nlayout: manual",
    ),
  };
  const BRANCHES = [
    "integration",
    "analytics",
    "ai",
    "automation",
    "governance",
  ];
  /** The root's children in the order `text` writes them. */
  const branchesOf = (text) =>
    parseYaml(text).nodes[0].children.map((c) => c.id);
  /** The same lines, each as often (a reorder that writes no id moves whole lines). */
  const sameLines = (a, b) =>
    assert.deepEqual(
      a.split("\n").sort(),
      b.split("\n").sort(),
      "only whole lines moved",
    );
  /** Card `id`'s centre on screen, and its translate in flow coordinates. */
  const cardAt = (page, id) =>
    page.evaluate((key) => {
      const n = document.querySelector(
        `.react-flow .react-flow__node[data-id="${key}"]`,
      );
      const r = n.getBoundingClientRect();
      const t = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        n.style.transform,
      );
      return {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        tx: Number(t[1]),
        ty: Number(t[2]),
        draggable: n.classList.contains("draggable"),
      };
    }, id);
  /** The root's children in the order the canvas draws them along the shape's axis. */
  async function drawnOrder(page, shape) {
    const root = await cardAt(page, "cloud");
    const at = await Promise.all(BRANCHES.map((id) => cardAt(page, id)));
    // Radial: clockwise degrees from 12 o'clock around the root (the family's sibling order).
    const key = (p) =>
      shape === "TB"
        ? p.x
        : shape === "LR"
          ? p.y
          : ((((Math.atan2(p.y - root.y, p.x - root.x) * 180) / Math.PI + 90) %
              360) +
              360) %
            360;
    return BRANCHES.map((id, i) => [id, key(at[i])])
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => id);
  }
  const statusText = (page) =>
    page.locator('[data-slot="tree-reorder-status"]').textContent();
  /** A clip around screen points, inside the canvas side of a 1440 × 900 page. */
  const closeUp = (points) => {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x = Math.max(610, Math.min(...xs) - 140);
    const y = Math.max(100, Math.min(...ys) - 90);
    return {
      x,
      y,
      width: Math.min(1435, Math.max(...xs) + 140) - x,
      height: Math.min(895, Math.max(...ys) + 90) - y,
    };
  };
  for (const theme of ["light", "dark"])
    await check(
      `(h) reorder siblings: drag in LR, TB and radial, Alt+arrow, undo, no drag in the viewer ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440, {
          scale: 2,
        });
        const notes = [];
        try {
          for (const shape of ["LR", "TB", "radial"]) {
            const name = `reorder-${shape.toLowerCase()}-${theme}.yaml`;
            const path = `${RUN}/${name}`;
            const original = MANUAL[shape];
            await writeFile(new URL(name, runDir), original);
            await page.goto(`${base}/#d/${path}`);
            await page
              .locator(`.react-flow [data-slot="tree-node"]`)
              .first()
              .waitFor();
            await settled(page);
            await assertTheme(page, theme);
            // View mode: nothing drags.
            assert.equal(
              (await cardAt(page, "analytics")).draggable,
              false,
              `${shape}: no drag in view mode`,
            );
            await page
              .getByRole("button", { name: "Edit", exact: true })
              .click();
            await page.locator(".monaco-editor").first().waitFor();
            await settled(page);
            assert.deepEqual(
              await drawnOrder(page, shape),
              BRANCHES,
              `${shape}: drawn in order`,
            );
            assert.ok(
              (await cardAt(page, "analytics")).draggable,
              `${shape}: draggable when editing`,
            );

            // Drag Analytics to between AI and Automation.
            const from = await cardAt(page, "analytics");
            const ai = await cardAt(page, "ai");
            const auto = await cardAt(page, "automation");
            const to = { x: (ai.x + auto.x) / 2, y: (ai.y + auto.y) / 2 };
            await page.mouse.move(from.x, from.y);
            await page.mouse.down();
            await page.mouse.move(
              from.x + (to.x - from.x) / 3,
              from.y + (to.y - from.y) / 3,
              { steps: 6 },
            );
            await page.mouse.move(to.x, to.y, { steps: 12 });
            await page.locator('[data-slot="tree-reorder-guide"]').waitFor();
            await page.waitForTimeout(300);
            const mid = await cardAt(page, "analytics");
            // Held to the siblings' axis: TB keeps its y, LR its x, radial its ring.
            if (shape === "TB")
              assert.ok(
                Math.abs(mid.ty - from.ty) < 0.5,
                `TB y held (${mid.ty} vs ${from.ty})`,
              );
            else if (shape === "LR")
              assert.ok(
                Math.abs(mid.tx - from.tx) < 0.5,
                `LR x held (${mid.tx} vs ${from.tx})`,
              );
            else {
              const root = await cardAt(page, "cloud");
              const r0 = Math.hypot(from.x - root.x, from.y - root.y);
              const r1 = Math.hypot(mid.x - root.x, mid.y - root.y);
              assert.ok(
                Math.abs(r1 - r0) < 2,
                `radial ring held (${r1} vs ${r0})`,
              );
            }
            // Its links lead to its old place: hidden while it moves.
            assert.equal(
              await page
                .locator('.react-flow__edge[data-id="link:cloud->analytics"]')
                .count(),
              0,
              `${shape}: the card's link is hidden while it moves`,
            );
            await page.screenshot({
              path: `${out}h-${shape.toLowerCase()}-mid-drag-${theme}.png`,
            });
            // The same moment up close (2× pixels): the card on its axis and the insertion bar.
            const close = closeUp([from, ai, auto, mid]);
            await page.screenshot({
              path: `${out}h-${shape.toLowerCase()}-mid-drag-close-${theme}.png`,
              clip: close,
            });
            await page.mouse.up();
            const dragged = await waitForDisk(path, (t) => t !== original);
            assert.deepEqual(
              branchesOf(dragged),
              ["integration", "ai", "analytics", "automation", "governance"],
              `${shape}: the text's order`,
            );
            sameLines(dragged, original);
            await settled(page);
            assert.deepEqual(
              await drawnOrder(page, shape),
              branchesOf(dragged),
              `${shape}: redrawn in the new order`,
            );
            assert.match(
              await statusText(page),
              /Analytics moved to position 3 of 5, after AI/,
            );
            await page.screenshot({
              path: `${out}h-${shape.toLowerCase()}-after-drag-${theme}.png`,
            });

            // Undo: the text back byte for byte, and the drawing.
            await page
              .locator(".react-flow__pane")
              .first()
              .click({ position: { x: 8, y: 8 } });
            await page.keyboard.press("ControlOrMeta+z");
            await waitForDisk(path, (t) => t === original);
            await settled(page);
            assert.deepEqual(
              await drawnOrder(page, shape),
              BRANCHES,
              `${shape}: undone`,
            );

            // Keyboard: Alt + the previous key moves Analytics to the front.
            await page
              .locator('.react-flow__node[data-id="analytics"]')
              .focus();
            const prev = shape === "LR" ? "Alt+ArrowUp" : "Alt+ArrowLeft";
            await page.keyboard.press(prev);
            const keyed = await waitForDisk(path, (t) => t !== original);
            assert.deepEqual(
              branchesOf(keyed),
              ["analytics", "integration", "ai", "automation", "governance"],
              `${shape}: keyboard order`,
            );
            sameLines(keyed, original);
            await page.waitForFunction(() =>
              document
                .querySelector('[data-slot="tree-reorder-status"]')
                ?.textContent?.includes("position 1 of 5"),
            );
            const said = await statusText(page);
            assert.match(
              said,
              /^Analytics moved to position 1 of 5, before Data integration\.$/,
            );
            await settled(page);
            assert.deepEqual(
              await drawnOrder(page, shape),
              branchesOf(keyed),
              `${shape}: keyboard redraw`,
            );
            assert.equal(
              await page.evaluate(
                () =>
                  document.activeElement?.closest(".react-flow__node")?.dataset
                    .id,
              ),
              "analytics",
              `${shape}: focus stays on the moved card`,
            );
            // The front announces instead of moving; a plain arrow writes nothing.
            await page.keyboard.press(prev);
            await page.waitForFunction(() =>
              document
                .querySelector('[data-slot="tree-reorder-status"]')
                ?.textContent?.includes("already first"),
            );
            await page.keyboard.press(
              shape === "LR" ? "ArrowDown" : "ArrowRight",
            );
            await page.screenshot({
              path: `${out}h-${shape.toLowerCase()}-keyboard-${theme}.png`,
            });
            await page
              .locator(".react-flow__pane")
              .first()
              .click({ position: { x: 8, y: 8 } });
            await page.keyboard.press("ControlOrMeta+z");
            await waitForDisk(path, (t) => t === original);
            await settled(page);
            assert.deepEqual(
              await drawnOrder(page, shape),
              BRANCHES,
              `${shape}: keyboard undone`,
            );
            notes.push(`${shape} drag, Alt+arrow, two undos`);

            if (shape === "LR") {
              // The published viewer draws the same tree and nothing drags there.
              const published = `${scratch}reorder-${theme}.atlas.html`;
              await exportFile(page, "Interactive HTML", published);
              const {
                viewer,
                view,
                problems: vp,
              } = await openViewer(published);
              try {
                await assertViewerTheme(view, theme);
                assert.equal(
                  await view.locator(".react-flow__node.draggable").count(),
                  0,
                  "no draggable card in the viewer",
                );
                const a = await cardAt(view, "analytics");
                await view.mouse.move(a.x, a.y);
                await view.mouse.down();
                await view.mouse.move(a.x, a.y + 120, { steps: 8 });
                assert.equal(
                  await view
                    .locator('[data-slot="tree-reorder-guide"]')
                    .count(),
                  0,
                );
                await view.mouse.up();
                const b = await cardAt(view, "analytics");
                assert.deepEqual(
                  [b.tx, b.ty],
                  [a.tx, a.ty],
                  "the viewer's card stays",
                );
                assert.deepEqual(vp, []);
              } finally {
                await viewer.close();
              }
              assert.equal(
                await readFile(new URL(name, runDir), "utf8"),
                original,
                "the export wrote nothing",
              );
            }
          }
          assert.deepEqual(problems(), []);
          return notes.join("; ");
        } finally {
          await context.close();
        }
      },
    );

  await check(
    "(h) auto layout: the first drag asks, Put it back writes nothing",
    async () => {
      const name = "reorder-auto.yaml";
      const path = `${RUN}/${name}`;
      await writeFile(new URL(name, runDir), STARTER);
      const { context, page, problems } = await newPage("light", 1440);
      try {
        await page.goto(`${base}/#d/${path}`);
        await page
          .locator(`.react-flow [data-slot="tree-node"]`)
          .first()
          .waitFor();
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await page.locator(".monaco-editor").first().waitFor();
        await settled(page);
        const from = await cardAt(page, "analytics");
        const ai = await cardAt(page, "ai");
        const auto = await cardAt(page, "automation");
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move((ai.x + auto.x) / 2, (ai.y + auto.y) / 2, {
          steps: 12,
        });
        await page.mouse.up();
        const dialog = page
          .getByRole("alertdialog")
          .or(page.getByRole("dialog"));
        await dialog.getByText("Switch to manual layout?").waitFor();
        assert.match(await dialog.first().textContent(), /reorder siblings/);
        await page.screenshot({ path: `${out}h-auto-first-drag-light.png` });
        await page.getByRole("button", { name: "Put it back" }).click();
        await page.waitForTimeout(1500);
        assert.equal(
          await readFile(new URL(name, runDir), "utf8"),
          STARTER,
          "nothing written",
        );
        // Alt + arrow asks the same; Switch writes layout: manual and the order in one edit.
        await page.locator('.react-flow__node[data-id="analytics"]').focus();
        await page.keyboard.press("Alt+ArrowDown");
        await dialog.getByText("Switch to manual layout?").waitFor();
        await page.getByRole("button", { name: "Switch to manual" }).click();
        const text = await waitForDisk(path, (t) => t !== STARTER);
        assert.match(text, /^layout: manual$/m);
        assert.deepEqual(branchesOf(text), [
          "integration",
          "ai",
          "analytics",
          "automation",
          "governance",
        ]);
        await page
          .locator(".react-flow__pane")
          .first()
          .click({ position: { x: 8, y: 8 } });
        await page.keyboard.press("ControlOrMeta+z");
        await waitForDisk(path, (t) => t === STARTER);
        assert.deepEqual(problems(), []);
        return "asked on drag and on Alt+arrow; Put it back wrote nothing; Switch wrote manual + order in one undo step";
      } finally {
        await context.close();
      }
    },
  );

  // T4c round 2: a held Alt+← under auto layout. The first press asks; the prompt takes focus, so
  // the repeats land on it: each is claimed (never History Back), nothing asks again, nothing is
  // written until the prompt is answered.
  for (const theme of ["light", "dark"])
    await check(
      `(h) held Alt+← under auto layout: asked once, never navigates, nothing written until answered ${theme}`,
      async () => {
        const name = `reorder-held-${theme}.yaml`;
        const path = `${RUN}/${name}`;
        const original = STARTER.replace(/^direction: LR$/m, "direction: TB");
        assert.notEqual(
          original,
          STARTER,
          "a top-to-bottom tree: ← is on its axis",
        );
        await writeFile(new URL(name, runDir), original);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${path}`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await assertTheme(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await recordAltArrows(page);
          // Every prompt that opens, counted as it mounts.
          await page.evaluate(() => {
            window.__prompts = 0;
            new MutationObserver((records) => {
              for (const r of records)
                for (const n of r.addedNodes)
                  if (
                    n instanceof Element &&
                    (n.matches('[data-slot="confirm-dialog"]') ||
                      n.querySelector('[data-slot="confirm-dialog"]'))
                  )
                    window.__prompts += 1;
            }).observe(document.body, { childList: true, subtree: true });
          });
          const url = page.url();
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await page.keyboard.down("Alt");
          await page.keyboard.down("ArrowLeft");
          // Repeats at once (the prompt may not have taken focus yet), then once it has.
          for (let i = 0; i < 3; i++) await page.keyboard.down("ArrowLeft");
          const prompt = page.locator('[data-slot="confirm-dialog"]');
          await prompt.getByText("Switch to manual layout?").waitFor();
          await page.waitForTimeout(300);
          for (let i = 0; i < 6; i++) {
            await page.keyboard.down("ArrowLeft");
            await page.waitForTimeout(40);
          }
          await page.keyboard.up("ArrowLeft");
          await page.keyboard.up("Alt");
          await page.waitForTimeout(800);
          const entries = await altArrowEntries(page);
          assert.equal(entries.length, 10, "ten keydowns");
          assert.deepEqual(
            entries.map((e) => e.repeat),
            [false, ...Array(9).fill(true)],
            "one press, nine repeats",
          );
          assert.equal(entries[0].on, "card", "the first press is on the card");
          assert.ok(
            entries.slice(-6).every((e) => e.on === "prompt"),
            `the last repeats land on the prompt: ${entries.map((e) => e.on).join(",")}`,
          );
          assert.deepEqual(
            entries.map((e) => e.prevented),
            Array(10).fill(true),
            `every press and repeat claimed: ${JSON.stringify(entries)}`,
          );
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(
            await page.evaluate(() => window.__prompts),
            1,
            "asked once",
          );
          assert.equal(await prompt.count(), 1, "one prompt open");
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "nothing written while the prompt waits",
          );
          if (theme === "light")
            await page.screenshot({ path: `${out}h-held-prompt-${theme}.png` });
          await page.getByRole("button", { name: "Put it back" }).click();
          await prompt.waitFor({ state: "detached" });
          await page.waitForTimeout(800);
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "Put it back wrote nothing",
          );
          assert.equal(page.url(), url);
          assert.deepEqual(problems(), []);
          const where = entries.map((e) => e.on);
          return `1 press + 9 repeats (${where.filter((w) => w === "card").length} on the card, ${where.filter((w) => w === "prompt").length} on the prompt), all claimed; asked once; route kept; nothing written; Put it back wrote nothing`;
        } finally {
          await context.close();
        }
      },
    );

  // ── (h) round 2 (DG-96 T4 review): keys, races, a gesture cut short, the description ──
  for (const theme of ["light", "dark"])
    await check(
      `(h) round 2: Alt+arrow never navigates, a quick second press never moves the wrong card, a drag cut short by E leaves nothing behind, the card names Alt+arrow ${theme}`,
      async () => {
        const name = `reorder-r2-${theme}.yaml`;
        const path = `${RUN}/${name}`;
        const original = MANUAL.LR;
        await writeFile(new URL(name, runDir), original);
        const { context, page, problems } = await newPage(theme, 1440);
        const notes = [];
        try {
          await page.goto(`${base}/#d/${path}`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await settled(page);
          await assertTheme(page, theme);
          const description = () =>
            page.evaluate(() => {
              const n = document.querySelector(
                '.react-flow .react-flow__node[data-id="analytics"]',
              );
              const id = n.getAttribute("aria-describedby");
              return id ? document.getElementById(id)?.textContent : null;
            });
          // View mode: the read-only sentence, no key promised.
          const viewing = await description();
          assert.doesNotMatch(viewing ?? "", /Alt|arrow/, "view mode");

          // T4c (c): in view mode Alt+arrow is not a reorder key, so the page leaves it to the
          // browser (Back / Forward); it moves nothing, on its axis (↓) or off it (←).
          await recordAltArrows(page);
          const viewUrl = page.url();
          const viewOrder = await drawnOrder(page, "LR");
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await page.keyboard.press("Alt+ArrowLeft");
          await page.keyboard.press("Alt+ArrowDown");
          await page.waitForTimeout(600);
          assert.equal(
            page.url(),
            viewUrl,
            "view mode: the route did not change",
          );
          assert.deepEqual(
            await altArrows(page),
            [false, false],
            "view mode: neither Alt+arrow was claimed",
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Edit", exact: true })
              .count(),
            1,
            "still in view mode",
          );
          assert.deepEqual(
            await drawnOrder(page, "LR"),
            viewOrder,
            "view mode: nothing moved",
          );
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "view mode: nothing written",
          );
          notes.push(
            "view mode: Alt+← and Alt+↓ left to the browser, nothing moved",
          );

          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          // Edit mode: the tree card's own sentence (item 4).
          const editing = await description();
          assert.match(
            editing ?? "",
            /Press Alt and the Up or Down arrow to move it one place among its siblings\./,
          );
          assert.doesNotMatch(editing ?? "", /use the arrow keys to move it/);
          notes.push(`edit: "${editing.slice(0, 60)}…"`);

          // Item 1 / T4c (a): Alt+← on an LR card (off its axis) is claimed in edit mode, never
          // History Back (the listener installed in view mode above still records each one).
          const url = page.url();
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await page.keyboard.press("Alt+ArrowLeft");
          await page.keyboard.press("Alt+ArrowRight");
          await page.waitForTimeout(600);
          assert.equal(page.url(), url, "the route did not change");
          assert.deepEqual(
            await altArrows(page),
            [true, true],
            "edit mode: both Alt+arrows were claimed",
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Done", exact: true })
              .count(),
            1,
            "still in edit mode",
          );
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "an off-axis Alt+arrow writes nothing",
          );

          // Item 2: Alt+↓ then Alt+↑ at once. Either the second press saw the new order (Analytics
          // back in place) or it was refused; it never moves Analytics in front of Integration.
          await page.keyboard.press("Alt+ArrowDown");
          await page.keyboard.press("Alt+ArrowUp");
          const moved = [
            "integration",
            "ai",
            "analytics",
            "automation",
            "governance",
          ];
          let final = await waitForDisk(path, (t) => t !== original).catch(
            () => original,
          );
          // Let any second write land, then read the file once it holds still.
          for (let still = 0; still < 6;) {
            await page.waitForTimeout(250);
            const now = await readFile(new URL(name, runDir), "utf8");
            still = now === final ? still + 1 : 0;
            final = now;
          }
          await settled(page);
          const order = branchesOf(final);
          const said = await statusText(page);
          if (final === original) {
            assert.match(
              said,
              /Analytics moved to position 2 of 5, after Data integration\./,
            );
            notes.push("quick second press applied to the new order");
          } else {
            assert.deepEqual(order, moved, "first press only");
            assert.match(
              said,
              /That change could not be written\. The order changed before this move was written/,
            );
            notes.push("quick second press refused");
          }
          assert.notDeepEqual(order.slice(0, 2), ["analytics", "integration"]);
          assert.deepEqual(
            await drawnOrder(page, "LR"),
            order,
            "drawn as written",
          );
          // Back to the original text through undo (one or two steps).
          await page
            .locator(".react-flow__pane")
            .first()
            .click({ position: { x: 8, y: 8 } });
          // T4b: bounded, so an undo that never lands fails with what the file held instead of
          // hanging the suite.
          {
            const started = Date.now();
            let undos = 0;
            let now = await readFile(new URL(name, runDir), "utf8");
            while (now !== original) {
              if (undos >= 4 || Date.now() - started > 15000)
                throw new Error(
                  `undo did not restore the file after ${undos} presses (${Math.round((Date.now() - started) / 1000)} s); it lists ${JSON.stringify(branchesOf(now))}, the original ${JSON.stringify(branchesOf(original))}; live region: ${JSON.stringify(await statusText(page))}`,
                );
              await page.keyboard.press("ControlOrMeta+z");
              undos += 1;
              now = await waitForDisk(path, (t) => t !== now, 3000).catch(
                () => now,
              );
            }
          }
          await settled(page);

          // Item 2, forced: both presses in one task, so the second one is made on the drawing
          // the first one has not replaced yet. It must be refused, with its reason said.
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await page.evaluate(() => {
            const card = document.activeElement;
            for (const key of ["ArrowDown", "ArrowUp"])
              card.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key,
                  altKey: true,
                  bubbles: true,
                  cancelable: true,
                }),
              );
          });
          const forced = await waitForDisk(path, (t) => t !== original);
          await page.waitForTimeout(1200);
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            forced,
            "one write only",
          );
          assert.deepEqual(branchesOf(forced), moved, "the first press only");
          assert.match(
            await statusText(page),
            /^That change could not be written\. The order changed before this move was written; nothing was moved\. Try again\.$/,
          );
          await settled(page);
          await page
            .locator(".react-flow__pane")
            .first()
            .click({ position: { x: 8, y: 8 } });
          await page.keyboard.press("ControlOrMeta+z");
          await waitForDisk(path, (t) => t === original);
          await settled(page);
          notes.push(
            "a second press on the stale drawing refused and said why",
          );

          // Item 3: a drag cut short by E (edit mode left mid-drag).
          const from = await cardAt(page, "analytics");
          const ai = await cardAt(page, "ai");
          const auto = await cardAt(page, "automation");
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move((ai.x + auto.x) / 2, (ai.y + auto.y) / 2, {
            steps: 12,
          });
          await page.locator('[data-slot="tree-reorder-guide"]').waitFor();
          await page.keyboard.press("e");
          await page
            .getByRole("button", { name: "Edit", exact: true })
            .waitFor();
          await page.waitForTimeout(300);
          assert.equal(
            await page.locator('[data-slot="tree-reorder-guide"]').count(),
            0,
            "the bar went with edit mode",
          );
          assert.equal(
            await page
              .locator('.react-flow__edge[data-id="link:cloud->analytics"]')
              .count(),
            1,
            "its link is back",
          );
          await page.mouse.move(auto.x, auto.y + 40, { steps: 6 });
          await page.mouse.up();
          await page.waitForTimeout(500);
          const after = await cardAt(page, "analytics");
          assert.ok(
            Math.abs(after.tx - from.tx) < 0.5 &&
              Math.abs(after.ty - from.ty) < 0.5,
            `the card is back (${after.tx},${after.ty} vs ${from.tx},${from.ty})`,
          );
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "nothing written",
          );
          await page.screenshot({ path: `${out}h-r2-cut-short-${theme}.png` });
          // The next document never shows the bar, and the next drag starts afresh.
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          // T4b: every point re-measured after the edit / view / edit round trip.
          const again = await cardAt(page, "analytics");
          const ai2 = await cardAt(page, "ai");
          const auto2 = await cardAt(page, "automation");
          await page.mouse.move(again.x, again.y);
          await page.mouse.down();
          await page.mouse.move((ai2.x + auto2.x) / 2, (ai2.y + auto2.y) / 2, {
            steps: 12,
          });
          await page.locator('[data-slot="tree-reorder-guide"]').waitFor();
          assert.equal(
            await page
              .locator('.react-flow__edge[data-id="link:cloud->analytics"]')
              .count(),
            0,
            "the next drag hides its link again",
          );
          await page.mouse.up();
          await waitForDisk(path, (t) => t !== original);
          await page
            .locator(".react-flow__pane")
            .first()
            .click({ position: { x: 8, y: 8 } });
          await page.keyboard.press("ControlOrMeta+z");
          await waitForDisk(path, (t) => t === original);
          await settled(page);

          // T4b round 2: a drag cut short by Escape (edit mode ends and the card is blurred), and
          // one cut short by E then Tab (a blur while the release is still to come; on the round 1
          // code this left the card where the pointer let go). The pointer keeps moving after the
          // cut and is released far off: the card stands at its laid-out place (React Flow's drag
          // follows the pointer until the release, so it is put back on the release, not on the
          // blur) and nothing is written. L is not a cut here: a tree has no visual lens to
          // switch to (checked below).
          for (const cut of ["Escape", "E then Tab"]) {
            const home = await cardAt(page, "analytics");
            const ai3 = await cardAt(page, "ai");
            const auto3 = await cardAt(page, "automation");
            await page.mouse.move(home.x, home.y);
            await page.mouse.down();
            await page.mouse.move(
              (ai3.x + auto3.x) / 2,
              (ai3.y + auto3.y) / 2,
              { steps: 12 },
            );
            await page.locator('[data-slot="tree-reorder-guide"]').waitFor();
            await page.keyboard.press(cut === "Escape" ? "Escape" : "e");
            await page
              .getByRole("button", { name: "Edit", exact: true })
              .waitFor();
            if (cut !== "Escape") await page.keyboard.press("Tab");
            await page.waitForTimeout(400);
            await page.mouse.move(auto3.x, auto3.y + 80, { steps: 10 });
            await page.waitForTimeout(200);
            await page.mouse.up();
            await page.waitForTimeout(500);
            const end = await cardAt(page, "analytics");
            assert.ok(
              Math.abs(end.tx - home.tx) < 0.5 &&
                Math.abs(end.ty - home.ty) < 0.5,
              `${cut}: the card is at its laid-out place (${end.tx},${end.ty} vs ${home.tx},${home.ty})`,
            );
            assert.equal(
              await page.locator('[data-slot="tree-reorder-guide"]').count(),
              0,
              `${cut}: no bar`,
            );
            assert.equal(
              await readFile(new URL(name, runDir), "utf8"),
              original,
              `${cut}: nothing written`,
            );
            // Back to edit mode.
            await page
              .getByRole("button", { name: "Edit", exact: true })
              .click();
            await page.locator(".monaco-editor").first().waitFor();
            await settled(page);
            const still = await cardAt(page, "analytics");
            assert.ok(
              Math.abs(still.tx - home.tx) < 0.5 &&
                Math.abs(still.ty - home.ty) < 0.5,
              `${cut}: still in place afterwards`,
            );
          }
          // L on a tree: nothing to switch to, so it never cuts a drag short (the canvas stays
          // editable and the technical pane never goes inert).
          await page
            .locator(".react-flow__pane")
            .first()
            .click({
              position: { x: 8, y: 8 },
            });
          await page.keyboard.press("l");
          await page.waitForTimeout(400);
          assert.equal(
            await page.evaluate(
              () =>
                document.querySelector('[data-lens-pane="technical"]').inert,
            ),
            false,
            "L: the technical pane stays live on a tree",
          );
          assert.doesNotMatch(page.url(), /lens=visual/, "L: no visual lens");
          notes.push(
            "Escape and E then Tab mid-drag: card in place after release; L leaves a tree's canvas live",
          );
          await page.goto(`${base}/#d/${RUN}/reorder-auto.yaml`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await settled(page);
          assert.equal(
            await page.locator('[data-slot="tree-reorder-guide"]').count(),
            0,
          );
          notes.push(
            "E mid-drag: card back, link back, no bar, nothing written; next drag fine",
          );
          assert.deepEqual(problems(), []);
          return notes.join("; ");
        } finally {
          await context.close();
        }
      },
    );

  // ── (i) a ws/ ref that starts resolving re-lays out its card (DG-96 T4) ──────────────
  await check(
    "(i) a drill-in that appears without a text change: the card is laid out again, title clear",
    async () => {
      const name = "late-drill.yaml";
      const text = [
        'diagram: "2"',
        "kind: tree",
        "title: Late drill",
        "nodes:",
        "  - title: Shop",
        "    children:",
        `      - { id: late, title: Order flow and fulfilment, ref: ws/${RUN}/late-process }`,
        "      - Billing",
        "",
      ].join("\n");
      await writeFile(new URL(name, runDir), text);
      const { context, page, problems } = await newPage("light", 1440);
      try {
        await page.goto(`${base}/#d/${RUN}/${name}`);
        await page
          .locator(`.react-flow [data-slot="tree-node"]`)
          .first()
          .waitFor();
        await settled(page);
        const before = (await drawn(page)).cards.find((c) => c.id === "late");
        assert.equal(
          await page.locator('[data-slot="tree-node-drill"]').count(),
          0,
        );
        await writeFile(
          new URL("late-process.yaml", runDir),
          'diagram: "2"\nkind: process\ntitle: Order flow\nsteps: [{ id: a }, { id: b }, { id: c }]\nnext: [a -> b, b -> c]\n',
        );
        await page
          .locator('[data-slot="tree-node-drill"]')
          .waitFor({ timeout: 20000 });
        await settled(page);
        const after = (await drawn(page)).cards.find((c) => c.id === "late");
        const mark = await page
          .locator('[data-slot="tree-node-drill"]')
          .getAttribute("data-icon");
        assert.equal(mark, "lucide/workflow", "the process's own mark");
        assert.ok(
          after.overflow <= 1,
          `the title stays clear (+${after.overflow})`,
        );
        assert.ok(
          Math.abs(after.card.width - after.width) < 1.5,
          `drawn at its new laid-out size (${after.card.width} in ${after.width})`,
        );
        assert.equal(
          await readFile(new URL(name, runDir), "utf8"),
          text,
          "the text never changed",
        );
        await page.screenshot({ path: `${out}i-late-drill-light.png` });
        assert.deepEqual(problems(), []);
        return `card ${before.width}x${before.height} → ${after.width}x${after.height} with the mark`;
      } finally {
        await context.close();
      }
    },
  );
  // ── (j) DG-96 T4c: Alt+arrow on a process step: the browser's in view mode, claimed in edit ─
  for (const theme of ["light", "dark"])
    await check(
      `(j) Alt+arrow on a process step: the browser's in view mode, claimed off-axis in edit mode ${theme}`,
      async () => {
        const name = `alt-process-${theme}.yaml`;
        const text =
          'diagram: "2"\nkind: process\ntitle: Alt keys\nsteps: [{ id: a }, { id: b }, { id: c }]\nnext: [a -> b, b -> c]\n';
        await writeFile(new URL(name, runDir), text);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/${name}`);
          const step = page
            .locator('[data-lens-pane="technical"] .react-flow__node')
            .first();
          await step.waitFor();
          await settled(page);
          await recordAltArrows(page);
          const url = page.url();
          const before = await step.getAttribute("style");
          // View mode: no reorder, so Alt+arrow is left to the browser.
          await step.focus();
          await page.keyboard.press("Alt+ArrowLeft");
          await page.keyboard.press("Alt+ArrowUp");
          await page.waitForTimeout(500);
          assert.equal(page.url(), url, "view mode: the route did not change");
          assert.deepEqual(
            await altArrows(page),
            [false, false],
            "view mode: neither claimed",
          );
          assert.equal(await step.getAttribute("style"), before, "not moved");
          // Edit mode, off the step's axis (a top-to-bottom process slides with ← →).
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await altArrows(page);
          // T4c (b): edit mode, off the step's axis: claimed, nothing moves.
          await step.focus();
          await page.keyboard.press("Alt+ArrowUp");
          await page.keyboard.press("Alt+ArrowDown");
          await page.waitForTimeout(600);
          assert.equal(page.url(), url, "edit mode: the route did not change");
          assert.deepEqual(
            await altArrows(page),
            [true, true],
            "edit mode, off-axis: both claimed",
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Done", exact: true })
              .count(),
            1,
            "still in edit mode",
          );
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            text,
            "nothing written",
          );
          assert.deepEqual(problems(), []);
          return "view: Alt+← Alt+↑ left to the browser; edit: Alt+↑ Alt+↓ claimed; nothing moved or written";
        } finally {
          await context.close();
        }
      },
    );
  // ── (k) DG-96 T4c: Alt+arrow on an architecture node in edit mode is the browser's ─────
  for (const theme of ["light", "dark"])
    await check(
      `(k) Alt+arrow on an architecture node in edit mode is the browser's ${theme}`,
      async () => {
        const name = `alt-architecture-${theme}.yaml`;
        const text =
          'diagram: "2"\nkind: architecture\ntitle: Alt keys\nnodes: [{ id: a }, { id: b }]\nflows:\n  - a -> b\n';
        await writeFile(new URL(name, runDir), text);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/${name}`);
          const node = page
            .locator(
              '[data-lens-pane="technical"] .react-flow__node[data-id="a"]',
            )
            .first();
          await node.waitFor();
          await settled(page);
          await assertTheme(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await recordAltArrows(page);
          const url = page.url();
          const before = await node.getAttribute("style");
          // Focused, not selected: React Flow's own arrow move (a selected node) is not in play.
          await node.focus();
          assert.equal(
            await node.evaluate((n) => n.classList.contains("selected")),
            false,
            "focused, not selected",
          );
          await page.keyboard.press("Alt+ArrowLeft");
          await page.keyboard.press("Alt+ArrowRight");
          await page.keyboard.press("Alt+ArrowUp");
          await page.waitForTimeout(600);
          assert.deepEqual(
            await altArrows(page),
            [false, false, false],
            "edit mode, architecture: none claimed",
          );
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(await node.getAttribute("style"), before, "not moved");
          assert.equal(
            await page
              .getByRole("button", { name: "Done", exact: true })
              .count(),
            1,
            "still in edit mode",
          );
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            text,
            "nothing written",
          );
          assert.deepEqual(problems(), []);
          return "edit: Alt+← Alt+→ Alt+↑ left to the browser; nothing moved or written";
        } finally {
          await context.close();
        }
      },
    );

  // ── (l) DG-96 T4e: a held key the canvas claimed stays claimed until its key-up ────────
  // Hold Alt+← on a card under auto layout (the prompt asks), answer it by pointer WHILE still
  // holding, keep repeating through the prompt's close and the focus gap (forced onto <body> and
  // the workspace too), then let go: never History Back, nothing written. After the key-up the
  // next Alt+← on <body> is the browser's again.
  for (const theme of ["light", "dark"])
    await check(
      `(l) T4e: answering while Alt+← is held never goes Back; after the key-up it is the browser's ${theme}`,
      async () => {
        const name = `reorder-held-answer-${theme}.yaml`;
        const path = `${RUN}/${name}`;
        const original = STARTER.replace(/^direction: LR$/m, "direction: TB");
        assert.notEqual(original, STARTER);
        await writeFile(new URL(name, runDir), original);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${path}`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await assertTheme(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await recordAltArrows(page);
          const url = page.url();
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await page.keyboard.down("Alt");
          await page.keyboard.down("ArrowLeft");
          const prompt = page.locator('[data-slot="confirm-dialog"]');
          await prompt.getByText("Switch to manual layout?").waitFor();
          for (let i = 0; i < 3; i++) {
            await page.keyboard.down("ArrowLeft");
            await page.waitForTimeout(40);
          }
          // Answer with the key still down (by pointer), then keep repeating for ~400 ms.
          await page.getByRole("button", { name: "Put it back" }).click();
          for (let i = 0; i < 10; i++) {
            await page.keyboard.down("ArrowLeft");
            await page.waitForTimeout(40);
          }
          // Once the prompt is gone and focus is back (still holding): focus on <body>, then on
          // the workspace (where focus rests when it has nowhere to go).
          // (focusCanvasElement looks after the restored focus for about 1.5 s: wait it out.)
          await prompt.waitFor({ state: "detached" });
          await settled(page);
          await page.waitForTimeout(2000);
          await page.evaluate(() => document.activeElement?.blur());
          assert.equal(
            await page.evaluate(() => document.activeElement === document.body),
            true,
            "focus on <body>",
          );
          for (let i = 0; i < 3; i++) await page.keyboard.down("ArrowLeft");
          await page.evaluate(() =>
            document.getElementById("diagram-workspace")?.focus(),
          );
          assert.equal(
            await page.evaluate(() => document.activeElement?.id),
            "diagram-workspace",
            "focus on the workspace",
          );
          for (let i = 0; i < 3; i++) await page.keyboard.down("ArrowLeft");
          await page.keyboard.up("ArrowLeft");
          await page.keyboard.up("Alt");
          await page.waitForTimeout(800);
          const entries = await altArrowEntries(page);
          assert.equal(entries.length, 20, "one press and nineteen repeats");
          assert.deepEqual(
            entries.map((e) => e.repeat),
            [false, ...Array(19).fill(true)],
          );
          assert.deepEqual(
            entries.map((e) => e.prevented),
            Array(entries.length).fill(true),
            `every press and repeat claimed: ${JSON.stringify(entries.map((e) => [e.on, e.repeat]))}`,
          );
          const where = entries.map((e) => e.on);
          assert.ok(
            where.filter((w) => w === "page").length >= 6,
            `repeats off the card and the prompt: ${where.join(",")}`,
          );
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(await prompt.count(), 0, "answered");
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            original,
            "nothing written",
          );
          // After the key-up: a fresh Alt+← on <body> is the browser's (recorded, then prevented
          // by the recorder itself, so the run stays on the page).
          await page.evaluate(() => document.activeElement?.blur());
          await page.keyboard.press("Alt+ArrowLeft");
          await page.waitForTimeout(300);
          assert.deepEqual(
            (await altArrowEntries(page)).map((e) => [e.on, e.prevented]),
            [["page", false]],
            "after the key-up: not claimed",
          );
          assert.deepEqual(problems(), []);
          if (theme === "light")
            await page.screenshot({
              path: `${out}l-held-answered-${theme}.png`,
            });
          return `1 press + 19 repeats (${where.filter((w) => w === "card").length} card, ${where.filter((w) => w === "prompt").length} prompt, ${where.filter((w) => w === "page").length} page, 3 of them on <body> and 3 on the workspace), all claimed; answered while held; route kept; file unchanged; next press after key-up not claimed`;
        } finally {
          await context.close();
        }
      },
    );

  // Architecture: React Flow nudges a selected node with Alt+arrow and its key-up asks "Switch to
  // manual layout?" (the kind has no keyboard reorder); Alt+← inside that prompt is claimed.
  for (const theme of ["light", "dark"])
    await check(
      `(l) T4e: architecture nudge prompt keeps Alt+← inside it ${theme}`,
      async () => {
        const name = `alt-architecture-prompt-${theme}.yaml`;
        const text =
          'diagram: "2"\nkind: architecture\ntitle: Alt keys\nnodes: [{ id: a }, { id: b }]\nflows:\n  - a -> b\n';
        await writeFile(new URL(name, runDir), text);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/${name}`);
          const node = page
            .locator(
              '[data-lens-pane="technical"] .react-flow__node[data-id="a"]',
            )
            .first();
          await node.waitFor();
          await settled(page);
          await assertTheme(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await recordAltArrows(page);
          const url = page.url();
          await node.click();
          await page.keyboard.press("Alt+ArrowLeft");
          const prompt = page.locator('[data-slot="confirm-dialog"]');
          await prompt.getByText("Switch to manual layout?").waitFor();
          await altArrowEntries(page);
          await page.keyboard.down("Alt");
          for (let i = 0; i < 4; i++) {
            await page.keyboard.down("ArrowLeft");
            await page.waitForTimeout(40);
          }
          await page.keyboard.up("ArrowLeft");
          await page.keyboard.press("ArrowLeft");
          await page.keyboard.up("Alt");
          await page.waitForTimeout(500);
          const entries = await altArrowEntries(page);
          assert.equal(entries.length, 5, "two presses, three repeats");
          assert.ok(
            entries.every((e) => e.on === "prompt" && e.prevented),
            `inside the prompt, all claimed: ${JSON.stringify(entries)}`,
          );
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(await prompt.count(), 1, "the prompt is still open");
          if (theme === "dark")
            await page.screenshot({
              path: `${out}l-architecture-prompt-${theme}.png`,
            });
          // T4e round 2: Alt+↑ / ↓ inside the prompt stay the browser's (they scroll it), fresh
          // or held.
          await page.keyboard.down("Alt");
          await page.keyboard.press("ArrowDown");
          await page.keyboard.down("ArrowUp");
          await page.keyboard.down("ArrowUp");
          await page.keyboard.up("ArrowUp");
          await page.keyboard.up("Alt");
          await page.waitForTimeout(300);
          assert.deepEqual(
            (await altArrowEntries(page)).map((e) => [
              e.on,
              e.repeat,
              e.prevented,
            ]),
            [
              ["prompt", false, false],
              ["prompt", false, false],
              ["prompt", true, false],
            ],
            "Alt+↓, Alt+↑ and its repeat inside the prompt: none claimed",
          );
          assert.equal(await prompt.count(), 1, "the prompt is still open");
          await page.getByRole("button", { name: "Put it back" }).click();
          await prompt.waitFor({ state: "detached" });
          await page.waitForTimeout(500);
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            text,
            "nothing written",
          );
          assert.equal(page.url(), url);
          assert.deepEqual(problems(), []);
          return `Alt+← nudge opened the prompt; ${entries.length} Alt+← inside it (2 presses, 3 repeats) all claimed; Alt+↓, Alt+↑ and a repeat inside it not claimed; route kept; file unchanged`;
        } finally {
          await context.close();
        }
      },
    );

  // Never claimed: a held key that starts on <body> (nothing claimed it first), in view mode
  // (Alt+←: History Back) and edit mode (Alt+↓: Option+↓ scrolls on a Mac).
  for (const theme of ["light", "dark"])
    await check(
      `(l) T4e: held Alt+← and Alt+↓ starting on <body> are the browser's in view and edit mode ${theme}`,
      async () => {
        const name = `held-body-${theme}.yaml`;
        await writeFile(new URL(name, runDir), STARTER);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/${name}`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await settled(page);
          await assertTheme(page, theme);
          await recordAltArrows(page);
          const url = page.url();
          const hold = async (arrow) => {
            await page.evaluate(() => document.activeElement?.blur());
            await page.keyboard.down("Alt");
            for (let i = 0; i < 6; i++) {
              await page.keyboard.down(arrow);
              await page.waitForTimeout(40);
            }
            await page.keyboard.up(arrow);
            await page.keyboard.up("Alt");
            await page.waitForTimeout(300);
            return (await altArrowEntries(page)).map((e) => [
              e.on,
              e.repeat,
              e.prevented,
            ]);
          };
          const unclaimed = [
            ["page", false, false],
            ...Array(5).fill(["page", true, false]),
          ];
          assert.deepEqual(await hold("ArrowLeft"), unclaimed, "view, Alt+←");
          assert.deepEqual(await hold("ArrowDown"), unclaimed, "view, Alt+↓");
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await altArrowEntries(page);
          assert.deepEqual(await hold("ArrowDown"), unclaimed, "edit, Alt+↓");
          assert.deepEqual(await hold("ArrowLeft"), unclaimed, "edit, Alt+←");
          // T4e round 2: a swallowed key-up (macOS sends none for a key released while Cmd is
          // down). Raw keys over CDP, so no key-up is sent: Alt+← on a card (claimed, off the LR
          // tree's axis, so nothing moves or asks) and one repeat, then a fresh Alt+← in the
          // sidebar's search field (the same key: Option+← moves the caret a word on a Mac) and a
          // stray Alt+← repeat on <body>: neither claimed.
          const cdp = await context.newCDPSession(page);
          const raw = (type, key, code, vk, autoRepeat = false) =>
            cdp.send("Input.dispatchKeyEvent", {
              type,
              key,
              code,
              windowsVirtualKeyCode: vk,
              modifiers: 1,
              autoRepeat,
            });
          const search = page.getByRole("textbox", {
            name: "Search workspace",
          });
          if (!(await search.isVisible()))
            await page
              .getByRole("button", { name: "Toggle Sidebar", exact: true })
              .click();
          await page.locator('.react-flow__node[data-id="analytics"]').focus();
          await raw("rawKeyDown", "Alt", "AltLeft", 18);
          await raw("rawKeyDown", "ArrowLeft", "ArrowLeft", 37);
          await raw("rawKeyDown", "ArrowLeft", "ArrowLeft", 37, true);
          await search.focus();
          await raw("rawKeyDown", "ArrowLeft", "ArrowLeft", 37);
          await page.evaluate(() => document.activeElement?.blur());
          await raw("rawKeyDown", "ArrowLeft", "ArrowLeft", 37, true);
          await page.waitForTimeout(300);
          const swallowed = (await altArrowEntries(page)).map((e) => [
            e.on,
            e.repeat,
            e.prevented,
          ]);
          for (const [key, code, vk] of [
            ["ArrowLeft", "ArrowLeft", 37],
            ["Alt", "AltLeft", 18],
          ])
            await raw("keyUp", key, code, vk);
          assert.deepEqual(
            swallowed,
            [
              ["card", false, true],
              ["card", true, true],
              ["page", false, false],
              ["page", true, false],
            ],
            "after a swallowed key-up, a fresh Alt+← in a field and a stray repeat: not claimed",
          );
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            STARTER,
            "nothing written",
          );
          assert.deepEqual(problems(), []);
          return "view and edit: Alt+← and Alt+↓ held on <body> (1 press + 5 repeats each) none claimed; after a swallowed key-up (claimed hold on a card, no key-up) a fresh Alt+← in the search field and a stray repeat on <body> not claimed";
        } finally {
          await context.close();
        }
      },
    );

  // Never claimed: Alt+← inside another confirm dialog (Move to trash, dismissed with Escape; the
  // file is this run's own and is still there afterwards).
  for (const theme of ["light", "dark"])
    await check(
      `(l) T4e: Alt+← inside another confirm dialog is the browser's ${theme}`,
      async () => {
        const name = `trash-dialog-${theme}.yaml`;
        const title = `Alt keys trash ${theme}`;
        const text = STARTER.replace(/^title: .*$/m, `title: ${title}`);
        assert.notEqual(text, STARTER);
        await writeFile(new URL(name, runDir), text);
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${base}/#d/${RUN}/${name}`);
          await page
            .locator(`.react-flow [data-slot="tree-node"]`)
            .first()
            .waitFor();
          await settled(page);
          await assertTheme(page, theme);
          await page.getByRole("button", { name: "Edit", exact: true }).click();
          await page.locator(".monaco-editor").first().waitFor();
          await settled(page);
          await recordAltArrows(page);
          const url = page.url();
          // Edit mode closes the sidebar at this width: open it to reach the file's row.
          const actions = page.getByRole("button", {
            name: `Actions for ${title}`,
            exact: true,
          });
          if (!(await actions.isVisible()))
            await page
              .getByRole("button", { name: "Toggle Sidebar", exact: true })
              .click();
          await actions.click();
          await page.getByRole("menuitem", { name: "Trash" }).click();
          const dialog = page.getByRole("alertdialog", {
            name: `Move “${title}” to the trash?`,
          });
          await dialog.getByText(`Move “${title}” to the trash?`).waitFor();
          assert.equal(
            await dialog.evaluate((d) =>
              d.classList.contains("atlas-layout-prompt"),
            ),
            false,
            "not a layout prompt",
          );
          await altArrowEntries(page);
          await page.keyboard.press("Alt+ArrowLeft");
          await page.keyboard.down("Alt");
          for (let i = 0; i < 3; i++) await page.keyboard.down("ArrowLeft");
          await page.keyboard.up("ArrowLeft");
          await page.keyboard.up("Alt");
          await page.waitForTimeout(300);
          assert.deepEqual(
            (await altArrowEntries(page)).map((e) => [e.on, e.prevented]),
            Array(4).fill(["prompt", false]),
            "inside the trash dialog: none claimed",
          );
          if (theme === "light")
            await page.screenshot({
              path: `${out}l-trash-dialog-${theme}.png`,
            });
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "detached" });
          assert.equal(page.url(), url, "the route did not change");
          assert.equal(
            await readFile(new URL(name, runDir), "utf8"),
            text,
            "the file is still there, unchanged",
          );
          assert.deepEqual(problems(), []);
          return "Move to trash dialog: Alt+← and three held repeats none claimed; Escape kept the file";
        } finally {
          await context.close();
        }
      },
    );
} finally {
  // A browser that will not close must not keep the run's files behind (DG-96 T4).
  try {
    await browser?.close();
  } catch (error) {
    console.log(`browser.close failed: ${error.message}`);
  }
  // The file the Create dialog wrote (an exclusive write, so this run's own), then this run's
  // folder; nothing else in workspace/ is touched.
  if (created && !created.startsWith(`${RUN}/`)) {
    await rm(new URL(created, workspace), { force: true });
    await rm(new URL(created.replace(/\.yaml$/, ".thumb.png"), workspace), {
      force: true,
    });
  }
  await rm(runDir, { recursive: true, force: true });
}
await writeFile(
  `${out}results.txt`,
  `${results.join("\n")}\n\n${passed} passed, ${failures.length} failed\n`,
);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`- ${f}`);
  process.exit(1);
}
