/**
 * DG-534 (D2c-2): the board's Outline panel, in the editor and in the read-only view.
 *
 * - The tree lists every object in outline order (the order Tab walks): members nest beneath their
 *   frame or group; an object without words is named by its kind and ID; an object the board draws
 *   as a placeholder is a neutral entry with its ID, never dropped.
 * - A "Outline" toggle in the board bar's actions slot (aria-pressed) opens a complementary landmark
 *   named "Outline" holding a list, one list item per object.
 * - In the editor a pick selects the object's unit, brings the camera to it (a glide; none under
 *   reduced motion) and focuses the canvas with that selection; Escape in the panel hands focus back
 *   to the canvas with the selection intact.
 * - In the editor Shift+Enter and Shift+click on an entry toggle the object's unit in the selection,
 *   in the order picked; focus stays on the entry, the panel stays open, a locked object flashes.
 * - The panel and the Details panel are never open together, also for a board just returned to.
 * - A fit and a pick aim at the canvas the open panel leaves, also while the panel still slides.
 * - The panel's surface has one source, the reading chrome's style sheet.
 * - In the read-only view the outline opens and a pick selects to read (no tool row, no edit).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { group } from "../../src/spec/whiteboard-edit.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// A page slot of 1200 by 800 pixels, so the canvases fit the board as in the browser.
window.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 1200,
  bottom: 800,
  width: 1200,
  height: 800,
});

const {
  WhiteboardEditor,
  WhiteboardView,
  AssetBarSlot,
  outlineOpen,
  detailsPanelActions,
  editorRenderProbe,
  outlineName,
  outlineOrder,
  outlineTree,
} = (
  await runnerImport(`${root}scripts/tests/helpers/whiteboard-canvases.mjs`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** wb-small with `n2` and `t-note` grouped as `g-pair` (both sit in the frame `f-ingest`). */
const grouped = group(small, ["n2", "t-note"], { id: "g-pair" });
assert.ok(grouped.ok);
const TEXT = grouped.text;
/** A board of another size than TEXT. */
const OTHER = readFileSync(
  new URL("./fixtures/whiteboards/wb-every-type.yaml", import.meta.url),
  "utf8",
);
const ORDER = [
  "f-ingest",
  "n1",
  "s-api",
  "c-calls",
  "g-pair",
  "n2",
  "t-note",
  "f-store",
  "s-db",
  "p-schema",
  "n3",
  "c-free",
  "i-mark",
];

const motion = (pref) =>
  document.documentElement.setAttribute("data-motion-pref", pref);

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render([
      h("header", { key: "bar" }, [
        h(AssetBarSlot, { key: "views", name: "views" }),
        h(AssetBarSlot, { key: "actions", name: "actions" }),
      ]),
      { ...element, key: "page" },
    ]),
  );
  return async () => {
    await act(async () => view.unmount());
    host.remove();
  };
}
const $ = (selector) => document.querySelector(selector);
const toggle = () =>
  $(
    '[data-slot="asset-bar-slot-actions"] [data-slot="whiteboard-outline-toggle"]',
  );
const panel = () => $('[data-slot="whiteboard-outline"]');
const entry = (id) =>
  $(`[data-outline-id="${id}"] > [data-slot="whiteboard-outline-entry"]`);
const click = (element) =>
  act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
const key = (element, name) =>
  act(async () => {
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: name, bubbles: true }),
    );
  });
const camera = () =>
  $('[data-slot="whiteboard-camera"]').getAttribute("data-transform");

test("the outline lists every object in Tab order, members nested, unnamed and undrawn objects by kind and ID", () => {
  const board = loadWhiteboard(TEXT).board;
  assert.deepEqual(outlineOrder(board), ORDER);
  assert.deepEqual(
    [...outlineOrder(board)].sort(),
    board.objects.map((object) => object.id).sort(),
    "nothing dropped",
  );
  const shape = (entries) =>
    entries.map((e) => [e.id, e.name, e.drawn, shape(e.children)]);
  assert.deepEqual(shape(outlineTree(board)), [
    [
      "f-ingest",
      "Ingest path",
      true,
      [
        ["n1", "Latency budget is 200 ms", true, []],
        ["s-api", "Ingest API", true, []],
        ["c-calls", "writes", true, []],
        [
          "g-pair",
          "Group g-pair",
          true,
          [
            ["n2", "Who owns retries?", true, []],
            ["t-note", "Every write passes the API.", true, []],
          ],
        ],
      ],
    ],
    [
      "f-store",
      "Storage",
      true,
      [
        ["s-db", "Event store", true, []],
        ["p-schema", "Placement p-schema", false, []],
        ["n3", "Retention 30 days", true, []],
      ],
    ],
    ["c-free", "Connector c-free", true, []],
    ["i-mark", "Drawing i-mark", true, []],
  ]);
  assert.equal(
    outlineName({ id: "r3", type: "shape", shape: "rect", label: "" }),
    "Rectangle r3",
  );
  assert.equal(
    outlineName({
      id: "n9",
      type: "sticky",
      text: "\n  First   line \nSecond",
    }),
    "First line",
  );
});

test("a group across two frames sits under the first, and the frames stay side by side", () => {
  const spanning = group(small, ["n1", "n3"], { id: "g-span" });
  assert.ok(spanning.ok);
  const { board } = loadWhiteboard(spanning.text);
  const members = (id) => board.objects.find((o) => o.id === id).members;
  assert.ok(members("f-ingest").includes("n1"));
  assert.ok(members("f-store").includes("n3"));
  const ids = (entries) =>
    entries.map((e) => (e.children.length ? [e.id, ids(e.children)] : e.id));
  const tree = ids(outlineTree(board));
  assert.deepEqual(
    tree.map((e) => (Array.isArray(e) ? e[0] : e)),
    ["f-ingest", "f-store", "c-free", "i-mark"],
  );
  const inside = (id) => tree.find((e) => e[0] === id)[1];
  assert.deepEqual(
    inside("f-ingest").find((e) => e[0] === "g-span"),
    ["g-span", ["n1", "n3"]],
  );
  assert.deepEqual(inside("f-store"), ["s-db", "p-schema"]);
  // Tab walks the same order: all of the first frame, then the second.
  const order = outlineOrder(board);
  assert.deepEqual(order, tree.flat(Infinity));
  assert.deepEqual(
    [...order].sort(),
    board.objects.map((object) => object.id).sort(),
    "nothing dropped, nothing twice",
  );
  // A frame that a frame lists keeps its place inside it, also with a group across both.
  const nested = {
    ...board,
    objects: board.objects.map((o) =>
      o.id === "f-store" ? { ...o, members: [...o.members, "f-ingest"] } : o,
    ),
  };
  assert.deepEqual(
    outlineTree(nested).map((e) => e.id),
    ["f-store", "c-free", "i-mark"],
  );
  assert.equal(new Set(outlineOrder(nested)).size, board.objects.length);
});

test("editor: the bar's Outline toggle opens a named landmark whose pick selects, brings into view and focuses the canvas", async () => {
  motion("reduced");
  let controller = null;
  const done = await mount(
    h(WhiteboardEditor, {
      text: TEXT,
      onChange: () => {},
      onReady: (made) => {
        controller = made;
      },
    }),
  );
  const canvas = $('[data-slot="whiteboard-editor"]');
  assert.equal(toggle().getAttribute("aria-pressed"), "false");
  assert.equal(panel().getAttribute("data-state"), "closed");
  assert.equal(
    $('[data-slot="whiteboard-outline-entry"]'),
    null,
    "built only while open",
  );

  await click(toggle());
  assert.equal(toggle().getAttribute("aria-pressed"), "true");
  assert.equal(panel().tagName, "ASIDE", "a complementary landmark");
  assert.equal(panel().getAttribute("aria-label"), "Outline");
  const list = panel().querySelector('[role="list"]');
  assert.ok(list);
  assert.deepEqual(
    [...list.querySelectorAll("li")].map((li) =>
      li.getAttribute("data-outline-id"),
    ),
    ORDER,
  );
  assert.ok(
    [...list.querySelectorAll("li")].every((li) => li.closest('[role="list"]')),
  );
  assert.equal(entry("p-schema").textContent, "Placement p-schema");
  assert.equal(entry("p-schema").getAttribute("data-drawn"), "false");
  assert.equal(entry("c-free").textContent, "Connector c-free");
  assert.ok(
    $('[data-outline-id="g-pair"] [data-outline-id="t-note"]'),
    "a group's members nest beneath it",
  );

  // Zoomed in on the top left, `n3` is out of view: a pick of it brings it in, at once (reduced).
  controller.zoomBy(8);
  const zoomed = camera();
  await click(entry("n3"));
  assert.deepEqual(controller.store.getSelection(), ["n3"]);
  assert.notEqual(camera(), zoomed, "the camera came to it");
  assert.equal(document.activeElement, canvas, "focus is on the canvas");
  assert.equal(entry("n3").getAttribute("aria-current"), "true");

  // A group's member selects its group, as a click on the canvas does.
  await click(entry("t-note"));
  assert.deepEqual(controller.store.getSelection(), ["g-pair"]);

  // Escape in the panel: focus back on the canvas, the selection intact.
  entry("s-db").focus();
  await key(entry("s-db"), "Escape");
  assert.equal(document.activeElement, canvas);
  assert.deepEqual(controller.store.getSelection(), ["g-pair"]);

  // With motion, the camera glides there over frames instead of jumping.
  motion("full");
  controller.zoomBy(8);
  const before = camera();
  await click(entry("i-mark"));
  assert.deepEqual(controller.store.getSelection(), ["i-mark"]);
  assert.equal(camera(), before, "no jump on the pick");
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  assert.notEqual(camera(), before, "the glide arrived");

  await click(toggle());
  assert.equal(toggle().getAttribute("aria-pressed"), "false");
  assert.equal(panel().getAttribute("data-state"), "closed");
  await done();
  motion("reduced");
});

test("read-only view: the outline opens with the session's state and a pick selects to read, with no tool row", async () => {
  motion("reduced");
  outlineOpen.set(true);
  const done = await mount(
    h(WhiteboardView, { state: { status: "ready", text: TEXT } }),
  );
  const board = $('[data-slot="whiteboard-view"]');
  assert.equal(
    $('[data-slot="asset-bar-slot-views"]').children.length,
    0,
    "no tool row in the bar",
  );
  assert.equal(toggle().getAttribute("aria-pressed"), "true", "still open");
  assert.equal(panel().getAttribute("aria-label"), "Outline");
  assert.deepEqual(
    [...panel().querySelectorAll("li")].map((li) =>
      li.getAttribute("data-outline-id"),
    ),
    ORDER,
  );
  // Every entry is one button that focuses an object: no edit entries.
  assert.deepEqual(
    [...panel().querySelectorAll("li button")].map((b) =>
      b.getAttribute("data-slot"),
    ),
    ORDER.map(() => "whiteboard-outline-entry"),
  );

  await click(entry("n1"));
  assert.equal(board.getAttribute("data-selected"), "n1");
  assert.ok(
    $('[data-slot="whiteboard-view-selection"]'),
    "the selection draws",
  );
  assert.equal(document.activeElement, board);
  entry("s-db").focus();
  await key(entry("s-db"), "Escape");
  assert.equal(document.activeElement, board);
  assert.equal(board.getAttribute("data-selected"), "n1", "selection intact");
  // Escape on the board clears the reading selection.
  await key(board, "Escape");
  assert.equal(board.getAttribute("data-selected"), null);

  await act(async () => outlineOpen.set(false));
  await done();
});

/** The editor on `text` with the outline open; `run` gets its controller and canvas. */
async function withOutline(text, run, props = {}) {
  motion("reduced");
  let controller = null;
  const done = await mount(
    h(WhiteboardEditor, {
      text,
      onChange: () => {},
      onReady: (made) => {
        controller = made;
      },
      ...props,
    }),
  );
  await act(async () => outlineOpen.set(true));
  try {
    await run(controller, $('[data-slot="whiteboard-editor"]'));
  } finally {
    await act(async () => outlineOpen.set(false));
    await done();
  }
}
const press = async (element, type, init) => {
  const event = new window[type === "click" ? "MouseEvent" : "KeyboardEvent"](
    type,
    { bubbles: true, cancelable: true, ...init },
  );
  await act(async () => {
    element.dispatchEvent(event);
  });
  return event;
};
const shiftEnter = (element, init = {}) =>
  press(element, "keydown", { key: "Enter", shiftKey: true, ...init });

test("craft review: the view has the editor's zoom control, after the Outline panel in both", async () => {
  motion("reduced");
  const order = (canvas) => {
    const nodes = [canvas, panel(), $('[data-slot="whiteboard-zoom"]')];
    for (let n = 1; n < nodes.length; n += 1)
      assert.ok(
        nodes[n - 1].compareDocumentPosition(nodes[n]) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
        "the canvas, the panel, then the zoom control",
      );
  };
  let done = await mount(
    h(WhiteboardEditor, { text: TEXT, onChange: () => {} }),
  );
  order($('[data-slot="whiteboard-editor"]'));
  // On a touch screen the Outline button is as large as the tools beside it.
  assert.match(toggle().className, /(^| )pointer-coarse:size-11( |$)/);
  await done();

  done = await mount(
    h(WhiteboardView, { state: { status: "ready", text: TEXT } }),
  );
  order($('[data-slot="whiteboard-camera"]'));
  const scale = () => Number(/scale\(([\d.]+)\)/.exec(camera())[1]);
  const button = (name) => $(`[data-slot="whiteboard-zoom-${name}"]`);
  await click(button("percent"));
  assert.equal(scale(), 1);
  assert.equal(button("percent").textContent, "100%");
  await click(button("in"));
  assert.equal(scale(), 1.25);
  assert.equal(button("percent").textContent, "125%");
  await click(button("out"));
  assert.equal(scale(), 1);

  // The view renders per camera frame; the control only when its percentage changes.
  const canvas = $('[data-slot="whiteboard-view"]');
  let renders = 0;
  editorRenderProbe.on = (what) => {
    if (what === "zoom") renders += 1;
  };
  try {
    const pointer = (type, x, y) =>
      act(async () => {
        const event = new window.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        });
        Object.defineProperty(event, "pointerId", { value: 1 });
        canvas.dispatchEvent(event);
      });
    const before = camera();
    await pointer("pointerdown", 300, 300);
    await pointer("pointermove", 340, 320);
    await pointer("pointermove", 380, 340);
    await pointer("pointerup", 380, 340);
    assert.notEqual(camera(), before, "the drag moved the board");
    assert.equal(renders, 0, "a pan does not render the zoom control");
    await click(button("in"));
    assert.equal(renders, 1, "a zoom renders it once");
  } finally {
    editorRenderProbe.on = null;
    await done();
  }
});

test("craft review: the view's Fit button fits the board shown now, as the 0 key does", async () => {
  motion("reduced");
  let show;
  const Page = () => {
    const [text, setText] = useState(TEXT);
    show = setText;
    return h(WhiteboardView, { state: { status: "ready", text } });
  };
  const done = await mount(h(Page));
  try {
    const canvas = $('[data-slot="whiteboard-view"]');
    const fit = () => click($('[data-slot="whiteboard-zoom-fit"]'));
    await fit();
    const before = camera();
    await act(async () => show(OTHER));
    await key(canvas, "0");
    const wanted = camera();
    assert.notEqual(wanted, before, "the other board fits differently");
    await click($('[data-slot="whiteboard-zoom-in"]'));
    assert.notEqual(camera(), wanted);
    await fit();
    assert.equal(camera(), wanted);
  } finally {
    await done();
  }
});

test("the bar's toggle is a button whose accessible name is Outline", async () => {
  await withOutline(TEXT, () => {
    const button = toggle();
    assert.equal(button.tagName, "BUTTON");
    // The name's sources in their order: no aria-labelledby, then aria-label, then the content.
    assert.equal(button.getAttribute("aria-labelledby"), null);
    const name =
      button.getAttribute("aria-label") ?? button.textContent?.trim();
    assert.equal(name, "Outline");
  });
});

test("editor: Shift+Enter and Shift+click toggle an entry's unit in the picking order, and focus stays on the entry", async () => {
  await withOutline(TEXT, async (controller, canvas) => {
    const selection = () => controller.store.getSelection();
    entry("s-db").focus();
    const event = await shiftEnter(entry("s-db"));
    assert.equal(event.defaultPrevented, true, "no click follows the key");
    assert.deepEqual(selection(), ["s-db"]);
    assert.equal(document.activeElement, entry("s-db"), "focus stays");
    assert.equal(panel().getAttribute("data-state"), "open");
    assert.equal(entry("s-db").getAttribute("aria-current"), "true");

    // n1 comes before s-db on the board and in the outline; the order is the picking order.
    await press(entry("n1"), "click", { shiftKey: true });
    assert.deepEqual(selection(), ["s-db", "n1"]);
    assert.equal(document.activeElement, entry("n1"), "a click focuses it");
    assert.equal(panel().getAttribute("data-state"), "open");

    // A group's member stands for its group, in and out again; a held key toggles once.
    entry("t-note").focus();
    await shiftEnter(entry("t-note"));
    await shiftEnter(entry("t-note"), { repeat: true });
    assert.deepEqual(selection(), ["s-db", "n1", "g-pair"]);
    await shiftEnter(entry("n2"));
    assert.deepEqual(selection(), ["s-db", "n1"]);

    // The connector runs from the first picked to the second.
    canvas.focus();
    await key(canvas, "c");
    await key(canvas, "Enter");
    const made = loadWhiteboard(controller.store.text).board.objects.find(
      (object) => object.id === selection()[0],
    );
    assert.equal(made.type, "connector");
    assert.deepEqual([made.from.object, made.to.object], ["s-db", "n1"]);

    // Without Shift a click is a pick, as before.
    await click(entry("n3"));
    assert.deepEqual(selection(), ["n3"]);
    assert.equal(document.activeElement, canvas);
  });
});

test("editor: Shift+Enter on a locked object flashes it and keeps the selection, as a pick of it does", async () => {
  const locked = TEXT.replace("  - id: n3\n", "  - id: n3\n    locked: true\n");
  assert.notEqual(locked, TEXT);
  await withOutline(locked, async (controller) => {
    await shiftEnter(entry("n1"));
    entry("n3").focus();
    await shiftEnter(entry("n3"));
    assert.deepEqual(controller.store.getSelection(), ["n1"]);
    assert.ok($('[data-slot="whiteboard-lock-badge"]'), "its badge flashes");
    assert.equal(document.activeElement, entry("n3"));
  });
});

test("read-only view: Shift changes nothing, a Shift+click is a pick and Shift+Enter stays the button's", async () => {
  motion("reduced");
  outlineOpen.set(true);
  const done = await mount(
    h(WhiteboardView, { state: { status: "ready", text: TEXT } }),
  );
  const board = $('[data-slot="whiteboard-view"]');
  await press(entry("n1"), "click", { shiftKey: true });
  assert.equal(board.getAttribute("data-selected"), "n1");
  assert.equal(document.activeElement, board);
  const event = await shiftEnter(entry("n3"));
  assert.equal(event.defaultPrevented, false, "its own click follows");
  await act(async () => outlineOpen.set(false));
  await done();
});

test("Details opened for the board before it mounts closes the outline; another page's Details does not", async () => {
  const key = "atlas:managed:board-1";
  const pages = {
    editor: () =>
      h(WhiteboardEditor, { text: TEXT, onChange() {}, cameraKey: key }),
    view: () =>
      h(WhiteboardView, {
        state: { status: "ready", text: TEXT },
        cameraKey: key,
      }),
  };
  for (const [name, page] of Object.entries(pages)) {
    // Left with the outline open; its Details opened from Home or the Explorer, then shown.
    outlineOpen.set(true);
    detailsPanelActions.open("board-1", "details");
    let done = await mount(page());
    assert.equal(panel().getAttribute("data-state"), "closed", name);
    assert.equal(toggle().getAttribute("aria-pressed"), "false", name);
    await done();
    detailsPanelActions.close();

    // The page just left still has its Details for a moment: the outline stays open.
    outlineOpen.set(true);
    detailsPanelActions.open("other-page", "details");
    done = await mount(page());
    assert.equal(panel().getAttribute("data-state"), "open", name);
    detailsPanelActions.close();
    await act(async () => outlineOpen.set(false));
    await done();
  }
});

test("a pick and a fit made while the panel still slides aim at the canvas it leaves, in the editor and the view", async () => {
  motion("reduced");
  const whole = window.HTMLElement.prototype.getBoundingClientRect;
  // The panel's container has its 288 px from the first frame; the canvas is still 1200 wide.
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const rect = whole.call(this);
    return this.dataset.slot === "document-panel-container"
      ? { ...rect, width: 288 }
      : rect;
  };
  const board = loadWhiteboard(TEXT).board;
  const box = board.objects.find((object) => object.id === "n3").box;
  /** The left and right edge of board x `from` to `to` on the canvas now. */
  const span = (from, to) => {
    const [, x, k] = /translate\((\S+) \S+\) scale\((\S+)\)/.exec(camera());
    return [Number(x) + from * Number(k), Number(x) + to * Number(k)];
  };
  const visible = ([left, right], what) =>
    assert.ok(left >= 0 && right <= 1200 - 288, `${what}: ${left} to ${right}`);
  const right = Math.max(
    ...board.objects.filter((o) => o.box).map((o) => o.box.x + o.box.w),
  );
  const pages = {
    editor: h(WhiteboardEditor, { text: TEXT, onChange() {} }),
    view: h(WhiteboardView, { state: { status: "ready", text: TEXT } }),
  };
  try {
    for (const [name, page] of Object.entries(pages)) {
      const done = await mount(page);
      const canvas = $(`[data-slot="whiteboard-${name}"]`);
      const before = span(box.x, box.x + box.w);
      assert.ok(before[1] > 1200 - 288, `${name}: n3 starts behind the panel`);
      await act(async () => outlineOpen.set(true));
      await click(entry("n3"));
      visible(span(box.x, box.x + box.w), `${name}: the pick`);
      await press(canvas, "keydown", { key: "0", ctrlKey: name === "editor" });
      visible(span(0, right), `${name}: the fit`);
      await act(async () => outlineOpen.set(false));
      await press(canvas, "keydown", { key: "0", ctrlKey: name === "editor" });
      assert.ok(span(0, right)[1] > 1200 - 288, `${name}: closed, all of it`);
      await done();
    }
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = whole;
  }
});

test("on a narrow board the panel fills the board: a Shift pick leaves it open, a pick closes it", async () => {
  const whole = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    ...whole(),
    right: 390,
    width: 390,
  });
  try {
    await withOutline(TEXT, async (controller) => {
      const classes = [...panel().classList];
      assert.ok(classes.includes("absolute") && classes.includes("inset-0"));
      // In a flex row the reading panel's 100% width is of its own content: 0 px in the browser.
      assert.ok(!classes.includes("flex"), "a block, so its child fills it");
      await press(entry("n1"), "click", { shiftKey: true });
      assert.deepEqual(controller.store.getSelection(), ["n1"]);
      assert.equal(outlineOpen.get(), true);
      await click(entry("n3"));
      assert.deepEqual(controller.store.getSelection(), ["n3"]);
      assert.equal(outlineOpen.get(), false);
    });
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = whole;
  }
});

test("the panel's surface colours have one source, the reading chrome's style sheet", async () => {
  const css = readFileSync(
    new URL("../../src/managed/document-reader-panel.css", import.meta.url),
    "utf8",
  );
  const rules = [
    ...css.matchAll(/([^{}]+)\{([^{}]*--reader-panel-surface:[^{}]*)\}/g),
  ];
  assert.equal(rules.length, 1, "one rule sets the surface");
  assert.match(rules[0][1], /\[data-slot="document-contents"\]/);
  assert.match(rules[0][1], /\[data-slot="whiteboard-outline"\]/);
  assert.match(rules[0][2], /--reader-panel-selection:/);
  await withOutline(TEXT, () => {
    const { style } = panel();
    assert.equal(style.getPropertyValue("--reader-panel-surface"), "");
    assert.equal(style.getPropertyValue("--reader-panel-selection"), "");
    assert.notEqual(style.getPropertyValue("--wb-selection"), "");
  });
});
