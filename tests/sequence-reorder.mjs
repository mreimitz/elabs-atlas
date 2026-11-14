/* DG-92 S4c browser proof: reordering sequence participants, run from the root of an isolated
 * checkout (it writes workspace/_reorder/ and removes it).
 *   URL=http://localhost:5511 OUT=docs/findings/2026-10-04-dg92-sequence-reorder/ \
 *   node tests/sequence-reorder.mjs
 *
 * (a) manual layout: a header drag past its neighbour writes only the participant order; the
 *     drawing re-lays out with no checkSequenceGeometry issue; no position keys. Light + dark.
 * (b) inferred participants: the participants list is inserted, nothing else changes.
 * (c) auto layout: the drag asks the first-drag question; "Put it back" writes nothing; "Switch
 *     to manual" writes layout: manual and the order.
 * (d) keyboard: Alt+Arrow reorders with an announcement. Light + dark.
 * (e) undo restores the exact text, redo re-applies.
 * (f) view mode and the published viewer cannot reorder.
 * (g) architecture's manual dragging still writes positions.
 */
/* global localStorage, document, window, process, console */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5511";
const out =
  process.env.OUT ?? "docs/findings/2026-10-04-dg92-sequence-reorder/";
const dir = new URL("../workspace/_reorder/", import.meta.url);
const file = (name) => new URL(name, dir);
await mkdir(out, { recursive: true });
await mkdir(dir, { recursive: true });

const AUTHORED = `# yaml-language-server: $schema=../../schema/arch-diagram.v2.schema.json
diagram: "2"
kind: sequence
title: Reorder demo
layout: manual
participants:
  # the caller
  - { id: client, title: Browser, type: actor }   # trailing client
  - id: api
    title: Orders API
    type: service
    # about the api
  # the store
  - id: db
    title: Orders database
    type: database
messages:
  - client -> api: GET /orders/42
  - api -> db: SELECT order
  - db --> api: row
  - api --> client: 200 OK
`;
const AUTO = AUTHORED.replace("layout: manual\n", "");
const INFERRED = `diagram: "2"
kind: sequence
title: Inferred demo
layout: manual
# the flow
messages:
  - client -> api: GET /orders/42
  - api -> db: SELECT order
  - db --> api: row
  - api --> client: 200 OK
`;
const ARCH = `diagram: "1"
title: Architecture
layout: manual
nodes:
  - { id: a, title: Alpha, position: { x: 0, y: 0 } }
  - { id: b, title: Beta, position: { x: 320, y: 0 } }
flows:
  - { from: a, to: b }
`;
const FILES = {
  "authored.yaml": AUTHORED,
  "auto.yaml": AUTO,
  "inferred.yaml": INFERRED,
  "arch.yaml": ARCH,
};
async function reset(name) {
  await writeFile(file(name), FILES[name]);
}
for (const name of Object.keys(FILES)) await reset(name);

const browser = await chromium.launch();
const failures = [];
let passed = 0;
const only = process.env.ONLY?.split(",");
async function check(label, run) {
  const part = /^\((\w)\)/.exec(label)?.[1];
  if (only && !only.includes(part)) return;
  try {
    const note = await run();
    passed += 1;
    console.log(`ok   ${label}${note ? ` (${note})` : ""}`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
  }
}

async function newPage(theme, width = 1440) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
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
    if (m.type() === "error" || /React Flow/i.test(m.text()))
      problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return { context, page, problems };
}

async function openDoc(page, name, theme, { edit = true } = {}) {
  await page.goto(`${base}/#d/_reorder/${name}`);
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

const header = (page, id) =>
  page.locator(
    `.react-flow__node[data-id="${id}"] [data-slot="seq-participant-header"]`,
  );

/** Participant ids in the drawing, left to right. */
const drawnOrder = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(`[data-slot="seq-participant-header"]`)]
      .map((el) => ({
        id: el.closest(".react-flow__node")?.dataset.id,
        x: el.getBoundingClientRect().left,
      }))
      .sort((a, b) => a.x - b.x)
      .map((p) => p.id),
  );

/** The layout recomputed in the page: geometry issues (zero when it is sound). */
const geometryIssues = (page) =>
  page.evaluate(async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const family = await import("/src/layout/families/sequence.ts");
    let drawn = diagramStore.get().drawn;
    for (let i = 0; i < 40 && !drawn.sequence; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      drawn = diagramStore.get().drawn;
    }
    const layout = family.layoutSequence(
      drawn.graph,
      drawn.sequence,
      family.probeMeasure(),
    );
    return family.checkSequenceGeometry(layout);
  });

async function waitForText(name, predicate, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const text = await readFile(file(name), "utf8");
    if (predicate(text)) return text;
    if (Date.now() > end) throw new Error(`${name} never changed as expected`);
    await new Promise((r) => setTimeout(r, 150));
  }
}
async function stays(name, original, ms = 2500) {
  await new Promise((r) => setTimeout(r, ms));
  assert.equal(
    await readFile(file(name), "utf8"),
    original,
    `${name} untouched`,
  );
}

/** Drag a header with the mouse by `dx` pixels in steps; `shot` captures mid-drag. */
async function dragHeader(page, id, dx, shot) {
  const box = await header(page, id).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 3, y, { steps: 6 });
  await page.mouse.move(x + dx, y + 3, { steps: 10 });
  if (shot) {
    await page.locator(`[data-slot="seq-reorder-indicator"]`).waitFor();
    await page.screenshot({ path: shot });
  }
  await page.mouse.up();
}

/** Click empty canvas (bottom-left of the pane, clear of the title block) so keys reach the shell. */
async function focusCanvas(page) {
  const box = await page.locator(".react-flow__pane").first().boundingBox();
  await page.mouse.click(box.x + box.width - 40, box.y + box.height - 40);
}

const noPositions = (text) =>
  assert.ok(
    !/^\s*-?\s*(position|x|y)\s*:|position|\{\s*x\s*:/m.test(text),
    "no position or coordinate key",
  );

const lines = (text) => text.split("\n");
/** Lines of `after` that differ from `before`, as a sorted multiset difference. */
function changedLines(before, after) {
  const a = lines(before);
  const b = lines(after);
  const count = (list) =>
    list.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());
  const ca = count(a);
  const cb = count(b);
  const diff = [];
  for (const [l, n] of ca) if ((cb.get(l) ?? 0) !== n) diff.push(l);
  for (const [l, n] of cb) if ((ca.get(l) ?? 0) !== n) diff.push(l);
  return diff;
}

// ── (a) manual layout drag, light and dark ───────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(a) manual drag reorders only the order, ${theme}`, async () => {
    await reset("authored.yaml");
    const { context, page, problems } = await newPage(theme);
    try {
      await openDoc(page, "authored.yaml", theme);
      assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
      const clientBox = await header(page, "client").boundingBox();
      const apiBox = await header(page, "api").boundingBox();
      await dragHeader(
        page,
        "client",
        apiBox.x + apiBox.width / 2 - (clientBox.x + clientBox.width / 2) + 40,
        `${out}a-manual-mid-drag-${theme}-1440.png`,
      );
      const text = await waitForText("authored.yaml", (t) => t !== AUTHORED);
      noPositions(text);
      assert.deepEqual(
        changedLines(AUTHORED, text),
        [],
        "the same lines, only moved: no line added, removed or edited",
      );
      assert.deepEqual(
        [...text.split("\n")].sort(),
        [...AUTHORED.split("\n")].sort(),
      );
      assert.equal(
        text.split("messages:")[1],
        AUTHORED.split("messages:")[1],
        "everything from messages: on is untouched",
      );
      assert.equal(
        text.split("participants:")[0],
        AUTHORED.split("participants:")[0],
      );
      await page.waitForTimeout(1500);
      const order = await drawnOrder(page);
      assert.notDeepEqual(
        order,
        ["client", "api", "db"],
        "the drawing re-laid out",
      );
      assert.deepEqual(await geometryIssues(page), [], "no geometry issue");
      assert.equal(
        await page.locator(`[data-slot="seq-reorder-indicator"]`).count(),
        0,
      );
      await page.screenshot({ path: `${out}a-manual-after-${theme}-1440.png` });
      assert.deepEqual(problems, []);
      return `order ${order.join(",")}`;
    } finally {
      await context.close();
    }
  });

// ── (b) inferred participants ──────────────────────────────────────────────────────────
await check("(b) inferred participants get a participants list", async () => {
  await reset("inferred.yaml");
  const { context, page, problems } = await newPage("light");
  try {
    await openDoc(page, "inferred.yaml", "light");
    assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
    const first = await header(page, "client").boundingBox();
    const last = await header(page, "db").boundingBox();
    await dragHeader(page, "client", last.x + last.width - first.x);
    const text = await waitForText("inferred.yaml", (t) => t !== INFERRED);
    noPositions(text);
    assert.equal(
      text,
      INFERRED.replace(
        "# the flow\n",
        "participants:\n  - id: api\n  - id: db\n  - id: client\n# the flow\n",
      ),
    );
    await page.waitForTimeout(1200);
    assert.deepEqual(await drawnOrder(page), ["api", "db", "client"]);
    assert.deepEqual(await geometryIssues(page), []);
    assert.deepEqual(problems, []);
    return "list inserted above the comment before messages";
  } finally {
    await context.close();
  }
});

// ── (c) auto layout: first-drag question ───────────────────────────────────────────────
await check(
  "(c) auto layout asks first; Put it back writes nothing; Switch writes both",
  async () => {
    await reset("auto.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "auto.yaml", "light");
      const box = await header(page, "client").boundingBox();
      const target = await header(page, "api").boundingBox();
      const dx = target.x + target.width - box.x;
      await dragHeader(page, "client", dx);
      const dialog = page.getByRole("alertdialog");
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /Switch to manual layout\?/);
      await page.screenshot({
        path: `${out}c-first-drag-dialog-light-1440.png`,
      });
      await dialog.getByRole("button", { name: "Put it back" }).click();
      await dialog.waitFor({ state: "detached" });
      await stays("auto.yaml", AUTO);
      assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
      // Again, this time switching.
      await dragHeader(page, "client", dx);
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Switch to manual" }).click();
      const text = await waitForText("auto.yaml", (t) => t !== AUTO);
      noPositions(text);
      assert.match(text, /^layout: manual$/m);
      const without = text.replace(/^layout: manual\n/m, "");
      assert.ok(without.indexOf("id: api") < without.indexOf("id: client"));
      assert.equal(text.split("messages:")[1], AUTO.split("messages:")[1]);
      await page.waitForTimeout(1200);
      assert.deepEqual(await drawnOrder(page), ["api", "client", "db"]);
      assert.deepEqual(problems, []);
      // Undo removes both in one step.
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("auto.yaml", (t) => t === AUTO);
      return "one undo step restored layout and order";
    } finally {
      await context.close();
    }
  },
);

// ── (d) keyboard, light and dark; (e) undo / redo ───────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(d) Alt+Arrow reorders and announces, ${theme}`, async () => {
    await reset("authored.yaml");
    const { context, page, problems } = await newPage(theme);
    try {
      await openDoc(page, "authored.yaml", theme);
      const node = page.locator(`.react-flow__node[data-id="client"]`);
      await node.focus();
      await page.keyboard.press("Alt+ArrowRight");
      const status = node.locator(`[data-slot="seq-reorder-status"]`);
      await page.waitForFunction(() =>
        document
          .querySelector(
            `.react-flow__node[data-id="client"] [data-slot="seq-reorder-status"]`,
          )
          ?.textContent?.includes("position 2 of 3"),
      );
      const said = await status.textContent();
      assert.match(
        said,
        /Browser moved to position 2 of 3, after Orders API\./,
      );
      const text = await waitForText("authored.yaml", (t) => t !== AUTHORED);
      noPositions(text);
      assert.equal(text.split("messages:")[1], AUTHORED.split("messages:")[1]);
      await page.waitForTimeout(1200);
      assert.deepEqual(await drawnOrder(page), ["api", "client", "db"]);
      assert.equal(
        await page.evaluate(
          () =>
            document.activeElement?.closest(".react-flow__node")?.dataset.id,
        ),
        "client",
        "focus stays on the moved participant",
      );
      await page.screenshot({
        path: `${out}d-keyboard-after-${theme}-1440.png`,
      });
      // The end of the row announces instead of moving.
      await page.keyboard.press("Alt+ArrowRight");
      await page.keyboard.press("Alt+ArrowRight");
      await page.waitForFunction(() =>
        document
          .querySelector(
            `.react-flow__node[data-id="client"] [data-slot="seq-reorder-status"]`,
          )
          ?.textContent?.includes("already last"),
      );
      assert.deepEqual(problems, []);
      return said;
    } finally {
      await context.close();
    }
  });

await check(
  "(e) one reorder is one undo step: exact text back, redo re-applies",
  async () => {
    await reset("authored.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "authored.yaml", "light");
      const node = page.locator(`.react-flow__node[data-id="db"]`);
      await node.focus();
      await page.keyboard.press("Alt+ArrowLeft");
      const moved = await waitForText("authored.yaml", (t) => t !== AUTHORED);
      await page.waitForTimeout(1000);
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("authored.yaml", (t) => t === AUTHORED);
      await page.waitForTimeout(800);
      assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await waitForText("authored.yaml", (t) => t === moved);
      await page.waitForTimeout(800);
      assert.deepEqual(await drawnOrder(page), ["client", "db", "api"]);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  },
);

// ── (f) read-only views ────────────────────────────────────────────────────────────────
await check(
  "(f) view mode and the published viewer cannot reorder",
  async () => {
    await reset("authored.yaml");
    const { context, page } = await newPage("light");
    try {
      await openDoc(page, "authored.yaml", "light", { edit: false });
      assert.equal(
        await page
          .locator(`[data-slot="seq-participant-header"][data-reorderable]`)
          .count(),
        0,
        "no header is reorderable in view mode",
      );
      const box = await header(page, "client").boundingBox();
      await dragHeader(page, "client", box.width * 2.5);
      await page.locator(`.react-flow__node[data-id="client"]`).focus();
      await page.keyboard.press("Alt+ArrowRight");
      assert.equal(
        await page.locator(`[data-slot="seq-reorder-indicator"]`).count(),
        0,
      );
      assert.equal(await page.getByRole("alertdialog").count(), 0);
      await stays("authored.yaml", AUTHORED);
      assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
      // The published file.
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const downloading = page.waitForEvent("download", { timeout: 120000 });
      await page
        .getByRole("menuitem", { name: "Interactive HTML", exact: true })
        .click();
      const download = await downloading;
      const published = new URL("published.atlas.html", dir).pathname;
      await download.saveAs(published);
      const view = await context.newPage();
      await view.goto(pathToFileURL(published).href);
      await view.locator(".react-flow__node:visible").first().waitFor();
      await view.waitForTimeout(1500);
      assert.equal(
        await view
          .locator(`[data-slot="seq-participant-header"][data-reorderable]`)
          .count(),
        0,
      );
      const vbox = await header(view, "client").boundingBox();
      await view.mouse.move(vbox.x + 20, vbox.y + 10);
      await view.mouse.down();
      await view.mouse.move(vbox.x + 400, vbox.y + 12, { steps: 12 });
      assert.equal(
        await view.locator(`[data-slot="seq-reorder-indicator"]`).count(),
        0,
      );
      await view.mouse.up();
      await view.locator(`.react-flow__node[data-id="client"]`).focus();
      await view.keyboard.press("Alt+ArrowRight");
      assert.deepEqual(await drawnOrder(view), ["client", "api", "db"]);
      await rm(published, { force: true });
      return "view mode and viewer: nothing draggable, nothing written";
    } finally {
      await context.close();
    }
  },
);

// ── (g) architecture manual dragging unchanged ─────────────────────────────────────────
await check(
  "(g) architecture manual drag still writes that node's position",
  async () => {
    await reset("arch.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "arch.yaml", "light");
      const node = page.locator(`.react-flow__node[data-id="a"]`);
      const box = await node.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 60,
        box.y + box.height / 2 + 80,
        { steps: 10 },
      );
      await page.mouse.up();
      const text = await waitForText("arch.yaml", (t) => t !== ARCH);
      assert.match(text, /id: a[^\n]*position/);
      assert.match(text, /id: b[^\n]*position: \{ x: 320, y: 0 \}/);
      assert.equal(
        await page.getByRole("alertdialog").count(),
        0,
        "no prompt under manual",
      );
      assert.equal(
        await page.locator(`[data-slot="seq-reorder-indicator"]`).count(),
        0,
      );
      assert.deepEqual(problems, []);
      return text.split("\n").find((l) => l.includes("id: a"));
    } finally {
      await context.close();
    }
  },
);

// ── (h) Escape cancels a header drag ───────────────────────────────────────────────────
for (const [name, original] of [
  ["authored.yaml", AUTHORED],
  ["auto.yaml", AUTO],
])
  await check(
    `(h) Escape cancels a drag (${name}): no write, no prompt`,
    async () => {
      await reset(name);
      const { context, page, problems } = await newPage("light");
      try {
        await openDoc(page, name, "light");
        const box = await header(page, "client").boundingBox();
        const target = await header(page, "api").boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + target.x + target.width - box.x, y + 3, {
          steps: 12,
        });
        await page.locator(`[data-slot="seq-reorder-indicator"]`).waitFor();
        await page.keyboard.press("Escape");
        // Escape cancels the gesture only: the shell must not also leave edit mode.
        assert.equal(
          await page.getByRole("button", { name: "Done" }).count(),
          1,
          "still in edit mode",
        );
        assert.equal(
          await page.locator(`[data-slot="seq-reorder-indicator"]`).count(),
          0,
          "the insertion line is gone",
        );
        assert.equal(
          await header(page, "client").getAttribute("data-reordering"),
          null,
          "the ghost is gone",
        );
        await page.mouse.up();
        assert.equal(await page.getByRole("alertdialog").count(), 0);
        await stays(name, original);
        assert.deepEqual(await drawnOrder(page), ["client", "api", "db"]);
        assert.deepEqual(problems, []);
      } finally {
        await context.close();
      }
    },
  );

// ── (i) the canvas does not re-register its layout handlers on every render ─────────────
for (const [name, ids] of [
  ["authored.yaml", ["client", "api"]],
  ["arch.yaml", ["a", "b"]],
])
  await check(
    `(i) layout handlers stay registered across renders (${name})`,
    async () => {
      await reset(name);
      const { context, page } = await newPage("light");
      try {
        await openDoc(page, name, "light");
        await page.evaluate(async () => {
          const { layoutBridge } = await import("/src/layout/layout-bridge.ts");
          const real = layoutBridge.register;
          window.__registers = 0;
          layoutBridge.register = (handlers) => {
            window.__registers += 1;
            return real(handlers);
          };
        });
        // Selection, hover and a click on empty canvas each re-render the canvas pane.
        for (const id of ids) {
          const box = await page
            .locator(`.react-flow__node[data-id="${id}"]:visible`)
            .first()
            .boundingBox();
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.waitForTimeout(250);
        }
        await focusCanvas(page);
        await page.waitForTimeout(500);
        const count = await page.evaluate(() => window.__registers);
        assert.equal(count, 0, `register ran ${count} extra times`);
      } finally {
        await context.close();
      }
    },
  );

await browser.close();
await rm(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
