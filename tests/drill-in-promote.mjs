/* DG-93 D4b browser proof: drill-in references across kinds and "Promote lens to marketecture
 * diagram", run from the root of an isolated checkout (it writes workspace/drill-proof/ and one
 * promoted file next to examples/lakehouse-aws.yaml, and removes them).
 *   URL=http://localhost:5571 MAIN_URL=http://localhost:5573 \
 *   OUT=docs/findings/2026-10-05-dg93-drill-in-promote/ node tests/drill-in-promote.mjs
 * The folder is drill-proof/, not _drill/: a `ws/` segment may not start with "_" (ids.ts
 * SEGMENT_SOURCE), so a file under an underscore folder cannot be referenced. Its files are the
 * unit fixtures scripts/tests/fixtures/drill-in/*.yaml with `ws/drill/` → `ws/drill-proof/`.
 * MAIN_URL is a server of detached main for the architecture comparison in (c).
 *
 * (a) a marketecture tile referencing the pack's tenant component (starters.json) shows the stacked card and
 *     the kind badge; Enter opens the tenant read-only via &into=; the breadcrumb returns; the
 *     parent's editor text, cursor/selection, scroll, canvas selection, camera and lens are
 *     unchanged and nothing was written. Light and dark.
 * (b) a sequence participant drills into the architecture component (double-click) and back.
 * (c) an architecture node referencing a marketecture file is a drill-in card (kind badge; since
 *     DG-116 it also offers expansion in a frame) that opens it, painted, and drills on into the sequence; the frozen-corpus
 *     architecture pictures equal detached main's.
 * (d) Promote from the lakehouse visual lens writes a new file that compiles with no issue, opens
 *     drawn with zero geometry issues, and whose tiles drill back into the source; the source is
 *     untouched.
 * (e) keyboard: Tab reaches a drill-in tile, Enter opens, Escape returns focus to it; the Promote
 *     button is reachable by Tab and its item is in the compact menu.
 * (f) published viewer: tiles keep their ids and labels, no drill-in mark, no errors, no ws/ refs.
 * (h) review round 2: a reader bounces A → M → A → M → A (five hops, repeats in the chain), the
 *     breadcrumb lists all of them, and Escape steps back one hop at a time to the parent.
 * (g) review round 1: navigation-only links both ways (architecture A's node opens marketecture
 *     M, M's tile opens A, neither reports an issue), and a cross-kind ref reached through an
 *     expanded architecture reference is a drill-in card that opens, not an empty zone.
 */
/* global localStorage, document, process, console, getComputedStyle */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import {
  PACK_INIT_SCRIPT,
  THEME_PREFERENCE_KEY,
  packFixture,
  textPattern,
  themeValue,
} from "./pack-values.mjs";
import { packFixturesPath } from "../scripts/tests/helpers/dialect-fixtures.mjs";
const packSample = packFixture("starters.json");

const base = process.env.URL ?? "http://localhost:5571";
const mainBase = process.env.MAIN_URL;
const out =
  process.env.OUT ?? "docs/findings/2026-10-05-dg93-drill-in-promote/";
const workspace = new URL("../workspace/", import.meta.url);
// The drill-in fixtures draw the organization's own tenant component: they live in its pack.
const fixtures = pathToFileURL(packFixturesPath("drill-in/"));
const scratch = "node_modules/.drill-proof/";
const FOLDER = "drill-proof";
const SOURCE = "examples/lakehouse-aws.yaml";
const CORPUS = [
  "examples/lakehouse-aws.yaml",
  packSample.files.gateway,
  "examples/clickhouse-cloud-stack.yaml",
  packSample.files.onprem,
  packSample.files.landscape,
  packSample.files.pipeline,
];

await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });
await mkdir(new URL(`${FOLDER}/`, workspace), { recursive: true });
for (const name of [
  "overview.yaml",
  "sign-in.yaml",
  "arch-to-marketecture.yaml",
]) {
  const text = await readFile(new URL(name, fixtures), "utf8");
  await writeFile(
    new URL(`${FOLDER}/${name}`, workspace),
    text.replaceAll("ws/drill/", `ws/${FOLDER}/`),
  );
}
// (f) also publishes tiles whose id or label the ref derives (dialect v2 section 8.5).
await writeFile(
  new URL(`${FOLDER}/published.yaml`, workspace),
  [
    'diagram: "2"',
    "kind: marketecture",
    "title: Published drill-ins",
    "regions:",
    "  - id: main",
    "    type: row",
    "    children:",
    `      - { id: tenant, label: ${packSample.titles.tenant}, size: card, ref: ws/components/${packSample.ids.tenant} }`,
    `      - ref: ws/components/${packSample.ids.tenant}`,
    `      - { label: Sign-in flow, ref: ws/${FOLDER}/sign-in }`,
    "      - { id: plain, label: No drill-in }",
    "arrows:",
    `  - tenant -> ${packSample.ids.tenant}`,
    "  - sign-in -> plain",
    "",
  ].join("\n"),
);
const promotedFiles = async () =>
  (await readdir(new URL("examples/", workspace))).filter((n) =>
    /^lakehouse-aws-overview(-\d+)?\.(yaml|thumb\.png)$/.test(n),
  );
for (const name of await promotedFiles())
  await rm(new URL(`examples/${name}`, workspace), { force: true });

const browser = await chromium.launch();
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
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
async function poll(fn, label, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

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

const parentNode = (page, id) =>
  page.locator(
    `[data-lens-pane="technical"] .react-flow__node[data-id="${id}"]`,
  );
const drillNode = (page, id) =>
  page.locator(`[data-slot="drill-canvas"] .react-flow__node[data-id="${id}"]`);
/**
 * Enter on a focused drill-in, pressed again when a document revision that lands meanwhile (a
 * late reference load) cancels the camera move before it navigates (`useDrillCamera`'s
 * generation guard, unchanged by D4b). Returns how many presses it took.
 */
async function enterInto(page, node, into) {
  for (let press = 1; press <= 3; press++) {
    await node.focus();
    await page.keyboard.press("Enter");
    try {
      await poll(() => atChain(page, into), into, 4000);
      await drillReady(page, into);
      return press;
    } catch (error) {
      if (press === 3) throw error;
    }
  }
}
/** The route's `&into=` chain is exactly `into` (a longer chain that starts with it is not). */
const atChain = (page, into) =>
  new URL(page.url()).hash
    .split("&")
    .includes(`into=${encodeURIComponent(into)}`);
async function drillReady(page, into) {
  await poll(() => atChain(page, into), `into=${into}`);
  await page.locator(`[data-slot="drill-canvas"][data-ready="true"]`).waitFor();
  await page.waitForTimeout(800);
}
async function backHome(page) {
  await poll(() => !page.url().includes("into="), "back to the parent");
  await page.waitForTimeout(1200);
}

/**
 * Everything a drill must leave alone, read from the live app. Monaco is bundled inside the
 * editor package (no global API), so the editor's cursor, selection and scroll are read from
 * its own DOM layers: the cursor's and every selected-text box's position, and the lines' offset.
 */
async function parentState(page) {
  return page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { historyCounts } = await import("/src/state/history.ts");
    const { marketectureLensStore } =
      await import("/src/shell/marketecture-lens-store.ts");
    const { lensStore } = await import("/src/shell/lens-store.ts");
    const ed = document.querySelector(".monaco-editor");
    const box = (el) =>
      `${el.style.top},${el.style.left},${el.style.width || ""}`;
    const editor = ed
      ? {
          visible: ed.offsetWidth > 0 && ed.offsetHeight > 0,
          cursor: [...ed.querySelectorAll(".cursors-layer .cursor")].map(box),
          selection: [...ed.querySelectorAll(".selected-text")].map(box),
          scroll: ed.querySelector(".lines-content")?.style.top ?? null,
          line:
            ed.querySelector(".current-line")?.parentElement?.style.top ?? null,
        }
      : null;
    const s = diagramStore.get();
    return {
      path: s.path,
      text: s.text,
      loadedText: s.loadedText,
      selectedId: s.selectedId,
      history: JSON.stringify(historyCounts()),
      mkLens: marketectureLensStore.get().lens,
      lens: lensStore.get().target,
      camera: document
        .querySelector('[data-lens-pane="technical"] .react-flow__viewport')
        ?.getAttribute("style"),
      editor,
    };
  });
}
/** A two-line selection in the YAML editor, made with the mouse and keyboard as a person would. */
async function setEditorSelection(page, line) {
  const row = page.locator(".monaco-editor .view-line").nth(line - 1);
  await row.click({ position: { x: 30, y: 8 } });
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await page.mouse.move(5, 5);
}

/** Lane-grid geometry of the shown marketecture, recomputed from the drawn compile. */
async function liveGeometry(page) {
  return page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const lg = await import("/src/layout/families/lane-grid.ts");
    const mg = await import("/src/state/marketecture-graph.ts");
    const { marketectureLensStore } =
      await import("/src/shell/marketecture-lens-store.ts");
    const drawn = diagramStore.get().drawn;
    const out = {};
    for (const lens of [marketectureLensStore.get().lens, "slide", "canvas"]) {
      const graph = mg.withMarketectureLayout(drawn.graph, lens);
      const layout = lg.layoutLaneGridScene({
        nodes: graph.nodes,
        edges: graph.edges,
      });
      out[lens] = lg.checkLaneGridGeometry(layout).map((i) => i.message);
    }
    return {
      issues: out,
      compileIssues: diagramStore
        .get()
        .compiled.issues.map((i) => `${i.code} ${i.message}`),
      ok: diagramStore.get().compiled.ok,
      kind: diagramStore.get().compiled.ast?.kind,
      text: diagramStore.get().text,
    };
  });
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
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
    };
  });

async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file);
}

// ── (a) tenant drill-in and back, parent state kept ─────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(a) tile drills into the tenant and back, parent state kept ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        const file = new URL(`${FOLDER}/overview.yaml`, workspace);
        const onDisk = await readFile(file, "utf8");
        await openDoc(page, `${FOLDER}/overview.yaml`, theme, { edit: true });
        const tile = parentNode(page, "tenant");
        await tile.waitFor();
        assert.equal(
          await tile.locator(`[data-slot="mk-tile-drill"]`).textContent(),
          "Architecture",
          "kind badge",
        );
        assert.equal(
          await tile.locator(`[data-slot="mk-tile-stack"]`).count(),
          1,
          "collapsed-card stack",
        );
        assert.match(
          await tile.getAttribute("aria-label"),
          textPattern(
            `opens the architecture diagram “${packSample.titles.tenant}”`,
          ),
        );
        await tile.hover();
        const tileCard = page.locator('[data-slot="details-card"]');
        await expect(tileCard).toContainText(
          `Architecture: ${packSample.titles.tenant}`,
        );
        await expect(
          tileCard.locator('[data-slot="details-card-hint"]'),
        ).toHaveText("Press Enter or double-click to open it read-only.");
        await page.mouse.move(0, 0);
        await expect(tileCard).toHaveCount(0);
        assert.equal(
          await tile.locator('[data-slot="mk-tile"]').getAttribute("title"),
          null,
          "the card replaces the tooltip",
        );
        assert.equal(
          await parentNode(page, "plain")
            .locator(`[data-slot="mk-tile-drill"]`)
            .count(),
          0,
          "a tile without a ref has no mark",
        );
        // Parent state to keep: canvas selection, Canvas lens, editor selection and scroll.
        await parentNode(page, "plain").click();
        await page.evaluate(async () => {
          const { marketectureLensActions } =
            await import("/src/shell/marketecture-lens-store.ts");
          marketectureLensActions.set("canvas");
        });
        await page.waitForTimeout(1500);
        await setEditorSelection(page, 8);
        await page.waitForTimeout(300);
        await tile.screenshot({ path: `${out}a-tile-card-${theme}.png` });
        await page.screenshot({ path: `${out}a-parent-${theme}.png` });
        const before = await parentState(page);
        assert.ok(
          before.selectedId,
          "something is selected (the editor cursor follows)",
        );
        assert.equal(before.mkLens, "canvas");
        assert.ok(before.editor?.visible, "the editor is open");
        assert.ok(before.editor.selection.length >= 2, "a two-line selection");
        assert.ok(before.editor.cursor.length >= 1, "a cursor");
        // Enter on the tile opens the tenant in the nested read-only canvas.
        await tile.focus();
        await page.keyboard.press("Enter");
        await drillReady(page, "tenant");
        const nested = await page
          .locator(`[data-slot="drill-canvas"] .react-flow__node`)
          .count();
        assert.ok(nested >= 5, `tenant nodes drawn (${nested})`);
        await page
          .getByText("Inspecting a referenced diagram · read-only")
          .waitFor();
        const crumb = page.getByRole("navigation", {
          name: "Diagram inspection",
        });
        assert.match(
          await crumb.textContent(),
          textPattern(packSample.titles.tenant),
        );
        await page.screenshot({ path: `${out}a-drilled-${theme}.png` });
        // The breadcrumb's first item returns to the parent.
        await crumb.getByRole("button", { name: "Drill-in overview" }).click();
        await backHome(page);
        const after = await parentState(page);
        assert.deepEqual(after, before, "parent state unchanged");
        assert.equal(await readFile(file, "utf8"), onDisk, "nothing written");
        assert.deepEqual(problems(), []);
        return `${nested} tenant nodes; text, selection (${before.editor.selection.length} boxes), cursor ${before.editor.cursor[0]}, canvas selection, camera and Canvas lens unchanged`;
      } finally {
        await context.close();
      }
    },
  );

// ── (b) sequence participant → architecture ─────────────────────────────────────────
await check(
  "(b) participant drills into the architecture component and back",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, `${FOLDER}/sign-in.yaml`, "light");
      const participant = parentNode(page, "tenant");
      const mark = participant.locator(`[data-slot="seq-participant-drill"]`);
      assert.equal(await mark.textContent(), "Architecture");
      assert.equal(
        await parentNode(page, "user")
          .locator(`[data-slot="seq-participant-drill"]`)
          .count(),
        0,
      );
      await participant.screenshot({ path: `${out}b-participant-light.png` });
      await participant
        .locator(`[data-slot="seq-participant-header"]`)
        .dblclick();
      await drillReady(page, "tenant");
      const nested = await page
        .locator(`[data-slot="drill-canvas"] .react-flow__node`)
        .count();
      assert.ok(nested >= 5, `architecture drawn (${nested})`);
      await page.screenshot({ path: `${out}b-drilled-light.png` });
      await page.keyboard.press("Escape");
      await backHome(page);
      assert.deepEqual(problems(), []);
      return `double-click opened ${nested} nodes; Escape returned`;
    } finally {
      await context.close();
    }
  },
);

// ── (c) architecture node → marketecture, and architecture unchanged ───────────────
for (const theme of ["light", "dark"])
  await check(
    `(c) architecture drill-in card opens a marketecture ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, `${FOLDER}/arch-to-marketecture.yaml`, theme);
        const card = parentNode(page, "overview");
        assert.equal(
          await card.locator(`[data-slot="drill-kind"]`).textContent(),
          "Marketecture",
        );
        assert.equal(
          await card.getByRole("button", { name: /Expand .* inline/ }).count(),
          1,
          // DG-116 (was: 0, no expansion): another kind's diagram expands in a frame.
          "a drill-in card offers expansion in a frame",
        );
        assert.equal(
          await parentNode(page, "tenant")
            .getByRole("button", { name: /Expand .* inline/ })
            .count(),
          1,
          "the architecture reference still expands",
        );
        await card.screenshot({ path: `${out}c-card-${theme}.png` });
        await card.focus();
        await page.keyboard.press("Enter");
        await drillReady(page, "overview");
        const tiles = page.locator(
          `[data-slot="drill-canvas"] [data-slot="mk-tile"]`,
        );
        const tileCount = await tiles.count();
        assert.equal(tileCount, 3, "the marketecture's tiles");
        const paint = await page
          .locator(`[data-slot="drill-canvas"] [data-slot="mk-tile-frame"]`)
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.ok(
          paint && paint !== "rgba(0, 0, 0, 0)",
          `tiles are painted (${paint})`,
        );
        await page.screenshot({
          path: `${out}c-drilled-marketecture-${theme}.png`,
        });
        // Deeper: the marketecture's sequence tile, then back twice with Escape.
        await drillNode(page, "login").focus();
        await page.keyboard.press("Enter");
        await drillReady(page, "overview.login");
        assert.equal(
          await page
            .locator(`[data-slot="drill-canvas"] [data-slot="seq-participant"]`)
            .count(),
          2,
        );
        await page.keyboard.press("Escape");
        await poll(
          () =>
            page.url().includes("into=overview") &&
            !page.url().includes("login"),
          "one level up",
        );
        await page.waitForTimeout(800);
        await page.keyboard.press("Escape");
        await backHome(page);
        assert.deepEqual(problems(), []);
        return `kind badge, frame expand offered; ${tileCount} tiles painted ${paint}; nested sequence; Escape twice`;
      } finally {
        await context.close();
      }
    },
  );
for (const path of CORPUS)
  for (const theme of path === SOURCE ? ["light", "dark"] : ["light"])
    await check(`(c) ${path} unchanged against main ${theme}`, async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const shots = [];
      const models = [];
      const canvases = [];
      for (const server of [base, mainBase]) {
        const { context, page, problems } = await newPage(theme, 1440, {
          server,
        });
        try {
          await openDoc(page, path, theme);
          await page.waitForTimeout(1000);
          models.push(await pictureModel(page));
          shots.push(await page.screenshot());
          canvases.push(
            await page
              .locator('[data-lens-pane="technical"] .react-flow__renderer')
              .screenshot(),
          );
          assert.deepEqual(problems(), [], server);
        } finally {
          await context.close();
        }
      }
      const stem = path.replace(/[/.]/g, "-");
      if (path === SOURCE) {
        await writeFile(`${out}c-${stem}-branch-${theme}.png`, shots[0]);
        await writeFile(`${out}c-${stem}-main-${theme}.png`, shots[1]);
      }
      assert.deepEqual(
        models[0],
        models[1],
        "same nodes, positions, texts, paths",
      );
      return `${models[0].nodes.length} nodes, ${models[0].edges.length} edges identical; canvas pixels ${sha(canvases[0]) === sha(canvases[1]) ? "byte-identical" : "differ"}; full page ${sha(shots[0]) === sha(shots[1]) ? "byte-identical" : "differs (top bar)"}`;
    });

// ── (d) Promote from the lakehouse visual lens ──────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(d) Promote writes a drawn marketecture that drills back ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        const source = new URL(SOURCE, workspace);
        const sourceText = await readFile(source, "utf8");
        await openDoc(page, SOURCE, theme);
        await page
          .locator('[aria-label="Lens"] button', { hasText: "Visual" })
          .click();
        await page.waitForTimeout(2000);
        const promote = page.getByRole("button", {
          name: "Promote lens to marketecture diagram",
        });
        assert.equal(await promote.isEnabled(), true);
        await page.screenshot({ path: `${out}d-lens-${theme}.png` });
        await promote.click();
        await poll(
          () =>
            /#d\/examples\/lakehouse-aws-overview(-\d+)?\.yaml/.test(
              page.url(),
            ),
          "the promoted file opens",
          30000,
        );
        const path =
          /#d\/(examples\/lakehouse-aws-overview(?:-\d+)?\.yaml)/.exec(
            page.url(),
          )[1];
        await page.locator(`[data-slot="mk-tile"]:visible`).first().waitFor();
        await page.waitForTimeout(2000);
        const written = await readFile(new URL(path, workspace), "utf8");
        assert.match(written, /^diagram: "2"$/m);
        assert.match(written, /^kind: marketecture$/m);
        assert.match(written, /— overview$/m);
        const g = await liveGeometry(page);
        assert.equal(g.kind, "marketecture");
        assert.deepEqual(g.compileIssues, [], "compiles with no issue");
        assert.deepEqual(
          g.issues,
          { slide: [], canvas: [] },
          "zero geometry issues",
        );
        const tiles = await page
          .locator(`[data-lens-pane="technical"] [data-slot="mk-tile"]`)
          .count();
        const marks = await page
          .locator(`[data-lens-pane="technical"] [data-slot="mk-tile-drill"]`)
          .count();
        assert.equal(marks, tiles, "every tile is a drill-in");
        // The drill-in mark sits outside the layout: it must not cover an arrow label or a tile.
        const covered = await page.evaluate(() => {
          const pane = document.querySelector('[data-lens-pane="technical"]');
          const box = (el) => el.getBoundingClientRect();
          const hit = (a, b) =>
            a.left < b.right - 0.5 &&
            b.left < a.right - 0.5 &&
            a.top < b.bottom - 0.5 &&
            b.top < a.bottom - 0.5;
          const out = [];
          for (const badge of pane.querySelectorAll(
            '[data-slot="mk-tile-drill"]',
          )) {
            const own = badge.closest(".react-flow__node").dataset.id;
            for (const label of pane.querySelectorAll(
              '[data-slot="mk-arrow-label"]',
            ))
              if (hit(box(badge), box(label)))
                out.push(`${own} × "${label.textContent}"`);
            for (const frame of pane.querySelectorAll(
              '[data-slot="mk-tile-frame"]',
            )) {
              const id = frame.closest(".react-flow__node").dataset.id;
              if (id !== own && hit(box(badge), box(frame)))
                out.push(`${own} × ${id}`);
            }
          }
          return out;
        });
        assert.deepEqual(covered, [], "no drill mark covers a label or tile");
        await page.screenshot({ path: `${out}d-promoted-${theme}.png` });
        // A tile drills back into the source architecture.
        const first = page
          .locator(`[data-lens-pane="technical"] .react-flow__node`)
          .filter({ has: page.locator(`[data-slot="mk-tile-drill"]`) })
          .first();
        const id = await first.getAttribute("data-id");
        await first.focus();
        await page.keyboard.press("Enter");
        await drillReady(page, id);
        const nested = await page
          .locator(`[data-slot="drill-canvas"] .react-flow__node`)
          .count();
        assert.ok(nested >= 10, `the lakehouse architecture drawn (${nested})`);
        assert.match(
          await page
            .getByRole("navigation", { name: "Diagram inspection" })
            .textContent(),
          /overview/,
        );
        await page.screenshot({ path: `${out}d-drilled-source-${theme}.png` });
        await page.keyboard.press("Escape");
        await backHome(page);
        assert.equal(
          await readFile(source, "utf8"),
          sourceText,
          "source untouched",
        );
        assert.deepEqual(problems(), []);
        for (const name of await promotedFiles())
          await rm(new URL(`examples/${name}`, workspace), { force: true });
        return `${path}: ${tiles} tiles, ${(written.match(/^ {2}- from: /gm) ?? []).length} arrows, 0 compile and 0 geometry issues; tile ${id} opened ${nested} nodes`;
      } finally {
        await context.close();
      }
    },
  );

// ── (e) keyboard ────────────────────────────────────────────────────────────────────
await check(
  "(e) Tab reaches a drill-in tile; Enter opens; Escape returns focus",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, `${FOLDER}/overview.yaml`, "dark");
      await page.locator('[data-lens-pane="technical"] .react-flow').click({
        position: { x: 5, y: 5 },
      });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () => document.activeElement?.dataset?.id === "tenant",
        );
      }
      assert.ok(reached, "Tab reaches the tenant tile");
      await page.keyboard.press("Enter");
      await drillReady(page, "tenant");
      await page.keyboard.press("Escape");
      await backHome(page);
      await poll(
        () =>
          page.evaluate(() => document.activeElement?.dataset?.id === "tenant"),
        "focus back on the tile",
      );
      assert.deepEqual(problems(), []);
      return "Tab → tenant, Enter → into=tenant, Escape → focus back on tenant";
    } finally {
      await context.close();
    }
  },
);
await check(
  "(e) Promote is reachable by keyboard and in the compact menu",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, SOURCE, "light");
      let reached = false;
      await page.locator("body").focus();
      for (let i = 0; i < 80 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () =>
            document.activeElement?.getAttribute("aria-label") ===
            "Promote lens to marketecture diagram",
        );
      }
      assert.ok(reached, "Tab reaches the Promote button");
      await context.close();
      const phone = await newPage("light", 390);
      try {
        await openDoc(phone.page, SOURCE, "light");
        await phone.page
          .getByRole("button", { name: "Diagram options", exact: true })
          .click();
        const item = phone.page.getByRole("menuitem", {
          name: "Promote lens to marketecture diagram",
        });
        await item.waitFor();
        assert.equal(await item.isEnabled(), true);
        await phone.page.screenshot({
          path: `${out}e-compact-menu-light-390.png`,
        });
        await phone.page.keyboard.press("Escape");
        assert.deepEqual(phone.problems(), []);
      } finally {
        await phone.context.close();
      }
      assert.deepEqual(problems(), []);
      return "Tab reaches the toolbar button at 1440; menu item present at 390";
    } finally {
      await context.close().catch(() => undefined);
    }
  },
);

// ── (f) published viewer ────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(f) published tiles keep ids and labels, no drill-in ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await openDoc(page, `${FOLDER}/published.yaml`, theme);
        assert.equal(
          await page
            .locator(`[data-lens-pane="technical"] [data-slot="mk-tile-drill"]`)
            .count(),
          3,
          "three drill-ins on the canvas",
        );
        const tilesOf = (p) =>
          p.evaluate(() =>
            [...document.querySelectorAll(".react-flow__node")]
              .filter((n) => n.querySelector('[data-slot="mk-tile"]'))
              .map((n) => [
                n.dataset.id,
                [...n.querySelectorAll('[data-slot="mk-tile-label"]')]
                  .map((l) => l.textContent)
                  .join(" "),
              ])
              .sort((a, b) => a[0].localeCompare(b[0])),
          );
        const canvas = await tilesOf(page);
        const published = `${scratch}published-${theme}.atlas.html`;
        await exportFile(page, "Interactive HTML", published);
        const html = await readFile(published, "utf8");
        assert.doesNotMatch(
          html,
          /ws\/(components|drill-proof)/,
          "no ws/ ref published",
        );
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
        const shown = await tilesOf(view);
        assert.deepEqual(
          shown,
          canvas,
          "same tile ids and labels as the canvas",
        );
        assert.deepEqual(
          shown.map(([id]) => id),
          ["plain", packSample.ids.tenant, "sign-in", "tenant"],
          "derived ids kept",
        );
        assert.equal(
          await view.locator(".react-flow__edge").count(),
          2,
          "arrows naming derived ids still drawn",
        );
        for (const slot of ["mk-tile-drill", "mk-tile-stack"])
          assert.equal(
            await view.locator(`[data-slot="${slot}"]`).count(),
            0,
            `no ${slot} in the viewer`,
          );
        assert.ok(
          (await view.locator('[data-slot="mk-tile"][title]').count()) === 0,
          "no drill tooltip",
        );
        await view.screenshot({ path: `${out}f-viewer-${theme}.png` });
        assert.deepEqual(viewerProblems, [], "no viewer errors");
        assert.deepEqual(external, [], "no external request");
        assert.deepEqual(problems(), []);
        await viewer.close();
        return `${shown.length} tiles: ${shown.map(([id, label]) => `${id}="${label}"`).join(", ")}`;
      } finally {
        await context.close();
      }
    },
  );

// ── (g) review round 1: mutual navigation, nested cross-kind ────────────────────────
const mutual = {
  "a.yaml": [
    'diagram: "1"',
    "title: Source A",
    "nodes:",
    "  - id: client",
    "  - id: overview",
    `    ref: ws/${FOLDER}/m`,
    "flows:",
    "  - client -> overview",
    "",
  ],
  "m.yaml": [
    'diagram: "2"',
    "kind: marketecture",
    "title: Overview M",
    "regions:",
    "  - type: row",
    "    children:",
    `      - { id: back, label: Back to A, size: card, ref: ws/${FOLDER}/a }`,
    "",
  ],
  "outer.yaml": [
    'diagram: "1"',
    "title: Outer",
    "nodes:",
    "  - id: b",
    `    ref: ws/${FOLDER}/b`,
    "    expand: true",
    "",
  ],
  "b.yaml": [
    'diagram: "1"',
    "title: Inner B",
    "nodes:",
    "  - id: x",
    `    ref: ws/${FOLDER}/overview`,
    "    expand: true",
    "  - id: local",
    "",
  ],
};
for (const [name, lines] of Object.entries(mutual))
  await writeFile(new URL(`${FOLDER}/${name}`, workspace), lines.join("\n"));
const problemsPanel = (page) =>
  page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    return diagramStore
      .get()
      .compiled.issues.map((i) => `${i.code} ${i.message}`);
  });
for (const theme of ["light", "dark"])
  await check(`(g) A ↔ M navigation both ways, no issue ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, `${FOLDER}/a.yaml`, theme);
      assert.deepEqual(await problemsPanel(page), [], "A has no issue");
      const card = parentNode(page, "overview");
      assert.equal(
        await card.locator(`[data-slot="drill-kind"]`).textContent(),
        "Marketecture",
      );
      const pressesA = await enterInto(page, card, "overview");
      assert.equal(
        await drillNode(page, "back")
          .locator(`[data-slot="mk-tile-drill"]`)
          .textContent(),
        "Architecture",
        "M's tile is a drill-in inside the nested canvas too",
      );
      await page.screenshot({ path: `${out}g-a-into-m-${theme}.png` });
      await page.keyboard.press("Escape");
      await backHome(page);
      await openDoc(page, `${FOLDER}/m.yaml`, theme);
      assert.deepEqual(await problemsPanel(page), [], "M has no issue");
      const tile = parentNode(page, "back");
      const pressesM = await enterInto(page, tile, "back");
      assert.ok(
        (await page
          .locator(`[data-slot="drill-canvas"] .react-flow__node`)
          .count()) >= 2,
        "A drawn",
      );
      await page.screenshot({ path: `${out}g-m-into-a-${theme}.png` });
      await page.keyboard.press("Escape");
      await backHome(page);
      assert.deepEqual(problems(), []);
      return `A opens M (Enter x${pressesA}) and M opens A (Enter x${pressesM}); no ref-cycle in either`;
    } finally {
      await context.close();
    }
  });
await check(
  "(g) cross-kind ref inside an expanded reference is a card",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, `${FOLDER}/outer.yaml`, "light");
      assert.deepEqual(await problemsPanel(page), []);
      const card = parentNode(page, "b.x");
      assert.equal(
        await card.locator(`[data-slot="drill-kind"]`).textContent(),
        "Marketecture",
      );
      await card.screenshot({ path: `${out}g-nested-card-light.png` });
      await card.focus();
      await page.keyboard.press("Enter");
      await drillReady(page, "b.x");
      assert.equal(
        await page
          .locator(`[data-slot="drill-canvas"] [data-slot="mk-tile"]`)
          .count(),
        3,
      );
      // An inner id's route is its dotted chain (`into=b.x`, as for any inner reference since
      // DG-27): Escape steps up to the instance (`into=b`), then home.
      await page.keyboard.press("Escape");
      await poll(
        () => /into=b(&|$)/.test(page.url()),
        "one level up, to the instance",
      );
      await page.waitForTimeout(800);
      await page.keyboard.press("Escape");
      await backHome(page);
      assert.deepEqual(problems(), []);
      return "b.x draws as a Marketecture card and opens the overview; Escape twice";
    } finally {
      await context.close();
    }
  },
);

// ── (h) review round 2: bounce A → M → A → M → A ─────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(h) five-hop bounce A ↔ M and back ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, `${FOLDER}/a.yaml`, theme);
      const hops = ["overview", "back", "overview", "back", "overview"];
      const presses = [];
      for (let n = 1; n <= hops.length; n++) {
        const id = hops[n - 1];
        const node = n === 1 ? parentNode(page, id) : drillNode(page, id);
        await node.waitFor();
        presses.push(await enterInto(page, node, hops.slice(0, n).join(".")));
        const title = n % 2 ? "Overview M" : "Source A";
        await page
          .locator(`[data-slot="drill-canvas"] [data-slot="diagram-title"]`)
          .filter({ hasText: title })
          .first()
          .waitFor();
      }
      const crumbs = page
        .getByRole("navigation", { name: "Diagram inspection" })
        .getByRole("listitem");
      assert.equal(await crumbs.count(), 6, "the root and five hops");
      await page.screenshot({ path: `${out}h-bounce-hop5-${theme}.png` });
      for (let n = hops.length - 1; n >= 1; n--) {
        await page.keyboard.press("Escape");
        await poll(
          () => atChain(page, hops.slice(0, n).join(".")),
          `Escape back to hop ${n}`,
        );
        await page
          .locator(`[data-slot="drill-canvas"][data-ready="true"]`)
          .waitFor();
        await page.waitForTimeout(600);
      }
      await page.keyboard.press("Escape");
      await backHome(page);
      assert.deepEqual(problems(), []);
      return `five hops (Enter presses ${presses.join(",")}), 6 crumbs, Escape stepped back 5 times to A`;
    } finally {
      await context.close();
    }
  });

await browser.close();
await rm(new URL(`${FOLDER}/`, workspace), { recursive: true, force: true });
for (const name of await promotedFiles())
  await rm(new URL(`examples/${name}`, workspace), { force: true });
await stat(new URL(SOURCE, workspace));
await writeFile(`${out}results.txt`, `${results.join("\n")}\n`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exitCode = 1;
}
