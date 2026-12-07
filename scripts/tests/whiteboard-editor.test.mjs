/**
 * DG-534 editor core, acceptance E1, E2 and the unit part of E6, through the editor's own UI
 * paths (`src/whiteboard/editor/editor-controller.ts`): pointer presses, drags and keys go in,
 * and what comes out is compared with the shared geometry module and the source text.
 *
 * - E1: a click on each unit, a marquee (touching and enclosing) and Select all (Mod+A) select the
 *   same ID set on `wb-small` with `n2` and `t-note` grouped and `n3` locked; the locked object is
 *   excluded with reason `locked`, and a move names it in the status line.
 * - E2: a drag of each of the eight handles, with and without the aspect lock, past the opposite
 *   edge too, on every object type writes exactly the boxes `resizeBox` and `scaleObjects` give;
 *   a connector bound to a resized shape keeps its binding and its end follows the new box.
 * - E6: twelve commands are twelve history steps; undo twelve returns the start text byte for
 *   byte, redo twelve the edited text; an empty stack says so.
 * - Escape mid-drag restores the start geometry and writes nothing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  HANDLES,
  anchorPoint,
  defaultAspectLocked,
  boundsOf,
  connectorEnds,
  resizeBox,
  scaleObjects,
  selectAll,
  selectRect,
  withPatches,
} from "../../src/spec/whiteboard-geometry.mjs";
import { group, updateObjects } from "../../src/spec/whiteboard-edit.mjs";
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
const { EditorController } = await load(
  "src/whiteboard/editor/editor-controller.ts",
);
const { EditorStore } = await load("src/whiteboard/editor/editor-store.ts");

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/** wb-small with `n2` and `t-note` grouped as `g-pair` and `n3` locked, as source text. */
function fixtureText({ lock = ["n3"] } = {}) {
  const grouped = group(small, ["n2", "t-note"], { id: "g-pair" });
  assert.ok(grouped.ok);
  if (lock.length === 0) return grouped.text;
  const locked = updateObjects(
    grouped.text,
    lock.map((id) => ({ id, set: { locked: true } })),
  );
  assert.ok(locked.ok);
  return locked.text;
}

function editor(text = fixtureText()) {
  const changes = [];
  const timers = [];
  const controller = new EditorController(new EditorStore(), {
    onChange: (next) => changes.push(next),
    later: (callback) => timers.push(callback),
  });
  controller.load(text);
  return { controller, store: controller.store, changes };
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
function drag(controller, from, to, extra = {}, { up = true } = {}) {
  controller.pointerDown(at(from, extra));
  controller.pointerMove(at({ x: from.x + 2, y: from.y + 1 }, extra));
  controller.pointerMove(at(to, extra));
  if (up) controller.pointerUp();
}
const key = (controller, k, extra = {}) =>
  controller.onKey({ key: k, ...KEYS, ...extra });

/** One click point on each unit (as the geometry membership test uses them). */
const CLICKS = {
  "f-ingest": { x: -180, y: -90 },
  "f-store": { x: 1100, y: -90 },
  n1: { x: -100, y: 0 },
  n2: { x: -100, y: 300 },
  "s-api": { x: 180, y: 100 },
  "c-calls": { x: 490, y: 100 },
  "t-note": { x: 400, y: 250 },
  "s-db": { x: 790, y: 60 },
  "p-schema": { x: 800, y: 350 },
  n3: { x: 1060, y: 60 },
  "c-free": { x: 1000.25, y: 320.125 },
  "i-mark": { x: -139.5, y: 386.25 },
};
const SELECTABLE = [
  "f-ingest",
  "f-store",
  "n1",
  "s-api",
  "c-calls",
  "s-db",
  "p-schema",
  "c-free",
  "i-mark",
  "g-pair",
];

test("E1: the editor's click, marquee and Select all select the same set; the locked object is left out", () => {
  const { controller, store } = editor();
  const board = store.board;
  const expected = selectAll(board);
  // The same units the geometry membership test lists (the group sits where `group` wrote it).
  assert.deepEqual([...expected.ids].sort(), [...SELECTABLE].sort());
  assert.deepEqual(expected.excluded, [{ id: "n3", reason: "locked" }]);

  // Click: one unit per click; a grouped member selects its group; the locked sticky selects nothing.
  const clicked = new Set();
  for (const [id, point] of Object.entries(CLICKS)) {
    click(controller, point);
    const selection = store.getSelection();
    if (id === "n3") {
      assert.deepEqual(
        selection,
        [],
        "a click on the locked sticky selects nothing",
      );
      assert.deepEqual(
        store.getOverlay().flash.map((f) => f.id),
        ["n3"],
        "its lock badge flashes",
      );
    } else
      assert.equal(selection.length, 1, `a click on ${id} selects one unit`);
    for (const unit of selection) clicked.add(unit);
  }
  assert.deepEqual([...clicked].sort(), [...expected.ids].sort());
  assert.ok(
    clicked.has("g-pair") && !clicked.has("n2") && !clicked.has("t-note"),
  );

  // Marquee: enclosing by default, touching with Alt; drawn either way round.
  for (const [from, to, alt] of [
    [{ x: -1000, y: -1000 }, { x: 2000, y: 2000 }, false],
    [{ x: 2000, y: 2000 }, { x: -1000, y: -1000 }, false],
    [{ x: -1000, y: -1000 }, { x: 2000, y: 2000 }, true],
  ]) {
    click(controller, { x: 1500, y: 1500 }); // empty canvas clears
    assert.deepEqual(store.getSelection(), []);
    drag(controller, from, to, { alt });
    assert.deepEqual(store.getSelection(), expected.ids);
    assert.deepEqual(
      store.getOverlay().flash.map((f) => f.id),
      ["n3"],
    );
  }

  // A small marquee from the frame's empty body over a corner of n2: touching takes the group by
  // that one member, enclosing takes nothing (the shared rule, not the editor's own).
  const over = [
    { x: -170, y: 170 },
    { x: -150, y: 200 },
  ];
  const corner = { x: -170, y: 170, w: 20, h: 30 };
  click(controller, { x: 1500, y: 1500 });
  drag(controller, over[0], over[1], { alt: true });
  assert.deepEqual(
    store.getSelection(),
    selectRect(board, corner, "touching").ids,
  );
  assert.ok(store.getSelection().includes("g-pair"));
  assert.ok(!store.getSelection().includes("n2"));
  click(controller, { x: 1500, y: 1500 });
  drag(controller, over[0], over[1]);
  assert.deepEqual(
    store.getSelection(),
    selectRect(board, corner, "enclosing").ids,
  );
  assert.deepEqual(store.getSelection(), []);
  // Select all (Mod+A).
  click(controller, { x: 1500, y: 1500 });
  assert.equal(key(controller, "a", { mod: true }), true);
  assert.deepEqual(store.getSelection(), expected.ids);
});

test("E1: a move after a marquee leaves the locked items and says how many", () => {
  const { controller, store, changes } = editor(
    fixtureText({ lock: ["n3", "s-db"] }),
  );
  drag(controller, { x: -1000, y: -1000 }, { x: 2000, y: 2000 });
  assert.ok(!store.getSelection().includes("n3"));
  assert.ok(!store.getSelection().includes("s-db"));
  // f-store carries the locked n3 and s-db, so it stays too.
  drag(controller, CLICKS.n1, { x: CLICKS.n1.x + 40, y: CLICKS.n1.y });
  assert.equal(changes.length, 1, "one command");
  assert.equal(store.getStatus(), "3 locked items were not moved.");
  const after = loadWhiteboard(changes[0]).board;
  const box = (b, id) => b.objects.find((o) => o.id === id).box;
  const before = loadWhiteboard(fixtureText({ lock: ["n3", "s-db"] })).board;
  assert.deepEqual(box(after, "n3"), box(before, "n3"));
  assert.deepEqual(box(after, "s-db"), box(before, "s-db"));
  assert.equal(box(after, "n1").x, box(before, "n1").x + 40);

  // The singular: a locked connector outside every frame; Select all leaves it, the move says so.
  const one = editor(fixtureText({ lock: ["c-free"] }));
  key(one.controller, "a", { mod: true });
  key(one.controller, "ArrowRight");
  assert.equal(one.store.getStatus(), "1 locked item was not moved.");
});

/** A drag of `handle` by `delta` on the selection `units`; Shift inverts the aspect default. */
function resizeThrough(controller, units, handle, delta, shift) {
  const board = controller.store.board;
  controller.select(units);
  const from = boundsOf(board, units);
  const grip = {
    x: handle.includes("w")
      ? from.x
      : handle.includes("e")
        ? from.x + from.w
        : from.x + from.w / 2,
    y: handle.includes("n")
      ? from.y
      : handle.includes("s")
        ? from.y + from.h
        : from.y + from.h / 2,
  };
  controller.pointerDown(at(grip, { handle, shift }));
  controller.pointerMove(
    at({ x: grip.x + delta.x, y: grip.y + delta.y }, { shift }),
  );
  controller.pointerUp();
  return from;
}

const every = readFileSync(
  new URL("./fixtures/whiteboards/wb-every-type.yaml", import.meta.url),
  "utf8",
);
// [what, selection, board]: `small` is wb-small with the g-pair group, nothing locked.
const RESIZED = [
  ["sticky", ["n1"], "small"],
  ["shape", ["s-api"], "small"],
  ["text inside a group", ["g-pair"], "small"],
  ["placement (aspect locked by default)", ["p-schema"], "small"],
  ["frame with members", ["f-ingest"], "small"],
  ["free connector", ["c-free"], "small"],
  ["ink", ["i-mark"], "small"],
  ["several objects", ["n1", "s-api", "i-mark"], "small"],
  ["connector bound at both ends, alone", ["c-calls"], "small"],
  ["connectors only, one bound", ["c-calls", "c-free"], "small"],
  ["standalone text", ["t1"], "every"],
  ["layout with cells", ["l1"], "every"],
  ["image (aspect locked by default)", ["im1"], "every"],
  ["connector bound at one end, alone", ["c1"], "every"],
];
const boardText = (name) =>
  name === "every" ? every : fixtureText({ lock: [] });
/** Every connector end bound to an object, as `id.from` / `id.to`. */
const bindings = (board) =>
  board.objects.flatMap((o) =>
    o.type === "connector"
      ? ["from", "to"]
          .filter((end) => "object" in o[end])
          .map((end) => [`${o.id}.${end}`, o[end]])
      : [],
  );
// A drag inside the box, one outward, and one far past the opposite edge (the box flips).
const DELTAS = [
  { x: 24, y: -16 },
  { x: -60, y: 45 },
  { x: -2400, y: 1900 },
  { x: 2400, y: -1900 },
];

test("E2: every handle on every object type, with and without aspect lock, writes the geometry module's boxes", () => {
  let cases = 0;
  const written = new Set();
  for (const [what, units, name] of RESIZED)
    for (const handle of HANDLES)
      for (const delta of DELTAS)
        for (const shift of [false, true]) {
          const { controller, store, changes } = editor(boardText(name));
          const board = store.board;
          const from = resizeThrough(controller, units, handle, delta, shift);
          const single =
            units.length === 1
              ? board.objects.find((o) => o.id === units[0])
              : null;
          const aspect = defaultAspectLocked(single) !== shift;
          const to = resizeBox(from, handle, delta, { aspect });
          const expected = withPatches(
            board,
            scaleObjects(board, units, from, to),
          );
          const label = `${what} ${handle} ${JSON.stringify(delta)} shift=${shift}`;
          if (changes.length === 0) {
            // Nothing to write: the geometry gives the same objects back.
            assert.deepEqual(expected.objects, board.objects, label);
            continue;
          }
          assert.equal(changes.length, 1, `${label}: one command`);
          assert.equal(controller.history.size, 1, `${label}: one step`);
          const after = loadWhiteboard(changes[0]).board;
          assert.deepEqual(after.objects, expected.objects, label);
          assert.deepEqual(
            bindings(after),
            bindings(board),
            `${label}: bindings kept`,
          );
          written.add(what);
          cases++;
        }
  assert.ok(cases > 700, `resized ${cases} cases`);
  // Every row but the connector bound at both ends writes (its box is its ends').
  assert.deepEqual(
    RESIZED.map(([what]) => what).filter((what) => !written.has(what)),
    ["connector bound at both ends, alone"],
  );
});

test("E2: a layout's cells scale with it, and a half-bound connector moves only its free end", () => {
  const layout = editor(every);
  const before = layout.store.board;
  const cells = before.objects.find((o) => o.id === "l1").cells;
  resizeThrough(layout.controller, ["l1"], "se", { x: 300, y: 200 }, false);
  assert.equal(layout.changes.length, 1);
  const after = loadWhiteboard(layout.changes[0]).board;
  const grown = after.objects.find((o) => o.id === "l1");
  assert.deepEqual(grown.box, { x: 600, y: 300, w: 900, h: 600 });
  assert.notDeepEqual(grown.cells, cells, "the cells scale");
  assert.deepEqual(
    grown.cells.map((c) => c.members),
    cells.map((c) => c.members),
  );

  const half = editor(every);
  resizeThrough(half.controller, ["c1"], "nw", { x: -40, y: -30 }, false);
  assert.equal(half.changes.length, 1);
  const c1 = loadWhiteboard(half.changes[0]).board.objects.find(
    (o) => o.id === "c1",
  );
  assert.deepEqual(c1.to, { object: "s1", anchor: "center" });
  assert.notDeepEqual(c1.from, { point: { x: -3.5, y: -4 } });
});

test("E2: a connector bound to a resized shape keeps its binding and its end follows the new box", () => {
  const { controller, store, changes } = editor(fixtureText({ lock: [] }));
  resizeThrough(controller, ["s-api"], "se", { x: 80, y: 60 }, false);
  assert.equal(changes.length, 1);
  const board = loadWhiteboard(changes[0]).board;
  const connector = board.objects.find((o) => o.id === "c-calls");
  assert.deepEqual(connector.from, { object: "s-api", anchor: "right" });
  assert.deepEqual(connector.to, { object: "s-db", anchor: "left" });
  const api = board.objects.find((o) => o.id === "s-api");
  assert.deepEqual(api.box, { x: 80, y: 40, w: 280, h: 180 });
  assert.deepEqual(
    connectorEnds(board, "c-calls").from,
    anchorPoint(api.box, "right"),
  );
  // The editor draws the re-routed connector from the model.
  assert.deepEqual(store.item("c-calls").from, anchorPoint(api.box, "right"));
});

test("E6: twelve commands are twelve steps; undo twelve is the start byte for byte, redo twelve the edited text", () => {
  const start = fixtureText();
  const { controller, store, changes } = editor(start);
  const steps = [
    () =>
      drag(controller, CLICKS.n1, { x: CLICKS.n1.x + 30, y: CLICKS.n1.y + 10 }),
    () => key(controller, "ArrowDown"),
    () => key(controller, "ArrowLeft", { shift: true }),
    () => resizeThrough(controller, ["s-api"], "e", { x: 40, y: 0 }, false),
    () => key(controller, "d", { mod: true }),
    () => key(controller, "Delete"),
    () => {
      click(controller, { x: 1500, y: 1500 });
      drag(controller, { x: 600, y: -200 }, { x: 1300, y: 600 });
      key(controller, "ArrowUp");
    },
    () => {
      key(controller, "a", { mod: true });
      key(controller, "ArrowRight", { shift: true });
    },
    () => resizeThrough(controller, ["g-pair"], "nw", { x: -20, y: -20 }, true),
    () => {
      click(controller, CLICKS["i-mark"]);
      key(controller, "Backspace");
    },
    () => {
      click(controller, CLICKS["c-calls"]);
      key(controller, "d", { mod: true });
    },
    () =>
      resizeThrough(controller, ["p-schema"], "sw", { x: -50, y: 30 }, false),
  ];
  const texts = [start];
  steps.forEach((step, i) => {
    step();
    assert.equal(
      controller.history.size,
      i + 1,
      `command ${i + 1} is one step`,
    );
    assert.equal(changes.length, i + 1, `command ${i + 1} emits one text`);
    assert.notEqual(store.text, texts[i], `command ${i + 1} changed the text`);
    texts.push(store.text);
  });
  const edited = store.text;
  for (let i = 12; i > 0; i--) {
    key(controller, "z", { mod: true });
    assert.equal(
      store.text,
      texts[i - 1],
      `undo back to after command ${i - 1}`,
    );
  }
  assert.equal(store.text, start, "undo twelve: the start text, byte for byte");
  key(controller, "z", { mod: true });
  assert.equal(store.getStatus(), "Nothing to undo.");
  assert.equal(store.text, start);
  for (let i = 1; i <= 12; i++) {
    key(controller, "z", { mod: true, shift: true });
    assert.equal(store.text, texts[i], `redo to after command ${i}`);
  }
  assert.equal(store.text, edited);
  key(controller, "z", { mod: true, shift: true });
  assert.equal(store.getStatus(), "Nothing to redo.");
  assert.equal(changes.at(-1), edited, "the save loop holds the edited text");
});

test("a text this editor wrote, restored after another one, is taken again and the next edit is built on it", () => {
  const start = fixtureText();
  const { controller, store, changes } = editor(start);
  const setText = (text, id, value) => {
    const result = updateObjects(text, [{ id, set: { text: value } }]);
    assert.ok(result.ok);
    return result;
  };
  controller.run("Edit text", setText(store.text, "n1", "mine"));
  const mine = changes.at(-1);
  // The host hands the edit back: nothing to take, and the undo step stays.
  controller.load(mine);
  assert.equal(
    controller.history.size,
    1,
    "its own edit coming back is no load",
  );
  const theirs = setText(start, "n2", "theirs").text;
  controller.load(theirs);
  assert.equal(store.text, theirs);
  assert.equal(controller.history.size, 0);
  controller.load(mine);
  assert.equal(store.text, mine, "the restored version is shown");
  controller.run("Edit text", setText(store.text, "n1", "next"));
  assert.equal(
    changes.at(-1),
    setText(mine, "n1", "next").text,
    "the next edit is built on the restored version",
  );
});

test("Escape mid-drag restores the start geometry and selection and writes nothing", () => {
  const { controller, store, changes } = editor();
  const before = JSON.stringify(store.item("n1"));
  drag(
    controller,
    CLICKS.n1,
    { x: CLICKS.n1.x + 90, y: CLICKS.n1.y + 40 },
    {},
    { up: false },
  );
  assert.notEqual(
    JSON.stringify(store.item("n1")),
    before,
    "the object follows the pointer",
  );
  assert.equal(store.isLifted("n1"), true);
  assert.equal(key(controller, "Escape"), true);
  assert.equal(JSON.stringify(store.item("n1")), before);
  assert.equal(store.isLifted("n1"), false);
  controller.pointerUp();
  assert.equal(changes.length, 0);
  assert.equal(controller.history.size, 0);
  assert.deepEqual(store.getSelection(), ["n1"]);
  // Escape mid-marquee brings the starting selection back.
  drag(
    controller,
    { x: -1000, y: -1000 },
    { x: 2000, y: 2000 },
    {},
    { up: false },
  );
  key(controller, "Escape");
  controller.pointerUp();
  assert.deepEqual(store.getSelection(), ["n1"]);
  assert.equal(store.getOverlay().marquee, null);
  // Escape again clears the selection.
  key(controller, "Escape");
  assert.deepEqual(store.getSelection(), []);
});

test("Tab brings an object outside the view into it, and moves nothing for one that shows", () => {
  const controller = new EditorController(new EditorStore(), {
    onChange: () => {},
    viewport: () => ({ width: 800, height: 600 }),
  });
  controller.load(`title: Far
whiteboard: 1
objects:
  - { id: n1, type: sticky, box: { x: 100, y: 100, w: 160, h: 160 }, text: Near }
  - { id: n2, type: sticky, box: { x: 5000, y: 100, w: 160, h: 160 }, text: Far }
`);
  const { store } = controller;
  store.setCamera({ x: 0, y: 0, k: 1 });
  key(controller, "Tab");
  assert.deepEqual(store.getSelection(), ["n1"]);
  assert.deepEqual(store.getCamera(), { x: 0, y: 0, k: 1 });
  key(controller, "Tab");
  assert.deepEqual(store.getSelection(), ["n2"]);
  const { x, k } = store.getCamera();
  assert.ok(5000 * k + x >= 0 && 5160 * k + x <= 800, "n2 is in view");
});

test("Tab walks units in outline order and lets focus leave at the end; a press under 4 px is a click", () => {
  const { controller, store, changes } = editor();
  // D2c-2: outline order is the Outline panel's (depth first, a frame's members beneath it, each
  // level in z order); the units are Select all's, so a group's members and locked n3 are skipped.
  const order = [
    "f-ingest",
    "n1",
    "s-api",
    "c-calls",
    "g-pair",
    "f-store",
    "s-db",
    "p-schema",
    "c-free",
    "i-mark",
  ];
  assert.deepEqual(
    [...order].sort(),
    [...selectAll(store.board).ids].sort(),
    "Tab walks every selectable unit once",
  );
  for (const id of order) {
    assert.equal(key(controller, "Tab"), true);
    assert.deepEqual(store.getSelection(), [id]);
  }
  assert.equal(
    key(controller, "Tab"),
    false,
    "past the last unit, Tab leaves the canvas",
  );
  assert.equal(key(controller, "Tab", { shift: true }), true);
  assert.deepEqual(store.getSelection(), [order.at(-2)]);
  controller.pointerDown(at(CLICKS.n1));
  controller.pointerMove(at({ x: CLICKS.n1.x + 3, y: CLICKS.n1.y }));
  controller.pointerUp();
  assert.deepEqual(store.getSelection(), ["n1"]);
  assert.equal(changes.length, 0, "no move under the threshold");
});
