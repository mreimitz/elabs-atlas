/**
 * DG-538: layouts in the whiteboard editor, through the controller the canvas calls: adding a
 * preset, going into its cells with the pointer and the keys, filling and leaving a cell, dragging
 * a track, the smallest size, connectors on cells and the two ways to remove a layout. Every
 * change is one undo step.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { layoutCells } from "../../src/spec/whiteboard-layout.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/whiteboard/editor/${file}.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { EditorStore } = await load("editor-store");
const { EditorController } = await load("editor-controller");

const EMPTY = "title: Layouts\nwhiteboard: 1\nobjects: []\n";
/** Two columns of 352 and two rows of 232, 16 apart, at 0,0. */
const GRID = `title: Layouts
whiteboard: 1
objects:
  - id: l1
    type: layout
    layout: grid
    box: { x: 0, y: 0, w: 720, h: 480 }
    columns: [1, 1]
    rows: [1, 1]
    gap: 16
    cells:
      - { id: c1, column: 1, row: 1, members: [s1] }
      - { id: c2, column: 2, row: 1, members: [] }
      - { id: c3, column: 1, row: 2, members: [] }
      - { id: c4, column: 2, row: 2, members: [s2] }
  - { id: s1, type: sticky, text: One, box: { x: 8, y: 8, w: 336, h: 216 } }
  - { id: s2, type: sticky, text: Two, box: { x: 376, y: 256, w: 336, h: 216 } }
  - { id: s3, type: sticky, text: Free, box: { x: 900, y: 0, w: 160, h: 160 } }
  - { id: k1, type: connector, from: { object: c2, anchor: right }, to: { object: s3, anchor: left } }
`;

function editor(text = GRID, host = {}) {
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange() {},
    later() {},
    ...host,
  });
  controller.load(text);
  assert.deepEqual(store.problems, []);
  return { store, controller };
}
const at = (x, y, extra = {}) => ({
  point: { x, y },
  screen: { x, y },
  button: 0,
  shift: false,
  mod: false,
  alt: false,
  ...extra,
});
const click = (controller, x, y, extra) => {
  controller.pointerDown(at(x, y, extra));
  controller.pointerUp(extra);
};
const drag = (controller, from, to, extra) => {
  controller.pointerDown(at(...from, extra));
  controller.pointerMove(at(...to));
};
const key = (controller, name, extra = {}) =>
  controller.onKey({
    key: name,
    shift: false,
    mod: false,
    alt: false,
    ...extra,
  });
const object = (store, id) => store.board.objects.find((o) => o.id === id);
const members = (store, cell) =>
  object(store, "l1").cells.find(({ id }) => id === cell).members;
/** One step back gives the text back, and forward the change. */
function oneStep(store, controller, before) {
  const after = store.text;
  controller.undo();
  assert.equal(store.text, before, "one undo restores the board");
  controller.redo();
  assert.equal(store.text, after);
}

test("each preset is placed by a click and by a drag, and grows to its smallest size", () => {
  for (const preset of ["grid", "bento", "card", "card-grid"]) {
    const { store, controller } = editor(EMPTY);
    controller.setTool("layout", preset);
    click(controller, 400, 300);
    const [id] = store.getSelection();
    const layout = object(store, id);
    assert.equal(layout.layout, preset);
    assert.deepEqual(layout.box, { x: 40, y: 60, w: 720, h: 480 });
    assert.equal(store.getTool().tool, "select");
    oneStep(store, controller, EMPTY);

    controller.setTool("layout", preset);
    drag(controller, [1000, 0], [1040, 30]);
    controller.pointerUp();
    const small = object(store, store.getSelection()[0]);
    for (const { box } of layoutCells(small)) {
      assert.ok(box.w >= 47.9, `${preset}: ${box.w}`);
      assert.ok(box.h >= 47.9, `${preset}: ${box.h}`);
    }
  }
});

test("G opens the menu of layouts where the host has one", () => {
  let opened = 0;
  const { store, controller } = editor(EMPTY, {
    openLayoutMenu: () => (opened += 1),
  });
  assert.equal(key(controller, "g"), true);
  assert.equal(opened, 1);
  assert.equal(store.getTool().tool, "select");
});

test("a second click goes into a cell; the keys walk the cells and back out", () => {
  const { store, controller } = editor();
  click(controller, 500, 100);
  assert.deepEqual(store.getSelection(), ["l1"]);
  assert.equal(store.getCell(), null);
  assert.equal(store.getOverlay().layout.empty.length, 2);
  click(controller, 500, 100);
  assert.deepEqual(store.getCell(), { layout: "l1", cell: "c2" });
  assert.equal(store.getStatus(), "Cell 2 of 4, empty");

  key(controller, "ArrowDown");
  assert.equal(store.getCell().cell, "c4");
  key(controller, "ArrowDown");
  assert.equal(store.getCell().cell, "c4", "the edge stops the walk");
  key(controller, "ArrowLeft");
  key(controller, "ArrowUp");
  assert.equal(store.getCell().cell, "c1");
  key(controller, "Escape");
  assert.equal(store.getCell(), null);
  assert.deepEqual(store.getSelection(), ["l1"]);
  key(controller, "Enter");
  assert.equal(store.getCell().cell, "c1");
  key(controller, "Tab");
  assert.deepEqual(store.getSelection(), ["s1"], "Tab goes to the content");
  assert.equal(store.getCell(), null);
  assert.equal(store.text, GRID, "selecting writes nothing");
});

test("a tap goes in as a click does", () => {
  const { store, controller } = editor();
  const finger = { pointerType: "touch", pointerId: 7 };
  click(controller, 100, 300, finger);
  click(controller, 100, 300, finger);
  assert.equal(store.getCell().cell, "c3");
});

test("arrows reach a spanned cell from each side", () => {
  const { store, controller } = editor(EMPTY);
  controller.setTool("layout", "bento");
  click(controller, 400, 300);
  const layout = object(store, store.getSelection()[0]);
  const seen = new Set();
  const walk = (cell) => {
    if (seen.has(cell)) return;
    seen.add(cell);
    for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      controller.enterCell({ layout: layout.id, cell });
      key(controller, arrow);
      walk(store.getCell().cell);
    }
  };
  walk(layout.cells[0].id);
  assert.equal(seen.size, layout.cells.length, "every cell can be reached");
});

test("a sticky made with the keys goes into the selected cell", () => {
  const { store, controller } = editor();
  controller.select(["l1"]);
  controller.enterCell({ layout: "l1", cell: "c3" });
  key(controller, "n");
  assert.equal(store.getCell().cell, "c3", "the tool keeps the cell");
  key(controller, "Enter");
  const [id] = store.getSelection();
  assert.deepEqual(members(store, "c3"), [id]);
  assert.deepEqual(object(store, id).box, { x: 8, y: 256, w: 336, h: 216 });
  oneStep(store, controller, GRID);
});

test("a new object over an empty cell fills it, over a full one it stays free", () => {
  const { store, controller } = editor();
  controller.setTool("shape");
  click(controller, 500, 100);
  assert.deepEqual(members(store, "c2"), store.getSelection());
  controller.setTool("shape");
  click(controller, 500, 100);
  assert.deepEqual(members(store, "c2").length, 1);
  assert.deepEqual(object(store, store.getSelection()[0]).box.w, 200);
});

test("a drag fills the cell under the pointer and takes content out again", () => {
  const { store, controller } = editor();
  drag(controller, [980, 80], [100, 350]);
  assert.deepEqual(store.getOverlay().cellTarget.cell, "c3");
  assert.equal(store.getOverlay().cellTarget.full, false);
  controller.pointerUp();
  assert.equal(store.getOverlay().cellTarget, null);
  assert.deepEqual(members(store, "c3"), ["s3"]);
  assert.deepEqual(object(store, "s3").box, { x: 8, y: 256, w: 336, h: 216 });
  oneStep(store, controller, GRID);

  const filled = store.text;
  drag(controller, [100, 350], [100, 900]);
  controller.pointerUp();
  assert.deepEqual(members(store, "c3"), []);
  assert.deepEqual(object(store, "s3").box, { x: 8, y: 806, w: 336, h: 216 });
  oneStep(store, controller, filled);
});

test("a full cell refuses: the object returns and the status says why", () => {
  const { store, controller } = editor();
  drag(controller, [980, 80], [500, 350]);
  assert.equal(store.getOverlay().cellTarget.full, true);
  controller.pointerUp();
  assert.equal(store.text, GRID);
  assert.deepEqual(store.view, store.board);
  assert.equal(store.getStatus(), "This cell already has content.");
  assert.ok(store.getOverlay().cellFlash);
});

test("dropped on its own cell, content goes back; the arrow keys adjust it there", () => {
  const { store, controller } = editor();
  drag(controller, [100, 100], [140, 120]);
  assert.equal(store.getOverlay().cellTarget, null);
  controller.pointerUp();
  assert.equal(store.text, GRID);
  key(controller, "ArrowRight");
  assert.equal(object(store, "s1").box.x, 16);
  assert.deepEqual(members(store, "c1"), ["s1"]);
});

test("moving and resizing a layout carries its content and its connector, in one step", () => {
  const { store, controller } = editor();
  controller.select(["l1"]);
  drag(controller, [500, 100], [600, 100]);
  const [preview] = layoutCells(store.view.objects[0]);
  assert.equal(preview.box.x, 100);
  controller.pointerUp();
  assert.equal(object(store, "s1").box.x, 108);
  assert.equal(object(store, "s3").box.x, 900);
  oneStep(store, controller, GRID);
  controller.undo();

  controller.pointerDown(at(720, 480, { handle: "se" }));
  controller.pointerMove(at(1120, 480));
  const shown = store.view;
  controller.pointerUp();
  assert.deepEqual(store.board.objects, shown.objects, "stored as shown");
  assert.deepEqual(object(store, "k1").from, { object: "c2", anchor: "right" });
  oneStep(store, controller, GRID);
});

test("a resize stops where a track has 48 units, from either side", () => {
  const { store, controller } = editor();
  controller.select(["l1"]);
  controller.pointerDown(at(0, 0, { handle: "nw" }));
  controller.pointerMove(at(700, 470));
  controller.pointerUp();
  const { box } = object(store, "l1");
  assert.deepEqual(box, { x: 608, y: 368, w: 112, h: 112 });
  assert.equal(controller.setGeometryValue("l1", "w", "20"), true);
  assert.equal(object(store, "l1").box.w, 112);
});

test("a dragged track resizes its two neighbours, shows their sizes and stops at 48", () => {
  const { store, controller } = editor();
  controller.select(["l1"]);
  const { lines } = store.getOverlay().layout;
  assert.deepEqual(
    lines.map(({ axis, at: line }) => [axis, line]),
    [
      ["columns", 360],
      ["rows", 240],
    ],
  );
  const track = { axis: "columns", index: 0 };
  controller.pointerDown(at(360, 100, { track }));
  controller.pointerMove(at(260, 100));
  assert.deepEqual(store.getOverlay().layout.dragged.sizes, [252, 452]);
  assert.equal(object(store, "s1").box.w, 336, "nothing is written yet");
  controller.pointerMove(at(-500, 100));
  assert.deepEqual(store.getOverlay().layout.dragged.sizes, [48, 656]);
  const shown = store.view.objects;
  controller.pointerUp();
  assert.deepEqual(store.board.objects, shown, "stored as shown");
  assert.equal(object(store, "s1").box.w, 32);
  assert.equal(store.getOverlay().layout.dragged, null);
  oneStep(store, controller, GRID);

  controller.undo();
  controller.pointerDown(at(360, 100, { track }));
  controller.pointerMove(at(260, 100));
  key(controller, "Escape");
  controller.pointerUp();
  assert.equal(store.text, GRID, "Escape writes nothing");
  assert.deepEqual(store.view, store.board);
});

test("the gap changes from Properties; a wrong one is refused", () => {
  const { store, controller } = editor();
  assert.equal(controller.setLayoutGap("l1", "40"), true);
  assert.deepEqual(layoutCells(object(store, "l1"))[0].box, {
    x: 0,
    y: 0,
    w: 340,
    h: 220,
  });
  oneStep(store, controller, GRID);
  const text = store.text;
  for (const gap of ["-1", "x", "", "700"])
    assert.equal(controller.setLayoutGap("l1", gap), false, gap);
  assert.equal(store.text, text);
});

test("a connector drawn from an empty cell binds to the cell, over content to the content", () => {
  const { store, controller } = editor();
  controller.setTool("connector");
  drag(controller, [100, 350], [500, 350]);
  controller.pointerUp();
  const made = object(store, store.getSelection()[0]);
  assert.equal(made.from.object, "c3");
  assert.equal(made.to.object, "s2");
});

test("Delete on a cell removes its content, never the layout", () => {
  const { store, controller } = editor();
  controller.enterCell({ layout: "l1", cell: "c2" });
  key(controller, "Delete");
  assert.equal(store.text, GRID);
  controller.enterCell({ layout: "l1", cell: "c1" });
  key(controller, "Delete");
  assert.equal(object(store, "s1"), undefined);
  assert.deepEqual(members(store, "c1"), []);
  assert.equal(store.getCell().cell, "c1");
});

test("removing a layout asks about its content and keeps or removes it", () => {
  const asked = [];
  const { store, controller } = editor(GRID, {
    askRemoveLayout: (id) => asked.push(id),
  });
  controller.select(["l1"]);
  key(controller, "Delete");
  assert.deepEqual(asked, ["l1"]);
  assert.equal(store.text, GRID);
  controller.removeLayout("l1", true);
  assert.deepEqual(
    store.board.objects.map(({ id }) => id),
    ["s1", "s2", "s3"],
    "the connector on a cell goes with the layout",
  );
  assert.deepEqual(object(store, "s1").box, { x: 8, y: 8, w: 336, h: 216 });
  oneStep(store, controller, GRID);
  controller.undo();
  controller.removeLayout("l1", false);
  assert.deepEqual(
    store.board.objects.map(({ id }) => id),
    ["s3"],
  );
});

test("a removal that takes a layout or a frame with it waits for the host (DG-541)", () => {
  const asked = [];
  const { store, controller } = editor(GRID, {
    beforeRemoval: (parts, remove) => asked.push({ parts, remove }),
    askRemoveLayout: (id) => asked.push(id),
  });
  controller.select(["l1"]);
  key(controller, "Delete");
  assert.deepEqual(asked[0].parts, [{ type: "layout", id: "l1" }]);
  assert.equal(asked.length, 1, "the content is asked about afterwards");
  asked[0].remove();
  assert.equal(asked[1], "l1");
  assert.equal(store.text, GRID, "nothing is removed before the answers");

  // Deleted together with another object: one question, then one step.
  controller.select(["l1", "s3"]);
  key(controller, "Delete");
  assert.deepEqual(asked[2].parts, [{ type: "layout", id: "l1" }]);
  assert.equal(store.text, GRID);
  asked[2].remove();
  assert.deepEqual(store.board.objects, []);
  assert.deepEqual(store.getSelection(), []);
  oneStep(store, controller, GRID);

  // What no other document can name is removed at once.
  controller.undo();
  controller.select(["s3"]);
  key(controller, "Delete");
  assert.equal(asked.length, 3);
  assert.equal(object(store, "s3"), undefined);
});

test("a locked layout shows no track lines and takes nothing in", () => {
  const { store, controller } = editor(
    GRID.replace("    layout: grid\n", "    layout: grid\n    locked: true\n"),
  );
  drag(controller, [980, 80], [100, 350]);
  assert.equal(store.getOverlay().cellTarget, null);
  controller.pointerUp();
  assert.deepEqual(members(store, "c3"), []);
});

test("the plus of an empty cell shows only over the layout itself", () => {
  const { store, controller } = editor();
  controller.pointerMove(at(500, 100));
  assert.equal(store.getOverlay().cellHover.cell, "c2");
  controller.pointerMove(at(100, 100));
  assert.equal(store.getOverlay().cellHover, null);
  controller.addToCell({ layout: "l1", cell: "c2" }, "text");
  assert.equal(object(store, members(store, "c2")[0]).type, "text");
});

test("the message that a cell is empty goes when the cell is filled", () => {
  const { store, controller } = editor();
  controller.enterCell({ layout: "l1", cell: "c2" });
  assert.match(store.getStatus(), /empty/);
  controller.addToCell({ layout: "l1", cell: "c2" }, "text");
  assert.equal(store.getStatus(), "");
});

test("Enter on an empty cell asks for its menu", () => {
  const opened = [];
  const { controller } = editor(GRID, {
    openCellMenu: (cell) => opened.push(cell),
  });
  controller.enterCell({ layout: "l1", cell: "c2" });
  assert.equal(key(controller, "Enter"), true);
  assert.deepEqual(
    opened.map(({ layout, cell }) => [layout, cell]),
    [["l1", "c2"]],
  );
});

test("what is dragged in from outside finds the empty cell below it", () => {
  const { controller } = editor();
  assert.equal(controller.emptyCellAt({ x: 500, y: 100 }).cell, "c2");
  assert.equal(controller.emptyCellAt({ x: 100, y: 100 }), null, "a full cell");
  assert.equal(controller.emptyCellAt({ x: 360, y: 100 }), null, "the gap");
  assert.equal(controller.emptyCellAt({ x: 2000, y: 100 }), null, "the canvas");
});

test("a line that cells cross from end to end has no track bar", () => {
  const { store, controller } = editor(
    GRID.replace(
      "{ id: c1, column: 1, row: 1, members: [s1] }",
      "{ id: c1, column: 1, columnSpan: 2, row: 1, rowSpan: 2, members: [s1] }",
    )
      .replace(/ {6}- \{ id: (?!c1)c\d+, column: [12],.*\n/g, "")
      .replace(/ {2}- \{ id: k1.*\n/, ""),
  );
  controller.select(["l1"]);
  const { lines } = store.getOverlay().layout;
  assert.equal(
    lines.some(({ axis, index }) => axis === "columns" && index === 0),
    false,
  );
});

test("a track bar leaves out the stretch a spanning cell covers", () => {
  const { store, controller } = editor(
    GRID.replace(
      "{ id: c1, column: 1, row: 1, members: [s1] }",
      "{ id: c1, column: 1, columnSpan: 2, row: 1, members: [s1] }",
    )
      .replace("      - { id: c2, column: 2, row: 1, members: [] }\n", "")
      .replace(/ {2}- \{ id: k1.*\n/, ""),
  );
  controller.select(["l1"]);
  const { lines } = store.getOverlay().layout;
  const column = lines.find(({ axis }) => axis === "columns");
  assert.ok(column.from >= 232, `starts below the wide cell: ${column.from}`);
  assert.equal(column.to, 480);
});
