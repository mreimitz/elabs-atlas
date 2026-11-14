/* DG-93 D2c browser proof: reordering marketecture tiles and resizing region weights under
 * layout: manual. Run from the root of an isolated checkout (it writes workspace/_mkre/ and
 * removes it):
 *   URL=http://localhost:5561 OUT=docs/findings/2026-10-05-dg93-marketecture-reorder/ \
 *   node tests/marketecture-reorder.mjs
 *
 * (a) manual layout: a tile dragged past its neighbour writes only the order (same lines, moved);
 *     the drawing re-lays out with no lane-grid geometry issue; no position keys. Light + dark.
 * (b) a weight handle drag changes exactly two weight: values.
 * (c) auto layout: the drag asks the first-drag question; "Put it back" writes nothing; "Switch
 *     to manual" writes layout: manual and then the order.
 * (d) keyboard: Alt+Arrow reorders, Alt+Shift+Arrow resizes, each announced. Light + dark.
 * (e) one gesture is one undo step: exact text back, redo re-applies.
 * (f) view mode and the published viewer cannot edit.
 * (g) architecture dragging and sequence reorder are unchanged.
 * (h) a starter with derived ids reorders and every id is the same.
 * (i) top-level regions: insertion bar mid-drag, the write, and gap handles between them.
 */
/* global localStorage, document, process, console, performance */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5561";
const out =
  process.env.OUT ?? "docs/findings/2026-10-05-dg93-marketecture-reorder/";
const dir = new URL("../workspace/_mkre/", import.meta.url);
const file = (name) => new URL(name, dir);
await mkdir(out, { recursive: true });
await mkdir(dir, { recursive: true });

const AUTHORED = `# yaml-language-server: $schema=../../schema/arch-diagram.v2.schema.json
diagram: "2"
kind: marketecture
title: Reorder demo
layout: manual
regions:
  # the pillars
  - id: pillars
    type: row
    children:
      # analyze
      - id: analyze
        type: column
        title: Analyze
        weight: 1
        children:
          - { id: viz, label: Visual discovery, size: card, caption: See patterns. }   # trailing viz
          - id: models
            label: In-memory models
            size: card
            caption: Fast answers.
      - id: act
        type: column
        title: Act
        weight: 1
        children:
          - { id: alerts, label: Alerts, size: card, caption: Know first. }
          - { id: auto, label: Automation, size: card, caption: Do it for me. }
      - id: share
        type: column
        title: Share
        weight: 2
        children:
          - { id: reports, label: Reports, size: card, caption: Send a view. }
  - id: base
    type: band
    title: Foundation
    children:
      - { id: gov, label: Governance, size: chip }
      - { id: sec, label: Security, size: chip }
      - { id: ops, label: Operations, size: chip }
`;
const AUTO = AUTHORED.replace("layout: manual\n", "");
const STARTER = (
  await readFile(
    new URL("../workspace/starters/marketecture/pillars.yaml", import.meta.url),
    "utf8",
  )
).replace(/^# starter-.*\n/gm, "");
const DERIVED = `diagram: "2"
kind: marketecture
title: Derived ids
layout: manual
regions:
  - type: row
    title: Row
    children:
      - Sync
      - { label: Sync, size: card }
      - Other
      - label: Sync
        caption: third
`;
const STACK = (
  await readFile(
    new URL("../workspace/starters/marketecture/stack.yaml", import.meta.url),
    "utf8",
  )
)
  .replace(/^# starter-.*\n/gm, "")
  .replace(
    "title: Layered platform\n",
    "title: Layered platform\nlayout: manual\n",
  );
// Wide and short, so the slide has height to give: three weighted bands share it.
const WIDE_STACK = `diagram: "2"
kind: marketecture
title: Wide stack
layout: manual
regions:
  - id: top
    type: band
    weight: 1
    children:
      - { label: Wide capability number 1, size: chip }
      - { label: Wide capability number 2, size: chip }
      - { label: Wide capability number 3, size: chip }
      - { label: Wide capability number 4, size: chip }
      - { label: Wide capability number 5, size: chip }
      - { label: Wide capability number 6, size: chip }
      - { label: Wide capability number 7, size: chip }
      - { label: Wide capability number 8, size: chip }
      - { label: Wide capability number 9, size: chip }
      - { label: Wide capability number 10, size: chip }
  - id: middle
    type: band
    weight: 1
    children:
      - { label: Search, size: chip }
  - id: bottom
    type: band
    weight: 1
    children:
      - { label: Storage, size: chip }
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
const SEQ = `diagram: "2"
kind: sequence
title: Sequence
layout: manual
participants:
  - { id: client, title: Browser, type: actor }
  - { id: api, title: Orders API, type: service }
messages:
  - client -> api: GET /orders/42
`;
const FILES = {
  "authored.yaml": AUTHORED,
  "auto.yaml": AUTO,
  "starter.yaml": STARTER.replace(
    "title: Three pillars\n",
    "title: Three pillars\nlayout: manual\n",
  ),
  "derived.yaml": DERIVED,
  "stack.yaml": STACK,
  "stackw.yaml": WIDE_STACK,
  "arch.yaml": ARCH,
  "seq.yaml": SEQ,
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
  await page.goto(`${base}/#d/_mkre/${name}`);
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

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const boxOf = async (page, id) => {
  const box = await node(page, id).boundingBox();
  assert.ok(box, `${id} is drawn`);
  return box;
};

/** The layout recomputed in the page: geometry issues (zero when it is sound). */
const geometryIssues = (page) =>
  page.evaluate(async () => {
    // The app's own instance of the store: Vite adds ?t=... to a module it hot-updated.
    const url =
      performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((n) => n.includes("/src/state/diagram-store.ts"))
        .pop() ?? "/src/state/diagram-store.ts";
    const { diagramStore } = await import(url);
    const family = await import("/src/layout/families/lane-grid.ts");
    for (let i = 0; i < 40; i += 1) {
      const { graph } = diagramStore.get().drawn;
      const layout = family.layoutLaneGridScene({
        nodes: graph.nodes,
        edges: graph.edges,
      });
      if (layout)
        return family.checkLaneGridGeometry(layout).map((i) => i.message);
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("the drawn graph never held a laid-out marketecture");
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

/** Drag a node by (dx, dy) screen px in steps; `shot` captures mid-drag (the insertion bar). */
async function dragNode(page, id, dx, dy, shot, grabEdge = false, during) {
  const box = await boxOf(page, id);
  // A region is grabbed by its edge (its children fill the middle).
  const x = grabEdge ? box.x + 4 : box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 3, y + dy / 3, { steps: 6 });
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  if (shot) {
    await page.locator(`[data-slot="mk-reorder-guide"]`).waitFor();
    // The bar follows the last pointer event a frame later; let it settle before the picture.
    await page.waitForTimeout(400);
    await page.screenshot({ path: shot });
  }
  if (during) await during();
  await page.mouse.up();
}

/** Click empty canvas (bottom-right of the pane) so keys reach the shell. */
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
/** Lines present a different number of times in `before` and `after`. */
function changedLines(before, after) {
  const count = (list) =>
    list.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());
  const ca = count(lines(before));
  const cb = count(lines(after));
  const diff = [];
  for (const [l, n] of ca) if ((cb.get(l) ?? 0) !== n) diff.push(l);
  for (const [l, n] of cb) if ((ca.get(l) ?? 0) !== n) diff.push(l);
  return diff;
}
const weightsOf = (text) =>
  [...text.matchAll(/weight: ([\d.]+)/g)].map((m) => m[1]);
const status = (page, id) =>
  page.locator(
    `.react-flow__node[data-id="${id}"] [data-slot="mk-reorder-status"]`,
  );

// ── (a) manual layout drag, light and dark ───────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(a) manual drag reorders only the order, ${theme}`, async () => {
    await reset("authored.yaml");
    const { context, page, problems } = await newPage(theme);
    try {
      await openDoc(page, "authored.yaml", theme);
      const viz = await boxOf(page, "viz");
      const models = await boxOf(page, "models");
      assert.ok(viz.y < models.y);
      await dragNode(
        page,
        "viz",
        0,
        models.y + models.height / 2 + 12 - (viz.y + viz.height / 2),
        `${out}a-manual-mid-drag-${theme}-1440.png`,
      );
      const text = await waitForText("authored.yaml", (t) => t !== AUTHORED);
      noPositions(text);
      assert.deepEqual(
        changedLines(AUTHORED, text),
        [],
        "the same lines, only moved: none added, removed or edited",
      );
      assert.deepEqual([...lines(text)].sort(), [...lines(AUTHORED)].sort());
      assert.ok(
        text.indexOf("id: models") < text.indexOf("id: viz"),
        "models now comes first",
      );
      assert.ok(
        text.includes("# trailing viz"),
        "the trailing comment moved with viz",
      );
      await page.waitForTimeout(1500);
      const after = {
        viz: await boxOf(page, "viz"),
        models: await boxOf(page, "models"),
      };
      assert.ok(after.models.y < after.viz.y, "the drawing re-laid out");
      assert.deepEqual(await geometryIssues(page), [], "no geometry issue");
      assert.equal(
        await page.locator(`[data-slot="mk-reorder-guide"]`).count(),
        0,
      );
      await page.screenshot({ path: `${out}a-manual-after-${theme}-1440.png` });
      assert.deepEqual(problems, []);
      return "viz now after models";
    } finally {
      await context.close();
    }
  });

// ── (b) weight handle ──────────────────────────────────────────────────────────────────
await check("(b) a weight handle changes exactly two weights", async () => {
  await reset("authored.yaml");
  const { context, page, problems } = await newPage("light");
  try {
    await openDoc(page, "authored.yaml", "light");
    const before = await boxOf(page, "act");
    const handle = page.locator(
      `[data-slot="mk-weight-handle"][data-region="pillars"][data-gap="1"]`,
    );
    await handle.waitFor({ state: "attached" });
    const hb = await handle.boundingBox();
    const x = hb.x + hb.width / 2;
    const y = hb.y + hb.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y, { steps: 5 });
    await page.mouse.move(x + 50, y, { steps: 8 });
    await page
      .locator(`[data-slot="mk-reorder-guide"][data-kind="weight"]`)
      .waitFor();
    await page.screenshot({ path: `${out}b-weight-mid-drag-light-1440.png` });
    await page.mouse.up();
    const text = await waitForText("authored.yaml", (t) => t !== AUTHORED);
    noPositions(text);
    const changed = changedLines(AUTHORED, text);
    assert.ok(changed.length > 0, "something changed");
    assert.ok(changed.every((l) => /weight:/.test(l)));
    const was = weightsOf(AUTHORED);
    const now = weightsOf(text);
    assert.equal(now.length, was.length);
    assert.equal(
      now.filter((w, i) => w !== was[i]).length,
      2,
      "exactly two weights differ",
    );
    assert.equal(now[0], was[0], "the first pillar's weight is untouched");
    await page.waitForTimeout(1500);
    const after = await boxOf(page, "act");
    assert.ok(
      after.width > before.width + 10,
      `act grew ${before.width} -> ${after.width}`,
    );
    assert.deepEqual(await geometryIssues(page), []);
    await page.screenshot({ path: `${out}b-weight-after-light-1440.png` });
    assert.deepEqual(problems, []);
    return `weights ${was.join("/")} -> ${now.join("/")}`;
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
      const viz = await boxOf(page, "viz");
      const models = await boxOf(page, "models");
      const dy = models.y + models.height / 2 + 12 - (viz.y + viz.height / 2);
      await dragNode(page, "viz", 0, dy);
      const dialog = page.getByRole("alertdialog");
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /Switch to manual layout\?/);
      assert.match(await dialog.innerText(), /order and the weights/);
      await page.screenshot({
        path: `${out}c-first-drag-dialog-light-1440.png`,
      });
      await dialog.getByRole("button", { name: "Put it back" }).click();
      await dialog.waitFor({ state: "detached" });
      await stays("auto.yaml", AUTO);
      const back = await boxOf(page, "viz");
      assert.ok(Math.abs(back.y - viz.y) < 2, "the tile is back where it was");
      await dragNode(page, "viz", 0, dy);
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Switch to manual" }).click();
      const text = await waitForText("auto.yaml", (t) => t !== AUTO);
      noPositions(text);
      assert.match(text, /^layout: manual$/m);
      assert.deepEqual(changedLines(AUTO, text), ["layout: manual"]);
      assert.ok(text.indexOf("id: models") < text.indexOf("id: viz"));
      assert.deepEqual(problems, []);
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
  await check(
    `(d) Alt+Arrow reorders, Alt+Shift+Arrow resizes, announced, ${theme}`,
    async () => {
      await reset("authored.yaml");
      const { context, page, problems } = await newPage(theme);
      try {
        await openDoc(page, "authored.yaml", theme);
        await node(page, "viz").focus();
        await page.keyboard.press("Alt+ArrowDown");
        await page.waitForFunction(() =>
          document
            .querySelector(
              `.react-flow__node[data-id="analyze"] [data-slot="mk-reorder-status"]`,
            )
            ?.textContent?.includes("position 2 of 2"),
        );
        const said = await status(page, "analyze").textContent();
        assert.match(
          said,
          /Visual discovery moved to position 2 of 2, after In-memory models\./,
        );
        let text = await waitForText("authored.yaml", (t) => t !== AUTHORED);
        noPositions(text);
        assert.deepEqual(changedLines(AUTHORED, text), []);
        await page.waitForTimeout(1200);
        assert.equal(
          await page.evaluate(
            () =>
              document.activeElement?.closest(".react-flow__node")?.dataset.id,
          ),
          "viz",
          "focus stays on the moved tile",
        );
        // The end of the list announces instead of moving.
        await page.keyboard.press("Alt+ArrowDown");
        await page.waitForFunction(() =>
          document
            .querySelector(
              `.react-flow__node[data-id="analyze"] [data-slot="mk-reorder-status"]`,
            )
            ?.textContent?.includes("already last"),
        );
        // The other axis is not this gesture's key: nothing moves, nothing is written.
        await page.keyboard.press("Alt+ArrowRight");
        // Weight: the Act column grows against Share.
        const before = text;
        await node(page, "act").focus();
        await page.keyboard.press("Alt+Shift+ArrowRight");
        await page.waitForFunction(() =>
          /widened/.test(
            document.querySelector(
              `.react-flow__node[data-id="pillars"] [data-slot="mk-reorder-status"]`,
            )?.textContent ?? "",
          ),
        );
        const weightSaid = await status(page, "pillars").textContent();
        assert.equal(
          await page
            .locator(`[data-slot="mk-reorder-status"]`)
            .evaluateAll(
              (els) => els.filter((el) => el.textContent?.trim()).length,
            ),
          1,
          "one live region says it",
        );
        assert.match(
          weightSaid,
          /Act widened: weight [\d.]+, next to Share [\d.]+\./,
        );
        text = await waitForText("authored.yaml", (t) => t !== before);
        assert.ok(
          changedLines(before, text).every((l) => /weight:/.test(l)),
          "only weight lines changed",
        );
        assert.equal(
          weightsOf(text).filter((w, i) => w !== weightsOf(before)[i]).length,
          2,
        );
        await page.waitForTimeout(1200);
        await page.screenshot({
          path: `${out}d-keyboard-after-${theme}-1440.png`,
        });
        assert.deepEqual(problems, []);
        return `${said} | ${weightSaid}`;
      } finally {
        await context.close();
      }
    },
  );

await check(
  "(e) one reorder is one undo step: exact text back, redo re-applies",
  async () => {
    await reset("authored.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "authored.yaml", "light");
      await node(page, "models").focus();
      await page.keyboard.press("Alt+ArrowUp");
      const moved = await waitForText("authored.yaml", (t) => t !== AUTHORED);
      await page.waitForTimeout(1000);
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("authored.yaml", (t) => t === AUTHORED);
      await page.waitForTimeout(800);
      const viz = await boxOf(page, "viz");
      const models = await boxOf(page, "models");
      assert.ok(viz.y < models.y, "undone in the drawing");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await waitForText("authored.yaml", (t) => t === moved);
      await page.waitForTimeout(800);
      assert.ok((await boxOf(page, "models")).y < (await boxOf(page, "viz")).y);
      // a weight step is one step too
      await node(page, "act").focus();
      await page.keyboard.press("Alt+Shift+ArrowRight");
      const sized = await waitForText("authored.yaml", (t) => t !== moved);
      await page.waitForTimeout(800);
      await focusCanvas(page);
      await page.keyboard.press("ControlOrMeta+z");
      await waitForText("authored.yaml", (t) => t === moved);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await waitForText("authored.yaml", (t) => t === sized);
      assert.deepEqual(problems, []);
    } finally {
      await context.close();
    }
  },
);

// ── (f) read-only views ────────────────────────────────────────────────────────────────
await check("(f) view mode and the published viewer cannot edit", async () => {
  await reset("authored.yaml");
  const { context, page } = await newPage("light");
  try {
    await openDoc(page, "authored.yaml", "light", { edit: false });
    assert.equal(
      await page.locator(`[data-slot="mk-weight-handle"]`).count(),
      0,
      "no handle in view mode",
    );
    const offset = async (p) =>
      (await boxOf(p, "viz")).y - (await boxOf(p, "models")).y;
    const viz = await offset(page);
    await dragNode(page, "viz", 0, 160);
    await node(page, "viz").focus();
    await page.keyboard.press("Alt+ArrowDown");
    await page.keyboard.press("Alt+Shift+ArrowRight");
    assert.equal(
      await page.locator(`[data-slot="mk-reorder-guide"]`).count(),
      0,
    );
    assert.equal(await page.getByRole("alertdialog").count(), 0);
    await stays("authored.yaml", AUTHORED);
    assert.ok(
      Math.abs((await offset(page)) - viz) < 2,
      "the tile did not move against its neighbour",
    );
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
      await view.locator(`[data-slot="mk-weight-handle"]`).count(),
      0,
    );
    const vbox = await boxOf(view, "viz");
    const vOffset = await offset(view);
    await view.mouse.move(vbox.x + vbox.width / 2, vbox.y + vbox.height / 2);
    await view.mouse.down();
    await view.mouse.move(
      vbox.x + vbox.width / 2,
      vbox.y + vbox.height / 2 + 160,
      { steps: 12 },
    );
    assert.equal(
      await view.locator(`[data-slot="mk-reorder-guide"]`).count(),
      0,
    );
    await view.mouse.up();
    await view.waitForTimeout(500);
    assert.ok(
      Math.abs((await offset(view)) - vOffset) < 2,
      "the viewer's tile did not move against its neighbour",
    );
    await view.locator(`.react-flow__node[data-id="viz"]`).focus();
    await view.keyboard.press("Alt+ArrowDown");
    assert.ok(Math.abs((await offset(view)) - vOffset) < 2);
    await rm(published, { force: true });
    return "view mode and viewer: no handle, nothing draggable, nothing written";
  } finally {
    await context.close();
  }
});

// ── (g) architecture and sequence unchanged ────────────────────────────────────────────
await check(
  "(g) architecture drag still writes a position; sequence reorder still works",
  async () => {
    await reset("arch.yaml");
    await reset("seq.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "arch.yaml", "light");
      const box = await boxOf(page, "a");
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
        await page.locator(`[data-slot="mk-reorder-guide"]`).count(),
        0,
      );
      await openDoc(page, "seq.yaml", "light");
      await node(page, "client").focus();
      await page.keyboard.press("Alt+ArrowRight");
      const seq = await waitForText("seq.yaml", (t) => t !== SEQ);
      assert.ok(seq.indexOf("id: api") < seq.indexOf("id: client"));
      assert.deepEqual(problems, []);
      return "arch position written; sequence order written";
    } finally {
      await context.close();
    }
  },
);

// ── (h) derived ids stay put ───────────────────────────────────────────────────────────
await check(
  "(h) a starter reorders, and derived ids survive a reorder of repeats",
  async () => {
    await reset("starter.yaml");
    await reset("derived.yaml");
    const { context, page, problems } = await newPage("light");
    try {
      await openDoc(page, "starter.yaml", "light");
      // reorder the second pillar's two cards by keyboard (ids are authored on the pillars,
      // derived on the cards)
      const ids = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")].map(
          (n) => n.dataset.id,
        ),
      );
      const card = ids.find((id) => /capability-three/.test(id));
      assert.ok(card, `a derived card id exists in ${ids.join(",")}`);
      await node(page, card).focus();
      await page.keyboard.press("Alt+ArrowDown");
      const text = await waitForText(
        "starter.yaml",
        (t) => t !== FILES["starter.yaml"],
      );
      assert.deepEqual(changedLines(FILES["starter.yaml"], text), []);
      await page.waitForTimeout(1200);
      const after = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")]
          .map((n) => n.dataset.id)
          .sort(),
      );
      assert.deepEqual(
        after,
        [...ids].sort(),
        "every node id is the same after the reorder",
      );
      // repeats: two cards named Sync, a third, an Other; move the first Sync after Other
      await openDoc(page, "derived.yaml", "light");
      const row = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")].map(
          (n) => n.dataset.id,
        ),
      );
      assert.ok(
        row.includes("sync") &&
          row.includes("sync-2") &&
          row.includes("sync-3"),
        row.join(","),
      );
      const cardOne = await page.evaluate(() =>
        document
          .querySelector(`.react-flow__node[data-id="sync-2"]`)
          ?.getAttribute("aria-label"),
      );
      await node(page, "sync").focus();
      await page.keyboard.press("Alt+ArrowRight");
      const written = await waitForText("derived.yaml", (t) => t !== DERIVED);
      assert.match(
        written,
        /\{ label: Sync, id: sync \}/,
        "the old id was written down",
      );
      await page.waitForTimeout(1200);
      const cardTwo = await page.evaluate(() =>
        document
          .querySelector(`.react-flow__node[data-id="sync-2"]`)
          ?.getAttribute("aria-label"),
      );
      assert.equal(cardTwo, cardOne, "sync-2 is still the same tile");
      assert.deepEqual(problems, []);
      return (
        "ids pinned: " +
        written
          .split("\n")
          .filter((l) => /id:/.test(l))
          .join(" ; ")
      );
    } finally {
      await context.close();
    }
  },
);

// ── (i) top-level regions: insertion bar, handles and the write ────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(i) top-level regions reorder with an insertion bar, ${theme}`,
    async () => {
      await reset("stack.yaml");
      const { context, page, problems } = await newPage(theme);
      try {
        await openDoc(page, "stack.yaml", theme);
        const first = await boxOf(page, "experience");
        const second = await boxOf(page, "services");
        assert.ok(first.y < second.y);
        await dragNode(
          page,
          "experience",
          0,
          second.y + second.height / 2 + 12 - (first.y + first.height / 2),
          `${out}i-top-level-mid-drag-${theme}-1440.png`,
          true,
          async () => {
            // The bar sits between Services and Data: where the dropped region would land.
            const bar = await page
              .locator(`[data-slot="mk-reorder-guide"]`)
              .boundingBox();
            const above = await boxOf(page, "services");
            const below = await boxOf(page, "data");
            assert.ok(
              bar.y > above.y + above.height - 12 && bar.y < below.y + 12,
              `bar y ${bar.y} between ${above.y + above.height} and ${below.y}`,
            );
          },
        );
        const guide = await page
          .locator(`[data-slot="mk-reorder-guide"]`)
          .count();
        assert.equal(guide, 0, "the bar is gone after the drop");
        const text = await waitForText(
          "stack.yaml",
          (t) => t !== FILES["stack.yaml"],
        );
        noPositions(text);
        assert.deepEqual(changedLines(FILES["stack.yaml"], text), []);
        assert.ok(
          text.indexOf("id: services") < text.indexOf("id: experience"),
        );
        await page.waitForTimeout(1500);
        assert.ok(
          (await boxOf(page, "services")).y <
            (await boxOf(page, "experience")).y,
        );
        assert.deepEqual(await geometryIssues(page), []);
        // a handle between top-level regions resizes the two (weights only); the weighted
        // variant has room to give (the slide is filled to 16:9)
        await reset("stackw.yaml");
        await openDoc(page, "stackw.yaml", theme);
        const handles = page.locator(
          `[data-slot="mk-weight-handle"][data-region="@marketecture"]`,
        );
        assert.ok(
          (await handles.count()) >= 1,
          "handles between top-level regions",
        );
        const hb = await handles.first().boundingBox();
        const x = hb.x + hb.width / 2;
        const y = hb.y + hb.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 15, { steps: 5 });
        await page.mouse.move(x, y + 40, { steps: 8 });
        await page
          .locator(`[data-slot="mk-reorder-guide"][data-kind="weight"]`)
          .waitFor();
        if (theme === "light")
          await page.screenshot({
            path: `${out}i-top-level-weight-mid-drag-light-1440.png`,
          });
        await page.mouse.up();
        const sized = await waitForText(
          "stackw.yaml",
          (t) => t !== FILES["stackw.yaml"],
        );
        noPositions(sized);
        const added = changedLines(FILES["stackw.yaml"], sized);
        assert.ok(
          added.length > 0 && added.every((l) => /weight:/.test(l)),
          added.join(" | "),
        );
        assert.deepEqual(problems, []);
        return `order then ${added.length} weight line(s)`;
      } finally {
        await context.close();
      }
    },
  );

for (const name of Object.keys(FILES)) await rm(file(name), { force: true });
await rm(dir, { recursive: true, force: true });
await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
