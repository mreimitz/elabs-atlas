/* DG-94 P4d browser proof: process subprocess drill-in and inline expansion, run from the root of
 * an isolated checkout (it writes workspace/drill-proc/ and removes it).
 *   URL=http://localhost:5641 OUT=docs/findings/2026-10-05-dg94-process-subprocess/ \
 *     node tests/process-subprocess.mjs
 *
 * (a) drill-in into a process: the subprocess shows the stacked outline and the Process badge,
 *     the tooltip names the document and the accessible name ends "; opens the process diagram
 *     “…”. Press Enter or double-click to open it read-only."; Enter opens it read-only via
 *     &into=, the breadcrumb returns; editor text, cursor/selection, canvas selection, camera
 *     and history are unchanged; nothing is written.
 * (b) drill-in into another kind: a subprocess naming an architecture diagram opens it; Escape.
 * (c) inline expansion: `expand: true` draws the child's steps inline with prefixed ids inside
 *     the host's lane and phase, dashed and named read-only; zero checkProcessGeometry errors;
 *     the DOM sits at the layout's rects; a drag on an imported step writes nothing.
 * (d) bad expansions: two processes expanding each other report `ref-cycle` and draw the plain
 *     step; `expand: true` on an architecture diagram draws it in a read-only frame inside the
 *     step and still drills in (DG-116; it was `expand-kind`).
 * (e) viewer: the published file keeps the expansion (embedded) and drops the drill-in refs;
 *     the viewer's DOM picture equals the canvas minus the canvas-only drill mark.
 * (f) keyboard: Tab reaches the subprocess, Enter opens it, Escape returns focus to it.
 * (g) light and dark at 1440 for (a) and (c), plus the expansion at 390.
 * Refine 1: (c) also draws a nested, branching expansion (root → mid → leaf with two ends and a
 * host next edge) with unique ids and zero geometry errors; (f) also checks that the drill
 * stack paints under the focus contour and the ring, and that both show whole when focused.
 */
/* global localStorage, document, process, console, CSS, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5641";
const out =
  process.env.OUT ?? "docs/findings/2026-10-05-dg94-process-subprocess/";
const FOLDER = "drill-proc";
const folder = new URL(`../workspace/${FOLDER}/`, import.meta.url);
const scratch = "node_modules/.proc-subprocess/";
const lines = (...rows) => [...rows, ""].join("\n");

const CHILD = lines(
  'diagram: "2"',
  "kind: process",
  "title: Contract review",
  "description: Legal reads the contract and signs it or sends it back.",
  "lanes:",
  "  - { id: legal, title: Legal }",
  "steps:",
  "  - { id: begin, type: start, title: Contract in, lane: legal }",
  "  - { id: read, title: Read the contract, lane: legal }",
  "  - { id: ok, type: decision, title: Acceptable?, lane: legal }",
  "  - { id: sign, title: Sign the contract, lane: legal }",
  "  - { id: redline, title: Mark up changes, lane: legal }",
  "  - { id: signed, type: end, title: Signed, lane: legal }",
  "  - { id: back, type: end, title: Sent back, lane: legal }",
  "next:",
  "  - begin -> read",
  "  - read -> ok",
  "  - ok -> sign: Yes",
  "  - ok -> redline: No",
  "  - sign -> signed",
  "  - redline -> back",
);
const BILLING = lines(
  "diagram: '1'",
  "title: Billing platform",
  "description: Invoices and payment collection.",
  "nodes:",
  "  - { id: api, type: service, title: Billing API }",
  "  - { id: db, type: datastore, title: Ledger }",
  "flows:",
  "  - api -> db",
);
const HOST = lines(
  'diagram: "2"',
  "kind: process",
  "title: Deal hand-off",
  "lanes:",
  "  - { id: sales, title: Sales }",
  "  - { id: legal, title: Legal }",
  "  - { id: finance, title: Finance }",
  "steps:",
  "  - { id: won, type: start, title: Deal won, lane: sales }",
  "  - { id: prepare, title: Prepare the contract, lane: sales }",
  "  - { id: review, type: subprocess, title: Contract review, ref: ws/drill-proc/child, lane: legal }",
  "  - { id: billing, type: subprocess, title: Set up billing, ref: ws/drill-proc/billing, lane: finance }",
  "  - { id: live, type: end, title: Customer live, lane: finance }",
  "next:",
  "  - won -> prepare",
  "  - prepare -> review",
  "  - review -> billing",
  "  - billing -> live",
);
const EXPAND = HOST.replace(
  "title: Deal hand-off",
  "title: Deal hand-off expanded",
).replace(
  "ref: ws/drill-proc/child,",
  "ref: ws/drill-proc/child, expand: true,",
);
const WRONG = HOST.replace("title: Deal hand-off", "title: Wrong kind").replace(
  "ref: ws/drill-proc/billing,",
  "ref: ws/drill-proc/billing, expand: true,",
);
const loop = (name, other) =>
  lines(
    'diagram: "2"',
    "kind: process",
    `title: Loop ${name}`,
    "steps:",
    `  - { id: start, type: start, title: Start ${name} }`,
    `  - { id: to-${other}, type: subprocess, title: Into ${other}, ref: ws/drill-proc/loop-${other}, expand: true }`,
    "next:",
    `  - start -> to-${other}`,
  );

await mkdir(out, { recursive: true });
await mkdir(scratch, { recursive: true });
await mkdir(folder, { recursive: true });
const FILES = {
  "child.yaml": CHILD,
  "billing.yaml": BILLING,
  "host.yaml": HOST,
  "expand.yaml": EXPAND,
  "wrong.yaml": WRONG,
  "loop-a.yaml": loop("a", "b"),
  "loop-b.yaml": loop("b", "a"),
  // Refine 1: root → mid → leaf, the leaf with two ends, the host with an outgoing edge.
  "root.yaml": lines(
    'diagram: "2"',
    "kind: process",
    "title: Nested root",
    "lanes:",
    "  - { id: ops, title: Operations }",
    "steps:",
    "  - { id: r1, title: Receive the order, lane: ops }",
    "  - { id: h, type: subprocess, title: Fulfil, ref: ws/drill-proc/mid, expand: true, lane: ops }",
    "  - { id: r2, title: Close the order, lane: ops }",
    "next:",
    "  - r1 -> h",
    "  - h -> r2",
  ),
  "mid.yaml": lines(
    'diagram: "2"',
    "kind: process",
    "title: Fulfil",
    "steps:",
    "  - { id: m1, title: Pick the items }",
    "  - { id: c, type: subprocess, title: Quality check, ref: ws/drill-proc/leaf, expand: true }",
    "  - { id: m2, title: Ship the parcel }",
    "next:",
    "  - m1 -> c",
    "  - c -> m2",
  ),
  "leaf.yaml": lines(
    'diagram: "2"',
    "kind: process",
    "title: Quality check",
    "steps:",
    "  - { id: s, type: start, title: Items in }",
    "  - { id: a, title: Accept the batch }",
    "  - { id: b, title: Rework the batch }",
    "  - { id: e1, type: end, title: Passed }",
    "  - { id: e2, type: end, title: Reworked }",
    "next:",
    "  - s -> a",
    "  - s -> b",
    "  - a -> e1",
    "  - b -> e2",
  ),
};
for (const [name, text] of Object.entries(FILES))
  await writeFile(new URL(name, folder), text);

const browser = await chromium.launch();
const failures = [];
const results = [];
let passed = 0;
async function check(label, run) {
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
async function newPage(theme, width, height = 900) {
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
  page.on("console", (m) => {
    if (/\.thumb\.png/.test(m.text())) return;
    if (m.type() === "error" || /React Flow/i.test(m.text()))
      problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return {
    context,
    page,
    problems: () => problems.filter((p) => !/Failed to load resource/.test(p)),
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
 * Opens a document and waits for `ready` (a selector inside the main canvas): references load
 * after the first compile, so a drill mark or an expansion appears one revision later.
 */
async function openDoc(page, path, theme, { edit = false, ready } = {}) {
  await page.goto(`${base}/#d/${FOLDER}/${path}`);
  if (ready)
    await page.locator(`#diagram-workspace ${ready}`).first().waitFor();
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  if (edit) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".monaco-editor").first().waitFor();
  }
  await page.waitForTimeout(2000);
  await assertTheme(page, theme);
}
async function poll(fn, what, timeout = 15000) {
  const until = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const parentNode = (page, id) =>
  page.locator(`#diagram-workspace .react-flow__node[data-id="${id}"]`).first();
const atChain = (page, into) =>
  new URL(page.url()).hash
    .split("&")
    .includes(`into=${encodeURIComponent(into)}`);
async function drillReady(page, into) {
  await poll(() => atChain(page, into), `into=${into}`);
  await page.locator(`[data-slot="drill-canvas"][data-ready="true"]`).waitFor();
  await page.waitForTimeout(800);
}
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
async function backHome(page) {
  await poll(() => !page.url().includes("into="), "back to the parent");
  await page.waitForTimeout(1200);
}
async function parentState(page) {
  return page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { historyCounts } = await import("/src/state/history.ts");
    const ed = document.querySelector(".monaco-editor");
    const box = (el) =>
      `${el.style.top},${el.style.left},${el.style.width || ""}`;
    const s = diagramStore.get();
    return {
      path: s.path,
      text: s.text,
      selectedId: s.selectedId,
      history: JSON.stringify(historyCounts()),
      camera: document
        .querySelector("#diagram-workspace .react-flow__viewport")
        ?.getAttribute("style"),
      editor: ed
        ? {
            cursor: [...ed.querySelectorAll(".cursors-layer .cursor")].map(box),
            selection: [...ed.querySelectorAll(".selected-text")].map(box),
            scroll: ed.querySelector(".lines-content")?.style.top ?? null,
          }
        : null,
    };
  });
}
async function setEditorSelection(page, line) {
  const row = page.locator(".monaco-editor .view-line").nth(line - 1);
  await row.click({ position: { x: 30, y: 8 } });
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await page.mouse.move(5, 5);
}
/** Geometry of the drawn process, laid out again in the page with the browser's own metrics. */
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
    const pane = document.querySelector("#diagram-workspace .react-flow");
    const mismatches = [];
    for (const s of layout.steps) {
      const el = pane.querySelector(
        `.react-flow__node[data-id="${CSS.escape(s.id)}"]`,
      );
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      if (
        !m ||
        Math.abs(Number(m[1]) - s.rect.x) > 0.5 ||
        Math.abs(Number(m[2]) - s.rect.y) > 0.5
      )
        mismatches.push(s.id);
    }
    const laneOf = new Map(drawn.spec.nodes.map((n) => [n.id, n.data?.lane]));
    const lanes = new Map(layout.lanes.map((l) => [l.id, l.rect]));
    const outside = layout.steps
      .filter((s) => {
        const lane = lanes.get(laneOf.get(s.id));
        return (
          lane &&
          (s.rect.x < lane.x - 0.5 ||
            s.rect.y < lane.y - 0.5 ||
            s.rect.x + s.rect.width > lane.x + lane.width + 0.5 ||
            s.rect.y + s.rect.height > lane.y + lane.height + 0.5)
        );
      })
      .map((s) => s.id);
    return {
      issues,
      mismatches,
      outside,
      steps: layout.steps.map((s) => s.id),
      lanes: Object.fromEntries(
        layout.steps.map((s) => [s.id, laneOf.get(s.id)]),
      ),
      codes: drawn.issues.map((i) => i.code),
    };
  });
}
/** What the reader sees: nodes, edges and labels, with the canvas-only drill mark taken out. */
const pictureModel = (page, { withoutMark = false } = {}) =>
  page.evaluate((withoutMark) => {
    const pane = document.querySelector(".react-flow");
    const strip = (el) => {
      const copy = el.cloneNode(true);
      if (withoutMark)
        copy
          .querySelectorAll(`[data-slot="proc-step-drill"]`)
          .forEach((m) => m.remove());
      return copy.textContent;
    };
    const name = (label) =>
      withoutMark && label
        ? label.replace(/; opens the [^;]*? read-only\.$/, "")
        : label;
    return {
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          strip(n),
          name(n.getAttribute("aria-label")),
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
    };
  }, withoutMark);
async function exportFile(page, item, file) {
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloading = page.waitForEvent("download", { timeout: 120000 });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  const download = await downloading;
  await download.saveAs(file);
  return readFile(file, "utf8");
}

// ── (a) drill-in into a process, both themes ───────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(a) drill-in into a process ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      const onDisk = await readFile(new URL("host.yaml", folder), "utf8");
      await openDoc(page, "host.yaml", theme, {
        edit: true,
        ready: `[data-slot="proc-step-drill"]`,
      });
      const step = parentNode(page, "review");
      const badge = step.locator(`[data-slot="proc-step-drill"]`);
      assert.equal(await badge.getAttribute("data-kind"), "process");
      assert.equal((await badge.textContent()).trim(), "Process");
      assert.equal(
        await step.locator(`[data-slot="proc-step-drill-stack"]`).count(),
        1,
      );
      await step.hover();
      const stepCard = page.locator('[data-slot="details-card"]');
      await expect(stepCard).toContainText("Process: Contract review");
      await expect(stepCard).toContainText("Legal reads the contract");
      await page.mouse.move(0, 0);
      await expect(stepCard).toHaveCount(0);
      assert.match(
        await step.getAttribute("aria-label"),
        /^Subprocess: Contract review, Legal lane; opens the process diagram “Contract review”\. Press Enter or double-click to open it read-only\.$/,
      );
      assert.equal(
        await parentNode(page, "prepare")
          .locator(`[data-slot="proc-step-drill"]`)
          .count(),
        0,
        "a plain step has no mark",
      );
      await step.screenshot({ path: `${out}a-drill-mark-${theme}.png` });
      // Parent state to keep: a selected step, an editor selection, the camera.
      await parentNode(page, "prepare").click();
      await page.waitForTimeout(500);
      await setEditorSelection(page, 10);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${out}a-parent-${theme}.png` });
      const before = await parentState(page);
      assert.ok(before.selectedId, "a step is selected");
      assert.ok(before.editor?.selection.length >= 2, "a two-line selection");
      assert.ok(before.camera, "the camera is read");
      const presses = await enterInto(page, step, "review");
      const nested = await page
        .locator(
          `[data-slot="drill-canvas"] .react-flow__node[data-type="proc/step"], [data-slot="drill-canvas"] [data-slot="proc-step"]`,
        )
        .count();
      assert.ok(nested >= 7, `child steps drawn (${nested})`);
      await page
        .getByText("Inspecting a referenced diagram · read-only")
        .waitFor();
      const crumb = page.getByRole("navigation", {
        name: "Diagram inspection",
      });
      assert.match(await crumb.textContent(), /Contract review/);
      await page.screenshot({ path: `${out}a-drilled-${theme}.png` });
      await crumb.getByRole("button", { name: "Deal hand-off" }).click();
      await backHome(page);
      const after = await parentState(page);
      assert.deepEqual(after, before, "parent state unchanged");
      // Escape returns as well.
      await enterInto(page, step, "review");
      await page.keyboard.press("Escape");
      await backHome(page);
      assert.deepEqual(
        await parentState(page),
        before,
        "unchanged after Escape too",
      );
      assert.equal(
        await readFile(new URL("host.yaml", folder), "utf8"),
        onDisk,
        "nothing written",
      );
      assert.deepEqual(problems(), []);
      return `${nested} child steps; Enter presses ${presses}; text, selection, cursor, canvas selection, camera, history unchanged`;
    } finally {
      await context.close();
    }
  });

// ── (b) drill-in into an architecture diagram ──────────────────────────────────────────
await check("(b) drill-in into an architecture diagram dark", async () => {
  const { context, page, problems } = await newPage("dark", 1440);
  try {
    await openDoc(page, "host.yaml", "dark", {
      ready: `[data-slot="proc-step-drill"]`,
    });
    const step = parentNode(page, "billing");
    assert.equal(
      await step
        .locator(`[data-slot="proc-step-drill"]`)
        .getAttribute("data-kind"),
      "architecture",
    );
    assert.match(
      await step.getAttribute("aria-label"),
      /opens the architecture diagram “Billing platform”/,
    );
    await enterInto(page, step, "billing");
    const nested = await page
      .locator(`[data-slot="drill-canvas"] .react-flow__node`)
      .count();
    assert.ok(nested >= 2, `architecture nodes drawn (${nested})`);
    // The crumb is the step's own title; the nested canvas draws the architecture diagram.
    assert.match(
      await page
        .getByRole("navigation", { name: "Diagram inspection" })
        .textContent(),
      /Set up billing/,
    );
    await page
      .locator(`[data-slot="drill-canvas"]`)
      .getByText("Billing API")
      .first()
      .waitFor();
    await page.screenshot({ path: `${out}b-drilled-architecture-dark.png` });
    await page.keyboard.press("Escape");
    await backHome(page);
    assert.deepEqual(problems(), []);
    return `${nested} architecture nodes; Escape returned`;
  } finally {
    await context.close();
  }
});

// ── (c) inline expansion, both themes and the phone width ──────────────────────────────
for (const [theme, width] of [
  ["light", 1440],
  ["dark", 1440],
  ["dark", 390],
])
  await check(`(c) inline expansion ${theme} ${width}`, async () => {
    const { context, page, problems } = await newPage(theme, width);
    try {
      const onDisk = await readFile(new URL("expand.yaml", folder), "utf8");
      await openDoc(page, "expand.yaml", theme, {
        ready: `.react-flow__node[data-id="review.read"]`,
      });
      let g = await liveGeometry(page);
      for (let i = 0; i < 20 && g.mismatches.length; i++) {
        await page.waitForTimeout(500);
        g = await liveGeometry(page);
      }
      assert.deepEqual(g.codes, [], "no issue");
      assert.deepEqual(g.issues, [], "zero checkProcessGeometry errors");
      assert.deepEqual(g.mismatches, [], "DOM at the layout's rects");
      assert.deepEqual(g.outside, [], "every step inside its lane band");
      const imported = [
        "review.read",
        "review.ok",
        "review.sign",
        "review.redline",
      ];
      assert.deepEqual(
        g.steps.filter((id) => id.startsWith("review.")).sort(),
        [...imported].sort(),
        "the child's steps, prefixed, terminals not drawn",
      );
      for (const id of imported)
        assert.equal(g.lanes[id], "legal", `${id} in the host's lane`);
      const host = parentNode(page, "review");
      assert.equal(
        await host
          .locator(`[data-slot="proc-step"]`)
          .getAttribute("data-expanded"),
        "",
      );
      assert.equal(
        await host.locator(`[data-marker="expanded"]`).count(),
        1,
        "the minus marker",
      );
      assert.equal(
        await host.locator(`[data-slot="proc-step-drill"]`).count(),
        0,
        "not a drill-in",
      );
      for (const id of imported) {
        const node = parentNode(page, id);
        assert.equal(
          await node
            .locator(`[data-slot="proc-step"]`)
            .getAttribute("data-expanded-from"),
          "review",
        );
        assert.equal(
          await node
            .locator(`[data-slot="proc-step-shape"]`)
            .getAttribute("stroke-dasharray"),
          "5 3",
          `${id} is dashed`,
        );
        assert.match(
          await node.getAttribute("aria-label"),
          /; part of the expanded subprocess “Contract review”, read-only$/,
        );
      }
      // Read-only: dragging an imported step moves nothing and writes nothing.
      const read = parentNode(page, "review.read");
      const at = await read.evaluate((el) => el.style.transform);
      const box = await read.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 60,
        box.y + box.height / 2 + 40,
        { steps: 6 },
      );
      await page.mouse.up();
      await page.waitForTimeout(800);
      assert.equal(
        await read.evaluate((el) => el.style.transform),
        at,
        "did not move",
      );
      assert.equal(
        await readFile(new URL("expand.yaml", folder), "utf8"),
        onDisk,
        "nothing written",
      );
      await page.screenshot({
        path: `${out}c-expansion-${theme}-${width}.png`,
      });
      assert.deepEqual(problems(), []);
      return `${g.steps.length} steps (${imported.length} imported) in the Legal lane, 0 geometry errors`;
    } finally {
      await context.close();
    }
  });

// Refine 1: a nested and branching expansion, both themes.
for (const theme of ["light", "dark"])
  await check(`(c) nested and branching expansion ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "root.yaml", theme, {
        ready: `.react-flow__node[data-id="h.c.a"]`,
      });
      let g = await liveGeometry(page);
      for (let i = 0; i < 20 && g.mismatches.length; i++) {
        await page.waitForTimeout(500);
        g = await liveGeometry(page);
      }
      assert.deepEqual(g.codes, [], "no issue (no duplicate edge id)");
      assert.deepEqual(g.issues, [], "zero checkProcessGeometry errors");
      assert.deepEqual(g.mismatches, [], "DOM at the layout's rects");
      assert.deepEqual(g.outside, [], "every step inside its lane band");
      assert.deepEqual(g.steps, [
        "r1",
        "h",
        "h.m1",
        "h.c",
        "h.c.a",
        "h.c.b",
        "h.m2",
        "r2",
      ]);
      const edges = await page.evaluate(() =>
        [
          ...document.querySelectorAll("#diagram-workspace .react-flow__edge"),
        ].map((e) => e.dataset.id),
      );
      assert.equal(new Set(edges).size, edges.length, "unique edge ids");
      assert.ok(
        edges.includes("h.c->m2") && edges.includes("h.c->m2#2"),
        edges.join(" "),
      );
      assert.match(
        await parentNode(page, "h.c").getAttribute("aria-label"),
        /part of the expanded subprocess “Fulfil”, read-only; expanded inline/,
      );
      await page.screenshot({ path: `${out}c-nested-${theme}-1440.png` });
      assert.deepEqual(problems(), []);
      return `${g.steps.length} steps, ${edges.length} edges, 0 geometry errors`;
    } finally {
      await context.close();
    }
  });

// ── (d) bad expansions ──────────────────────────────────────────────────────────────────
await check(
  "(d) an expansion loop is ref-cycle and draws the plain step",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "loop-a.yaml", "light", { edit: true });
      let g = await liveGeometry(page);
      for (let i = 0; i < 20 && !g.codes.includes("ref-cycle"); i++) {
        await page.waitForTimeout(500);
        g = await liveGeometry(page);
      }
      assert.ok(
        g.codes.includes("ref-cycle"),
        `ref-cycle reported (${g.codes})`,
      );
      assert.deepEqual(
        g.steps,
        ["start", "to-b"],
        "the plain step, nothing imported",
      );
      assert.equal(
        await parentNode(page, "to-b")
          .locator(`[data-slot="proc-step-drill"]`)
          .count(),
        0,
      );
      await page.screenshot({ path: `${out}d-cycle-light.png` });
      assert.deepEqual(problems(), []);
      return g.codes.join(", ");
    } finally {
      await context.close();
    }
  },
);
await check(
  "(d) expand: true on an architecture diagram draws a frame and drills in",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "wrong.yaml", "light", {
        edit: true,
        ready: `[data-slot="proc-step-drill"]`,
      });
      const g = await liveGeometry(page);
      // DG-116 (was: ["expand-kind"]): the architecture diagram draws in a frame in the step.
      assert.deepEqual(g.codes, []);
      assert.ok(
        !g.steps.some((id) => id.startsWith("billing.")),
        "nothing imported",
      );
      const step = parentNode(page, "billing");
      await step.locator(`[data-slot="kind-frame"]`).waitFor();
      assert.equal(
        await step
          .locator(`[data-slot="proc-step-drill"]`)
          .getAttribute("data-kind"),
        "architecture",
      );
      await enterInto(page, step, "billing");
      await page.keyboard.press("Escape");
      await backHome(page);
      await page.screenshot({ path: `${out}d-wrong-kind-light.png` });
      assert.deepEqual(problems(), []);
      return "frame in the step; still drills in";
    } finally {
      await context.close();
    }
  },
);

// ── (e) viewer parity ──────────────────────────────────────────────────────────────────
for (const [name, theme] of [
  ["host", "light"],
  ["expand", "dark"],
])
  await check(`(e) ${name} viewer parity ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, `${name}.yaml`, theme, {
        ready:
          name === "host"
            ? `[data-slot="proc-step-drill"]`
            : `.react-flow__node[data-id="review.read"]`,
      });
      await page.waitForTimeout(1500);
      const author = await pictureModel(page, { withoutMark: true });
      const raw = await pictureModel(page);
      const published = `${scratch}${name}-${theme}.atlas.html`;
      const html = await exportFile(page, "Interactive HTML", published);
      assert.doesNotMatch(
        html,
        /ws\/drill-proc/,
        "no workspace ref is published",
      );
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
      assert.deepEqual(
        model,
        author,
        "viewer DOM picture == canvas minus the drill mark",
      );
      assert.equal(
        await view.locator(`[data-slot="proc-step-drill"]`).count(),
        0,
      );
      if (name === "host") {
        assert.notDeepEqual(raw, author, "the canvas did draw a mark");
        assert.match(html, /ws\/embedded|"published\.yaml"/);
      } else {
        assert.ok(
          model.nodes.some(([id]) => id === "review.read"),
          "expanded steps published",
        );
        assert.equal(
          await view.locator(`[data-expanded-from="review"]`).count(),
          4,
        );
      }
      await view.screenshot({ path: `${out}e-${name}-viewer-${theme}.png` });
      assert.deepEqual(external, [], "no network request from the file");
      assert.deepEqual(viewerProblems, []);
      assert.deepEqual(problems(), []);
      await viewer.close();
      return `${model.nodes.length} nodes, ${model.edges.length} edges; viewer == canvas${name === "host" ? " minus the mark" : ""}`;
    } finally {
      await context.close();
    }
  });

// ── (f) keyboard ───────────────────────────────────────────────────────────────────────
await check(
  "(f) Tab reaches the subprocess; Enter opens; Escape returns focus",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "host.yaml", "dark", {
        ready: `[data-slot="proc-step-drill"]`,
      });
      await page
        .locator("#diagram-workspace .react-flow")
        .first()
        .click({ position: { x: 5, y: 5 } });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () => document.activeElement?.dataset?.id === "review",
        );
      }
      assert.ok(reached, "Tab reaches the subprocess");
      // Refine 1: the drill stack paints first, so the focus contour and ring stay whole. The
      // ring fades in through the (reduced-motion: 0.01 ms) transition, read after a frame.
      await page.waitForTimeout(400);
      const paint = await page.evaluate(() => {
        const node = document.activeElement;
        const svg = node.querySelector(`[data-slot="proc-step"] svg`);
        const order = [...svg.children].map((el) => el.dataset.slot);
        const opacity = (slot) =>
          getComputedStyle(svg.querySelector(`[data-slot="${slot}"]`)).opacity;
        return {
          order,
          id: node.dataset.id,
          focusVisible: node.matches(":focus-visible"),
          ring: opacity("proc-step-ring"),
          contour: opacity("proc-step-contour"),
        };
      });
      assert.ok(paint.focusVisible, "keyboard focus is visible");
      const at = (slot) => paint.order.indexOf(slot);
      assert.ok(
        at("proc-step-drill-stack") >= 0 &&
          at("proc-step-drill-stack") < at("proc-step-contour") &&
          at("proc-step-contour") < at("proc-step-ring") &&
          at("proc-step-ring") < at("proc-step-shape"),
        `paint order ${paint.order.join(", ")}`,
      );
      assert.deepEqual(
        [paint.ring, paint.contour],
        ["1", "1"],
        `ring and contour shown (${JSON.stringify(paint)})`,
      );
      // Padded past the node box: the ring and the stack draw outside it.
      const ringBox = await parentNode(page, "review").boundingBox();
      await page.screenshot({
        path: `${out}f-focus-ring-dark.png`,
        clip: {
          x: ringBox.x - 24,
          y: ringBox.y - 30,
          width: ringBox.width + 48,
          height: ringBox.height + 54,
        },
      });
      await page.keyboard.press("Enter");
      await drillReady(page, "review");
      await page.keyboard.press("Escape");
      await backHome(page);
      await poll(
        () =>
          page.evaluate(() => document.activeElement?.dataset?.id === "review"),
        "focus back on the subprocess",
      );
      assert.deepEqual(problems(), []);
      return "Tab → review, Enter → into=review, Escape → focus back on review";
    } finally {
      await context.close();
    }
  },
);

await browser.close();
await rm(folder, { recursive: true, force: true });
// A filtered run is partial: it never replaces the full record.
if (!process.env.FILTER)
  await writeFile(`${out}results.txt`, `${results.join("\n")}\n`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  ${f}`);
  process.exitCode = 1;
}
