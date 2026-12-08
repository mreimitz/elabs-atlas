/**
 * DG-535, the pen, the eraser and Smart assist through the editor's own paths
 * (`src/whiteboard/editor/editor-controller.ts`, `src/whiteboard/ink/ink-session.ts`): pointer
 * samples and keys go in; the stored text, the history and what the layers show come out.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { addStroke } from "../../src/spec/whiteboard-ink-edit.mjs";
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
const { InkSession, INK_DEFAULTS } = await load(
  "src/whiteboard/ink/ink-session.ts",
);

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const STYLE = { brush: "pen", width: 3, color: "ink-1" };

function editor(text = small, settings = {}) {
  const changes = [];
  const fitted = [];
  let settled = 0;
  let timers = [];
  const saved = [];
  const controller = new EditorController(
    new EditorStore(),
    {
      onChange: (next) => changes.push(next),
      timer: (callback, ms) => {
        const entry = { callback, ms };
        timers.push(entry);
        return () => {
          timers = timers.filter((other) => other !== entry);
        };
      },
      strokeFitted: (kind) => fitted.push(kind),
      strokeSettled: () => settled++,
    },
    new InkSession({ ...INK_DEFAULTS, ...settings }, (next) =>
      saved.push(next),
    ),
  );
  controller.load(text);
  return {
    controller,
    store: controller.store,
    ink: controller.ink,
    changes,
    fitted,
    saved,
    settled: () => settled,
    waiting: () => timers.map(({ ms }) => ms),
    rest: () => {
      const due = timers;
      timers = [];
      for (const { callback } of due) callback();
    },
  };
}

const KEYS = { shift: false, mod: false, alt: false };
const at = (x, y, extra = {}) => ({
  point: { x, y },
  screen: { x, y },
  button: 0,
  ...KEYS,
  ...extra,
});
const key = (name, extra = {}) => ({ key: name, ...KEYS, ...extra });
const strokes = (store) =>
  store.board.objects.filter(({ type }) => type === "ink");

/** An open wave far from the fixture's objects, which no line or shape fits. */
const wave = (from = { x: 2000, y: 2000 }, n = 40) =>
  Array.from({ length: n }, (_, i) => [
    from.x + i * 5,
    from.y + 30 * Math.sin(i / 3),
  ]);
const straight = Array.from({ length: 30 }, (_, i) => [2000 + i * 8, 2000]);

function down(controller, path, extra) {
  controller.pointerDown(at(...path[0], extra));
  for (const point of path.slice(1))
    controller.pointerMove(at(...point, extra));
}
function draw(controller, path, extra) {
  down(controller, path, extra);
  controller.pointerUp(extra);
}

test("D draws: each stroke is one undo step, and the pen stays on", () => {
  const { controller, store, ink, changes } = editor();
  controller.select(["n1"]);
  assert.equal(controller.onKey(key("d")), true);
  assert.equal(store.getTool().tool, "pen");
  assert.deepEqual(store.getSelection(), []);
  down(controller, wave());
  assert.ok(ink.live.get().tail, "the line shows while it is drawn");
  assert.equal(changes.length, 0, "nothing is written before the release");
  controller.pointerUp();
  assert.equal(ink.live.get(), null);
  const first = store.text;
  assert.equal(
    first,
    addStroke(small, wave(), STYLE).text,
    "the stored stroke is the shared command's",
  );
  draw(controller, wave({ x: 2000, y: 2300 }));
  assert.equal(strokes(store).length, strokes(editor().store).length + 2);
  assert.equal(store.getTool().tool, "pen");
  controller.undo();
  assert.equal(store.text, first);
  controller.undo();
  assert.equal(store.text, small);
});

test("a press without a move makes a dot", () => {
  const { controller, store } = editor();
  controller.setTool("pen");
  draw(controller, [[2000, 2000]]);
  assert.deepEqual(strokes(store).at(-1).points, [[0, 0]]);
  assert.deepEqual(loadWhiteboard(store.text).diagnostics, []);
});

test("coalesced samples are kept, predicted ones only drawn, and pressure is a pen's", () => {
  const { controller, store, ink } = editor();
  controller.setTool("pen");
  const pen = { pointerType: "pen", pressure: 0.2 };
  const sample = ([x, y], pressure) => ({
    point: { x, y },
    screen: { x, y },
    pressure,
  });
  const path = wave();
  controller.pointerDown(at(...path[0], pen));
  const samples = path.slice(1).map((p, i) => sample(p, 0.2 + (0.7 * i) / 38));
  controller.pointerMove(at(...path.at(-1), { ...pen, samples }));
  const plain = ink.live.get().tail;
  controller.pointerMove(
    at(...path.at(-1), {
      ...pen,
      samples: [samples.at(-1)],
      predicted: [sample([9000, 9000], 1)],
    }),
  );
  assert.notEqual(ink.live.get().tail, plain, "the prediction is drawn");
  controller.pointerUp(pen);
  const stored = strokes(store).at(-1);
  const reach = Math.max(...stored.points.map(([x]) => x));
  assert.ok(reach < 300, "the prediction is not stored");
  assert.ok(stored.points.length > 10);
  assert.equal(stored.points[0][2], 0.2);
  assert.equal(stored.points.at(-1)[2], 0.9);
});

test("Escape drops the stroke; a second finger drops it and moves the board", () => {
  const { controller, store, ink, changes } = editor();
  controller.setTool("pen");
  down(controller, wave());
  controller.onKey(key("Escape"));
  assert.equal(ink.live.get(), null);
  controller.pointerUp();
  const one = { pointerType: "touch", pointerId: 11 };
  const two = { pointerType: "touch", pointerId: 12 };
  down(controller, wave(), one);
  assert.ok(ink.live.get(), "one finger draws before a pen was seen");
  const before = store.getCamera();
  controller.pointerDown(at(1900, 1900, two));
  assert.equal(ink.live.get(), null);
  controller.pointerMove(at(1700, 1700, two));
  assert.notDeepEqual(store.getCamera(), before);
  controller.pointerUp(one);
  controller.pointerUp(two);
  assert.equal(changes.length, 0);
});

test("a palm adds nothing to a pen's stroke, and after a pen one finger pans", () => {
  const { controller, store, ink } = editor();
  controller.setTool("pen");
  const count = strokes(store).length;
  const pen = { pointerType: "pen", pointerId: 5, pressure: 0.5 };
  const palm = { pointerType: "touch", pointerId: 6 };
  const camera = store.getCamera();
  down(controller, wave(), pen);
  controller.pointerDown(at(2100, 2100, palm));
  controller.pointerMove(at(2300, 2300, palm));
  controller.pointerUp(palm);
  assert.deepEqual(store.getCamera(), camera);
  controller.pointerUp(pen);
  assert.equal(strokes(store).length, count + 1);
  controller.penLeave();
  down(
    controller,
    [
      [2100, 2100],
      [2150, 2120],
    ],
    palm,
  );
  assert.equal(ink.live.get(), null);
  assert.equal(store.getCamera().x, camera.x + 50);
  controller.pointerUp(palm);
  assert.equal(strokes(store).length, count + 1);
});

test("a palm the system takes back leaves the pen's stroke and the eraser's run alone", () => {
  const pen = { pointerType: "pen", pointerId: 5, pressure: 0.5 };
  const palm = { pointerType: "touch", pointerId: 6 };
  for (const palmFirst of [true, false]) {
    const { controller, store, ink } = editor();
    const count = strokes(store).length;
    const path = wave();
    const withPalm = (tool) => {
      controller.setTool(tool);
      if (palmFirst) controller.pointerDown(at(2100, 2300, palm));
      controller.pointerDown(at(...path[0], pen));
      if (!palmFirst) controller.pointerDown(at(2100, 2300, palm));
      for (const point of path.slice(1, 20))
        controller.pointerMove(at(...point, pen));
      controller.pointerCancel(palm);
      for (const point of path.slice(20))
        controller.pointerMove(at(...point, pen));
    };
    withPalm("pen");
    assert.ok(ink.live.get(), `the stroke goes on, palm first: ${palmFirst}`);
    controller.pointerUp(pen);
    assert.equal(strokes(store).length, count + 1);
    const { at: from, points } = strokes(store).at(-1);
    assert.equal(from.x + points.at(-1)[0], path.at(-1)[0]);
    withPalm("eraser");
    controller.pointerUp(pen);
    assert.equal(strokes(store).length, count);
    // The pen's own cancel still ends its stroke.
    controller.setTool("pen");
    down(controller, path, pen);
    controller.pointerCancel(pen);
    assert.equal(ink.live.get(), null);
    controller.pointerUp(pen);
    assert.equal(strokes(store).length, count);
  }
});

test("a cancelled finger ends its own pinch, and a third finger's cancel does not", () => {
  const { controller, store } = editor();
  const finger = (pointerId) => ({ pointerType: "touch", pointerId });
  controller.pointerDown(at(100, 100, finger(1)));
  controller.pointerDown(at(200, 100, finger(2)));
  controller.pointerDown(at(300, 300, finger(3)));
  controller.pointerCancel(finger(3));
  const before = store.getCamera();
  controller.pointerMove(at(260, 100, finger(2)));
  const pinched = store.getCamera();
  assert.notDeepEqual(pinched, before);
  controller.pointerCancel(finger(2));
  controller.pointerMove(at(40, 100, finger(1)));
  assert.equal(controller.busy, false);
});

test("Shift+D and 1 to 4 set the pen only while it is on, on any keyboard layout", () => {
  const { controller, ink, saved } = editor();
  assert.equal(controller.onKey(key("3", { code: "Digit3" })), false);
  controller.onKey(key("D", { shift: true }));
  assert.equal(ink.settings.get().brush, "pen");
  controller.setTool("pen");
  controller.onKey(key("D", { shift: true }));
  assert.equal(ink.settings.get().brush, "marker");
  controller.onKey(key("4", { code: "Digit4" }));
  assert.equal(ink.settings.get().width, 12);
  controller.onKey(key("&", { code: "Digit1" }));
  assert.equal(ink.settings.get().width, 1);
  assert.deepEqual(saved.at(-1), {
    ...INK_DEFAULTS,
    brush: "marker",
    width: 1,
  });
});

test("X erases whole strokes in one step, dims them first, and Escape keeps them", () => {
  let text = small;
  for (const y of [2000, 2200, 2400])
    text = addStroke(text, wave({ x: 2000, y }), STYLE).text;
  const { controller, store } = editor(text);
  const ids = strokes(store)
    .slice(-3)
    .map(({ id }) => id);
  controller.onKey(key("x"));
  const across = [
    [2050, 1900],
    [2050, 2300],
  ];
  down(controller, across);
  assert.deepEqual(
    ids.map((id) => store.isErasing(id)),
    [true, true, false],
  );
  controller.onKey(key("Escape"));
  controller.pointerUp();
  assert.equal(store.text, text);
  assert.ok(ids.every((id) => !store.isErasing(id)));
  controller.setTool("eraser");
  draw(controller, across);
  assert.deepEqual(
    ids.map((id) => store.board.objects.some((object) => object.id === id)),
    [false, false, true],
  );
  assert.equal(store.getTool().tool, "eraser");
  controller.undo();
  assert.equal(store.text, text);
});

test("Smart assist: resting shows the line, release takes it, one undo gives the stroke back", () => {
  const { controller, store, ink, fitted, rest, waiting } = editor(small, {
    assist: true,
  });
  controller.setTool("pen");
  down(controller, straight);
  assert.deepEqual(waiting(), [400]);
  rest();
  assert.equal(ink.offer.get().kind, "line");
  controller.pointerUp();
  assert.deepEqual(fitted, ["line"]);
  assert.equal(store.board.objects.at(-1).type, "connector");
  const raw = addStroke(small, straight, STYLE);
  controller.undo();
  assert.equal(store.text, raw.text);
  controller.undo();
  assert.equal(store.text, small);
  controller.redo();
  controller.redo();
  assert.equal(store.board.objects.at(-1).type, "connector");
});

test("Smart assist: drawing on by more than 8 px dismisses the offer and keeps every sample", () => {
  const { controller, store, ink, rest, fitted } = editor(small, {
    assist: true,
  });
  controller.setTool("pen");
  down(controller, straight);
  rest();
  const [x, y] = straight.at(-1);
  controller.pointerMove(at(x + 5, y));
  assert.ok(ink.offer.get(), "a resting hand keeps the offer");
  controller.pointerMove(at(x, y + 60));
  assert.equal(ink.offer.get(), null);
  controller.pointerMove(at(x - 100, y + 90));
  controller.pointerUp();
  assert.deepEqual(fitted, []);
  const all = [...straight, [x + 5, y], [x, y + 60], [x - 100, y + 90]];
  assert.equal(store.text, addStroke(small, all, STYLE).text);
});

test("Smart assist off, no fit and the highlighter offer nothing", () => {
  for (const [settings, path] of [
    [{}, straight],
    [{ assist: true }, wave()],
    [{ assist: true, brush: "highlighter" }, straight],
  ]) {
    const { controller, store, ink, rest } = editor(small, settings);
    controller.setTool("pen");
    down(controller, path);
    rest();
    assert.equal(ink.offer.get(), null);
    controller.pointerUp();
    assert.equal(
      store.board.objects.filter((o) => o.type === "ink").length,
      strokes(editor().store).length + 1,
    );
    assert.equal(store.getStatus(), "");
  }
});

test("Keep my stroke is one undo while the shape is the last change, and nothing after", () => {
  const one = editor(small, { assist: true });
  const fit = ({ controller, rest }) => {
    controller.setTool("pen");
    down(controller, straight);
    rest();
    controller.pointerUp();
  };
  fit(one);
  assert.equal(one.controller.keepStroke(), true);
  assert.equal(one.store.text, addStroke(small, straight, STYLE).text);
  assert.equal(one.settled(), 1);
  const two = editor(small, { assist: true });
  fit(two);
  draw(two.controller, wave());
  assert.equal(two.settled(), 1, "a later stroke ends the offer");
  const text = two.store.text;
  assert.equal(two.controller.keepStroke(), false);
  assert.equal(two.store.text, text);
});

test("a board with 300 strokes takes no pen and says so; the 300th hands back Select", () => {
  const { text } = addStroke(small, wave(), STYLE);
  const missing = 299 - strokes(editor(text).store).length;
  let full = text;
  for (let i = 0; i < missing; i++)
    full = addStroke(full, [[2000 + i, 3000]], STYLE).text;
  const { controller, store } = editor(full);
  controller.setTool("pen");
  assert.equal(store.getTool().tool, "pen");
  draw(controller, wave());
  assert.equal(strokes(store).length, 300);
  const sentence = "This whiteboard has the maximum number of strokes.";
  assert.equal(store.getTool().tool, "select");
  assert.equal(store.getStatus(), sentence);
  store.setStatus("");
  controller.onKey(key("d"));
  assert.equal(store.getTool().tool, "select");
  assert.equal(store.getStatus(), sentence);
});

test("a stroke at its maximum length is stored and ended with the reason", () => {
  const { controller, store } = editor();
  controller.setTool("pen");
  const zigzag = Array.from({ length: 4100 }, (_, i) => [
    2000 + i * 3,
    2000 + (i % 2) * 40,
  ]);
  down(controller, zigzag);
  assert.equal(strokes(store).at(-1).points.length, 2000);
  assert.equal(store.getStatus(), "This stroke is at its maximum length.");
  controller.pointerUp();
  assert.deepEqual(loadWhiteboard(store.text).diagnostics, []);
});

test("a long smooth stroke goes on past the live buffer", () => {
  const { controller, store } = editor();
  controller.setTool("pen");
  const before = strokes(store).length;
  const long = Array.from({ length: 9000 }, (_, i) => [
    2000 + i,
    2000 + 200 * Math.sin(i / 300),
  ]);
  draw(controller, long);
  assert.equal(strokes(store).length, before + 1);
  const { points } = strokes(store).at(-1);
  assert.equal(points.at(-1)[0], 8999);
  assert.equal(store.getStatus(), "");
});

test("selected strokes take a color and a width in one step, and Smart assist", () => {
  const first = addStroke(small, straight, STYLE);
  const second = addStroke(first.text, wave({ x: 2000, y: 2300 }), STYLE);
  const { controller, store } = editor(second.text);
  const [a, b] = strokes(store).slice(-2);
  controller.select([a.id, b.id]);
  assert.equal(
    controller.setSelectedInk({ color: "accent-2", width: 6 }),
    true,
  );
  for (const stroke of strokes(store).slice(-2)) {
    assert.equal(stroke.color, "accent-2");
    assert.equal(stroke.width, 6);
  }
  controller.undo();
  assert.equal(store.text, second.text);
  controller.select([b.id]);
  assert.equal(controller.fitSelectedInk(), false);
  assert.equal(store.getStatus(), "No line or shape fits this stroke.");
  controller.select([a.id, b.id]);
  assert.equal(controller.fitSelectedInk(), true);
  assert.equal(
    store.board.objects.filter(({ type }) => type === "connector").length,
    editor().store.board.objects.filter(({ type }) => type === "connector")
      .length + 1,
  );
  assert.ok(store.getSelection().includes(b.id));
  assert.ok(!store.getSelection().includes(a.id));
  assert.equal(store.getSelection().length, 2);
});
