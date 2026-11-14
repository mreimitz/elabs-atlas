/* DG-94 P4c browser proof: dragging a process step within its lane under `layout: manual`. Run
 * from the root of an isolated checkout (it writes workspace/_pdrag/ and removes it):
 *   URL=http://127.0.0.1:5631 OUT=docs/findings/2026-10-05-dg94-process-drag/ \
 *   node tests/process-drag.mjs
 * workspace/_pdrag/ holds copies of the sales hand-off starter (auto and manual) and a small
 * three-lane process (TB and LR) with a block-style step and comments; each part resets the file
 * it uses, so parts run in any order (ONLY=a,c).
 *
 * (a) Manual: a drag inside the lane writes only that step's `position` (one line; comments and
 *     every other line unchanged), across the flow and relative to the step's cell.
 * (b) A drag far past the lane, the phase or the drawing keeps the step inside its cell and in its
 *     row; the live layout (the family on the drawn scene) has zero checkProcessGeometry errors
 *     and the DOM sits at its rects. TB and LR.
 * (c) One drag is one undo step (exact text back) and redo re-applies; Escape cancels a drag.
 * (d) Under Auto the first drag asks; Switch writes `layout: manual` and that position, Put it
 *     back writes nothing and returns the step.
 * (e) Alt+Arrow across the flow nudges the focused step, one edit per press, announced; along the
 *     flow and at the end of the range it announces instead of moving.
 * (f) Read-only views never drag: view mode, the live view, the published viewer.
 * (g) Back to Auto asks, then removes `layout: manual` and every step position.
 * (h) The published viewer draws the dragged layout exactly as the canvas.
 * (i) Light and dark (parts a, b, e, h and j run in both; dark and phone screenshots).
 * (j) Refine 1: zoomed in, a drop, a nudge and its undo keep the camera (viewport transform);
 *     the dragged step's edges are hidden while it moves and drawn once, already re-routed.
 * (k) A selection drag of one step is clamped and written; of two steps it is refused from the
 *     start (held in place, announced, nothing written).
 * (l) A held Alt+Arrow is one 16 px move; a repeated message is a new live-region node; leaving
 *     edit mode (E) mid-drag puts the step back and shows its edges.
 * (m) Refine 2, races: two quick Alt+Arrow presses, undo then redo at once, and a drag, a title
 *     edit and two quick undos each end with every step where the text puts it and every edge
 *     drawn.
 * (n) Settings, Shortcuts renders the process nudge and Esc rows.
 * (o) P4e: one compile that changes the structure and the positions together (delete a dragged
 *     step, undo the delete, rename it) leaves the canvas holding exactly the compiled nodes.
 * (p) P4e: a drag whose step is removed mid-drag (React Flow aborts it and sends no stop) leaves
 *     no gesture behind: the next Escape reaches the app and the next drag of another step writes.
 * (q) P4e, touch (CDP touch events): a two-finger touch aborts a drag; the next Escape reaches the
 *     app and the next drag writes.
 * (r) P4e, touch: Escape during a touch drag puts the step back and holds it there until the
 *     finger lifts; nothing is written.
 *
 * Screenshots carry the round (`ROUND`, default r3): `a-sales-dragged-light-r3.png`.
 */
/* global localStorage, document, process, console, CSS */
import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://127.0.0.1:5631";
const out = process.env.OUT ?? "docs/findings/2026-10-05-dg94-process-drag/";
// Findings are append-only: every screenshot carries its review round (P4e: `-r3`), so a new run
// never writes over an earlier round's picture.
const round = process.env.ROUND ?? "r3";
const shot = (name) => `${out}${name}-${round}.png`;
const dir = new URL("../workspace/_pdrag/", import.meta.url);
const scratch = "node_modules/.proc-drag/";
const sales = await readFile(
  new URL("../workspace/starters/process/sales-handoff.yaml", import.meta.url),
  "utf8",
);
const manual = (text) =>
  text.replace(/^(description: .*\n)/m, "$1layout: manual\n");
const THREE = [
  "# A small three-lane process for the P4c drag proof.",
  'diagram: "2"',
  "kind: process",
  "title: Three lanes",
  "direction: TB",
  "layout: manual",
  "lanes:",
  "  - { id: req, title: Requester }",
  "  - { id: rev, title: Reviewer }",
  "  - { id: app, title: Approver }",
  "steps:",
  "  - { id: start, type: start, title: Request, lane: req }",
  "  # the review step, written as a block",
  "  - id: review",
  "    title: Review the request # keep this comment",
  "    lane: rev",
  "  - { id: ok, type: decision, title: Approved?, lane: app }",
  "  - { id: done, type: end, title: Done, lane: req }",
  "  - { id: fix, title: Fix the request, lane: req }",
  "next:",
  "  - start -> review",
  "  - review -> ok",
  '  - ok -> done: "Yes"',
  '  - ok -> fix: "No"',
  "  - fix -> review",
  "",
].join("\n");
const FILES = {
  "sales-auto.yaml": sales,
  "sales-manual.yaml": manual(sales),
  "three.yaml": THREE,
  "three-lr.yaml": THREE.replace("direction: TB", "direction: LR"),
  // P4e (o): a step with no edge, so deleting it leaves the edges as they were.
  "three-extra.yaml": THREE.replace(
    "  - { id: fix,",
    "  - { id: extra, title: Extra check, lane: rev }\n  - { id: fix,",
  ),
};
const file = (name) => new URL(name, dir);
async function reset(name) {
  await writeFile(file(name), FILES[name]);
}
await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });
await mkdir(dir, { recursive: true });
for (const name of Object.keys(FILES)) await reset(name);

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
    if (process.env.STACK) console.log(error.stack);
  }
}

async function newPage(
  theme,
  width = 1440,
  height = 900,
  { hasTouch = false } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    acceptDownloads: true,
    hasTouch,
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
  return { context, page, problems };
}

async function openDoc(page, name, theme, { edit = true, hash = "d" } = {}) {
  await page.goto(`${base}/#${hash}/_pdrag/${name}`);
  if (hash === "d")
    await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  if (edit) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".monaco-editor").first().waitFor();
  }
  await page.waitForTimeout(1500);
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    ),
    themeValue(theme),
    "the requested theme is applied",
  );
}

async function waitForText(name, predicate, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const text = await readFile(file(name), "utf8");
    if (predicate(text)) return text;
    if (Date.now() > end) throw new Error(`${name} never changed as expected`);
    await new Promise((r) => setTimeout(r, 150));
  }
}
async function stays(name, original, ms = 2000) {
  await new Promise((r) => setTimeout(r, ms));
  assert.equal(await readFile(file(name), "utf8"), original, `${name} kept`);
}
/** The lines of `after` that differ from `before` (same line count expected). */
function changed(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  assert.equal(a.length, b.length, "no line added or removed");
  return b.filter((line, k) => line !== a[k]);
}

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
/** The step's flow position (its transform) and its drag range from the layout. */
const flowOf = (page, id) =>
  page.evaluate(async (id) => {
    const el = document.querySelector(
      `.react-flow__node[data-id="${CSS.escape(id)}"]`,
    );
    const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(el.style.transform);
    return { x: Number(m[1]), y: Number(m[2]) };
  }, id);

async function drag(page, id, dx, dy, { escape = false } = {}) {
  const box = await node(page, id).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 6 });
  if (escape) await page.keyboard.press("Escape");
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

/**
 * The live picture against the family's own layout of the drawn scene (written positions
 * included) with the browser's text metrics: geometry errors, DOM nodes away from their rects,
 * and each step's cell and drag range.
 */
const live = (page) =>
  page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { familyFor } = await import("/src/layout/families/index.ts");
    const { measureProbe } = await import("/src/layout/measure-probe.ts");
    const fam = await import("/src/layout/families/swimlane-layered.ts");
    await document.fonts.ready;
    const drawn = diagramStore.get().drawn;
    const family = familyFor("process");
    const scene = { nodes: drawn.graph.nodes, edges: drawn.graph.edges };
    const result = await family.layout(
      scene,
      family.measure(scene, measureProbe),
      { direction: drawn.process?.direction ?? "TB", collapse: [] },
    );
    const issues = fam
      .checkProcessGeometry(result.process, drawn.spec)
      .filter((i) => i.severity === "error")
      .map((i) => `${i.code}: ${i.message}`);
    const pane = document.querySelector(".react-flow");
    const mismatches = [];
    const steps = {};
    for (const s of result.process.steps) {
      const el = pane.querySelector(
        `.react-flow__node[data-id="${CSS.escape(s.id)}"]`,
      );
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      const got = m ? { x: Number(m[1]), y: Number(m[2]) } : null;
      if (
        !got ||
        Math.abs(got.x - s.rect.x) > 0.5 ||
        Math.abs(got.y - s.rect.y) > 0.5
      )
        mismatches.push(
          `${s.id}: dom ${JSON.stringify(got)} vs ${s.rect.x},${s.rect.y}`,
        );
      const drag = result.nodes.find((n) => n.id === s.id)?.data.geometry.drag;
      steps[s.id] = { rect: s.rect, cell: s.cell, drag };
    }
    return { issues, mismatches, steps, text: diagramStore.get().text };
  });
/** `live(page)` once the canvas sits at the layout (the last re-place has landed), 5 s at most. */
async function settled(page) {
  const end = Date.now() + 5000;
  for (;;) {
    const g = await live(page);
    if (g.mismatches.length === 0 || Date.now() > end) return g;
    await page.waitForTimeout(150);
  }
}
const inside = (r, c) =>
  r.x >= c.x - 0.5 &&
  r.y >= c.y - 0.5 &&
  r.x + r.width <= c.x + c.width + 0.5 &&
  r.y + r.height <= c.y + c.height + 0.5;
const status = (page) =>
  page.locator(`[data-slot="process-drag-status"]`).textContent();
async function focusCanvas(page) {
  const box = await page.locator(".react-flow__pane").first().boundingBox();
  await page.mouse.click(box.x + box.width - 40, box.y + box.height - 40);
}
const dialog = (page) =>
  page.getByRole("alertdialog").or(page.getByRole("dialog"));

// ── (a) a drag writes only that step's position ──────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(a) Manual: a drag inside the lane writes one position, ${theme}`,
    async () => {
      for (const name of ["sales-manual.yaml", "three.yaml"]) await reset(name);
      const { context, page, problems } = await newPage(theme);
      try {
        // The sales hand-off: flow-map steps.
        await openDoc(page, "sales-manual.yaml", theme);
        const before = await live(page);
        const was = before.steps.discovery;
        await drag(page, "discovery", 70, 0);
        const text = await waitForText(
          "sales-manual.yaml",
          (t) => t !== FILES["sales-manual.yaml"],
        );
        const lines = changed(FILES["sales-manual.yaml"], text);
        assert.equal(lines.length, 1, "one line changed");
        const m =
          /^ {2}- \{ id: discovery, .*, position: \{ x: (\d+) \} \}$/.exec(
            lines[0],
          );
        assert.ok(m, `the discovery line gains position: ${lines[0]}`);
        assert.equal(
          lines[0].replace(/, position: \{ x: \d+ \}/, ""),
          FILES["sales-manual.yaml"]
            .split("\n")
            .find((l) => l.includes("id: discovery,")),
          "the rest of the line is as written",
        );
        await page.waitForTimeout(1200);
        const after = await live(page);
        const now = after.steps.discovery;
        assert.equal(
          Number(m[1]),
          now.rect.x - now.cell.x,
          "x is relative to the cell",
        );
        assert.ok(now.rect.x > was.rect.x, "it moved right");
        assert.equal(now.rect.y, was.rect.y, "it kept its row");
        for (const [id, s] of Object.entries(after.steps))
          if (id !== "discovery")
            assert.deepEqual(s.rect, before.steps[id].rect, `${id} stays`);
        assert.deepEqual(after.issues, [], "no geometry error");
        assert.deepEqual(after.mismatches, [], "the DOM sits at the layout");
        await page.screenshot({ path: shot(`a-sales-dragged-${theme}`) });
        // The three-lane file: a block-style step with comments.
        await openDoc(page, "three.yaml", theme);
        const t0 = await live(page);
        await drag(page, "done", -60, 0);
        const three = await waitForText(
          "three.yaml",
          (t) => t !== FILES["three.yaml"],
        );
        const added = three
          .split("\n")
          .filter((l) => !FILES["three.yaml"].split("\n").includes(l));
        assert.deepEqual(
          added.map((l) => l.replace(/\d+/, "N")),
          [
            "  - { id: done, type: end, title: Done, lane: req, position: { x: N } }",
          ],
        );
        assert.ok(
          three.includes("# keep this comment") &&
            three.startsWith("# A small"),
        );
        await page.waitForTimeout(1200);
        const t1 = await live(page);
        assert.ok(t1.steps.done.rect.x < t0.steps.done.rect.x, "moved left");
        assert.deepEqual(t1.issues, []);
        assert.deepEqual(problems, []);
        return `discovery +${now.rect.x - was.rect.x}px (x: ${m[1]}), done ${t1.steps.done.rect.x - t0.steps.done.rect.x}px; one line each`;
      } finally {
        await context.close();
      }
    },
  );

// ── (b) far drags stay in the cell and the row ───────────────────────────────────────
for (const theme of ["light", "dark"])
  for (const name of ["sales-manual.yaml", "three-lr.yaml"])
    await check(
      `(b) ${name}: drags far past the lane stay in the cell and row, ${theme}`,
      async () => {
        await reset(name);
        const { context, page, problems } = await newPage(theme);
        try {
          await openDoc(page, name, theme);
          const ids =
            name === "sales-manual.yaml"
              ? ["proposal", "tech-discovery", "provision", "merge"]
              : ["review", "fix", "ok"];
          const notes = [];
          for (const [k, id] of ids.entries()) {
            const before = await settled(page);
            const s0 = before.steps[id];
            const far = k % 2 === 0 ? [2400, -1600] : [-2400, 1600];
            const text0 = await readFile(file(name), "utf8");
            await drag(page, id, far[0], far[1]);
            await page.waitForTimeout(400);
            const text = await readFile(file(name), "utf8");
            await page.waitForTimeout(1200);
            const after = await live(page);
            const s1 = after.steps[id];
            assert.ok(inside(s1.rect, s1.cell), `${id} inside its cell`);
            const lr = name.includes("lr");
            assert.equal(
              lr ? s1.rect.x : s1.rect.y,
              lr ? s0.rect.x : s0.rect.y,
              `${id} kept its row`,
            );
            // The drop is the edge of its range.
            const across = lr ? "y" : "x";
            const edge =
              far[lr ? 1 : 0] > 0 ? s0.drag.max[across] : s0.drag.min[across];
            assert.equal(
              s1.rect[across],
              edge,
              `${id} at the edge of its range`,
            );
            assert.deepEqual(after.issues, [], `${id}: no geometry error`);
            assert.deepEqual(
              after.mismatches,
              [],
              `${id}: the DOM sits at the layout`,
            );
            if (text !== text0) assert.equal(changed(text0, text).length, 1);
            notes.push(`${id} ${s1.rect[across] - s0.rect[across]}px`);
          }
          await page.screenshot({
            path: shot(`b-${name.replace(".yaml", "")}-${theme}`),
          });
          assert.deepEqual(problems, []);
          return notes.join(", ");
        } finally {
          await context.close();
        }
      },
    );

// ── (c) undo, redo, Escape ───────────────────────────────────────────────────────────
await check(
  "(c) one drag is one undo step; redo re-applies; Escape cancels",
  async () => {
    await reset("sales-manual.yaml");
    const original = FILES["sales-manual.yaml"];
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "sales-manual.yaml", "light");
      const start = await flowOf(page, "proposal");
      // Escape mid-drag: back where it was, nothing written, no question.
      await drag(page, "proposal", 60, 0, { escape: true });
      await page.waitForTimeout(500);
      assert.deepEqual(
        await flowOf(page, "proposal"),
        start,
        "Escape put it back",
      );
      assert.equal(await dialog(page).count(), 0);
      await stays("sales-manual.yaml", original, 1500);
      assert.equal(await status(page), "Move cancelled.");
      // One drag, one undo step.
      await drag(page, "proposal", 60, 0);
      const moved = await waitForText(
        "sales-manual.yaml",
        (t) => t !== original,
      );
      await page.waitForTimeout(1200);
      const dropped = await flowOf(page, "proposal");
      assert.ok(dropped.x > start.x);
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("sales-manual.yaml", (t) => t === original);
      await page.waitForTimeout(1200);
      assert.deepEqual(
        await flowOf(page, "proposal"),
        start,
        "undone in the drawing",
      );
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await waitForText("sales-manual.yaml", (t) => t === moved);
      await page.waitForTimeout(1200);
      assert.deepEqual(await flowOf(page, "proposal"), dropped, "redone");
      assert.deepEqual(problems, []);
      return `Escape kept the text; undo restored it exactly; redo re-applied (+${dropped.x - start.x}px)`;
    } finally {
      await context.close();
    }
  },
);

// ── (d) the first-drag question under Auto ───────────────────────────────────────────
await check(
  "(d) under Auto the first drag asks; both answers resolve it",
  async () => {
    await reset("sales-auto.yaml");
    const original = FILES["sales-auto.yaml"];
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "sales-auto.yaml", "light");
      const start = await flowOf(page, "discovery");
      // Put it back: nothing written, the step returns.
      await drag(page, "discovery", 70, 0);
      await dialog(page).first().waitFor();
      const said = await dialog(page).first().textContent();
      assert.match(said, /Switch to manual layout\?/);
      assert.match(said, /slide a step across its lane/);
      assert.match(said, /layout: manual and that step's position/);
      await page.screenshot({ path: shot("d-question-light") });
      await page.getByRole("button", { name: "Put it back" }).click();
      await page.waitForTimeout(600);
      assert.deepEqual(await flowOf(page, "discovery"), start, "put back");
      await stays("sales-auto.yaml", original, 1500);
      // Switch: `layout: manual` and that step's position, one edit.
      await drag(page, "discovery", 70, 0);
      await dialog(page).first().waitFor();
      await page.getByRole("button", { name: "Switch to manual" }).click();
      const text = await waitForText("sales-auto.yaml", (t) => t !== original);
      const added = text
        .split("\n")
        .filter((l) => !original.split("\n").includes(l));
      assert.equal(added.length, 2, "two lines differ");
      assert.equal(added[0], "layout: manual");
      assert.match(added[1], /id: discovery,.*position: \{ x: \d+ \}/);
      assert.match(text, /^description: .*\nlayout: manual\n/m);
      await page.waitForTimeout(1200);
      const g = await live(page);
      assert.ok(
        g.steps.discovery.rect.x > start.x,
        "kept where it was dropped",
      );
      assert.deepEqual(g.issues, []);
      // One undo step takes both lines back.
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("sales-auto.yaml", (t) => t === original);
      assert.deepEqual(problems, []);
      return "Put it back wrote nothing; Switch wrote layout: manual + one position in one undo step";
    } finally {
      await context.close();
    }
  },
);

// ── (e) Alt+Arrow ────────────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(e) Alt+Arrow nudges the focused step across its lane, announced, ${theme}`,
    async () => {
      await reset("three.yaml");
      const { context, page, problems } = await newPage(theme);
      try {
        await openDoc(page, "three.yaml", theme);
        const g0 = await live(page);
        const s0 = g0.steps.fix;
        await node(page, "fix").focus();
        // A plain arrow does nothing.
        await page.keyboard.press("ArrowRight");
        await stays("three.yaml", FILES["three.yaml"], 800);
        // Alt+Right across the flow: one edit, announced.
        await page.keyboard.press("Alt+ArrowRight");
        const one = await waitForText(
          "three.yaml",
          (t) => t !== FILES["three.yaml"],
        );
        assert.match(one, /id: fix, .*position: \{ x: \d+ \}/);
        await page.waitForFunction(() =>
          document
            .querySelector(`[data-slot="process-drag-status"]`)
            ?.textContent?.startsWith("Fix the request moved:"),
        );
        const said = await status(page);
        assert.match(
          said,
          /^Fix the request moved: \d+ px from the left of the Requester lane\.$/,
        );
        await page.waitForTimeout(1000);
        const g1 = await live(page);
        const delta = g1.steps.fix.rect.x - s0.rect.x;
        assert.ok(delta > 0 && delta <= 16, `moved ${delta}px`);
        assert.equal(g1.steps.fix.rect.y, s0.rect.y);
        // Each press is one undo step.
        await page.keyboard.press("Alt+ArrowRight");
        const two = await waitForText("three.yaml", (t) => t !== one);
        await focusCanvas(page);
        await page.keyboard.press("ControlOrMeta+z");
        await waitForText("three.yaml", (t) => t === one);
        await page.waitForTimeout(1200);
        // Along the flow: announced, not moved.
        await node(page, "fix").focus();
        await page.keyboard.press("Alt+ArrowUp");
        await page.waitForFunction(() =>
          /keeps its place along the flow/.test(
            document.querySelector(`[data-slot="process-drag-status"]`)
              ?.textContent ?? "",
          ),
        );
        await stays("three.yaml", one, 800);
        // At the end of its range: announced, not moved.
        for (let k = 0; k < 40; k++) await page.keyboard.press("Alt+ArrowLeft");
        await page.waitForFunction(() =>
          /as far as it can go/.test(
            document.querySelector(`[data-slot="process-drag-status"]`)
              ?.textContent ?? "",
          ),
        );
        await page.waitForTimeout(1500);
        const g2 = await live(page);
        assert.equal(
          g2.steps.fix.rect.x,
          g2.steps.fix.drag.min.x,
          "stopped at its range",
        );
        assert.deepEqual(g2.issues, []);
        assert.equal(
          await page.evaluate(
            () =>
              document.activeElement?.closest(".react-flow__node")?.dataset.id,
          ),
          "fix",
          "focus stays on the step",
        );
        void two;
        assert.deepEqual(problems, []);
        return `+${delta}px per press, announced "${said}"`;
      } finally {
        await context.close();
      }
    },
  );

// ── (f) read-only views ──────────────────────────────────────────────────────────────
await check(
  "(f) view mode, the live view and the published viewer never drag",
  async () => {
    await reset("sales-manual.yaml");
    const original = FILES["sales-manual.yaml"];
    const { context, page, problems } = await newPage("light");
    try {
      for (const hash of ["d", "v"]) {
        await openDoc(page, "sales-manual.yaml", "light", {
          edit: false,
          hash,
        });
        const start = await flowOf(page, "discovery");
        await drag(page, "discovery", 80, 0);
        await page.waitForTimeout(600);
        assert.deepEqual(
          await flowOf(page, "discovery"),
          start,
          `${hash}: did not move`,
        );
        assert.equal(await dialog(page).count(), 0, `${hash}: no question`);
        await page.keyboard.press("Alt+ArrowRight");
        await page.waitForTimeout(300);
      }
      await stays("sales-manual.yaml", original, 1200);
      // The published viewer.
      await openDoc(page, "sales-manual.yaml", "light", { edit: false });
      const published = `${scratch}f-sales.atlas.html`;
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const downloading = page.waitForEvent("download", { timeout: 120000 });
      await page
        .getByRole("menuitem", { name: "Interactive HTML", exact: true })
        .click();
      await (await downloading).saveAs(published);
      const view = await context.newPage();
      await view.goto(pathToFileURL(published).href);
      await view.locator(".react-flow__node:visible").first().waitFor();
      await view.waitForTimeout(2000);
      const start = await flowOf(view, "discovery");
      await drag(view, "discovery", 80, 0);
      await view.waitForTimeout(600);
      assert.deepEqual(
        await flowOf(view, "discovery"),
        start,
        "viewer: did not move",
      );
      assert.equal(await dialog(view).count(), 0);
      assert.deepEqual(problems, []);
      return "view mode, #v/ live view and the offline viewer: the step stays, nothing written, no question";
    } finally {
      await context.close();
    }
  },
);

// ── (g) back to Auto removes the positions ───────────────────────────────────────────
await check(
  "(g) back to Auto asks, then removes layout: manual and every position",
  async () => {
    await reset("sales-manual.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "sales-manual.yaml", "light");
      await drag(page, "discovery", 70, 0);
      const one = await waitForText(
        "sales-manual.yaml",
        (t) => t !== FILES["sales-manual.yaml"],
      );
      await page.waitForTimeout(1200);
      await drag(page, "provision", -60, 0);
      await waitForText(
        "sales-manual.yaml",
        (t) => t !== one && (t.match(/position:/g) ?? []).length === 2,
      );
      await page.waitForTimeout(1000);
      await page.getByRole("radio", { name: "Auto layout mode" }).click();
      await dialog(page).first().waitFor();
      assert.match(
        await dialog(page).first().textContent(),
        /Switch to auto layout\?/,
      );
      await page.getByRole("button", { name: "Remove positions" }).click();
      const text = await waitForText("sales-manual.yaml", (t) => t === sales);
      assert.equal(text, sales, "exactly the starter again");
      await page.waitForTimeout(1500);
      const g = await live(page);
      assert.deepEqual(g.issues, []);
      assert.deepEqual(g.mismatches, []);
      assert.deepEqual(problems, []);
      return "two positions and layout: manual removed; text equals the starter";
    } finally {
      await context.close();
    }
  },
);

// ── (h) the published viewer equals the canvas after a drag ──────────────────────────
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
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      labels: [
        ...document.querySelectorAll(`[data-slot="proc-next-label"]`),
      ].map((l) => [l.dataset.edgeId, l.textContent, l.style.transform]),
    };
  });
for (const theme of ["light", "dark"])
  await check(
    `(h) the published viewer draws the dragged layout as the canvas, ${theme}`,
    async () => {
      await reset("sales-manual.yaml");
      const { context, page, problems } = await newPage(theme);
      try {
        await openDoc(page, "sales-manual.yaml", theme);
        await drag(page, "discovery", 70, 0);
        const one = await waitForText(
          "sales-manual.yaml",
          (t) => t !== FILES["sales-manual.yaml"],
        );
        await page.waitForTimeout(1200);
        await drag(page, "kickoff", -70, 0);
        await waitForText("sales-manual.yaml", (t) => t !== one);
        await page.waitForTimeout(1500);
        await openDoc(page, "sales-manual.yaml", theme, { edit: false });
        const author = await pictureModel(page);
        await page.screenshot({ path: shot(`h-canvas-${theme}`) });
        const published = `${scratch}h-sales-${theme}.atlas.html`;
        await page.getByRole("button", { name: "Export", exact: true }).click();
        const downloading = page.waitForEvent("download", { timeout: 120000 });
        await page
          .getByRole("menuitem", { name: "Interactive HTML", exact: true })
          .click();
        await (await downloading).saveAs(published);
        const html = await readFile(published, "utf8");
        assert.match(html, /position/, "the position is published");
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
        await view.goto(url);
        await view.locator(".react-flow__node:visible").first().waitFor();
        await view.waitForTimeout(2500);
        const model = await pictureModel(view);
        assert.deepEqual(model, author, "viewer DOM picture == canvas");
        await view.screenshot({ path: shot(`h-viewer-${theme}`) });
        assert.deepEqual(external, [], "no network request from the file");
        await viewer.close();
        // Phone width, view mode.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(1200);
        await page.screenshot({ path: shot(`i-phone-${theme}-390`) });
        assert.deepEqual(problems, []);
        return `${model.nodes.length} nodes, ${model.edges.length} edges; viewer == canvas`;
      } finally {
        await context.close();
      }
    },
  );

// ── Refine round 1: camera, edges, selection drags, held keys, edit mode ─────────────
const viewportOf = (page) =>
  page.evaluate(
    () => document.querySelector(".react-flow__viewport")?.style.transform,
  );
async function zoomIn(page) {
  const zoom = page.locator(`[data-slot="zoom-controls"] button`).first();
  await zoom.click();
  await zoom.click();
  await page.waitForTimeout(600);
}
/**
 * Records, frame by frame from now, every path each of `ids` is drawn with (a hidden edge is not
 * in the DOM). `stop()` returns the paths seen per edge.
 */
async function watchEdges(page, ids) {
  await page.evaluate((ids) => {
    const seen = Object.fromEntries(ids.map((id) => [id, []]));
    window.__edgeWatch = { seen, on: true };
    const tick = () => {
      if (!window.__edgeWatch.on) return;
      for (const id of ids) {
        const d = document
          .querySelector(
            `.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`,
          )
          ?.getAttribute("d");
        const list = seen[id];
        if (d && list[list.length - 1] !== d) list.push(d);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, ids);
  return () =>
    page.evaluate(() => {
      window.__edgeWatch.on = false;
      return window.__edgeWatch.seen;
    });
}

for (const theme of ["light", "dark"])
  await check(
    `(j) a drop and a nudge keep the camera; edges come back only re-routed, ${theme}`,
    async () => {
      await reset("sales-manual.yaml");
      const { context, page, problems } = await newPage(theme);
      try {
        await openDoc(page, "sales-manual.yaml", theme);
        await zoomIn(page);
        const camera = await viewportOf(page);
        // A drop: the edges of the step are hidden while it moves and reappear only with their
        // new routes; the camera stays.
        const edges = ["opportunity->discovery", "discovery->qualified"];
        const before = await page.evaluate(
          (ids) =>
            ids.map((id) =>
              document
                .querySelector(
                  `.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`,
                )
                ?.getAttribute("d"),
            ),
          edges,
        );
        const box = await node(page, "discovery").boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(
          box.x + box.width / 2 + 30,
          box.y + box.height / 2,
          {
            steps: 4,
          },
        );
        assert.equal(
          await page
            .locator(`.react-flow__edge[data-id="discovery->qualified"]`)
            .count(),
          0,
          "hidden while dragging",
        );
        const stop = await watchEdges(page, edges);
        await page.mouse.up();
        await waitForText(
          "sales-manual.yaml",
          (t) => t !== FILES["sales-manual.yaml"],
        );
        await page.waitForTimeout(1500);
        const seen = await stop();
        for (const [k, id] of edges.entries()) {
          assert.equal(
            seen[id].length,
            1,
            `${id} drawn with one path after the drop: ${seen[id].length}`,
          );
          assert.notEqual(seen[id][0], before[k], `${id} re-routed`);
        }
        assert.equal(
          await viewportOf(page),
          camera,
          "the drop kept the camera",
        );
        // A nudge keeps it too.
        await node(page, "proposal").focus();
        const one = await readFile(file("sales-manual.yaml"), "utf8");
        await page.keyboard.press("Alt+ArrowLeft");
        await waitForText("sales-manual.yaml", (t) => t !== one);
        await page.waitForTimeout(1500);
        assert.equal(
          await viewportOf(page),
          camera,
          "the nudge kept the camera",
        );
        // Undo re-places without a fit as well.
        await page.keyboard.press("ControlOrMeta+z");
        await waitForText("sales-manual.yaml", (t) => t === one);
        await page.waitForTimeout(1500);
        assert.equal(await viewportOf(page), camera, "undo kept the camera");
        const g = await live(page);
        assert.deepEqual(g.issues, []);
        assert.deepEqual(g.mismatches, [], "the re-place sits at the layout");
        await page.screenshot({ path: shot(`j-camera-${theme}`) });
        assert.deepEqual(problems, []);
        return `camera ${camera}; edges drawn once each, re-routed`;
      } finally {
        await context.close();
      }
    },
  );

await check(
  "(k) a selection drag of one step is clamped and written; of two steps it is refused",
  async () => {
    await reset("three.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "three.yaml", "light");
      const fix0 = await live(page);
      // Shift + drag on the pane boxes `fix` alone; dragging the selection moves it.
      const r = await node(page, "fix").boundingBox();
      await page.keyboard.down("Shift");
      await page.mouse.move(r.x - 12, r.y - 12);
      await page.mouse.down();
      await page.mouse.move(r.x + r.width + 12, r.y + r.height + 12, {
        steps: 6,
      });
      await page.mouse.up();
      await page.keyboard.up("Shift");
      const rect = page.locator(".react-flow__nodesselection-rect");
      await rect.waitFor();
      const s = await rect.boundingBox();
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        s.x + s.width / 2 + 2000,
        s.y + s.height / 2 + 300,
        {
          steps: 8,
        },
      );
      await page.mouse.up();
      const one = await waitForText(
        "three.yaml",
        (t) => t !== FILES["three.yaml"],
      );
      assert.equal(changed(FILES["three.yaml"], one).length, 1);
      assert.match(one, /id: fix, .*position: \{ x: \d+ \}/);
      await page.waitForTimeout(1500);
      const g = await live(page);
      assert.equal(
        g.steps.fix.rect.x,
        fix0.steps.fix.drag.max.x,
        "clamped to its range",
      );
      assert.equal(g.steps.fix.rect.y, fix0.steps.fix.rect.y, "kept its row");
      assert.deepEqual(g.issues, []);
      // Two steps: refused from the start, nothing moves, nothing is written.
      await page.reload();
      await page.locator(".react-flow__node:visible").first().waitFor();
      const edit = page.getByRole("button", { name: "Edit", exact: true });
      if (await edit.count()) await edit.click();
      await page.locator(".monaco-editor").first().waitFor();
      await page.waitForTimeout(1500);
      const a = await node(page, "done").boundingBox();
      const b = await node(page, "fix").boundingBox();
      // From below-right (clear of the edges that come into the row from above) to top-left.
      await page.keyboard.down("Shift");
      await page.mouse.move(
        Math.max(a.x + a.width, b.x + b.width) + 10,
        Math.max(a.y + a.height, b.y + b.height) + 10,
      );
      await page.mouse.down();
      await page.mouse.move(Math.min(a.x, b.x) - 6, Math.min(a.y, b.y) - 6, {
        steps: 6,
      });
      await page.mouse.up();
      await page.keyboard.up("Shift");
      const start0 = await flowOf(page, "done");
      const s2 = await rect.boundingBox();
      await page.mouse.move(s2.x + s2.width / 2, s2.y + s2.height / 2);
      await page.mouse.down();
      await page.mouse.move(s2.x + s2.width / 2 + 80, s2.y + s2.height / 2, {
        steps: 4,
      });
      assert.deepEqual(
        await flowOf(page, "done"),
        start0,
        "held in place while dragged",
      );
      assert.equal(await status(page), "Drag one step at a time.");
      await page.mouse.up();
      await stays("three.yaml", one, 1500);
      assert.deepEqual(await flowOf(page, "done"), start0);
      assert.deepEqual(problems, []);
      return `one step: clamped to ${g.steps.fix.rect.x}; two steps: refused, nothing written`;
    } finally {
      await context.close();
    }
  },
);

await check(
  "(l) a held Alt+Arrow is one move; a repeated message is announced again; leaving edit mode mid-drag puts the step back",
  async () => {
    await reset("three.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "three.yaml", "light");
      const g0 = await live(page);
      await node(page, "fix").focus();
      // Held: one keydown, then repeats.
      await page.keyboard.down("Alt");
      for (let k = 0; k < 6; k++) await page.keyboard.down("ArrowRight");
      await page.keyboard.up("ArrowRight");
      await page.keyboard.up("Alt");
      const one = await waitForText(
        "three.yaml",
        (t) => t !== FILES["three.yaml"],
      );
      await stays("three.yaml", one, 1500);
      const g1 = await live(page);
      assert.equal(
        g1.steps.fix.rect.x - g0.steps.fix.rect.x,
        16,
        "one move of 16 px",
      );
      // The same words twice are a new node twice, so they are read twice.
      await node(page, "fix").focus();
      await page.keyboard.press("Alt+ArrowUp");
      await page.waitForFunction(() =>
        /keeps its place along the flow/.test(
          document.querySelector(`[data-slot="process-drag-status"]`)
            ?.textContent ?? "",
        ),
      );
      await page.evaluate(() => {
        window.__said = document.querySelector(
          `[data-slot="process-drag-status"] span`,
        );
      });
      await page.keyboard.press("Alt+ArrowUp");
      await page.waitForTimeout(300);
      assert.equal(
        await page.evaluate(
          () =>
            document.querySelector(`[data-slot="process-drag-status"] span`) !==
              window.__said &&
            /keeps its place/.test(
              document.querySelector(`[data-slot="process-drag-status"] span`)
                ?.textContent ?? "",
            ),
        ),
        true,
        "a new text node for the repeated message",
      );
      // Leaving edit mode mid-drag: the step goes back, its edges come back, nothing is written.
      const start = await flowOf(page, "review");
      const box = await node(page, "review").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 40,
        box.y + box.height / 2,
        {
          steps: 4,
        },
      );
      assert.notDeepEqual(await flowOf(page, "review"), start, "moving");
      await page.keyboard.press("e");
      await page.waitForTimeout(600);
      await page.mouse.up();
      await page.waitForTimeout(800);
      assert.deepEqual(await flowOf(page, "review"), start, "put back");
      assert.equal(
        await page
          .locator(`.react-flow__edge[data-id="start->review"]`)
          .count(),
        1,
        "its edges are shown again",
      );
      await stays("three.yaml", one, 1200);
      assert.deepEqual(problems, []);
      return "held key: one 16 px move; repeated message re-announced; Done mid-drag restored the step";
    } finally {
      await context.close();
    }
  },
);

// ── Refine round 2: races between edits and re-places; Settings lists the keys ────────
/** An undoable text edit, as the canvas makes one (`editActions.applyEdit`). */
const applyText = (page, from, to) =>
  page.evaluate(
    async ({ from, to }) => {
      const { editActions } = await import("/src/state/diagram-store.ts");
      if (
        !editActions.applyEdit((text) =>
          text.includes(from) ? text.replace(from, to) : null,
        )
      )
        throw Error(`Could not apply ${from}`);
    },
    { from, to },
  );
/**
 * The canvas has come to rest on the text: every step sits where the family lays the drawn text
 * out, and every edge of that layout is drawn (none left hidden). Polls for up to 6 s.
 */
async function restsOnText(page, name) {
  const end = Date.now() + 6000;
  let g;
  let drawn = 0;
  for (;;) {
    g = await live(page);
    drawn = await page.locator(".react-flow__edge").count();
    const want = await page.evaluate(async () => {
      const { diagramStore } = await import("/src/state/diagram-store.ts");
      return diagramStore.get().drawn.graph.edges.length;
    });
    if ((g.mismatches.length === 0 && drawn === want) || Date.now() > end) {
      assert.deepEqual(g.mismatches, [], "every step where the text puts it");
      assert.equal(drawn, want, "every edge drawn");
      break;
    }
    await page.waitForTimeout(150);
  }
  assert.equal(
    g.text,
    await readFile(file(name), "utf8"),
    "the canvas compiled the file",
  );
  assert.deepEqual(g.issues, []);
  return g;
}

await check(
  "(m) races: two quick Alt+→, undo then redo at once, and undo of a title edit then of a drag all end on the text",
  async () => {
    await reset("sales-manual.yaml");
    const original = FILES["sales-manual.yaml"];
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "sales-manual.yaml", "light");
      // Two presses, the second before the first re-place has landed.
      const g0 = await restsOnText(page, "sales-manual.yaml");
      await node(page, "proposal").focus();
      await page.keyboard.press("Alt+ArrowRight");
      await page.keyboard.press("Alt+ArrowRight");
      const two = await waitForText(
        "sales-manual.yaml",
        (t) =>
          /id: proposal, .*position: \{ x: \d+ \}/.test(t) &&
          Number(/id: proposal, .*position: \{ x: (\d+) \}/.exec(t)[1]) ===
            g0.steps.proposal.rect.x - g0.steps.proposal.cell.x + 32,
      );
      const g1 = await restsOnText(page, "sales-manual.yaml");
      assert.equal(
        g1.steps.proposal.rect.x,
        g0.steps.proposal.rect.x + 32,
        "both moves drawn",
      );
      // Undo and redo at once: the canvas ends on the redone text.
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await waitForText("sales-manual.yaml", (t) => t === two);
      await page.waitForTimeout(300);
      const g2 = await restsOnText(page, "sales-manual.yaml");
      assert.equal(g2.steps.proposal.rect.x, g1.steps.proposal.rect.x);
      // A drag, a title edit, then undo twice at once: the title's full layout and the drag's
      // undo race; the canvas ends on the original text.
      await reset("sales-manual.yaml");
      await openDoc(page, "sales-manual.yaml", "light", { edit: false });
      const edit = page.getByRole("button", { name: "Edit", exact: true });
      if (await edit.count()) await edit.click();
      await page.waitForTimeout(1500);
      await drag(page, "discovery", 70, 0);
      const dragged = await waitForText(
        "sales-manual.yaml",
        (t) => t !== original,
      );
      await restsOnText(page, "sales-manual.yaml");
      await applyText(
        page,
        "title: Sign the contract,",
        "title: Sign the contract today,",
      );
      await waitForText("sales-manual.yaml", (t) => t !== dragged);
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("sales-manual.yaml", (t) => t === original);
      await page.waitForTimeout(300);
      const g3 = await restsOnText(page, "sales-manual.yaml");
      assert.equal(
        g3.steps.discovery.rect.x,
        g0.steps.discovery.rect.x,
        "the drag is undone",
      );
      await page.screenshot({ path: shot("m-races-light") });
      assert.deepEqual(problems, []);
      return "double nudge +32 px drawn; undo+redo on the redone text; title undo + drag undo on the original; every edge drawn";
    } finally {
      await context.close();
    }
  },
);

await check(
  "(n) Settings lists the process nudge and Esc under its shortcuts",
  async () => {
    const { context, page, problems } = await newPage("light");
    try {
      await page.goto(`${base}/#home`);
      await page
        .getByRole("button", { name: /Local workspace Not signed in/ })
        .click();
      await page.getByRole("menuitem", { name: "Settings" }).click();
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.waitFor();
      await settings.getByRole("tab", { name: "Shortcuts" }).click();
      for (const label of [
        /Slide the focused process step 16 px across its lane/,
        /While dragging a process step: put it back, nothing is written/,
      ])
        assert.equal(
          (await settings.getByText(label).count()) > 0,
          true,
          String(label),
        );
      await settings.screenshot({
        path: shot("n-settings-shortcuts-light"),
      });
      assert.deepEqual(problems, []);
      return "both rows rendered in Settings, Shortcuts";
    } finally {
      await context.close();
    }
  },
);

// ── Refine round 3 (P4e): structure and positions together; gestures React Flow aborts ─────
/** Replace the whole text in one undoable edit, as the canvas makes one. */
const setText = (page, next) =>
  page.evaluate(async (next) => {
    const { editActions } = await import("/src/state/diagram-store.ts");
    if (!editActions.applyEdit(() => next)) throw Error("Could not apply");
  }, next);
/** The node ids the canvas holds against the ids the drawn compile has, and whether it is fresh. */
const nodeSets = (page) =>
  page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const s = diagramStore.get();
    return {
      want: s.drawn.graph.nodes.map((n) => n.id).sort(),
      got: [...document.querySelectorAll(".react-flow__node[data-id]")]
        .map((el) => el.dataset.id)
        .sort(),
      fresh: s.drawn === s.compiled,
    };
  });
/** Waits (5 s at most) until the canvas holds exactly the compiled nodes, then asserts it. */
async function holdsCompiled(page, label) {
  const end = Date.now() + 5000;
  for (;;) {
    const sets = await nodeSets(page);
    if (
      (sets.fresh && JSON.stringify(sets.got) === JSON.stringify(sets.want)) ||
      Date.now() > end
    ) {
      assert.equal(sets.fresh, true, `${label}: the canvas drew the compile`);
      assert.deepEqual(sets.got, sets.want, `${label}: the compiled node set`);
      return sets;
    }
    await page.waitForTimeout(150);
  }
}
/** Counts Escape presses that reach a bubbling window listener (nothing swallowed them). */
const countEscapes = (page) =>
  page.evaluate(() => {
    window.__escapes = 0;
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") window.__escapes += 1;
    });
  });
const escapes = (page) => page.evaluate(() => window.__escapes);
/** Escape reached the shell: it left edit mode (the keymap's "Back out"). Then edit again. */
async function leftEditAndBack(page) {
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  await edit.waitFor({ timeout: 3000 });
  await edit.click();
  await page.locator(".monaco-editor").first().waitFor();
  await page.waitForTimeout(800);
}
const center = async (page, id) => {
  const box = await node(page, id).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** THREE (or a dragged copy) without the `done` step and the edge into it: one valid edit. */
const withoutDone = (text) =>
  text
    .replace(/ {2}- \{ id: done, [^\n]*\n/, "")
    .replace('  - ok -> done: "Yes"\n', "");

await check(
  "(o) structure and positions in one compile: delete a dragged step, undo, rename, paste",
  async () => {
    const { context, page, problems } = await newPage("light");
    const notes = [];
    try {
      // `extra` has no edge: its delete leaves the edges as they were, so the canvas's old nodes
      // with the new edges are still the prepared structure (the case a re-place could commit).
      // `done` has one, removed with it.
      for (const [name, id, cut] of [
        [
          "three-extra.yaml",
          "extra",
          (t) => t.replace(/ {2}- \{ id: extra, [^\n]*\n/, ""),
        ],
        ["three.yaml", "done", withoutDone],
      ]) {
        await reset(name);
        await openDoc(page, name, "light");
        await restsOnText(page, name);
        await drag(page, id, 60, 0);
        const has = new RegExp(`id: ${id}, .*position: \\{ x: \\d+ \\}`);
        const dragged = await waitForText(name, (t) => has.test(t));
        await restsOnText(page, name);
        // Delete it: the structure and the positions change in the same compile.
        const deleted = cut(dragged);
        assert.notEqual(deleted, dragged);
        await setText(page, deleted);
        await waitForText(name, (t) => t === deleted);
        const a = await holdsCompiled(page, `${id} deleted`);
        assert.equal(a.got.includes(id), false, "the deleted step is gone");
        await restsOnText(page, name);
        // Undo restores it, position and all.
        await focusCanvas(page);
        await page.keyboard.press("ControlOrMeta+z");
        await waitForText(name, (t) => t === dragged);
        const b = await holdsCompiled(page, `${id} undo-restored`);
        assert.equal(b.got.includes(id), true, "the restored step is drawn");
        await restsOnText(page, name);
        // Rename it: a new id with the same position, the old id gone.
        const renamed = dragged
          .replace(`{ id: ${id},`, "{ id: renamed,")
          .replace(`-> ${id}:`, "-> renamed:");
        await setText(page, renamed);
        await waitForText(name, (t) => t === renamed);
        const c = await holdsCompiled(page, `${id} renamed`);
        assert.equal(c.got.includes(id), false, "the old id is gone");
        assert.equal(c.got.includes("renamed"), true, "the new id is drawn");
        const g = await restsOnText(page, name);
        assert.ok(g.steps.renamed, "laid out with its position");
        // Paste a new title and another position over it in one edit.
        const pasted = renamed.replace(
          /(\{ id: renamed, [^\n]*?title: )[^,]+(,[^\n]*position: \{ x: )\d+/,
          "$1Pasted step$232",
        );
        assert.notEqual(pasted, renamed);
        await setText(page, pasted);
        await waitForText(name, (t) => t === pasted);
        await holdsCompiled(page, `${id} pasted`);
        await restsOnText(page, name);
        assert.equal(
          await node(page, "renamed").getByText("Pasted step").count(),
          1,
          "the pasted title is drawn",
        );
        notes.push(`${id}: deleted, restored, renamed, pasted`);
      }
      await page.screenshot({ path: shot("o-structure-light") });
      assert.deepEqual(problems, []);
      return `${notes.join("; ")}: every time the compiled node set, at the family's rects`;
    } finally {
      await context.close();
    }
  },
);

await check(
  "(p) a drag aborted by removing its step leaves no gesture: Escape reaches the app, the next drag writes",
  async () => {
    await reset("three.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "three.yaml", "light");
      await restsOnText(page, "three.yaml");
      await countEscapes(page);
      const at = await center(page, "done");
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 30, at.y, { steps: 4 });
      // The dragged step goes away mid-drag (React Flow aborts the drag: no stop event).
      const deleted = withoutDone(FILES["three.yaml"]);
      await setText(page, deleted);
      await waitForText("three.yaml", (t) => t === deleted);
      await page.waitForFunction(
        () => !document.querySelector(`.react-flow__node[data-id="done"]`),
      );
      await page.mouse.move(at.x + 60, at.y, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      await focusCanvas(page);
      await page.keyboard.press("Escape");
      assert.equal(await escapes(page), 1, "Escape reached the app");
      await leftEditAndBack(page);
      // Another step drags and writes; nothing is refused.
      await restsOnText(page, "three.yaml");
      await drag(page, "fix", 40, 0);
      const next = await waitForText("three.yaml", (t) =>
        /id: fix, .*position: \{ x: \d+ \}/.test(t),
      );
      assert.equal(changed(deleted, next).length, 1, "one line written");
      assert.notEqual(await status(page), "Drag one step at a time.");
      await restsOnText(page, "three.yaml");
      assert.deepEqual(problems, []);
      return "Escape not swallowed; the next drag wrote one line";
    } finally {
      await context.close();
    }
  },
);

/** A touch-enabled page on `three.yaml` and a CDP touch sender (`touch(type, points)`). */
async function touchPage() {
  await reset("three.yaml");
  const opened = await newPage("light", 1440, 900, { hasTouch: true });
  await openDoc(opened.page, "three.yaml", "light");
  await restsOnText(opened.page, "three.yaml");
  const cdp = await opened.context.newCDPSession(opened.page);
  const touch = (type, points) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(({ x, y }, id) => ({ x, y, id })),
    });
  return { ...opened, touch };
}

await check(
  "(q) touch: a two-finger touch aborts a drag and leaves no gesture: Escape reaches the app, the next drag writes",
  async () => {
    const { context, page, problems, touch } = await touchPage();
    try {
      await countEscapes(page);
      // A two-finger touch aborts the drag of `fix` (React Flow sends no stop).
      const f = await center(page, "fix");
      await touch("touchStart", [f]);
      for (let k = 1; k <= 4; k++)
        await touch("touchMove", [{ x: f.x + 8 * k, y: f.y }]);
      // The second finger goes down, then both move: a touchmove with two touches.
      await touch("touchStart", [
        { x: f.x + 32, y: f.y },
        { x: f.x + 200, y: f.y + 200 },
      ]);
      for (let k = 1; k <= 3; k++)
        await touch("touchMove", [
          { x: f.x + 32 + 10 * k, y: f.y },
          { x: f.x + 200 + 10 * k, y: f.y + 200 },
        ]);
      await touch("touchEnd", []);
      await page.waitForTimeout(400);
      await stays("three.yaml", FILES["three.yaml"], 600);
      await focusCanvas(page);
      await page.keyboard.press("Escape");
      assert.equal(await escapes(page), 1, "Escape reached the app");
      await leftEditAndBack(page);
      await restsOnText(page, "three.yaml");
      await drag(page, "done", 40, 0);
      const next = await waitForText(
        "three.yaml",
        (t) => t !== FILES["three.yaml"],
      );
      assert.equal(
        changed(FILES["three.yaml"], next).length,
        1,
        "one line written",
      );
      assert.notEqual(await status(page), "Drag one step at a time.");
      await restsOnText(page, "three.yaml");
      assert.deepEqual(problems, []);
      return "Escape reached the app; the next drag wrote one line";
    } finally {
      await context.close();
    }
  },
);

await check(
  "(r) touch: Escape during a touch drag puts the step back and holds it there until the finger lifts",
  async () => {
    const { context, page, problems, touch } = await touchPage();
    try {
      const g0 = await live(page);
      const start = await flowOf(page, "fix");
      const t = await center(page, "fix");
      await touch("touchStart", [t]);
      for (let k = 1; k <= 4; k++)
        await touch("touchMove", [{ x: t.x + 10 * k, y: t.y }]);
      assert.notDeepEqual(await flowOf(page, "fix"), start, "moving");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      assert.deepEqual(await flowOf(page, "fix"), start, "put back at once");
      assert.equal(await status(page), "Move cancelled.");
      for (let k = 1; k <= 6; k++)
        await touch("touchMove", [{ x: t.x + 40 + 400 * k, y: t.y + 30 * k }]);
      await page.waitForTimeout(200);
      assert.deepEqual(
        await flowOf(page, "fix"),
        start,
        "held while moving on",
      );
      await touch("touchEnd", []);
      await page.waitForTimeout(600);
      assert.deepEqual(await flowOf(page, "fix"), start, "still there after");
      await stays("three.yaml", FILES["three.yaml"], 1200);
      const g1 = await restsOnText(page, "three.yaml");
      assert.deepEqual(g1.steps.fix.rect, g0.steps.fix.rect);
      await page.screenshot({ path: shot("r-touch-escape-light") });
      assert.deepEqual(problems, []);
      return "put back at once, held while the finger moved on, nothing written, every edge drawn";
    } finally {
      await context.close();
    }
  },
);

await browser.close();
await rm(dir, { recursive: true, force: true });
// Findings are append-only: each run is added under its own heading, never written over.
await appendFile(
  `${out}results.txt`,
  `\n## run ${new Date().toISOString()}${process.env.ONLY ? ` (ONLY=${process.env.ONLY})` : ""}\n${results.join("\n")}\n`,
);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
}
