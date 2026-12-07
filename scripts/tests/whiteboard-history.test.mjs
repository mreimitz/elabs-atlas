/**
 * DG-534 acceptance E6, history part (src/whiteboard/history.ts, product call P9): 12 commands on
 * `wb-small`, each written as one or more one-field splices and recorded as one entry; undo 12
 * returns the source to the start byte for byte (comments and key order included), redo 12 to the
 * edited state, and every single undo or redo moves exactly one command. Also: a command that
 * changed nothing is not recorded, a new command clears redo, the depth drops the oldest entry,
 * and `clear` (as "Use theirs" calls it) forgets everything.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  loadWhiteboard,
  setWhiteboardField,
} from "../../src/spec/whiteboard-source.mjs";
import {
  defaultAspectLocked,
  resizeBox,
  scaleObjects,
  unitBounds,
} from "../../src/spec/whiteboard-geometry.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createHistory, HISTORY_DEPTH } = (
  await runnerImport(`${root}/src/whiteboard/history.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const objectIn = (text, id) => {
  const { board } = loadWhiteboard(text);
  assert.ok(board, "the edited source still loads");
  return board.objects.find((o) => o.id === id);
};

/** Writes `fields` (key path → value) of element `id` one splice at a time. */
function write(text, id, fields, read) {
  let out = text;
  for (const [path, value] of fields) {
    const field = path.split(".");
    const result = setWhiteboardField(out, {
      id,
      field,
      value,
      read: read(field),
    });
    assert.equal(result.ok, true, `${id}.${path}: ${result.detail ?? ""}`);
    out = result.text;
  }
  return out;
}
const at = (object) => (field) => field.reduce((v, key) => v?.[key], object);

/** A resize command through the shared geometry: every box field that changed is written. */
function resize(text, id, handle, delta) {
  const { board } = loadWhiteboard(text);
  const object = board.objects.find((o) => o.id === id);
  const from = unitBounds(board, id);
  const to = resizeBox(from, handle, delta, {
    aspect: defaultAspectLocked(object),
  });
  const { box } = scaleObjects(board, [id], from, to).get(id);
  const fields = Object.entries(box)
    .filter(([key, value]) => object.box[key] !== value)
    .map(([key, value]) => [`box.${key}`, value]);
  assert.ok(fields.length > 1, "a resize writes more than one field");
  return write(text, id, fields, at(object));
}

/** Twelve commands: moves, resizes, text, colour, a free connector end, ink, a step and an area. */
const COMMANDS = [
  [
    "Move n1",
    (t) =>
      write(
        t,
        "n1",
        [
          ["box.x", -150],
          ["box.y", -30],
        ],
        at(objectIn(t, "n1")),
      ),
  ],
  ["Resize s-api", (t) => resize(t, "s-api", "se", { x: 40, y: 20 })],
  [
    "Edit text",
    (t) =>
      write(
        t,
        "n2",
        [["text", "Who owns retries? Ops."]],
        at(objectIn(t, "n2")),
      ),
  ],
  [
    "Edit label",
    (t) =>
      write(
        t,
        "s-api",
        [["label", "Ingest gateway"]],
        at(objectIn(t, "s-api")),
      ),
  ],
  [
    "Recolour",
    (t) => write(t, "n3", [["color", "note-5"]], at(objectIn(t, "n3"))),
  ],
  [
    "Move connector end",
    (t) =>
      write(
        t,
        "c-free",
        [
          ["to.point.x", 980.25],
          ["to.point.y", 470],
        ],
        at(objectIn(t, "c-free")),
      ),
  ],
  ["Resize placement", (t) => resize(t, "p-schema", "e", { x: 40, y: 0 })],
  [
    "Rename frame",
    (t) =>
      write(
        t,
        "f-store",
        [["title", "Event storage"]],
        at(objectIn(t, "f-store")),
      ),
  ],
  [
    "Move ink",
    (t) =>
      write(
        t,
        "i-mark",
        [
          ["at.x", -170],
          ["at.y", 390],
        ],
        at(objectIn(t, "i-mark")),
      ),
  ],
  [
    "Edit caption",
    (t) =>
      write(
        t,
        "st-1",
        [["caption", "Every write enters here."]],
        () => "The ingest API takes every write.",
      ),
  ],
  [
    "Resize sticky across its edge",
    (t) => resize(t, "n1", "nw", { x: 200, y: 0 }),
  ],
  ["Widen area", (t) => write(t, "a-hot", [["rect.w", 1400]], () => 1360)],
];

test("E6: 12 commands, undo 12 back to the start byte for byte, redo 12 to the edited state, one step each", () => {
  assert.equal(COMMANDS.length, 12);
  const history = createHistory();
  const states = [small];
  for (const [label, run] of COMMANDS) {
    const before = states.at(-1);
    const after = run(before);
    assert.notEqual(after, before, label);
    assert.equal(history.record({ label, before, after }), true, label);
    states.push(after);
  }
  assert.equal(history.size, 12);
  const edited = states[12];
  assert.ok(edited.startsWith("# Atlas whiteboard: the shared small fixture"));
  // The resize across the opposite edge flipped n1 ({-150,-30,160,160} by +200 on the west handle).
  assert.deepEqual(objectIn(edited, "n1").box, {
    x: 10,
    y: -30,
    w: 40,
    h: 160,
  });

  let text = edited;
  for (let i = 12; i >= 1; i--) {
    assert.equal(history.canUndo, true);
    const entry = history.undo();
    assert.equal(entry.label, COMMANDS[i - 1][0], "one command per step");
    assert.equal(entry.after, text);
    text = entry.before;
    assert.equal(text, states[i - 1], `after undo ${13 - i}`);
  }
  assert.equal(text, small, "the start, byte for byte");
  assert.equal(history.canUndo, false);
  assert.equal(history.undo(), null);
  assert.equal(history.size, 12, "undo keeps the entries for redo");

  for (let i = 1; i <= 12; i++) {
    assert.equal(history.canRedo, true);
    const entry = history.redo();
    assert.equal(entry.before, text);
    text = entry.after;
    assert.equal(text, states[i], `after redo ${i}`);
  }
  assert.equal(text, edited);
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(), null);
});

test("E6: a command that changed nothing is not recorded and leaves redo alone", () => {
  const history = createHistory();
  const after = COMMANDS[0][1](small);
  history.record({ label: "Move n1", before: small, after });
  history.undo();
  assert.equal(
    history.record({ label: "Nothing", before: small, after: small }),
    false,
  );
  assert.equal(history.canRedo, true);
  assert.equal(history.size, 1);
});

test("E6: a new command after an undo clears redo", () => {
  const history = createHistory();
  const one = COMMANDS[0][1](small);
  const two = COMMANDS[2][1](one);
  history.record({ label: "Move n1", before: small, after: one });
  history.record({ label: "Edit text", before: one, after: two });
  assert.equal(history.undo().label, "Edit text");
  const other = COMMANDS[4][1](one);
  history.record({ label: "Recolour", before: one, after: other });
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(), null);
  assert.equal(history.size, 2);
  assert.equal(history.undo().label, "Recolour");
  assert.equal(history.undo().label, "Move n1");
});

test("E6: the history holds 200 commands and drops the oldest", () => {
  assert.equal(HISTORY_DEPTH, 200);
  const history = createHistory();
  for (let i = 0; i < 205; i++)
    history.record({ label: `c${i}`, before: `s${i}`, after: `s${i + 1}` });
  assert.equal(history.size, 200);
  let last = null;
  for (let entry = history.undo(); entry; entry = history.undo()) last = entry;
  assert.equal(last.label, "c5");
  assert.equal(last.before, "s5");
  assert.equal(history.size, 200);

  const short = createHistory({ depth: 3 });
  for (let i = 0; i < 5; i++)
    short.record({ label: `c${i}`, before: `s${i}`, after: `s${i + 1}` });
  assert.deepEqual(
    [short.undo(), short.undo(), short.undo(), short.undo()].map(
      (e) => e?.label ?? null,
    ),
    ["c4", "c3", "c2", null],
  );
  assert.throws(() => createHistory({ depth: 0 }), RangeError);
  assert.throws(() => createHistory({ depth: 1.5 }), RangeError);
});

test("E6: clear forgets undo and redo (Use theirs)", () => {
  const history = createHistory();
  history.record({ label: "a", before: "1", after: "2" });
  history.record({ label: "b", before: "2", after: "3" });
  history.undo();
  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.size, 0);
  assert.equal(history.undo(), null);
  assert.equal(history.redo(), null);
});

test("E6: recorded entries cannot be changed by the caller", () => {
  const history = createHistory();
  const entry = { label: "a", before: "1", after: "2" };
  history.record(entry);
  entry.after = "changed";
  const undone = history.undo();
  assert.equal(undone.after, "2");
  assert.equal(Object.isFrozen(undone), true);
});
