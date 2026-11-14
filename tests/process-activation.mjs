/* DG-94 P4a browser proof: the process kind drawn end to end, run from the root of an isolated
 * checkout (it writes workspace/_proc/ and one created file, and removes them).
 *   URL=http://localhost:5621 MAIN_URL=http://localhost:5623 \
 *   OUT=docs/findings/2026-10-05-dg94-process-activation/ node tests/process-activation.mjs
 * It copies into workspace/_proc/: min.yaml, full.yaml and nolanes.yaml (the dialect fixtures
 * valid-process-*.yaml), starter-<name>.yaml (the four P4b starters), walk.yaml (the sales
 * hand-off without its authored story, so the `step:` numbers are the walk-through) and
 * subprocess-ws.yaml (a subprocess with a `ws/` ref and no id, for the publish rule). MAIN_URL is
 * a server of detached main for the architecture comparison (f); without it (f) is skipped.
 *
 * (a) real layout drawn: view and edit, light and dark, 1440 and 390 for the full fixture and the
 *     sales hand-off, the other files once; every lane, phase, step, edge and label drawn; the
 *     live layout recomputed in the page from the drawn compile has zero checkProcessGeometry
 *     errors and the DOM sits at its rects; no text cut off; no console error or React Flow
 *     warning; badge "Process diagram", no not-drawn notice; no lens control; L does nothing.
 * (b) story playback: the `step:` walk-through and the authored story, both themes.
 * (c) viewer parity: the offline HTML's DOM picture equals the canvas; `ws/` refs dropped.
 * (d) Create: Process + Sales hand-off writes diagram 2 / kind process and opens drawn.
 * (e) keyboard: focus reaches steps and next edges with their names; bands are never tab stops.
 * (f) architecture unchanged against main (DOM model and screenshots).
 * (g) export: PNG and SVG of the sales hand-off contain the drawing, both themes.
 * (h) legend lists the lanes in lane order; none without lanes.
 * (i) Manual: the control shows; a drag under Auto asks first (Put it back writes nothing);
 *     Manual writes only `layout: manual`; a drag then writes one step's position (P4c).
 * (j) motion on (every other part runs with reduced motion): two step-title edits re-lay out
 *     through the animated morph with no page error, no NaN in any frame and every label drawn.
 * (k) live view (`#v/`): the plain flowchart's steps and beside labels keep the frame gap; a
 *     shrinking re-layout (the file rewritten) is fitted again from its own edges.
 */
/* global localStorage, document, process, console, CSS, location, window, performance, matchMedia, requestAnimationFrame */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5621";
const mainBase = process.env.MAIN_URL;
const out =
  process.env.OUT ?? "docs/findings/2026-10-05-dg94-process-activation/";
const workspace = new URL("../workspace/", import.meta.url);
const fixtures = new URL("../src/spec/dialect/__fixtures__/", import.meta.url);
const startersDir = new URL("../workspace/starters/process/", import.meta.url);
const scratch = "node_modules/.proc-activation/";
const STARTERS = ["blank", "swimlanes", "approval", "sales-handoff"];

await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });
await mkdir(new URL("_proc/", workspace), { recursive: true });
for (const name of ["min", "full", "nolanes"])
  await copyFile(
    new URL(`valid-process-${name}.yaml`, fixtures),
    new URL(`_proc/${name}.yaml`, workspace),
  );
for (const name of STARTERS)
  await copyFile(
    new URL(`${name}.yaml`, startersDir),
    new URL(`_proc/starter-${name}.yaml`, workspace),
  );
const salesText = await readFile(
  new URL("sales-handoff.yaml", startersDir),
  "utf8",
);
await writeFile(
  new URL("_proc/walk.yaml", workspace),
  salesText.replace(/^story:\n(?:[ ].*\n)*/m, ""),
);
await writeFile(
  new URL("_proc/subprocess-ws.yaml", workspace),
  [
    'diagram: "2"',
    "kind: process",
    "title: Order with a sub-process",
    "lanes:",
    "  - { id: shop, title: Shop, icon: lucide/store }",
    "steps:",
    "  - { id: order, type: start, title: Order placed, lane: shop }",
    "  - { type: subprocess, ref: ws/starters/process/approval, lane: shop, expand: true }",
    "  - { id: shipped, type: end, title: Shipped, lane: shop }",
    "next:",
    "  - order -> approval",
    "  - approval -> shipped",
    "story:",
    "  steps:",
    "    - title: Approve",
    "      targets: [approval, order->approval]",
    "",
  ].join("\n"),
);
// (k): no lanes, and an event whose long label sits beside it, past every node box.
await writeFile(
  new URL("_proc/beside.yaml", workspace),
  [
    'diagram: "2"',
    "kind: process",
    "title: Wait for the order",
    "steps:",
    "  - { id: start, type: start, title: Start }",
    "  - { id: wait, type: event, title: Wait for the signed purchase order from the customer }",
    "  - { id: done, type: end, title: Done }",
    "next:",
    "  - start -> wait",
    "  - wait -> done",
    "",
  ].join("\n"),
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

async function newPage(
  theme,
  width,
  { height = 900, server = base, motion = false } = {},
) {
  // Reduced motion everywhere except part (j), which proves the animated re-layout.
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: motion ? "no-preference" : "reduce",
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

async function openDoc(page, path, theme, { edit = false, hash = "" } = {}) {
  await page.goto(`${page.server}/#d/${path}${hash}`);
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
 * The live picture against the process layout recomputed in the page from the drawn compile with
 * the browser's own text metrics (the same modules the app runs): geometry errors, DOM nodes away
 * from their rects, text wider than its box, and what is drawn versus what the layout holds.
 */
async function liveGeometry(page) {
  return page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const fam = await import("/src/layout/families/swimlane-layered.ts");
    const { measureProbe } = await import("/src/layout/measure-probe.ts");
    await document.fonts.ready;
    const drawn = diagramStore.get().drawn;
    const layout = await fam.layoutProcess(
      drawn.spec,
      { direction: drawn.process?.direction ?? "TB" },
      fam.probeProcMeasure(measureProbe),
    );
    const issues = fam
      .checkProcessGeometry(layout, drawn.spec)
      .filter((i) => i.severity === "error")
      .map((i) => `${i.code}: ${i.message}`);
    const pane = document.querySelector(".react-flow");
    const node = (id) =>
      pane.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    const at = (el) => {
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
    };
    const mismatches = [];
    const near = (id, r) => {
      const el = node(id);
      const got = at(el);
      if (
        !got ||
        Math.abs(got.x - r.x) > 0.5 ||
        Math.abs(got.y - r.y) > 0.5 ||
        Math.abs(el.offsetWidth - r.width) > 1 ||
        Math.abs(el.offsetHeight - r.height) > 1
      )
        mismatches.push(
          `${id}: dom ${JSON.stringify(got)} ${el?.offsetWidth}x${el?.offsetHeight} vs layout ${JSON.stringify(r)}`,
        );
    };
    for (const l of [...layout.lanes, ...layout.phases, ...layout.steps])
      near(l.id, l.rect);
    const paths = new Map(
      [...pane.querySelectorAll(".react-flow__edge")].map((e) => [
        e.dataset.id,
        e.querySelector("path.react-flow__edge-path")?.getAttribute("d") ?? "",
      ]),
    );
    // Every next edge's path starts at its route's first point.
    for (const n of layout.next) {
      const d = paths.get(n.id) ?? "";
      const m = /^M\s*([-\d.]+)[ ,]([-\d.]+)/.exec(d);
      const p = n.points[0];
      if (
        !m ||
        Math.abs(Number(m[1]) - p.x) > 1 ||
        Math.abs(Number(m[2]) - p.y) > 1
      )
        mismatches.push(
          `${n.id}: path ${d.slice(0, 30)} vs route ${p.x},${p.y}`,
        );
    }
    // Text the real font draws wider than the box the layout measured.
    const boxes = [
      ...pane.querySelectorAll(
        `[data-slot="proc-step-label"], [data-slot="proc-lane-title"], [data-slot="proc-phase-title"], [data-slot="proc-next-label"] > span`,
      ),
    ];
    const truncated = boxes
      .filter((box) => {
        const width = box.getBoundingClientRect().width;
        return [...box.querySelectorAll("span.block")].some(
          (line) => line.getBoundingClientRect().width > width + 1,
        );
      })
      .map((box) => box.textContent);
    const count = (selector) => pane.querySelectorAll(selector).length;
    const chrome = document;
    return {
      issues,
      mismatches,
      truncated,
      textChecked: boxes.length,
      size: layout.size,
      direction: layout.direction,
      counts: {
        lanes: count(`[data-slot="proc-lane"]`),
        phases: count(`[data-slot="proc-phase"]`),
        steps: count(`[data-slot="proc-step"]`),
        next: count(`[data-slot="proc-next"]`),
        associations: count(`[data-slot="proc-association"]`),
        branchLabels: document.querySelectorAll(`[data-slot="proc-next-label"]`)
          .length,
        stepLabels: count(`[data-slot="proc-step-label"]`),
      },
      expected: {
        lanes: layout.lanes.length,
        phases: layout.phases.length,
        steps: layout.steps.length,
        next: layout.next.length,
        associations: layout.associations.length,
        branchLabels: layout.next.filter((n) => n.label?.lines.length).length,
        stepLabels: layout.steps.filter((s) => s.label?.lines.length).length,
      },
      badge:
        chrome.querySelector(`[data-slot="diagram-kind-badge"]`)?.textContent ??
        null,
      notice:
        chrome.querySelector(`[data-slot="diagram-kind-notice"]`) !== null,
      lensControl:
        document.querySelector(`[role="radiogroup"][aria-label="Lens"]`) !==
        null,
      text: diagramStore.get().text,
    };
  });
}

function assertDrawn(g) {
  assert.deepEqual(g.issues, [], "checkProcessGeometry on the live layout");
  assert.deepEqual(g.mismatches, [], "the DOM sits at the layout's rects");
  assert.deepEqual(g.truncated, [], "no text is wider than its box");
  assert.ok(g.textChecked > 0, "text boxes were checked");
  assert.deepEqual(g.counts, g.expected, "every part is drawn");
  assert.equal(g.badge, "Process diagram");
  assert.equal(g.notice, false, "no not-drawn notice");
  assert.equal(g.lensControl, false, "a process has no lens control");
}

const describe = (g) =>
  `${g.direction} ${g.size.width}x${g.size.height}: ${g.counts.lanes} lanes, ${g.counts.phases} phases, ${g.counts.steps} steps, ${g.counts.next} next, ${g.counts.associations} associations, ${g.counts.branchLabels} branch labels`;

// ── (a) real layout drawn ─────────────────────────────────────────────────────────────
for (const name of ["full", "starter-sales-handoff"])
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390])
      // Edit mode at phone width shows the editor, not the canvas (as in the DG-93 proof).
      for (const mode of width === 1440 ? ["view", "edit"] : ["view"])
        await check(`(a) ${name} drawn ${mode} ${theme} ${width}`, async () => {
          const { context, page, problems } = await newPage(theme, width);
          try {
            await openDoc(page, `_proc/${name}.yaml`, theme, {
              edit: mode === "edit",
            });
            const g = await liveGeometry(page);
            await page.screenshot({
              path: `${out}a-${name}-${mode}-${theme}-${width}.png`,
            });
            assertDrawn(g);
            assert.deepEqual(problems(), []);
            return describe(g);
          } finally {
            await context.close();
          }
        });
for (const name of [
  "min",
  "nolanes",
  "starter-blank",
  "starter-swimlanes",
  "starter-approval",
  "subprocess-ws",
])
  await check(`(a) ${name} drawn view dark 1440`, async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, `_proc/${name}.yaml`, "dark");
      const g = await liveGeometry(page);
      await page.screenshot({ path: `${out}a-${name}-view-dark-1440.png` });
      assertDrawn(g);
      assert.deepEqual(problems(), []);
      return describe(g);
    } finally {
      await context.close();
    }
  });
await check(
  "(a) L and a lens=visual hash leave the process drawing and its text alone",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "_proc/starter-sales-handoff.yaml", "light", {
        hash: "&lens=visual",
      });
      const before = await liveGeometry(page);
      assertDrawn(before);
      await page
        .locator(".react-flow__pane")
        .first()
        .click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("l");
      await page.waitForTimeout(1200);
      const after = await liveGeometry(page);
      assertDrawn(after);
      assert.equal(after.text, before.text);
      assert.equal(
        await page.locator(`[data-lens-pane="visual"]:visible`).count(),
        0,
        "no visual lens pane is shown",
      );
      assert.deepEqual(problems(), []);
      return "drawn before and after L; no visual pane; text unchanged";
    } finally {
      await context.close();
    }
  },
);

// ── (b) story playback ────────────────────────────────────────────────────────────────
const zoomOf = (page) =>
  page.evaluate(() => {
    const viewport = document.querySelector(".react-flow__viewport");
    const m = /scale\(([-\d.]+)\)/.exec(viewport?.style.transform ?? "");
    return m ? Number(m[1]) : null;
  });
const highlight = (page) =>
  page.evaluate(() => {
    const edges = [...document.querySelectorAll(".react-flow__edge")];
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    const kind = (n) =>
      n.classList.contains("react-flow__node-proc/step")
        ? "step"
        : n.classList.contains("react-flow__node-proc/lane") ||
            n.classList.contains("react-flow__node-proc/phase")
          ? "band"
          : "other";
    return {
      litEdges: edges
        .filter((e) => e.querySelector("[data-lit]"))
        .map((e) => e.dataset.id),
      dimmedEdges: edges.filter((e) => e.querySelector("[data-dimmed]")).length,
      litSteps: nodes
        .filter((n) => kind(n) === "step" && !n.hasAttribute("data-dimmed"))
        .map((n) => n.dataset.id),
      dimmedBands: nodes
        .filter((n) => kind(n) === "band" && n.hasAttribute("data-dimmed"))
        .map((n) => n.dataset.id),
      caption:
        document.querySelector(`[data-slot="story-caption"]`)?.textContent ??
        "",
    };
  });
async function cameraOn(page, id) {
  await page
    .locator(`[data-story-camera-step="${id}"][data-story-camera-ready="true"]`)
    .waitFor({ timeout: 20000 });
}
/** Whether every named node and edge path is inside the pane on screen. */
const framed = (page, ids) =>
  page.evaluate((list) => {
    const pane = document.querySelector(".react-flow").getBoundingClientRect();
    return list.filter((id) => {
      const el =
        document.querySelector(
          `.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`,
        ) ??
        document.querySelector(
          `.react-flow__node[data-id="${CSS.escape(id)}"]`,
        );
      if (!el) return true;
      const r = el.getBoundingClientRect();
      return !(
        r.left >= pane.left - 1 &&
        r.right <= pane.right + 1 &&
        r.top >= pane.top - 1 &&
        r.bottom <= pane.bottom + 1
      );
    });
  }, ids);

const phaseSteps = (phase) =>
  [...salesText.matchAll(/\{ id: ([\w-]+),[^}]*phase: (\w+) \}/g)]
    .filter((m) => m[2] === phase)
    .map((m) => m[1]);
const WALK_EDGES = [
  "opportunity->discovery",
  "discovery->qualified",
  "qualified->tech-discovery",
  "tech-discovery->design",
  "design->merge",
  "merge->proposal",
  "proposal->accepted",
  "accepted->contract",
  "contract->handoff",
  "kickoff->live",
];
const STORIES = {
  walk: {
    path: "_proc/walk.yaml",
    steps: WALK_EDGES.map((edge, i) => ({
      id: `step:${i + 1}`,
      edges: [edge],
      steps: edge.split("->"),
      bandsDimmed: false,
    })),
  },
  authored: {
    path: "_proc/starter-sales-handoff.yaml",
    steps: [
      {
        id: "story:0",
        caption: /Qualify the deal/,
        edges: [],
        // The annotation on tech-discovery has no id or phase of its own: it takes its derived
        // id from its title and its target's phase, so the Qualify band lights it too.
        steps: [...phaseSteps("qualify"), "se-joins-every-deal-over-50k"],
        bandsDimmed: true,
        lit: "qualify",
      },
      {
        id: "story:1",
        caption: /Shape the proposal/,
        // A band step lights the band's steps; its edges are not asserted (`lit` is set).
        edges: [],
        steps: phaseSteps("propose"),
        bandsDimmed: true,
        lit: "propose",
      },
      {
        id: "story:2",
        caption: /Hand over to delivery/,
        edges: [],
        steps: phaseSteps("deliver"),
        bandsDimmed: true,
        lit: "deliver",
      },
    ],
  },
};
async function expectStep(page, story, index) {
  const want = story.steps[index];
  await cameraOn(page, want.id);
  const got = await highlight(page);
  if (want.caption) assert.match(got.caption, want.caption);
  assert.deepEqual(
    got.litSteps.sort(),
    [...new Set(want.steps)].sort(),
    `${want.id} lit steps`,
  );
  if (!want.lit)
    assert.deepEqual(got.litEdges.sort(), [...want.edges].sort(), want.id);
  if (want.bandsDimmed) {
    assert.ok(got.dimmedBands.length > 0, `${want.id}: other bands dim`);
    assert.ok(!got.dimmedBands.includes(want.lit), `${want.id}: lit band`);
  } else assert.deepEqual(got.dimmedBands, [], `${want.id}: no band dims`);
  const out = await framed(page, [...want.edges, ...want.steps]);
  assert.deepEqual(out, [], `${want.id}: every target is framed`);
}
for (const [name, story] of Object.entries(STORIES))
  for (const theme of ["light", "dark"])
    await check(`(b) ${name} story playback ${theme}`, async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, story.path, theme);
        const before = (await liveGeometry(page)).text;
        const overview = await zoomOf(page);
        const n = story.steps.length;
        await page
          .getByRole("button", { name: `Walk through ${n} steps` })
          .click();
        await expectStep(page, story, 0);
        const zoomOne = await zoomOf(page);
        assert.ok(
          zoomOne > overview,
          `camera moved in ${overview}->${zoomOne}`,
        );
        await page.screenshot({ path: `${out}b-${name}-step1-${theme}.png` });
        for (let index = 1; index < n; index++) {
          await page.getByRole("button", { name: "Next step" }).click();
          await expectStep(page, story, index);
          if (index < 3 || index === n - 1)
            await page.screenshot({
              path: `${out}b-${name}-step${index + 1}-${theme}.png`,
            });
        }
        await page.getByRole("button", { name: "Previous step" }).click();
        await expectStep(page, story, n - 2);
        await page.getByRole("button", { name: "End story" }).click();
        await page.waitForTimeout(500);
        const end = await highlight(page);
        assert.deepEqual(end.litEdges, []);
        assert.equal(end.dimmedEdges, 0, "nothing dimmed after End");
        assert.equal((await liveGeometry(page)).text, before, "text unchanged");
        assert.deepEqual(problems(), []);
        return `${n} steps in order; zoom ${overview.toFixed(3)} -> ${zoomOne.toFixed(3)} on step 1`;
      } finally {
        await context.close();
      }
    });

// ── (c) viewer parity ─────────────────────────────────────────────────────────────────
async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file);
}
// DG-94 P4d: a drill-in subprocess's badge and accessible-name suffix are canvas-only (a
// published file carries no drill-in), so the picture is compared without them.
const pictureModel = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    const text = (n) => {
      const copy = n.cloneNode(true);
      copy
        .querySelectorAll(`[data-slot="proc-step-drill"]`)
        .forEach((m) => m.remove());
      return copy.textContent;
    };
    return {
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          text(n),
          n
            .getAttribute("aria-label")
            ?.replace(/; opens the [^;]*? read-only\.$/, ""),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
          e.getAttribute("aria-label"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      labels: [
        ...document.querySelectorAll(`[data-slot="proc-next-label"]`),
      ].map((l) => [l.dataset.edgeId, l.textContent, l.style.transform]),
      legend:
        document.querySelector(`[data-slot="diagram-legend"]`)?.textContent ??
        null,
    };
  });
for (const name of ["full", "starter-sales-handoff", "subprocess-ws"])
  for (const theme of ["light", "dark"])
    await check(
      `(c) ${name} viewer parity: Interactive HTML from the app ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, `_proc/${name}.yaml`, theme);
          const author = await pictureModel(page);
          await page.screenshot({
            path: `${out}c-${name}-canvas-${theme}.png`,
          });
          const published = `${scratch}${name}-${theme}.atlas.html`;
          await exportFile(page, "Interactive HTML", published);
          const viewer = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            reducedMotion: "reduce",
          });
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
          await view.waitForTimeout(2500);
          const model = await pictureModel(view);
          assert.deepEqual(model, author, "viewer DOM picture == canvas");
          const html = await readFile(published, "utf8");
          if (name === "subprocess-ws") {
            assert.doesNotMatch(html, /ws\/starters/, "the ws/ ref is dropped");
            assert.ok(
              model.nodes.some(([id]) => id === "approval"),
              "the derived id survives publishing",
            );
            assert.ok(model.edges.some(([id]) => id === "order->approval"));
          }
          assert.equal(
            await view
              .locator(`[data-slot="diagram-kind-badge"]`)
              .first()
              .textContent(),
            "Process diagram",
          );
          await view.screenshot({
            path: `${out}c-${name}-viewer-${theme}.png`,
          });
          assert.deepEqual(external, [], "no network request from the file");
          assert.deepEqual(viewerProblems, []);
          assert.deepEqual(problems(), []);
          await viewer.close();
          return `${model.nodes.length} nodes, ${model.edges.length} edges, ${model.labels.length} branch labels; viewer == canvas`;
        } finally {
          await context.close();
        }
      },
    );

// ── (d) Create dialog ─────────────────────────────────────────────────────────────────
await check(
  "(d) Create: Process + Sales hand-off writes diagram 2 + kind process and opens drawn",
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
      const card = dialog.getByRole("radio", { name: /^Process/ });
      assert.notEqual(await card.getAttribute("aria-disabled"), "true");
      await card.click();
      assert.equal(await card.getAttribute("aria-checked"), "true");
      const strip = await dialog.locator("dl").textContent();
      assert.match(strip, /Swimlane layered/);
      assert.match(strip, /Drag within a lane/);
      assert.doesNotMatch(strip, /coming/);
      assert.match(strip, /No lenses/);
      const starterField = dialog.locator("[data-slot=starter-field]");
      await expect(starterField).toBeEnabled();
      await starterField.click();
      const lookup = page.getByRole("dialog", { name: "Choose a starter" });
      for (const label of ["Blank", "With swimlanes", "Approval"])
        await lookup
          .getByRole("treeitem", { name: label, exact: true })
          .waitFor();
      await lookup
        .getByRole("treeitem", { name: "Sales hand-off", exact: true })
        .click();
      await lookup.getByRole("button", { name: "Use this starter" }).click();
      await lookup.waitFor({ state: "hidden" });
      await dialog.getByLabel("Name").fill("Process P4a created");
      await dialog.getByRole("combobox", { name: "Folder" }).click();
      await page
        .getByRole("tree", { name: "Folders" })
        .getByRole("treeitem", { name: "_proc", exact: true })
        .click();
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      assert.match(preview, /^diagram: "2"$/m);
      assert.match(preview, /^kind: process$/m);
      assert.match(preview, /^title: "Process P4a created"$/m);
      await page.screenshot({ path: `${out}d-dialog-light-1440.png` });
      created = (
        await dialog.locator("[data-slot=preview-path]").textContent()
      ).trim();
      await dialog.getByRole("button", { name: "Create and open" }).click();
      await page.waitForFunction(
        (p) => decodeURIComponent(location.hash).includes(p),
        created,
      );
      await page.locator(".react-flow__node:visible").first().waitFor();
      await page.waitForTimeout(2000);
      const text = await readFile(new URL(created, workspace), "utf8");
      assert.equal(text, preview, "the file is exactly the preview");
      const g = await liveGeometry(page);
      assertDrawn(g);
      await page.screenshot({ path: `${out}d-created-light-1440.png` });
      assert.deepEqual(problems(), []);
      return `${created} written and drawn (${describe(g)})`;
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

// ── (e) keyboard ──────────────────────────────────────────────────────────────────────
await check(
  "(e) keyboard reaches steps and next edges with their names; bands are never tab stops",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "_proc/starter-sales-handoff.yaml", "dark");
      const seen = [];
      for (let i = 0; i < 70; i++) {
        await page.keyboard.press("Tab");
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          const node = el?.closest(".react-flow__node");
          const edge = el?.closest(".react-flow__edge");
          if (node)
            return {
              kind: [...node.classList]
                .find((c) => c.startsWith("react-flow__node-"))
                ?.slice("react-flow__node-".length),
              id: node.dataset.id,
              label: node.getAttribute("aria-label"),
            };
          if (edge)
            return {
              kind: "edge",
              id: edge.dataset.id,
              label: edge.getAttribute("aria-label"),
            };
          return null;
        });
        if (info) seen.push(info);
      }
      const qualified = seen.find((s) => s.id === "qualified");
      assert.equal(
        qualified?.label,
        "Decision: Qualified?, Sales lane, Qualify phase",
      );
      const edge = seen.find((s) => s.kind === "edge");
      assert.ok(
        edge?.label,
        `an edge is reached with a name: ${JSON.stringify(edge)}`,
      );
      assert.ok(
        !seen.some((s) => s.kind === "proc/lane" || s.kind === "proc/phase"),
        "bands are never focused",
      );
      const bandStops = await page.evaluate(
        () =>
          document.querySelectorAll(
            `.react-flow__node-proc\\/lane[tabindex], .react-flow__node-proc\\/phase[tabindex]`,
          ).length,
      );
      assert.equal(bandStops, 0, "no band carries a tabindex");
      await page.locator(`.react-flow__node[data-id="qualified"]`).focus();
      await page.screenshot({ path: `${out}e-step-focus-dark.png` });
      assert.deepEqual(problems(), []);
      return `step "${qualified.label}", edge "${edge.label}", ${seen.filter((s) => s.kind === "proc/step").length} step stops, ${seen.filter((s) => s.kind === "edge").length} edge stops`;
    } finally {
      await context.close();
    }
  },
);

// ── (f) architecture unchanged ────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(f) architecture example unchanged against main ${theme}`,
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
      await writeFile(`${out}f-architecture-branch-${theme}.png`, shots[0]);
      await writeFile(`${out}f-architecture-main-${theme}.png`, shots[1]);
      assert.deepEqual(models[0], models[1], "same nodes, texts and paths");
      return sha(shots[0]) === sha(shots[1])
        ? "DOM model identical; screenshots byte-identical"
        : "DOM model identical; screenshots differ in pixels";
    },
  );

// ── (g) export ────────────────────────────────────────────────────────────────────────
const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
});
const svgSize = (text) => {
  const m = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(text);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
};
for (const theme of ["light", "dark"])
  await check(
    `(g) sales hand-off PNG and SVG contain the drawing ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, "_proc/starter-sales-handoff.yaml", theme);
        const g = await liveGeometry(page);
        const png = pngSize(
          await exportFile(
            page,
            "PNG 1×",
            `${out}g-sales-handoff-${theme}.png`,
          ),
        );
        const svgText = (
          await exportFile(page, "SVG", `${scratch}sales-${theme}.svg`)
        ).toString("utf8");
        const svg = svgSize(svgText);
        assert.ok(
          png.width >= g.size.width && png.height >= g.size.height,
          `PNG ${png.width}x${png.height} holds ${g.size.width}x${g.size.height}`,
        );
        assert.ok(
          svg && svg.width >= g.size.width && svg.height >= g.size.height,
          `SVG ${JSON.stringify(svg)}`,
        );
        // No sheet ratio: the picture is the drawing plus the title block and padding, not 16:9.
        assert.ok(
          png.height > png.width,
          "a TB process exports taller than wide",
        );
        for (const word of [
          "Sales hand-off",
          "Solution engineering",
          "Qualified?",
          "Customer live",
          "Lanes",
        ])
          assert.ok(svgText.includes(word), `SVG contains "${word}"`);
        assert.deepEqual(problems(), []);
        return `PNG ${png.width}x${png.height}, SVG ${svg.width}x${svg.height}, layout ${g.size.width}x${g.size.height}`;
      } finally {
        await context.close();
      }
    },
  );

// ── (h) legend ────────────────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(h) legend lists the lanes in lane order ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "_proc/starter-sales-handoff.yaml", theme);
      const trigger = page.locator(`[data-slot="diagram-legend-trigger"]`);
      if (
        (await page.locator(`[data-slot="diagram-legend-lanes"]`).count()) === 0
      )
        await trigger.click();
      const lanes = await page
        .locator(`[data-slot="diagram-legend-lanes"] li`)
        .allTextContents();
      assert.deepEqual(lanes, ["Sales", "Solution engineering", "Delivery"]);
      const icons = await page
        .locator(
          `[data-slot="diagram-legend-lanes"] li svg, [data-slot="diagram-legend-lanes"] li img`,
        )
        .count();
      assert.ok(icons >= 3, "each lane shows its icon");
      await page.screenshot({ path: `${out}h-legend-${theme}.png` });
      // Without lanes there are no lane entries, and no legend at all.
      await openDoc(page, "_proc/nolanes.yaml", theme);
      assert.equal(
        await page.locator(`[data-slot="diagram-legend"]`).count(),
        0,
      );
      assert.deepEqual(problems(), []);
      return lanes.join(", ");
    } finally {
      await context.close();
    }
  });

// ── (i) Manual mode ───────────────────────────────────────────────────────────────────
// DG-94 P4c: a drag under Auto asks the first-drag question (Put it back writes nothing); Manual
// writes only `layout: manual`; a drag under Manual writes that step's position and nothing
// else; back to Auto asks before removing it. tests/process-drag.mjs proves the drag in depth.
await check(
  "(i) Auto/Manual shows; a drag under Auto asks; Manual writes only layout: manual; a drag writes one position",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "_proc/starter-sales-handoff.yaml", "light", {
        edit: true,
      });
      const group = page
        .getByRole("group", { name: "Layout" })
        .or(page.getByRole("radiogroup", { name: "Layout" }));
      await group.first().waitFor();
      const step = page.locator(`.react-flow__node[data-id="discovery"]`);
      const before = await step.getAttribute("style");
      const text = (await liveGeometry(page)).text;
      const question = page
        .getByRole("alertdialog")
        .or(page.getByRole("dialog"));
      // A drag under Auto asks first; Put it back returns the step and writes nothing.
      const box = await step.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 80, box.y + 60, {
        steps: 8,
      });
      await page.mouse.up();
      await question.first().waitFor();
      assert.match(
        await question.first().textContent(),
        /slide a step across its lane/,
      );
      await page.getByRole("button", { name: "Put it back" }).click();
      await page.waitForTimeout(600);
      assert.equal(
        await step.getAttribute("style"),
        before,
        "the step is back",
      );
      assert.equal((await liveGeometry(page)).text, text, "nothing written");
      // Manual writes `layout: manual` and nothing else.
      await page.getByRole("radio", { name: "Manual layout mode" }).click();
      await page.waitForTimeout(1500);
      const manual = (await liveGeometry(page)).text;
      // One line, placed in the header block (after `description:`, as `manualEdit` places it).
      assert.equal(manual.match(/^layout: manual$/gm)?.length, 1);
      assert.equal(
        manual.replace(/^layout: manual\n/m, ""),
        text,
        "only layout: manual is written",
      );
      assert.match(manual, /^description: .*\nlayout: manual\n/m);
      const g = await liveGeometry(page);
      assertDrawn(g);
      // A drag under Manual writes that step's position, and only that.
      const box2 = await step.boundingBox();
      await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
      await page.mouse.down();
      await page.mouse.move(box2.x + box2.width / 2 + 60, box2.y + 90, {
        steps: 8,
      });
      await page.mouse.up();
      await page.waitForTimeout(1500);
      const dragged = (await liveGeometry(page)).text;
      const changed = dragged
        .split("\n")
        .filter((line, k) => line !== manual.split("\n")[k]);
      assert.equal(changed.length, 1, "one line changed");
      assert.match(changed[0], /id: discovery,.*position: \{ x: \d+ \}/);
      await page.screenshot({ path: `${out}i-manual-light-1440.png` });
      // Back to Auto asks before removing the position; confirming restores the original.
      await page.getByRole("radio", { name: "Auto layout mode" }).click();
      await question.first().waitFor();
      await page.getByRole("button", { name: "Remove positions" }).click();
      await page.waitForTimeout(1200);
      assert.equal(
        (await liveGeometry(page)).text,
        text,
        "back to the original",
      );
      assert.deepEqual(problems(), []);
      return "Auto drag asked and was put back; Manual wrote only layout: manual; a drag wrote one position; Auto asked and removed it";
    } finally {
      await context.close();
    }
  },
);

// ── (j) motion on: an edit re-lays out through the animated morph ────────────────────
/**
 * Replace `from` with `to` through the keystroke path the YAML editor calls on every change
 * (`diagramActions.setText`, debounced compile). Monaco is bundled inside the editor package in
 * the dev server, so its model is not importable by URL here. The server was started fresh, so
 * this import is the page's own module instance (see `liveGeometry`).
 */
const editText = (page, from, to) =>
  page.evaluate(
    async ({ from, to }) => {
      const { diagramActions, diagramStore } =
        await import("/src/state/diagram-store.ts");
      const text = diagramStore.get().text;
      if (!text.includes(from)) throw Error(`Missing text ${from}`);
      diagramActions.setText(text.replace(from, to));
    },
    { from, to },
  );
for (const theme of ["light", "dark"])
  await check(
    `(j) motion on: editing step titles morphs the re-layout with no page error ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440, {
        motion: true,
      });
      try {
        // Its own copy per theme: an edit is saved, so a shared file would carry it over.
        await writeFile(
          new URL(`_proc/motion-${theme}.yaml`, workspace),
          salesText,
        );
        await openDoc(page, `_proc/motion-${theme}.yaml`, theme, {
          edit: true,
        });
        assert.equal(
          await page.evaluate(
            () => matchMedia("(prefers-reduced-motion: reduce)").matches,
          ),
          false,
          "motion is not reduced",
        );
        assertDrawn(await liveGeometry(page));
        const rounds = [
          ["title: Discovery call,", "title: Discovery call with the buyer,"],
          ["title: Customer accepts?,", "title: Does the customer accept?,"],
        ];
        let morphFrames = 0;
        for (const [from, to] of rounds) {
          // Sample every frame of the transition: NaN in any drawn path or label, and how many
          // distinct paths the Yes branch of the second decision takes (more than two = motion).
          await page.evaluate(() => {
            window.__procFrames = { nan: [], paths: new Set(), frames: 0 };
            const end = performance.now() + 2500;
            const tick = () => {
              const f = window.__procFrames;
              f.frames += 1;
              for (const el of document.querySelectorAll(
                ".react-flow__edge path, [data-slot=proc-next-label]",
              )) {
                const v = `${el.getAttribute("d") ?? ""} ${el.style?.transform ?? ""}`;
                if (/NaN/.test(v)) f.nan.push(v.slice(0, 60));
              }
              const yes = document.querySelector(
                '.react-flow__edge[data-id="accepted->contract"] path.react-flow__edge-path',
              );
              if (yes) f.paths.add(yes.getAttribute("d"));
              if (performance.now() < end) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          await editText(page, from, to);
          await page.waitForTimeout(2800);
          const frames = await page.evaluate(() => ({
            nan: window.__procFrames.nan.slice(0, 3),
            paths: window.__procFrames.paths.size,
            frames: window.__procFrames.frames,
          }));
          assert.deepEqual(problems(), [], `${from}: no page error`);
          assert.ok(
            (await page.locator(".react-flow__node:visible").count()) > 0,
            `${from}: the canvas is still drawn`,
          );
          assert.deepEqual(frames.nan, [], `${from}: no NaN in any frame`);
          morphFrames = Math.max(morphFrames, frames.paths);
          const g = await liveGeometry(page);
          assertDrawn(g);
          assert.ok(g.text.includes(to), "the edit is in the text");
        }
        assert.ok(
          morphFrames > 2,
          `the re-layout animated (${morphFrames} distinct Yes paths)`,
        );
        await page.screenshot({ path: `${out}j-motion-edit-${theme}.png` });
        return `two title edits, every frame free of NaN, ${morphFrames} distinct Yes paths during the morph, all labels drawn after`;
      } finally {
        await context.close();
      }
    },
  );

// ── (k) live view fit frames the whole process drawing ───────────────────────────────
/**
 * The live canvas's zoom and the margins between its edges and the drawn ink (every step and
 * outside step label), in px. `steps` waits for that many drawn steps first (a re-layout).
 */
async function liveMargins(page, steps) {
  if (steps !== undefined)
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll(
          '[data-slot="live-canvas"] [data-slot="proc-step"]',
        ).length === n,
      steps,
    );
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-slot="live-canvas"]');
    const pane = canvas.getBoundingClientRect();
    const zoom = Number(
      /scale\(([-\d.]+)\)/.exec(
        canvas.querySelector(".react-flow__viewport").style.transform,
      )?.[1],
    );
    const boxes = [
      ...canvas.querySelectorAll(
        '[data-slot="proc-step-label"], [data-slot="proc-step"]',
      ),
    ].map((el) => el.getBoundingClientRect());
    const ink = {
      left: Math.min(...boxes.map((r) => r.left)),
      top: Math.min(...boxes.map((r) => r.top)),
      right: Math.max(...boxes.map((r) => r.right)),
      bottom: Math.max(...boxes.map((r) => r.bottom)),
    };
    return {
      count: boxes.length,
      zoom,
      margins: {
        left: ink.left - pane.left,
        top: ink.top - pane.top,
        right: pane.right - ink.right,
        bottom: pane.bottom - ink.bottom,
      },
    };
  });
}
/**
 * The chrome fit keeps the frame gap (fit-padding.ts: the larger of 32 px and the node spacing
 * at this zoom, plus 2 px of ink) around the whole drawing, beside labels included; 1 px of
 * slack for rounding.
 */
function assertFramed(found) {
  assert.ok(found.count > 0, "steps and labels were found");
  const gap = Math.max(32, 48 * found.zoom) + 2 - 1;
  for (const [side, margin] of Object.entries(found.margins))
    assert.ok(
      margin >= gap,
      `${side} margin ${margin.toFixed(1)} px >= ${gap.toFixed(1)} px at zoom ${found.zoom}`,
    );
}
const describeMargins = (found) =>
  `zoom ${found.zoom}, margins ${Object.values(found.margins)
    .map((m) => m.toFixed(0))
    .join("/")} px`;
async function openLive(page, name, theme) {
  await page.goto(`${base}/#v/_proc/${name}.yaml&theme=${theme}`);
  await page.locator('[data-slot="live-canvas"][data-ready="true"]').waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  await page.waitForTimeout(1500);
}
for (const name of ["nolanes", "beside"])
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390])
      await check(
        `(k) live view frames every step and beside label of ${name} ${theme} ${width}`,
        async () => {
          const { context, page, problems } = await newPage(theme, width);
          try {
            await openLive(page, name, theme);
            const found = await liveMargins(page);
            assertFramed(found);
            await page.screenshot({
              path: `${out}k-live-${name}-${theme}-${width}.png`,
            });
            assert.deepEqual(problems(), []);
            return describeMargins(found);
          } finally {
            await context.close();
          }
        },
      );
// Refine 2: a re-layout that shrinks the drawing (the file is rewritten from the full fixture,
// 17 steps in three lanes, to the plain flowchart, 7 steps) is fitted from its own edges: the
// new drawing gets the frame gap and is centred, not framed by the old drawing's paths.
for (const theme of ["light", "dark"])
  await check(
    `(k) live view re-fits a shrinking re-layout ${theme}`,
    async () => {
      const file = new URL(`_proc/shrink-${theme}.yaml`, workspace);
      await writeFile(
        file,
        await readFile(new URL("valid-process-full.yaml", fixtures), "utf8"),
      );
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openLive(page, `shrink-${theme}`, theme);
        // 17 authored steps plus the 7 its expanding subprocess imports from the swimlanes
        // starter (DG-94 P4d: its start and end are not drawn).
        const before = await liveMargins(page, 24);
        assertFramed(before);
        await writeFile(
          file,
          await readFile(
            new URL("valid-process-nolanes.yaml", fixtures),
            "utf8",
          ),
        );
        await liveMargins(page, 7);
        await page.waitForTimeout(1500);
        const after = await liveMargins(page, 7);
        assertFramed(after);
        assert.ok(
          Math.abs(after.margins.left - after.margins.right) <= 4,
          `centred: left ${after.margins.left.toFixed(1)}, right ${after.margins.right.toFixed(1)}`,
        );
        assert.ok(after.zoom > before.zoom, "the smaller drawing is zoomed in");
        await page.screenshot({ path: `${out}k-live-shrink-${theme}.png` });
        assert.deepEqual(problems(), []);
        return `before ${describeMargins(before)}; after ${describeMargins(after)}`;
      } finally {
        await context.close();
      }
    },
  );

await browser.close();
await rm(new URL("_proc/", workspace), { recursive: true, force: true });
await rm(scratch, { recursive: true, force: true });
await writeFile(`${out}results.txt`, `${results.join("\n")}\n`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exitCode = 1;
}
