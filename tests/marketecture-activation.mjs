/* DG-93 D2b1 browser proof: the marketecture kind drawn end to end, run from the root of an
 * isolated checkout (it writes workspace/_mk/ and one created file, and removes them).
 *   URL=http://localhost:5551 MAIN_URL=http://localhost:5553 \
 *   OUT=docs/findings/2026-10-05-dg93-marketecture-activation/ node tests/marketecture-activation.mjs
 * It copies into workspace/_mk/: min.yaml and full.yaml (the dialect fixtures
 * valid-marketecture-min.yaml and valid-marketecture-full.yaml), <family>.yaml (the full fixture with
 * `theme: <family>`, the pack's theme family and its style profile) and starter-<name>.yaml (the nine D2b2 starters; the
 * three showcases write the family's `theme:` themselves). MAIN_URL is a server of detached main for the
 * architecture comparison (c, g); without it those parts are skipped and reported.
 *
 * (a) real layout drawn: view and edit, light and dark, 1440 and 390; every region frame, tile,
 *     caption, badge, chevron and arrow; no console error or React Flow warning; the live layout
 *     recomputed in the page passes checkLaneGridGeometry and the DOM sits at its rects; badge
 *     "Marketecture diagram", no not-drawn notice.
 * (b) Slide versus Canvas: Slide shows the 16:9 sheet (zero issues on the sheet), L toggles to
 *     Canvas and back, the text is unchanged.
 * (c) export: PNG and SVG are 16:9 for marketecture in both themes; architecture PNG and SVG
 *     are byte-identical to main.
 * (d) viewer parity: the offline HTML's DOM picture equals the canvas.
 * (e) Create: Marketecture + Blank writes diagram 2 / kind marketecture and opens drawn.
 * (f) keyboard: focus reaches a tile and a region with their names; the lens control is reachable.
 * (g) architecture unchanged against main.
 */
/* global localStorage, document, process, console, CSS, location, getComputedStyle */
import assert from "node:assert/strict";
import { layeredDialectFixtures } from "../scripts/tests/helpers/dialect-fixtures.mjs";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { layeredWorkspace } from "../scripts/tests/helpers/layered-workspace.mjs";
import {
  PACK_INIT_SCRIPT,
  THEME_PREFERENCE_KEY,
  packFixture,
  themeFamily,
  themeValue,
} from "./pack-values.mjs";
const packSample = packFixture("starters.json");
const FAMILY = themeFamily().name;

const base = process.env.URL ?? "http://localhost:5551";
const mainBase = process.env.MAIN_URL;
const out =
  process.env.OUT ?? "docs/findings/2026-10-05-dg93-marketecture-activation/";
const workspace = new URL("../workspace/", import.meta.url);
const fixtures = pathToFileURL(`${layeredDialectFixtures()}/`);
// DG-348: the base starters with the active organization pack's layered over them.
const startersDir = pathToFileURL(
  `${layeredWorkspace()}/starters/marketecture/`,
);
const scratch = "node_modules/.mk-activation/";
const STARTERS = [
  "blank",
  "stack",
  "pillars",
  "hub",
  "capability-map",
  "journey",
  "ai-foundation",
  "platform-overview",
  "answers-mcp-ecosystem",
];
const SHOWCASES = [
  "ai-foundation",
  "platform-overview",
  "answers-mcp-ecosystem",
];

await mkdir(out, { recursive: true });
await mkdir(new URL("_mk/", workspace), { recursive: true });
await copyFile(
  new URL("valid-marketecture-min.yaml", fixtures),
  new URL("_mk/min.yaml", workspace),
);
await copyFile(
  new URL("valid-marketecture-full.yaml", fixtures),
  new URL("_mk/full.yaml", workspace),
);
// Dense layered composition: spacing, card anatomy and icon-led band regression.
await copyFile(
  new URL("../scripts/tests/fixtures/marketecture-items.yaml", import.meta.url),
  new URL("_mk/layered.yaml", workspace),
);
const fullText = await readFile(
  new URL("valid-marketecture-full.yaml", fixtures),
  "utf8",
);
await writeFile(
  new URL(`_mk/${FAMILY}.yaml`, workspace),
  fullText.replace(
    "kind: marketecture\n",
    `kind: marketecture\ntheme: ${FAMILY}\n`,
  ),
);
await writeFile(
  new URL("_mk/ws-tile.yaml", workspace),
  [
    'diagram: "2"',
    "kind: marketecture",
    "title: Tenant pipeline",
    "regions:",
    "  - type: row",
    "    children:",
    `      - { ref: ws/components/${packSample.ids.tenant}, label: Tenant, icon: lucide/cloud }`,
    "      - { id: analyze, label: Analyze, icon: lucide/bar-chart }",
    "arrows:",
    `  - ${packSample.ids.tenant} -> analyze: feeds`,
    "story:",
    "  steps:",
    "    - title: Intake",
    `      targets: [${packSample.ids.tenant}, ${packSample.ids.tenant}->analyze]`,
    "",
  ].join("\n"),
);
await writeFile(
  new URL("_mk/member-icons.yaml", workspace),
  [
    'diagram: "2"',
    "kind: marketecture",
    "title: Storage",
    "regions:",
    "  - type: panel",
    "    title: Storage",
    "    children:",
    "      - label: Lake",
    "        size: card",
    "        icon: aws/athena",
    "        members:",
    "          - { label: Objects, icon: aws/simple-storage-service }",
    "          - { label: Warehouse, icon: snowflake/snowflake }",
    "          - Plain row",
    "",
  ].join("\n"),
);
for (const name of STARTERS)
  await copyFile(
    new URL(`${name}.yaml`, startersDir),
    new URL(`_mk/starter-${name}.yaml`, workspace),
  );

const browser = await chromium.launch();
const failures = [];
const results = [];
let passed = 0;
const only = process.env.ONLY?.split(",");
async function check(label, run) {
  const part = /^\((\w)\)/.exec(label)?.[1];
  if (only && !only.includes(part)) return;
  if (process.env.FILTER && !label.includes(process.env.FILTER)) return;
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
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function newPage(theme, width, { height = 900, server = base } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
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
  page.on("response", (response) => {
    if (response.status() >= 400 && !/\.thumb\.png(\?|$)/.test(response.url()))
      problems.push(`HTTP ${response.status()} ${response.url()}`);
  });
  page.server = server;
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

async function openDoc(page, path, theme, { edit = false } = {}) {
  await page.goto(`${page.server}/#d/${path}`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  if (edit) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".monaco-editor").first().waitFor();
  }
  await page.waitForTimeout(1500);
  await assertTheme(page, theme);
}

/**
 * The live picture against the lane-grid layout recomputed in the page from the drawn compile and
 * the shown lens (the same modules the app runs): geometry issues, DOM nodes away from their
 * rects, and what is drawn versus what the layout holds.
 */
async function liveGeometry(page) {
  return page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const lg = await import("/src/layout/families/lane-grid.ts");
    const mg = await import("/src/state/marketecture-graph.ts");
    const { marketectureLensStore } =
      await import("/src/shell/marketecture-lens-store.ts");
    const lens = marketectureLensStore.get().lens;
    const drawn = diagramStore.get().drawn;
    const graph = mg.withMarketectureLayout(drawn.graph, lens);
    const layout = lg.layoutLaneGridScene({
      nodes: graph.nodes,
      edges: graph.edges,
    });
    const issues = lg.checkLaneGridGeometry(layout);
    const pane = document.querySelector(
      `[data-lens-pane="technical"] .react-flow`,
    );
    const node = (id) =>
      pane.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    const at = (el) => {
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
    };
    const mismatches = [];
    const near = (id, x, y) => {
      const got = at(node(id));
      if (!got || Math.abs(got.x - x) > 0.5 || Math.abs(got.y - y) > 0.5)
        mismatches.push(
          `${id}: dom ${JSON.stringify(got)} vs layout ${x},${y}`,
        );
    };
    for (const r of layout.regions)
      if (r.id !== "@lane-grid-root") near(r.id, r.rect.x, r.rect.y);
    for (const t of layout.tiles) near(t.id, t.outer.x, t.outer.y);
    for (const t of [...layout.captions, ...layout.badges])
      near(t.id, t.rect.x, t.rect.y);
    const count = (selector) => pane.querySelectorAll(selector).length;
    // Text the real font draws wider than its box: shown with an ellipsis or clipped.
    const truncated = [
      ...document.querySelectorAll(
        `[data-lens-pane="technical"] :is([data-slot="mk-tile-label"], [data-slot="mk-tile-caption"], [data-slot="mk-region-title"], [data-slot="mk-badge"], [data-slot="mk-card-member"] > span:last-child, [data-slot="mk-arrow-label"] > span)`,
      ),
    ].map((el) => ({
      text: el.textContent,
      cut: el.scrollWidth > el.clientWidth + 1,
    }));
    const textChecked = truncated.length;
    const chrome =
      document.querySelector(`[data-lens-chrome="technical"]`) ?? document;
    const sheetEl = pane.querySelector(`[data-slot="mk-sheet"]`);
    return {
      lens,
      issues,
      mismatches,
      truncated: truncated.filter((t) => t.cut).map((t) => t.text),
      textChecked,
      sheet: layout.sheet
        ? {
            width: layout.sheet.rect.width,
            height: layout.sheet.rect.height,
            scale: layout.sheet.scale,
          }
        : null,
      sheetDrawn: sheetEl
        ? { width: sheetEl.offsetWidth, height: sheetEl.offsetHeight }
        : null,
      counts: {
        regions: count(`[data-slot="mk-region"]`),
        tiles: count(`[data-slot="mk-tile"]`),
        captions: count(`[data-slot="mk-caption"]`),
        pills: count(`[data-slot="mk-badge"]`),
        chevrons: count(`[data-slot="mk-chevron"]`),
        arrows: count(`[data-slot="mk-arrow"]`),
        heads: count(`[data-slot="mk-arrow-head"]`),
        labels: document.querySelectorAll(
          `[data-lens-pane="technical"] [data-slot="mk-arrow-label"]`,
        ).length,
      },
      expected: {
        regions: layout.regions.filter((r) => r.id !== "@marketecture").length,
        tiles: layout.tiles.length,
        captions: layout.captions.length,
        pills:
          layout.badges.length +
          layout.tiles.reduce((n, t) => n + t.badges.length, 0),
        chevrons: layout.connectors.length,
        arrows: layout.arrows.length,
        heads: layout.arrows.length,
        labels: layout.arrows.filter((a) => a.label).length,
      },
      badge:
        chrome.querySelector(`[data-slot="diagram-kind-badge"]`)?.textContent ??
        null,
      notice:
        chrome.querySelector(`[data-slot="diagram-kind-notice"]`) !== null,
      text: diagramStore.get().text,
    };
  });
}

function assertDrawn(g) {
  assert.deepEqual(g.issues, [], "checkLaneGridGeometry on the live layout");
  assert.deepEqual(g.truncated, [], "no label is cut off by the real font");
  assert.ok(g.textChecked > 0, "text boxes were checked");
  assert.deepEqual(g.mismatches, [], "the DOM sits at the layout's rects");
  assert.deepEqual(g.counts, g.expected, "every part is drawn");
  assert.equal(g.badge, "Marketecture diagram");
  assert.equal(g.notice, false, "no not-drawn notice");
}

// ── (a) real layout drawn ─────────────────────────────────────────────────────────────
const DRAWN = [
  "full",
  FAMILY,
  "layered",
  ...SHOWCASES.map((s) => `starter-${s}`),
];
for (const name of DRAWN)
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390])
      for (const mode of width === 1440 ? ["view", "edit"] : ["view"])
        await check(`(a) ${name} drawn ${mode} ${theme} ${width}`, async () => {
          const { context, page, problems } = await newPage(theme, width);
          try {
            await openDoc(page, `_mk/${name}.yaml`, theme, {
              edit: mode === "edit",
            });
            const g = await liveGeometry(page);
            await page.screenshot({
              path: `${out}a-${name}-${mode}-${theme}-${width}.png`,
            });
            assertDrawn(g);
            assert.equal(g.lens, "slide");
            assert.ok(g.sheetDrawn, "the sheet is drawn");
            assert.deepEqual(problems(), []);
            return `${g.counts.regions} regions, ${g.counts.tiles} tiles, ${g.counts.captions} captions, ${g.counts.pills} pills, ${g.counts.chevrons} chevrons, ${g.counts.arrows} arrows`;
          } finally {
            await context.close();
          }
        });
for (const name of [
  "min",
  ...STARTERS.filter((s) => !SHOWCASES.includes(s)).map((s) => `starter-${s}`),
])
  await check(`(a) ${name} drawn view dark 1440`, async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, `_mk/${name}.yaml`, "dark");
      const g = await liveGeometry(page);
      await page.screenshot({ path: `${out}a-${name}-view-dark-1440.png` });
      assertDrawn(g);
      assert.ok(
        g.sheet.scale <= 1.5 + 1e-9,
        `upscale capped: ${g.sheet.scale}`,
      );
      assert.deepEqual(problems(), []);
      return `${g.counts.tiles} tiles, slide scale ${g.sheet.scale.toFixed(2)}`;
    } finally {
      await context.close();
    }
  });

// ── (b) Slide versus Canvas ───────────────────────────────────────────────────────────
for (const name of ["full", ...SHOWCASES.map((s) => `starter-${s}`)])
  for (const theme of ["light", "dark"])
    await check(
      `(b) ${name} Slide and Canvas, L toggles, text unchanged ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, `_mk/${name}.yaml`, theme, { edit: true });
          const slide = await liveGeometry(page);
          assertDrawn(slide);
          assert.equal(slide.lens, "slide");
          assert.ok(
            Math.abs(slide.sheet.width / slide.sheet.height - 16 / 9) < 0.01,
            "16:9 sheet",
          );
          assert.deepEqual(slide.sheetDrawn, {
            width: slide.sheet.width,
            height: slide.sheet.height,
          });
          const group = page.getByRole("radiogroup", { name: "Lens" });
          assert.equal(
            await group
              .getByRole("radio", { name: /Slide/ })
              .getAttribute("aria-checked"),
            "true",
          );
          await page.screenshot({ path: `${out}b-${name}-slide-${theme}.png` });
          // L from the canvas (not the editor): focus the pane first.
          await page
            .locator(`[data-lens-pane="technical"] .react-flow__pane`)
            .click({ position: { x: 5, y: 5 } });
          await page.keyboard.press("l");
          await page.waitForTimeout(1200);
          const canvas = await liveGeometry(page);
          assertDrawn(canvas);
          assert.equal(canvas.lens, "canvas");
          assert.equal(canvas.sheet, null);
          assert.equal(canvas.sheetDrawn, null, "no sheet on Canvas");
          assert.equal(
            await group
              .getByRole("radio", { name: /Canvas/ })
              .getAttribute("aria-checked"),
            "true",
          );
          await page.screenshot({
            path: `${out}b-${name}-canvas-${theme}.png`,
          });
          await page.keyboard.press("l");
          await page.waitForTimeout(1200);
          const back = await liveGeometry(page);
          assert.equal(back.lens, "slide");
          assertDrawn(back);
          assert.equal(
            back.text,
            slide.text,
            "lens switching never edits the text",
          );
          assert.equal(canvas.text, slide.text);
          assert.deepEqual(problems(), []);
          return `slide ${slide.sheet.width}x${slide.sheet.height} (scale ${slide.sheet.scale.toFixed(2)}), canvas natural`;
        } finally {
          await context.close();
        }
      },
    );

// ── (c) export ────────────────────────────────────────────────────────────────────────
const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
});
const svgSize = (text) => {
  const m = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(text);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
};
async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file);
}
for (const name of ["full", "starter-ai-foundation"])
  for (const theme of ["light", "dark"])
    await check(`(c) ${name} PNG and SVG export at 16:9 ${theme}`, async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, `_mk/${name}.yaml`, theme);
        const png = pngSize(
          await exportFile(
            page,
            "PNG 1×",
            `${out}c-${name}-export-${theme}.png`,
          ),
        );
        const svgText = (
          await exportFile(page, "SVG", `${scratch}${name}-${theme}.svg`)
        ).toString("utf8");
        const svg = svgSize(svgText);
        assert.ok(
          Math.abs(png.width / png.height - 16 / 9) < 0.01,
          `PNG ${png.width}x${png.height}`,
        );
        assert.ok(
          svg && Math.abs(svg.width / svg.height - 16 / 9) < 0.01,
          `SVG ${JSON.stringify(svg)}`,
        );
        assert.match(svgText, /mk-tile|Capabilities|AI foundation/);
        assert.deepEqual(problems(), []);
        return `PNG ${png.width}x${png.height}, SVG ${svg.width}x${svg.height}`;
      } finally {
        await context.close();
      }
    });
for (const theme of ["light", "dark"])
  await check(
    `(c) architecture PNG and SVG export byte-identical to main ${theme}`,
    async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const files = [];
      for (const server of [base, mainBase]) {
        const { context, page, problems } = await newPage(theme, 1440, {
          server,
        });
        try {
          await openDoc(page, "examples/lakehouse-aws.yaml", theme);
          await page.waitForTimeout(1000);
          const tag = server === base ? "branch" : "main";
          const png = await exportFile(
            page,
            "PNG 1×",
            `${scratch}arch-${tag}-${theme}.png`,
          );
          const svg = await exportFile(
            page,
            "SVG",
            `${scratch}arch-${tag}-${theme}.svg`,
          );
          files.push({ png, svg });
          assert.deepEqual(problems(), [], server);
        } finally {
          await context.close();
        }
      }
      assert.equal(sha(files[0].svg), sha(files[1].svg), "SVG byte-identical");
      assert.equal(sha(files[0].png), sha(files[1].png), "PNG byte-identical");
      return `SVG and PNG byte-identical (${pngSize(files[0].png).width}x${pngSize(files[0].png).height})`;
    },
  );

// ── (d) viewer parity ─────────────────────────────────────────────────────────────────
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
          // DG-93 D4b: a published file has no drill-in, so the picture is compared without the
          // canvas-only drill mark (its kind badge text and the "opens … read-only" hint).
          (() => {
            const copy = n.cloneNode(true);
            copy
              .querySelectorAll('[data-slot="mk-tile-drill"]')
              .forEach((mark) => mark.remove());
            return copy.textContent;
          })(),
          n.getAttribute("aria-label")?.replace(/; opens the [\s\S]*$/, "") ??
            null,
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
          e.getAttribute("aria-label"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      legend:
        document.querySelector(`[data-slot="diagram-legend"]`)?.textContent ??
        null,
    };
  });
for (const name of [
  "full",
  "starter-answers-mcp-ecosystem",
  "ws-tile",
  "member-icons",
])
  for (const theme of ["light", "dark"])
    await check(
      `(d) ${name} viewer parity: Interactive HTML from the app ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, `_mk/${name}.yaml`, theme);
          const author = await pictureModel(page);
          await page.screenshot({
            path: `${out}d-${name}-canvas-${theme}.png`,
          });
          await mkdir(scratch, { recursive: true });
          const published = `${scratch}${name}-${theme}.atlas.html`;
          await exportFile(page, "Interactive HTML", published);
          const viewer = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            reducedMotion: "reduce",
          });
          await viewer.addInitScript(PACK_INIT_SCRIPT);
          await viewer.addInitScript(
            (value) =>
              localStorage.setItem(globalThis.__atlasPack.preferenceKey, value),
            themeValue(theme),
          );
          const view = await viewer.newPage();
          const url = pathToFileURL(published).href;
          const external = [];
          view.on("request", (r) => {
            if (r.url() !== url && !r.url().startsWith("data:"))
              external.push(r.url());
          });
          const viewerProblems = [];
          view.on("console", (m) => {
            if (m.type() === "error" || /React Flow/i.test(m.text()))
              viewerProblems.push(m.text());
          });
          view.on("pageerror", (e) => viewerProblems.push(e.message));
          await view.goto(url);
          await view.locator(".react-flow__node:visible").first().waitFor();
          await view.waitForTimeout(2000);
          const model = await pictureModel(view);
          assert.deepEqual(model, author, "viewer DOM picture == canvas");
          assert.equal(model.legend, null, "a marketecture shows no legend");
          if (name === "ws-tile") {
            const html = await readFile(published, "utf8");
            assert.doesNotMatch(
              html,
              /ws\/components/,
              "the ws/ ref is not published",
            );
            assert.ok(
              model.nodes.some(([id]) => id === packSample.ids.tenant),
              "the derived id survives publishing",
            );
            assert.ok(
              model.edges.some(
                ([id]) => id === `${packSample.ids.tenant}->analyze`,
              ),
            );
          }
          if (name === "member-icons") {
            // A vendored mark is drawn from the embedded icon: a loaded <img>, or (a theme-aware
            // mono mark) an element masked with the icon's data URL.
            const marks = await view.evaluate(() =>
              [
                ...document.querySelectorAll(`[data-slot="mk-card-member"]`),
              ].map((row) => {
                const logo = row.querySelector(`[data-slot="service-logo"]`);
                if (!logo) return false;
                const img = logo.querySelector("img");
                if (img) return img.complete && img.naturalWidth > 0;
                return [...logo.querySelectorAll("*")].some((el) => {
                  const style = getComputedStyle(el);
                  const mask = style.maskImage || style.webkitMaskImage || "";
                  return mask.startsWith("url(");
                });
              }),
            );
            assert.deepEqual(
              marks,
              [true, true, false],
              "member icons drawn in the viewer",
            );
            const html = await readFile(published, "utf8");
            assert.match(
              html,
              /"snowflake\/snowflake":\{/,
              "member icon embedded",
            );
            assert.match(
              html,
              /"aws\/simple-storage-service":\{/,
              "member icon embedded",
            );
          }
          assert.equal(
            await view
              .locator(`[data-slot="diagram-kind-badge"]`)
              .first()
              .textContent(),
            "Marketecture diagram",
          );
          await view.screenshot({
            path: `${out}d-${name}-viewer-${theme}.png`,
          });
          assert.deepEqual(
            external,
            [],
            "no network request from the offline file",
          );
          assert.deepEqual(viewerProblems, []);
          assert.deepEqual(problems(), []);
          await viewer.close();
          return `${model.nodes.length} nodes, ${model.edges.length} arrows, no legend; viewer == canvas`;
        } finally {
          await context.close();
        }
      },
    );

// ── (e) Create dialog ─────────────────────────────────────────────────────────────────
await check(
  "(e) Create: Marketecture + Blank writes diagram 2 + kind marketecture and opens drawn",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    let created = null;
    try {
      await page.goto(`${base}/#home`);
      await assertTheme(page, "light");
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "Create…" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      const card = dialog.getByRole("radio", { name: /^Marketecture/ });
      assert.notEqual(await card.getAttribute("aria-disabled"), "true");
      await card.click();
      assert.equal(await card.getAttribute("aria-checked"), "true");
      // D2b2's starters replace the built-in Blank once the workspace list has loaded; Start
      // from's lookup lists them (owner rule 2026-10-05).
      const starterField = dialog.locator("[data-slot=starter-field]");
      await expect(starterField).toBeEnabled();
      await starterField.click();
      const lookup = page.getByRole("dialog", { name: "Choose a starter" });
      for (const label of [
        "AI foundation",
        "Platform overview",
        "Answers and MCP ecosystem",
      ])
        await lookup
          .getByRole("treeitem", { name: label, exact: true })
          .waitFor();
      const blank = lookup.getByRole("treeitem", {
        name: "Blank",
        exact: true,
      });
      assert.equal(await blank.count(), 1, "one Blank");
      await blank.click();
      await lookup.getByRole("button", { name: "Use this starter" }).click();
      await lookup.waitFor({ state: "hidden" });
      const strip = await dialog.locator("dl").textContent();
      assert.match(strip, /Lane-grid box model/);
      assert.match(strip, /Reorder tiles and resize regions/);
      assert.match(strip, /Slide · Canvas/);
      await dialog.getByLabel("Name").fill("Marketecture D2b1 created");
      await dialog.getByRole("combobox", { name: "Folder" }).click();
      await page
        .getByRole("tree", { name: "Folders" })
        .getByRole("treeitem", { name: "_mk", exact: true })
        .click();
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      assert.match(preview, /^diagram: "2"$/m);
      assert.match(preview, /^kind: marketecture$/m);
      assert.match(preview, /^title: "Marketecture D2b1 created"$/m);
      await page.screenshot({ path: `${out}e-dialog-light-1440.png` });
      created = (
        await dialog.locator("[data-slot=preview-path]").textContent()
      ).trim();
      await dialog.getByRole("button", { name: "Create and open" }).click();
      await page.waitForFunction(
        (p) => decodeURIComponent(location.hash).includes(p),
        created,
      );
      await page.locator(".react-flow__node:visible").first().waitFor();
      await page.waitForTimeout(1500);
      const text = await readFile(new URL(created, workspace), "utf8");
      assert.equal(text, preview, "the file is exactly the preview");
      const g = await liveGeometry(page);
      assertDrawn(g);
      assert.ok(g.counts.tiles >= 1, "drawn");
      await page.screenshot({ path: `${out}e-created-light-1440.png` });
      assert.deepEqual(problems(), []);
      return `${created} written and drawn (${g.counts.tiles} tiles)`;
    } finally {
      await context.close();
      if (created) {
        await rm(new URL(created, workspace), { force: true });
        await rm(new URL(created.replace(/\.yaml$/, ".thumb.png"), workspace), {
          force: true,
        });
      }
    }
  },
);

// ── (f) keyboard ──────────────────────────────────────────────────────────────────────
await check(
  "(f) keyboard reaches tiles and regions with names; the lens control is reachable",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "_mk/full.yaml", "dark");
      const named = [];
      let lens = false;
      for (
        let i = 0;
        i < 80 &&
        !(
          named.some((n) => n.type === "tile") &&
          named.some((n) => n.type === "region") &&
          lens
        );
        i++
      ) {
        await page.keyboard.press("Tab");
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          const node = el?.closest(".react-flow__node");
          const radio = el?.closest('[role="radiogroup"]');
          return {
            node: node
              ? {
                  id: node.dataset.id,
                  label: node.getAttribute("aria-label"),
                  type: node.classList.contains("react-flow__node-mk/tile")
                    ? "tile"
                    : node.classList.contains("react-flow__node-mk/region")
                      ? "region"
                      : "other",
                }
              : null,
            lens:
              radio?.getAttribute("aria-label") === "Lens" &&
              radio.closest('[data-kind-lens="marketecture"]') !== null,
          };
        });
        if (info.node) named.push(info.node);
        if (info.lens) lens = true;
      }
      const tile = named.find((n) => n.type === "tile");
      const region = named.find((n) => n.type === "region");
      assert.ok(lens, "the Slide | Canvas control is reachable by Tab");
      assert.ok(
        tile?.label,
        `a tile is reached with a name: ${JSON.stringify(tile)}`,
      );
      assert.ok(
        region?.label,
        `a region is reached with a name: ${JSON.stringify(region)}`,
      );
      assert.ok(
        !named.some(
          (n) => n.id === "@marketecture" || n.id === "@marketecture-sheet",
        ),
        "scaffolding is not a tab stop",
      );
      await page.locator(`.react-flow__node[data-id="${tile.id}"]`).focus();
      await page.screenshot({ path: `${out}f-tile-focus-dark.png` });
      assert.deepEqual(problems(), []);
      return `tile "${tile.label}", region "${region.label}", lens control reachable`;
    } finally {
      await context.close();
    }
  },
);

// ── (g) architecture unchanged ────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(g) architecture example unchanged against main ${theme}`,
    async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const shots = [];
      const models = [];
      for (const server of [base, mainBase]) {
        const { context, page, problems } = await newPage(theme, 1440, {
          server,
        });
        try {
          await openDoc(page, "examples/lakehouse-aws.yaml", theme);
          await page.waitForTimeout(1000);
          assert.equal(
            await page.locator(`[data-slot="diagram-kind-badge"]`).count(),
            0,
          );
          models.push(await pictureModel(page));
          shots.push(await page.screenshot());
          assert.deepEqual(problems(), [], server);
        } finally {
          await context.close();
        }
      }
      await writeFile(`${out}g-architecture-branch-${theme}.png`, shots[0]);
      await writeFile(`${out}g-architecture-main-${theme}.png`, shots[1]);
      assert.deepEqual(
        models[0],
        models[1],
        "same nodes, positions, texts and edge paths",
      );
      return sha(shots[0]) === sha(shots[1])
        ? "DOM model identical; screenshots byte-identical"
        : "DOM model identical; screenshots differ in pixels";
    },
  );

await browser.close();
await rm(new URL("_mk/", workspace), { recursive: true, force: true });
await writeFile(`${out}results.txt`, `${results.join("\n")}\n`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exitCode = 1;
}
