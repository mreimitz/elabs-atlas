/**
 * DG-534 tools deliverable, the unit part of E3, E4 and E16 and the board's keyboard map,
 * through the editor's own UI paths (`src/whiteboard/editor/editor-controller.ts`): tool picks,
 * presses, drags, double-clicks and keys go in; the source text, the selection, the tool and the
 * camera come out.
 *
 * - Tools: V H N T R C F pick the tools; a creation tool makes one object (a click at the default
 *   size, a drag its box), selects it, and hands back Select; R makes the last shape picked.
 * - Connectors drawn from or to a shape bind to it; new IDs never reuse a retired or seen ID.
 * - Enter with a creation tool on places the object without a pointer: at the view's centre (past
 *   an object already there), a frame around the selection, a connector between the selected
 *   objects bound by ID. A click and Enter end alike: selected, one step, Select, open for typing.
 * - A delete that would take a member out of a locked group writes nothing and says so.
 * - Text: Enter, F2 and a double-click open the selected object's text; leaving it writes one
 *   history step and keeps the selection; a double-click on empty canvas adds a sticky open for
 *   typing.
 * - Keys: arrows move 8 (Shift 1), Mod+arrows resize from the bottom-right 8 (Shift 1), Mod+D
 *   duplicates 16 to the side, Mod+G and Mod+Shift+G group and ungroup, ] [ and Mod+] Mod+[
 *   arrange, Mod+0 fits, Mod+1 is 100 %, Mod+plus and Mod+minus zoom, Space holds the Hand.
 * - E16: under reduced motion (`fitMs` 0) zoom-to-fit is instant; otherwise it glides over the
 *   frames it is given and ends on the fitted camera.
 * - Camera memory (carry-over a): the automatic fit is not reported; gestures are.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
// The row's tools and the shape menu come through the controller's module, which the base
// tree has too, so a tree without them fails on the assertions.
const {
  EditorController,
  TOOLS: rowTools,
  SHAPE_KINDS,
} = await load("src/whiteboard/editor/editor-controller.ts");
const { EditorStore } = await load("src/whiteboard/editor/editor-store.ts");
// The tool row's contract, written out here (not imported from `editor-tools.ts`), so a tree
// without the tools fails on these assertions rather than on a missing module.
const TOOLS = [
  { tool: "select", key: "V" },
  { tool: "hand", key: "H" },
  { tool: "sticky", key: "N" },
  { tool: "text", key: "T" },
  { tool: "shape", key: "R" },
  { tool: "connector", key: "C" },
  { tool: "frame", key: "F" },
  { tool: "layout", key: "G" },
  { tool: "pen", key: "D" },
  { tool: "eraser", key: "X" },
];
const DEFAULT_SIZE = {
  sticky: { w: 160, h: 160 },
  text: { w: 240, h: 48 },
  shape: { w: 200, h: 120 },
  frame: { w: 480, h: 320 },
};

const BOARD = `title: Tools
whiteboard: 1
objects:
  - id: f1
    type: frame
    title: Area
    box: { x: 1000, y: 0, w: 600, h: 400 }
    members: [s2]
  - id: s1
    type: shape
    shape: rect
    box: { x: 0, y: 0, w: 200, h: 100 }
    label: API
  - id: s2
    type: shape
    shape: ellipse
    box: { x: 1100, y: 100, w: 200, h: 100 }
    label: DB
  - id: n1
    type: sticky
    box: { x: 400, y: 0, w: 160, h: 160 }
    text: Note
`;

function editor(text = BOARD, host = {}) {
  const changes = [];
  const moved = [];
  const controller = new EditorController(new EditorStore(), {
    onChange: (next) => changes.push(next),
    later: () => {},
    onCameraMoved: (camera) => moved.push(camera),
    viewport: () => ({ width: 1000, height: 500 }),
    ...host,
  });
  controller.load(text);
  return { controller, store: controller.store, changes, moved };
}

const KEYS = { shift: false, mod: false, alt: false };
const at = (point, extra = {}) => ({
  point,
  screen: point,
  button: 0,
  ...KEYS,
  ...extra,
});
function click(controller, point, extra) {
  controller.pointerDown(at(point, extra));
  controller.pointerUp();
}
function drag(controller, from, to, extra = {}) {
  controller.pointerDown(at(from, extra));
  controller.pointerMove(at({ x: from.x + 2, y: from.y + 1 }, extra));
  controller.pointerMove(at(to, extra));
  controller.pointerUp();
}
const key = (controller, k, extra = {}) =>
  controller.onKey({ key: k, ...KEYS, ...extra });
const board = (store) => loadWhiteboard(store.text).board;
const object = (store, id) => board(store).objects.find((o) => o.id === id);
const newIds = (before, store) =>
  board(store)
    .objects.map((o) => o.id)
    .filter((id) => !before.includes(id));

test("the tool letters pick the tools in the row's order, and Escape hands back Select", () => {
  const { controller, store } = editor();
  assert.deepEqual(rowTools, TOOLS, "the row shows the tools in this order");
  assert.deepEqual(
    TOOLS.map((t) => `${t.key}:${t.tool}`),
    [
      "V:select",
      "H:hand",
      "N:sticky",
      "T:text",
      "R:shape",
      "C:connector",
      "F:frame",
      "G:layout",
      "D:pen",
      "X:eraser",
    ],
  );
  for (const { tool, key: letter } of TOOLS) {
    assert.equal(key(controller, letter.toLowerCase()), true, letter);
    assert.equal(store.getTool().tool, tool, letter);
  }
  assert.equal(key(controller, "Escape"), true);
  assert.equal(store.getTool().tool, "select");
  // E, P, L and / stay the shell's: the canvas does not use them.
  for (const letter of ["e", "p", "l", "/"])
    assert.equal(key(controller, letter), false, letter);
  // A letter with Mod is not a tool letter.
  key(controller, "n", { mod: true });
  assert.equal(store.getTool().tool, "select");
});

test("a click with a creation tool places a default-size object centred there, selects it and hands back Select", () => {
  for (const tool of ["sticky", "text", "shape", "frame"]) {
    const { controller, store, changes } = editor();
    const before = board(store).objects.map((o) => o.id);
    controller.setTool(tool);
    click(controller, { x: 300, y: 700 });
    assert.equal(changes.length, 1, `${tool}: one write`);
    const [id] = newIds(before, store);
    assert.ok(id, `${tool}: a new object`);
    const made = object(store, id);
    assert.equal(made.type, tool);
    const size = DEFAULT_SIZE[tool];
    assert.deepEqual(made.box, {
      x: 300 - size.w / 2,
      y: 700 - size.h / 2,
      w: size.w,
      h: size.h,
    });
    assert.deepEqual(store.getSelection(), [id], `${tool}: selected`);
    assert.equal(store.getTool().tool, "select", `${tool}: back to Select`);
    controller.finishText(null);
    assert.equal(controller.history.undo()?.label.startsWith("Add "), true);
    assert.equal(controller.history.undo(), null, `${tool}: one step`);
  }
});

test("a drag with a creation tool draws the object's box; the draft shows while dragging", () => {
  const { controller, store } = editor();
  const before = board(store).objects.map((o) => o.id);
  controller.setTool("shape");
  controller.pointerDown(at({ x: 500, y: 600 }));
  controller.pointerMove(at({ x: 560, y: 650 }));
  assert.deepEqual(store.getOverlay().draft, { x: 500, y: 600, w: 60, h: 50 });
  controller.pointerMove(at({ x: 420, y: 680 }));
  assert.deepEqual(store.getOverlay().draft, { x: 420, y: 600, w: 80, h: 80 });
  controller.pointerUp();
  assert.equal(store.getOverlay().draft, null, "the draft is gone");
  const [id] = newIds(before, store);
  assert.deepEqual(object(store, id).box, { x: 420, y: 600, w: 80, h: 80 });
  assert.equal(object(store, id).shape, "rect");
});

test("R makes the last shape picked; the shape menu's six shapes are the dialect's", () => {
  assert.deepEqual(SHAPE_KINDS, [
    "rect",
    "rounded",
    "ellipse",
    "diamond",
    "triangle",
    "cylinder",
  ]);
  const { controller, store } = editor();
  controller.setTool("shape", "diamond");
  click(controller, { x: 300, y: 700 });
  key(controller, "r");
  assert.equal(store.getTool().tool, "shape");
  assert.equal(store.getTool().shape, "diamond");
  const before = board(store).objects.map((o) => o.id);
  click(controller, { x: 600, y: 700 });
  assert.equal(object(store, newIds(before, store)[0]).shape, "diamond");
});

test("a new object inside an unlocked frame joins it", () => {
  const { controller, store } = editor();
  const before = board(store).objects.map((o) => o.id);
  controller.setTool("sticky");
  click(controller, { x: 1400, y: 300 });
  const [id] = newIds(before, store);
  assert.ok(object(store, "f1").members.includes(id));
});

test("a frame drawn around objects takes them in", () => {
  const { controller, store } = editor();
  const before = board(store).objects.map((o) => o.id);
  controller.setTool("frame");
  drag(controller, { x: -50, y: -50 }, { x: 650, y: 300 });
  const [id] = newIds(before, store);
  assert.deepEqual(object(store, id).members, ["s1", "n1"]);
});

test("a connector drawn from one shape to another binds to both; from a shape to empty canvas binds one end", () => {
  const { controller, store } = editor();
  let before = board(store).objects.map((o) => o.id);
  controller.setTool("connector");
  drag(controller, { x: 100, y: 50 }, { x: 480, y: 80 });
  let [id] = newIds(before, store);
  let made = object(store, id);
  assert.equal(made.type, "connector");
  assert.deepEqual(made.from, { object: "s1", anchor: "right" });
  assert.deepEqual(made.to, { object: "n1", anchor: "left" });
  assert.deepEqual(store.getSelection(), [id]);
  assert.equal(store.getTool().tool, "select");

  before = board(store).objects.map((o) => o.id);
  controller.setTool("connector");
  controller.pointerDown(at({ x: 100, y: 50 }));
  controller.pointerMove(at({ x: 300, y: 400 }));
  assert.deepEqual(store.getOverlay().draftLine, {
    from: { x: 100, y: 50 },
    to: { x: 300, y: 400 },
  });
  controller.pointerUp();
  [id] = newIds(before, store);
  made = object(store, id);
  assert.equal(made.from.object, "s1");
  assert.deepEqual(made.to, { point: { x: 300, y: 400 } });
});

test("new IDs avoid the board's, the session's and the server's retired IDs", () => {
  const { controller, store } = editor(BOARD, {
    retiredIds: () => ["n2", "n3"],
  });
  controller.setTool("sticky");
  click(controller, { x: 300, y: 700 });
  const id = store.getSelection()[0];
  assert.ok(!["n1", "n2", "n3"].includes(id), id);
  // Deleted in this session: never handed out again.
  controller.finishText(null);
  key(controller, "Delete");
  controller.setTool("sticky");
  click(controller, { x: 300, y: 900 });
  assert.notEqual(store.getSelection()[0], id);
});

test("Sticky, Text and Frame open for typing at once; typing is one history step and keeps the selection", () => {
  const { controller, store, changes } = editor();
  controller.setTool("sticky");
  click(controller, { x: 300, y: 700 });
  const id = store.getSelection()[0];
  assert.deepEqual(store.getEditing(), { id, field: "text", initial: "" });
  assert.equal(store.isEditing(id), true);
  // Keys while typing do not reach the board (the canvas only acts on its own keys).
  controller.finishText("Ship on Friday");
  assert.equal(store.getEditing(), null);
  assert.equal(object(store, id).text, "Ship on Friday");
  assert.deepEqual(store.getSelection(), [id]);
  assert.equal(changes.length, 2, "create, then one text step");
  controller.undo();
  assert.equal(object(store, id).text, "", "one undo takes the text");
  controller.undo();
  assert.equal(object(store, id), undefined, "the next takes the sticky");

  const shape = editor();
  shape.controller.setTool("shape");
  click(shape.controller, { x: 300, y: 700 });
  assert.equal(shape.store.getEditing(), null, "a shape stays selected");
});

test("Enter and F2 open the selected object's text; Escape (no change) writes nothing", () => {
  const { controller, store, changes } = editor();
  click(controller, { x: 100, y: 50 });
  assert.deepEqual(store.getSelection(), ["s1"]);
  assert.equal(key(controller, "Enter"), true);
  assert.deepEqual(store.getEditing(), {
    id: "s1",
    field: "label",
    initial: "API",
  });
  controller.finishText("API");
  assert.equal(changes.length, 0, "unchanged text writes nothing");
  assert.equal(key(controller, "F2"), true);
  controller.finishText("Gateway");
  assert.equal(object(store, "s1").label, "Gateway");
  assert.deepEqual(store.getSelection(), ["s1"]);
  // Nothing selected: Enter is not used.
  key(controller, "Escape");
  assert.equal(key(controller, "Enter"), false);
});

/** One object made by Enter with `tool` on, its one history step checked; the new object. */
function enter(made, tool) {
  const { controller, store, changes } = made;
  const before = board(store).objects.map((o) => o.id);
  const text = store.text;
  const writes = changes.length;
  controller.setTool(tool);
  assert.equal(key(controller, "Enter"), true, `${tool}: Enter is used`);
  const ids = newIds(before, store);
  assert.equal(ids.length, 1, `${tool}: one new object`);
  assert.equal(changes.length, writes + 1, `${tool}: one write`);
  assert.deepEqual(store.getSelection(), ids, `${tool}: selected`);
  assert.equal(store.getTool().tool, "select", `${tool}: back to Select`);
  assert.equal(
    store.getEditing()?.id ?? null,
    ["sticky", "text", "frame"].includes(tool) ? ids[0] : null,
    `${tool}: open for typing as after a click`,
  );
  controller.finishText(null);
  const object_ = object(store, ids[0]);
  controller.undo();
  assert.equal(store.text, text, `${tool}: one undo takes it back`);
  controller.redo();
  return object_;
}

test("Enter with a creation tool places a default-size object at the view's centre and ends as a click does", () => {
  for (const tool of ["sticky", "text", "shape", "frame"]) {
    const made = editor();
    // A camera of its own: the centre of the 1000 by 500 canvas is (450, 1100) on the board.
    made.store.setCamera({ x: 50, y: -850, k: 1 });
    const size = DEFAULT_SIZE[tool];
    assert.deepEqual(enter(made, tool).box, {
      x: 450 - size.w / 2,
      y: 1100 - size.h / 2,
      ...size,
    });
  }
  // The Shape tool's own shape; a modifier makes it another key.
  const { controller, store, changes } = editor();
  controller.setTool("shape", "diamond");
  for (const extra of [{ shift: true }, { mod: true }, { alt: true }])
    key(controller, "Enter", extra);
  assert.equal(changes.length, 0, "no modifier");
  key(controller, "Enter");
  assert.equal(object(store, store.getSelection()[0]).shape, "diamond");
});

test("Enter steps 16 right and down while an object has the same corner", () => {
  const made = editor();
  made.store.setCamera({ x: 0, y: -900, k: 1 });
  const corners = [1, 2, 3].map(() => {
    const { x, y } = enter(made, "sticky").box;
    return [x, y];
  });
  assert.deepEqual(corners, [
    [420, 1070],
    [436, 1086],
    [452, 1102],
  ]);
  // A text's corner is elsewhere: it keeps the centre.
  assert.deepEqual(enter(made, "text").box, { x: 380, y: 1126, w: 240, h: 48 });
});

test("with a creation tool on, Enter creates although an object is selected; F2 still edits its text", () => {
  const { controller, store, changes } = editor();
  controller.select(["s1"]);
  controller.setTool("sticky");
  assert.equal(key(controller, "F2"), true);
  assert.equal(store.getEditing()?.id, "s1");
  controller.finishText(null);
  assert.equal(changes.length, 0);
  controller.setTool("sticky");
  key(controller, "Enter");
  assert.equal(changes.length, 1);
  assert.notEqual(store.getEditing()?.id, "s1");
  controller.finishText(null);
  // With the Select tool Enter edits, as before.
  controller.select(["s1"]);
  key(controller, "Enter");
  assert.equal(store.getEditing()?.id, "s1");
});

test("Enter with the Frame tool goes around the selection and takes in what the same box drawn would", () => {
  // t9 lies between s1 and n1, not selected: a frame drawn there takes it in too.
  const text = `${BOARD}  - { id: t9, type: text, box: { x: 250, y: 60, w: 100, h: 40 }, text: Between }\n`;
  const made = editor(text);
  made.controller.select(["n1", "s1"]);
  const placed = enter(made, "frame");
  // s1 and n1 span 0,0 to 560,160: 16 on each side, and the 32 of the title band on top.
  assert.deepEqual(placed.box, { x: -16, y: -48, w: 592, h: 224 });
  const drawn = editor(text);
  drawn.controller.setTool("frame");
  drag(drawn.controller, { x: -16, y: -48 }, { x: 576, y: 176 });
  assert.deepEqual(
    placed.members,
    object(drawn.store, drawn.store.getSelection()[0]).members,
  );
  assert.deepEqual(placed.members, ["s1", "n1", "t9"]);
});

test("a frame placed by Enter comes into view with its title; the camera stays when both are in view", () => {
  // The 1000 by 500 canvas: where the box's title band, its top, and its foot land.
  const span = (store, box) => {
    const { x, y, k } = store.getCamera();
    return {
      left: x + box.x * k,
      right: x + (box.x + box.w) * k,
      title: y + box.y * k,
      foot: y + (box.y + box.h) * k,
    };
  };
  const place = (camera, host) => {
    const made = editor(BOARD, host);
    made.store.setCamera(camera);
    made.controller.select(["s1", "n1"]);
    made.controller.setTool("frame");
    key(made.controller, "Enter");
    const id = made.store.getSelection()[0];
    assert.equal(made.store.getEditing()?.id, id, "its title is open");
    return { ...made, at: span(made.store, object(made.store, id).box) };
  };
  // In view with room to spare: no move.
  const still = { x: 100, y: 200, k: 1 };
  const seen = place(still);
  assert.deepEqual(seen.store.getCamera(), still);
  assert.deepEqual(seen.moved, []);
  // The selection touches the top edge; or it is in view and only the frame's title band is not.
  for (const camera of [
    { x: 100, y: 0, k: 1 },
    { x: 100, y: 40, k: 1 },
  ]) {
    const { at: now, moved, store } = place(camera);
    assert.equal(moved.length, 1, `one move from y ${camera.y}`);
    assert.equal(store.getCamera().k, 1, "the zoom stays");
    assert.ok(now.title >= 0 && now.foot <= 500, JSON.stringify(now));
    assert.ok(now.left >= 0 && now.right <= 1000, JSON.stringify(now));
  }
  // Only the canvas an open panel leaves counts as in view.
  const beside = place(still, {
    viewport: () => ({ width: 660, height: 500 }),
  });
  assert.ok(beside.at.left >= 0 && beside.at.right <= 660);
  assert.equal(beside.moved.length, 1);
});

test("Enter with the Connector tool binds the selected objects by ID, in the order they were picked", () => {
  // n9 lies over the middle of s1 and is drawn above it: a pointer there would bind to it.
  const text = `${BOARD}  - { id: n9, type: sticky, box: { x: 20, y: 10, w: 160, h: 80 }, text: Over }\n`;
  const made = editor(text);
  made.controller.select(["n1", "s1"]);
  let line = enter(made, "connector");
  assert.deepEqual(line.from, { object: "n1", anchor: "left" });
  assert.deepEqual(line.to, { object: "s1", anchor: "right" });
  made.controller.select(["s1", "n1"]);
  line = enter(made, "connector");
  assert.deepEqual(
    [line.from.object, line.to.object],
    ["s1", "n1"],
    "the other way round",
  );
  // One object: bound to it, running right to a free point 160 past its edge.
  made.controller.select(["s1"]);
  line = enter(made, "connector");
  assert.deepEqual(line.from, { object: "s1", anchor: "right" });
  assert.deepEqual(line.to, { point: { x: 360, y: 50 } });
});

test("Enter with the Connector tool and no connectable selection draws a free line across the view's centre", () => {
  const free = {
    from: { point: { x: 420, y: 250 } },
    to: { point: { x: 580, y: 250 } },
  };
  // Nothing, a frame, a frame and a shape, three objects; s3 under the centre never binds.
  const text = `${BOARD}  - { id: s3, type: shape, shape: rect, box: { x: 400, y: 200, w: 200, h: 100 }, label: Under }\n`;
  for (const selection of [[], ["f1"], ["f1", "s1"], ["s1", "s2", "n1"]]) {
    const made = editor(text);
    made.controller.select(selection);
    const { from, to } = enter(made, "connector");
    assert.deepEqual({ from, to }, free, selection.join() || "nothing");
  }
});

test("a delete that would take a member out of a locked group writes nothing and shows the refusal", () => {
  // The line c1 is bound to s1 and grouped, locked, with n1: deleting s1 would take it out.
  const text = `${BOARD}  - { id: c1, type: connector, from: { object: s1, anchor: right }, to: { object: s2, anchor: left } }
  - { id: g1, type: group, locked: true, members: [c1, n1] }\n`;
  const { controller, store, changes } = editor(text);
  click(controller, { x: 100, y: 50 });
  assert.deepEqual(store.getSelection(), ["s1"]);
  key(controller, "Delete");
  assert.equal(
    store.getStatus(),
    '"g1" is locked; unlock it before you change it.',
  );
  assert.equal(changes.length, 0);
  assert.equal(store.text, text);
  assert.deepEqual(store.getSelection(), ["s1"], "still selected");
});

test("a double-click edits the text under the pointer; on empty canvas it adds a sticky open for typing", () => {
  const { controller, store } = editor();
  controller.doubleClick({ x: 450, y: 50 });
  assert.equal(store.getEditing()?.id, "n1");
  controller.finishText(null);
  // A frame's title band.
  controller.doubleClick({ x: 1100, y: 10 });
  assert.deepEqual(store.getEditing(), {
    id: "f1",
    field: "title",
    initial: "Area",
  });
  controller.finishText(null);
  const before = board(store).objects.map((o) => o.id);
  controller.doubleClick({ x: 300, y: 900 });
  const [id] = newIds(before, store);
  assert.equal(object(store, id).type, "sticky");
  assert.equal(store.getEditing()?.id, id);
});

test("arrows move by 8 and Shift+arrows by 1; Mod+arrows resize from the bottom-right by 8 and 1", () => {
  const { controller, store } = editor();
  click(controller, { x: 100, y: 50 });
  key(controller, "ArrowRight");
  assert.deepEqual(object(store, "s1").box, { x: 8, y: 0, w: 200, h: 100 });
  key(controller, "ArrowDown", { shift: true });
  assert.deepEqual(object(store, "s1").box, { x: 8, y: 1, w: 200, h: 100 });
  key(controller, "ArrowRight", { mod: true });
  assert.deepEqual(object(store, "s1").box, { x: 8, y: 1, w: 208, h: 100 });
  key(controller, "ArrowUp", { mod: true, shift: true });
  assert.deepEqual(object(store, "s1").box, { x: 8, y: 1, w: 208, h: 99 });
});

test("Mod+D duplicates 16 to the side; Delete and Backspace delete", () => {
  const { controller, store } = editor();
  click(controller, { x: 100, y: 50 });
  key(controller, "d", { mod: true });
  const [copy] = store.getSelection();
  assert.notEqual(copy, "s1");
  assert.deepEqual(object(store, copy).box, { x: 16, y: 16, w: 200, h: 100 });
  key(controller, "Backspace");
  assert.equal(object(store, copy), undefined);
  click(controller, { x: 100, y: 50 });
  key(controller, "Delete");
  assert.equal(object(store, "s1"), undefined);
});

test("Mod+G groups the selection and Mod+Shift+G ungroups it, each one step", () => {
  const { controller, store, changes } = editor();
  click(controller, { x: 100, y: 50 });
  click(controller, { x: 450, y: 50 }, { shift: true });
  key(controller, "g", { mod: true });
  const [groupId] = store.getSelection();
  assert.equal(object(store, groupId).type, "group");
  assert.deepEqual(object(store, groupId).members, ["s1", "n1"]);
  key(controller, "g", { mod: true, shift: true });
  assert.equal(object(store, groupId), undefined);
  assert.deepEqual([...store.getSelection()].sort(), ["n1", "s1"]);
  assert.equal(changes.length, 2);
});

test("] and [ move forward and backward; with Mod, to the front and the back", () => {
  const { controller, store } = editor();
  const order = () => board(store).objects.map((o) => o.id);
  click(controller, { x: 100, y: 50 });
  key(controller, "]", { mod: true });
  assert.equal(order().at(-1), "s1");
  key(controller, "[");
  assert.deepEqual(order().slice(-2), ["s1", "n1"]);
  key(controller, "[", { mod: true });
  assert.equal(order()[0], "s1");
  key(controller, "]");
  assert.equal(order()[1], "s1");
});

test("Mod+0 fits, Mod+1 is 100 %, Mod+plus and Mod+minus zoom about the centre; each is remembered", () => {
  const { controller, store, moved } = editor();
  key(controller, "0", { mod: true });
  const fitted = store.getCamera();
  assert.ok(fitted.k > 0 && fitted.k < 1, `fitted ${fitted.k}`);
  key(controller, "1", { mod: true });
  assert.equal(store.getCamera().k, 1);
  key(controller, "=", { mod: true });
  assert.equal(store.getCamera().k, 1.25);
  key(controller, "-", { mod: true });
  assert.equal(store.getCamera().k, 1);
  assert.equal(moved.length, 4, "every key camera is a person's");
  assert.deepEqual(moved.at(-1), store.getCamera());
});

test("Space holds the Hand: a press pans whatever the tool, and nothing is created", () => {
  const { controller, store, changes, moved } = editor();
  controller.setTool("sticky");
  controller.setSpaceHand(true);
  controller.pointerDown(at({ x: 0, y: 0 }));
  assert.equal(store.getTool().panning, true);
  controller.pointerMove(at({ x: 30, y: 20 }));
  controller.pointerUp();
  assert.equal(store.getTool().panning, false);
  assert.deepEqual(store.getCamera(), { x: 30, y: 20, k: 1 });
  assert.equal(changes.length, 0);
  assert.equal(moved.length, 1, "the pan is remembered");
  controller.setSpaceHand(false);
  assert.equal(store.getTool().tool, "sticky", "the tool stays");
});

test("a Hand, Space or middle-button pan started during a zoom-to-fit glide stops the glide", () => {
  for (const hold of ["hand", "space", "middle button"]) {
    const frames = [];
    const { controller, store } = editor(BOARD, {
      fitMs: () => 200,
      frame: (callback) => frames.push(callback),
    });
    key(controller, "0", { mod: true });
    frames.shift()(1000);
    frames.shift()(1100);
    if (hold === "hand") controller.setTool("hand");
    else if (hold === "space") controller.setSpaceHand(true);
    const button = hold === "middle button" ? 1 : 0;
    controller.pointerDown(at({ x: 0, y: 0 }, { button }));
    controller.pointerMove(at({ x: 30, y: 20 }, { button }));
    controller.pointerUp();
    const panned = store.getCamera();
    while (frames.length) frames.shift()(1200);
    assert.deepEqual(
      store.getCamera(),
      panned,
      `${hold}: the pan keeps the camera`,
    );
  }
});

test("carry-over a: the automatic fit is not remembered; a wheel is", () => {
  const { controller, moved } = editor();
  controller.fit(1000, 500);
  assert.equal(moved.length, 0, "an automatic fit is no person's camera");
  controller.wheel(0, 40, false, { x: 0, y: 0 });
  assert.equal(moved.length, 1);
});

test("E16: zoom-to-fit glides over the frames it is given, and is instant under reduced motion", () => {
  const frames = [];
  const slow = editor(BOARD, {
    fitMs: () => 200,
    frame: (callback) => frames.push(callback),
  });
  key(slow.controller, "0", { mod: true });
  const start = slow.store.getCamera();
  assert.equal(frames.length, 1, "a glide is scheduled");
  frames.shift()(1000);
  frames.shift()(1100);
  const mid = slow.store.getCamera();
  assert.notDeepEqual(mid, start, "moving half way");
  frames.shift()(1200);
  assert.equal(frames.length, 0, "the glide ends at 200 ms");
  const end = slow.store.getCamera();

  const reduced = editor(BOARD, {
    fitMs: () => 0,
    frame: () => assert.fail("no frame under reduced motion"),
  });
  key(reduced.controller, "0", { mod: true });
  assert.deepEqual(reduced.store.getCamera(), end, "instant, same camera");
});
