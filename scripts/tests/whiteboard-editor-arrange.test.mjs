import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  loadWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { planTidy, applyTidy, addConnectedShape } = (
  await runnerImport(`${root}src/whiteboard/editor/editor-arranging.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { EditorStore } = (
  await runnerImport(`${root}src/whiteboard/editor/editor-store.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { EditorController } = (
  await runnerImport(`${root}src/whiteboard/editor/editor-controller.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const fixture = `title: Arrange
whiteboard: 1
objects:
  - { id: f1, type: frame, box: { x: 200, y: 100, w: 80, h: 80 }, members: [s1] }
  - { id: s1, type: shape, shape: rect, box: { x: 210, y: 110, w: 20, h: 20 } }
  - { id: s2, type: shape, shape: ellipse, box: { x: 0, y: 50, w: 20, h: 20 } }
  - { id: locked, type: sticky, locked: true, box: { x: 100, y: 210, w: 20, h: 20 } }
`;
const byId = (board, id) => board.objects.find((object) => object.id === id);
const board = () => loadWhiteboard(fixture).board;
const box = (x, y, w, h) => ({ x, y, w, h });

test("tidy previews keep locked objects and carry a selected frame's member once", () => {
  const source = board();
  const plan = planTidy(source, ["f1", "s1", "s2", "locked"], "row", 16);
  assert.deepEqual(
    [...plan.boxes],
    [
      ["s2", box(0, 50, 20, 20)],
      ["f1", box(36, 50, 80, 80)],
    ],
  );
  assert.deepEqual(plan.lockedIds, ["locked"]);
  const result = applyTidy(fixture, plan);
  assert.equal(result.ok, true);
  const after = loadWhiteboard(result.text).board;
  assert.deepEqual(byId(after, "f1").box, plan.boxes.get("f1"));
  assert.deepEqual(byId(after, "s1").box, box(46, 60, 20, 20));
  assert.deepEqual(byId(after, "locked"), byId(source, "locked"));
});

test("a connected shape uses a fresh ID and preserves the shaft's bindings", () => {
  const source = board();
  const result = addConnectedShape(fixture, source, "s2", "right", {
    avoidIds: ["s3"],
  });
  assert.ok(result?.edit.ok);
  assert.equal(result.id, "s4");
  const after = loadWhiteboard(result.edit.text).board;
  const object = byId(after, "s4");
  assert.equal(object.shape, "ellipse");
  assert.deepEqual(object.box, box(68, 50, 20, 20));
  assert.equal(object.label, "");
  const connector = after.objects.find(({ type }) => type === "connector");
  assert.deepEqual(connector.from, { object: "s2", anchor: "right" });
  assert.deepEqual(connector.to, { object: "s4", anchor: "left" });
});

test("the editor opens the connected label and undoes both new objects in one step", () => {
  const store = new EditorStore();
  const changes = [];
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
    later: () => {},
  });
  controller.load(fixture);
  controller.select(["s2"]);
  assert.equal(
    controller.onKey({ key: "ArrowRight", mod: true, alt: true, shift: false }),
    false,
  );
  assert.equal(
    controller.onKey({ key: "ArrowRight", mod: false, alt: true, shift: true }),
    true,
  );
  const id = store.getSelection()[0];
  assert.equal(store.getEditing()?.id, id);
  assert.equal(store.getEditing()?.field, "label");
  assert.equal(store.board.objects.length, 6);
  assert.equal(changes.length, 1);
  controller.finishText("");
  controller.undo();
  assert.equal(store.text, fixture);
});

test("connected shapes copy explicit stroke choices and the connector follows the board", () => {
  const text = fixture
    .replace("objects:", "style: { line: sketch, pattern: dashed }\nobjects:")
    .replace("shape: ellipse, box:", "shape: ellipse, line: clean, box:");
  const result = addConnectedShape(
    text,
    loadWhiteboard(text).board,
    "s2",
    "right",
  );
  const raw = parseWhiteboard(result.edit.text).value;
  const shape = byId(raw, result.id);
  assert.equal(shape.line, "clean");
  assert.equal(Object.hasOwn(shape, "pattern"), false);
  const connector = raw.objects.find(({ type }) => type === "connector");
  assert.equal(Object.hasOwn(connector, "line"), false);
  assert.equal(Object.hasOwn(connector, "pattern"), false);
});

test("Tidy only opens for eligible selections and uses the physical shortcut key", () => {
  const store = new EditorStore();
  const opened = [];
  const controller = new EditorController(store, {
    onChange() {},
    openTidy: (ids) => opened.push(ids),
  });
  controller.load(fixture);
  const tidy = { key: "ˇ", code: "KeyT", mod: false, alt: true, shift: true };
  controller.select(["f1", "s1"]);
  assert.equal(
    controller.onKey(tidy),
    false,
    "a frame and its own member count once",
  );
  controller.select(["f1", "s2"]);
  assert.equal(
    controller.onKey({
      key: "T",
      code: "KeyT",
      mod: true,
      alt: false,
      shift: true,
    }),
    false,
  );
  assert.equal(controller.onKey({ ...tidy, key: "t", code: "KeyF" }), false);
  assert.equal(controller.onKey(tidy), true);
  const target = controller.menuTargetAt(null);
  assert.equal(controller.menuApplies("tidy", target), true);
  assert.equal(controller.menuRun("tidy", target), true);
  assert.deepEqual(opened, [
    ["f1", "s2"],
    ["f1", "s2"],
  ]);
  assert.equal(store.text, fixture);
});

test("a stale tidy preview cannot overwrite a newer board", () => {
  const store = new EditorStore();
  const changes = [];
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
    later: () => {},
  });
  controller.load(fixture);
  const plan = planTidy(store.board, ["f1", "s2"], "row", 16);
  const latest = fixture.replace("title: Arrange", "title: My changed board");
  controller.load(latest);
  assert.equal(controller.commitTidySelection(plan), false);
  assert.equal(store.text, latest);
  assert.deepEqual(changes, []);
});

test("typed geometry writes exact values through the existing move and resize paths", () => {
  const store = new EditorStore();
  const changes = [];
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
    later: () => {},
  });
  controller.load(fixture);
  controller.select(["f1"]);
  assert.equal(controller.setGeometryValue("f1", "x", "-102.35"), true);
  assert.equal(byId(store.board, "f1").box.x, -102.35);
  assert.deepEqual(byId(store.board, "s1").box, box(-92.35, 110, 20, 20));
  controller.select(["s2"]);
  assert.equal(controller.setGeometryValue("s2", "w", "32.25"), true);
  assert.deepEqual(byId(store.board, "s2").box, box(0, 50, 32.25, 20));
  assert.equal(changes.length, 2);
  controller.undo();
  controller.undo();
  assert.equal(store.text, fixture);
});

test("invalid and stale geometry inputs leave the source untouched", () => {
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange: () => assert.fail("unexpected source edit"),
    later: () => {},
  });
  controller.load(fixture);
  controller.select(["s2"]);
  for (const value of ["", "5.123", "1e9", "Infinity", "-1", "0"])
    assert.equal(controller.setGeometryValue("s2", "w", value), false);
  assert.equal(controller.setGeometryValue("f1", "x", "4"), false);
  assert.equal(store.text, fixture);
});

test("typed resize keeps the picture ratio and rejects either side below the resize minimum", () => {
  const text = `${fixture}  - { id: photo, type: image, media: photo-asset, box: { x: 50, y: 100, w: 80, h: 40 } }\n`;
  const store = new EditorStore();
  const changes = [];
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
  });
  controller.load(text);
  controller.select(["photo"]);
  assert.equal(controller.setGeometryValue("photo", "w", "10"), false);
  assert.equal(controller.setGeometryValue("photo", "h", "7.99"), false);
  assert.equal(controller.setGeometryValue("photo", "w", "53.5"), true);
  assert.deepEqual(byId(store.board, "photo").box, box(50, 100, 53.5, 26.75));
  assert.equal(controller.setGeometryValue("photo", "h", "15"), true);
  assert.deepEqual(byId(store.board, "photo").box, box(50, 100, 30, 15));
  assert.equal(changes.length, 2);
});

test("board style edits update followers, and clearing an override resumes inheritance", () => {
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange() {},
    later: () => {},
  });
  controller.load(fixture);
  const firstBox = byId(store.board, "s1").box;
  assert.equal(controller.setBoardStroke("line", "sketch"), true);
  assert.equal(byId(store.board, "s1").line, "sketch");

  controller.select(["s1"]);
  assert.equal(controller.setSelectionStroke("line", "clean"), true);
  assert.equal(controller.setSelectionStroke("pattern", "dotted"), true);
  controller.select([]);
  assert.equal(controller.setBoardStroke("pattern", "dashed"), true);
  assert.equal(byId(store.board, "s1").pattern, "dotted");
  assert.equal(byId(store.board, "s2").pattern, "dashed");
  assert.deepEqual(byId(store.board, "s1").box, firstBox);

  controller.select(["s1"]);
  assert.equal(controller.followBoardStroke(), true);
  assert.equal(byId(store.board, "s1").line, "sketch");
  assert.equal(byId(store.board, "s1").pattern, "dashed");
  controller.undo();
  assert.equal(byId(store.board, "s1").line, "clean");
  assert.equal(byId(store.board, "s1").pattern, "dotted");
});

test("Tidy commits once and eases its matching object positions through the normal geometry preview", () => {
  const changes = [];
  const frames = [];
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange: (next) => changes.push(next),
    later: () => {},
    tidyMotion: () => ({ duration: 160, ease: (progress) => progress ** 2 }),
    frame: (callback) => frames.push(callback),
  });
  const withConnector = `${fixture}  - { id: wire, type: connector, from: { object: s1, anchor: right }, to: { object: s2, anchor: left } }\n`;
  controller.load(withConnector);
  controller.select(["f1", "s2"]);
  const plan = planTidy(store.board, ["f1", "s2"], "row", 16);
  assert.equal(controller.commitTidySelection(plan), true);
  assert.equal(store.item("f1").box.x, 200);
  assert.equal(byId(store.board, "f1").box.x, 36);
  frames.shift()(10);
  frames.shift()(90);
  assert.equal(store.item("f1").box.x, 159);
  assert.equal(store.item("s1").box.x, 169);
  assert.equal(store.item("wire").from.x, 189);
  frames.shift()(170);
  assert.equal(store.item("f1").box.x, 36);
  assert.deepEqual(store.item("s1").box, byId(store.board, "s1").box);
  assert.equal(store.item("wire").from.x, 66);
  assert.equal(changes.length, 1);
  controller.undo();
  assert.equal(store.text, withConnector);
});

test("Tidy with reduced motion writes the final box without scheduling frames", () => {
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange() {},
    later: () => {},
    tidyMotion: () => null,
    frame: () => assert.fail("scheduled an animation frame"),
  });
  controller.load(fixture);
  const plan = planTidy(store.board, ["f1", "s2"], "row", 16);
  assert.equal(controller.commitTidySelection(plan), true);
  assert.equal(store.item("f1").box.x, 36);
});

test("undo during Tidy motion cannot leave a stale frame after restoring the source", () => {
  const frames = [];
  const store = new EditorStore();
  const controller = new EditorController(store, {
    onChange() {},
    tidyMotion: () => ({ duration: 160, ease: (progress) => progress }),
    frame: (callback) => frames.push(callback),
  });
  controller.load(fixture);
  assert.equal(
    controller.commitTidySelection(
      planTidy(store.board, ["f1", "s2"], "row", 16),
    ),
    true,
  );
  frames.shift()(10);
  frames.shift()(90);
  assert.equal(store.item("f1").box.x, 118);
  controller.undo();
  frames.shift()(120);
  assert.equal(store.item("f1").box.x, 200);
  assert.equal(store.getOverlay().transforming, false);
  assert.equal(store.text, fixture);
  assert.equal(frames.length, 0);
});
