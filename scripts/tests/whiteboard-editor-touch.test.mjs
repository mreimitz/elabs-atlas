/**
 * DG-534 touch and stylus, acceptance E5 at the controller and in the DOM: synthetic pointer
 * sequences go into the editor's own gesture machine (`src/whiteboard/editor/editor-controller.ts`)
 * and each gesture must do only its own action, ten times over.
 *
 * - Tap selects; a finger drag on an object moves it as one history step.
 * - A press under 4 px is a click with a mouse or pen, under 8 px with a finger.
 * - One finger on empty canvas pans; with the tool row's area-select toggle on it draws the marquee.
 * - Two fingers pan and pinch-zoom; the second finger undoes what the first had started.
 * - A finger resting 500 ms opens the context menu and changes nothing else.
 * - With the Select tool a pen is a mouse; a palm's touch is ignored while the pen is near.
 * - In the DOM: a touch marks the canvas (`data-touch`), handles grow a 44 px hit area, and the
 *   tool row shows the area-select toggle.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { group, updateObjects } from "../../src/spec/whiteboard-edit.mjs";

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

/** wb-small with `n2` and `t-note` grouped as `g-pair` and `n3` locked. */
function fixtureText() {
  const grouped = group(small, ["n2", "t-note"], { id: "g-pair" });
  assert.ok(grouped.ok);
  const locked = updateObjects(grouped.text, [
    { id: "n3", set: { locked: true } },
  ]);
  assert.ok(locked.ok);
  return locked.text;
}
const START = fixtureText();

/** An editor with a hand-run long-press timer and a recorded context-menu request. */
function editor() {
  const changes = [];
  const menus = [];
  const timers = [];
  const cameras = [];
  const controller = new EditorController(new EditorStore(), {
    onChange: (next) => changes.push(next),
    later: () => {},
    onCameraMoved: (camera) => cameras.push(camera),
    timer: (callback, ms) => {
      const entry = { callback, ms, stopped: false };
      timers.push(entry);
      return () => {
        entry.stopped = true;
      };
    },
    openMenu: (screen, point) => menus.push({ screen, point }),
  });
  controller.load(START);
  /** Fires every armed, unstopped timer (500 ms passed). */
  const elapse = () => {
    for (const entry of timers.splice(0))
      if (!entry.stopped) {
        assert.equal(entry.ms, 500, "the long-press waits 500 ms");
        entry.callback();
      }
  };
  return {
    controller,
    store: controller.store,
    changes,
    menus,
    timers,
    cameras,
    elapse,
  };
}

const KEYS = { shift: false, mod: false, alt: false };
/** One pointer input at a screen point (the board point follows the camera). */
function input(controller, screen, pointerType, pointerId) {
  return {
    point: controller.toBoard(screen),
    screen,
    button: 0,
    ...KEYS,
    pointerType,
    pointerId,
  };
}
const finger =
  (controller, id = 1) =>
  (kind, screen) => {
    if (kind === "up")
      return controller.pointerUp({ pointerType: "touch", pointerId: id });
    const event = input(controller, screen, "touch", id);
    if (kind === "down") controller.pointerDown(event);
    else controller.pointerMove(event);
  };

// Points on wb-small: `n1` (an unlocked sticky), empty canvas, and `n3` (locked).
const N1 = { x: -100, y: 0 };
const EMPTY = { x: 600, y: 700 };
const N3 = { x: 1060, y: 60 };

const objectBox = (store, id) =>
  store.board.objects.find((o) => o.id === id).box;

test("E5: a tap selects the object under it, or nothing on empty canvas, ten times over", () => {
  const { controller, store, changes, menus } = editor();
  for (let i = 0; i < 10; i++) {
    const one = finger(controller, 10 + i);
    one("down", N1);
    // A finger's press waits for the release: a press that becomes a pinch must not select.
    assert.deepEqual(
      store.getSelection(),
      [],
      `press ${i} selects nothing yet`,
    );
    one("move", { x: N1.x + 3, y: N1.y + 2 });
    one("up");
    assert.deepEqual(store.getSelection(), ["n1"], `tap ${i}`);
    const empty = finger(controller, 30 + i);
    empty("down", EMPTY);
    empty("up");
    assert.deepEqual(store.getSelection(), [], `tap ${i} on empty canvas`);
  }
  assert.equal(changes.length, 0, "a tap writes nothing");
  assert.equal(menus.length, 0, "a tap opens no menu");
  assert.deepEqual(store.getCamera(), { x: 0, y: 0, k: 1 });
});

test("E5: a finger dragging an object moves it as one history step, ten times over", () => {
  const { controller, store, changes, menus, timers } = editor();
  for (let i = 0; i < 10; i++) {
    controller.select([]);
    const before = objectBox(store, "n1");
    const from = { x: before.x + 10, y: before.y + 10 };
    const one = finger(controller, 100 + i);
    one("down", from);
    // Under 8 px a finger is still resting: nothing is selected or lifted, the long-press waits.
    one("move", { x: from.x + 5, y: from.y + 5 });
    assert.deepEqual(store.getSelection(), [], `drag ${i}: no selection yet`);
    assert.equal(
      store.getOverlay().transforming,
      false,
      `drag ${i}: not lifted`,
    );
    assert.equal(timers.at(-1)?.stopped, false, `drag ${i}: long-press armed`);
    one("move", { x: from.x + 20, y: from.y + 10 });
    assert.equal(timers.at(-1).stopped, true, `drag ${i}: the drag stops it`);
    one("up");
    assert.equal(changes.length, i + 1, `drag ${i} is one edit`);
    assert.deepEqual(objectBox(store, "n1"), {
      ...before,
      x: before.x + 20,
      y: before.y + 10,
    });
    assert.deepEqual(store.getSelection(), ["n1"]);
    assert.deepEqual(store.getCamera(), { x: 0, y: 0, k: 1 }, "no pan");
  }
  assert.equal(menus.length, 0);
  for (let i = 0; i < 10; i++) controller.undo();
  assert.equal(store.text, START, "ten undos return the start text");
});

test("a press under 8 px is a tap with a finger, under 4 px a click with a mouse or pen", () => {
  const { controller, store, changes } = editor();
  // A finger: 7 px is still a tap; 9 px drags.
  let one = finger(controller, 1);
  one("down", N1);
  one("move", { x: N1.x + 7, y: N1.y });
  one("up");
  assert.equal(changes.length, 0, "7 px with a finger is a tap");
  assert.deepEqual(store.getSelection(), ["n1"]);
  one = finger(controller, 2);
  one("down", N1);
  one("move", { x: N1.x + 9, y: N1.y });
  one("up");
  assert.equal(changes.length, 1, "9 px with a finger drags");
  // A mouse and a pen: 5 px drags.
  for (const [type, id] of [
    ["mouse", 1],
    ["pen", 7],
  ]) {
    const at = objectBox(store, "n1");
    const from = { x: at.x + 10, y: at.y + 10 };
    controller.pointerDown(input(controller, from, type, id));
    controller.pointerMove(
      input(controller, { x: from.x + 5, y: from.y }, type, id),
    );
    controller.pointerUp({ pointerType: type, pointerId: id });
    assert.equal(objectBox(store, "n1").x, at.x + 5, `${type} drags at 5 px`);
    controller.penLeave();
  }
  assert.equal(changes.length, 3);
});

test("a finger on a handle resizes only past 8 px: a tap there writes no history step; a mouse keeps its own", () => {
  const { controller, store, changes } = editor();
  controller.select(["n1"]);
  const start = objectBox(store, "n1");
  // The bottom-right handle of n1, in screen pixels (the camera is at identity).
  const corner = { x: start.x + start.w, y: start.y + start.h };
  const onHandle = (screen, type, id) => ({
    ...input(controller, screen, type, id),
    handle: "se",
  });
  // A tap: down, a 5 px wobble, up. Nothing is resized and nothing is recorded.
  controller.pointerDown(onHandle(corner, "touch", 1));
  controller.pointerMove(
    onHandle({ x: corner.x + 4, y: corner.y + 3 }, "touch", 1),
  );
  controller.pointerUp({ pointerType: "touch", pointerId: 1 });
  assert.equal(changes.length, 0, "a tap on a handle writes nothing");
  assert.equal(controller.history.size, 0, "no history step");
  assert.deepEqual(objectBox(store, "n1"), start);
  // Past 8 px the finger resizes, from where it touched down: one step.
  controller.pointerDown(onHandle(corner, "touch", 2));
  controller.pointerMove(
    onHandle({ x: corner.x + 4, y: corner.y + 3 }, "touch", 2),
  );
  controller.pointerMove(
    onHandle({ x: corner.x + 20, y: corner.y + 10 }, "touch", 2),
  );
  controller.pointerUp({ pointerType: "touch", pointerId: 2 });
  assert.equal(changes.length, 1, "the finger's resize is one edit");
  assert.equal(controller.history.size, 1);
  assert.deepEqual(objectBox(store, "n1"), {
    ...start,
    w: start.w + 20,
    h: start.h + 10,
  });
  // A mouse resizes from the first pixel, as before.
  const now = objectBox(store, "n1");
  const mouseCorner = { x: now.x + now.w, y: now.y + now.h };
  controller.pointerDown(onHandle(mouseCorner, "mouse", 1));
  controller.pointerMove(
    onHandle({ x: mouseCorner.x + 3, y: mouseCorner.y }, "mouse", 1),
  );
  controller.pointerUp({ pointerType: "mouse", pointerId: 1 });
  assert.equal(changes.length, 2, "a mouse's 3 px on a handle resizes");
  assert.equal(objectBox(store, "n1").w, now.w + 3);
  assert.equal(controller.history.size, 2);
});

test("one finger on empty canvas pans; the area-select toggle makes it draw the marquee", () => {
  const { controller, store, changes, cameras } = editor();
  const one = finger(controller, 1);
  one("down", EMPTY);
  one("move", { x: EMPTY.x + 20, y: EMPTY.y + 5 });
  one("move", { x: EMPTY.x + 60, y: EMPTY.y + 30 });
  assert.equal(store.getOverlay().marquee, null, "no marquee while panning");
  one("up");
  assert.deepEqual(store.getCamera(), { x: 60, y: 30, k: 1 });
  assert.deepEqual(store.getSelection(), []);
  assert.equal(cameras.length, 1, "the pan is remembered once");
  assert.equal(changes.length, 0);

  // The toggle on: the same drag across n1 draws the marquee and selects it; the camera stays.
  assert.equal(store.getTool().touchMarquee, false);
  controller.setTouchMarquee(true);
  assert.equal(store.getTool().touchMarquee, true);
  const camera = store.getCamera();
  const two = finger(controller, 2);
  two("down", { x: -260 + 60, y: -60 + 30 });
  two("move", { x: -200 + 60, y: 0 + 30 });
  two("move", { x: 60 + 60, y: 120 + 30 });
  assert.ok(store.getOverlay().marquee, "the marquee draws");
  two("up");
  assert.deepEqual(store.getCamera(), camera, "no pan with the toggle on");
  assert.ok(store.getSelection().includes("n1"), "the marquee selects n1");
  assert.equal(changes.length, 0);
});

test("E5: two fingers pinch-zoom and pan the camera and do nothing else, ten times over", () => {
  const { controller, store, changes, menus, timers, cameras } = editor();
  controller.select(["s-api"]);
  for (let i = 0; i < 10; i++) {
    const camera = store.getCamera();
    const a = finger(controller, 1);
    const b = finger(controller, 2);
    // The first finger lands on an object and moves a little before the second arrives.
    a("down", { x: N1.x * camera.k + camera.x, y: N1.y * camera.k + camera.y });
    b("down", { x: 400, y: 300 });
    const first = {
      x: N1.x * camera.k + camera.x,
      y: N1.y * camera.k + camera.y,
    };
    // Spread to twice the distance (zoom), then both move 30 px right (pan).
    const mid = { x: (first.x + 400) / 2, y: (first.y + 300) / 2 };
    const wide = (p) => ({
      x: mid.x + (p.x - mid.x) * 2,
      y: mid.y + (p.y - mid.y) * 2,
    });
    a("move", wide(first));
    b("move", wide({ x: 400, y: 300 }));
    const zoomed = store.getCamera();
    assert.ok(
      Math.abs(zoomed.k - Math.min(camera.k * 2, 4)) < 1e-9,
      `pinch ${i} zooms by the spread (${camera.k} to ${zoomed.k})`,
    );
    a("move", { x: wide(first).x + 30, y: wide(first).y });
    b("move", {
      x: wide({ x: 400, y: 300 }).x + 30,
      y: wide({ x: 400, y: 300 }).y,
    });
    assert.ok(Math.abs(store.getCamera().x - zoomed.x - 30) < 1e-9, `pan ${i}`);
    a("up");
    // The finger left down is inert until it lifts too.
    b("move", { x: 10, y: 10 });
    b("up");
    assert.deepEqual(
      store.getSelection(),
      ["s-api"],
      `pinch ${i} keeps the selection`,
    );
    assert.equal(cameras.length, i + 1, "each pinch is remembered once");
    if (store.getCamera().k >= 4)
      controller.store.setCamera({ x: 0, y: 0, k: 0.5 });
  }
  for (const entry of timers)
    assert.ok(entry.stopped, "the long-press was stopped");
  assert.equal(changes.length, 0, "a pinch writes nothing");
  assert.equal(menus.length, 0, "a pinch opens no menu");
  assert.equal(store.getEditing(), null);
});

test("a second finger undoes the first finger's move and restores its geometry", () => {
  const { controller, store, changes } = editor();
  const before = objectBox(store, "n1");
  const a = finger(controller, 1);
  const b = finger(controller, 2);
  a("down", N1);
  a("move", { x: N1.x + 40, y: N1.y + 40 });
  assert.equal(store.getOverlay().selection.length, 1);
  const shown = () => store.view.objects.find((o) => o.id === "n1").box;
  assert.equal(shown().x, before.x + 40);
  b("down", { x: 400, y: 300 });
  // The shown board is the committed one again, and the two fingers now hold the camera.
  assert.deepEqual(shown(), before);
  assert.equal(store.getOverlay().transforming, false);
  b("move", { x: 600, y: 400 });
  assert.notDeepEqual(
    store.getCamera(),
    { x: 0, y: 0, k: 1 },
    "the camera follows",
  );
  a("up");
  b("up");
  assert.equal(changes.length, 0, "the move was undone, not written");
  assert.deepEqual(objectBox(store, "n1"), before);
});

test("E5: a finger resting 500 ms opens the menu at its point and does nothing else, ten times over", () => {
  const { controller, store, changes, menus, elapse } = editor();
  for (let i = 0; i < 10; i++) {
    controller.select(["s-api"]);
    const one = finger(controller, 1);
    const at = i % 2 === 0 ? N1 : EMPTY;
    one("down", at);
    one("move", { x: at.x + 3, y: at.y + 3 }); // a resting finger wobbles
    elapse();
    assert.equal(menus.length, i + 1, `long-press ${i} opens the menu`);
    assert.deepEqual(menus[i].screen, at);
    assert.deepEqual(menus[i].point, controller.toBoard(at));
    // The finger then moves and lifts: neither a drag nor a tap.
    one("move", { x: at.x + 60, y: at.y + 40 });
    one("up");
    assert.deepEqual(
      store.getSelection(),
      ["s-api"],
      `long-press ${i} selects nothing`,
    );
    assert.deepEqual(store.getCamera(), { x: 0, y: 0, k: 1 }, "no pan");
  }
  assert.equal(changes.length, 0, "a long-press writes nothing");

  // A finger that moves past 8 px before 500 ms is a drag: the timer stops.
  const one = finger(controller, 1);
  one("down", N1);
  one("move", { x: N1.x + 20, y: N1.y });
  elapse();
  one("up");
  assert.equal(menus.length, 10, "a drag opens no menu");
  // A mouse press never arms the long-press.
  controller.pointerDown(input(controller, EMPTY, "mouse", 1));
  elapse();
  controller.pointerUp();
  assert.equal(menus.length, 10);
});

test("with the Select tool a pen is a mouse; a palm's touch is ignored while the pen is near", () => {
  const { controller, store, changes } = editor();
  // A pen press and drag on empty canvas draws the marquee as a mouse does.
  const pen = (kind, screen) => {
    if (kind === "up")
      return controller.pointerUp({ pointerType: "pen", pointerId: 5 });
    const event = input(controller, screen, "pen", 5);
    if (kind === "down") controller.pointerDown(event);
    else controller.pointerMove(event);
  };
  pen("down", { x: -260, y: -60 });
  // The palm lands while the pen draws.
  const palm = finger(controller, 9);
  palm("down", { x: 700, y: 500 });
  palm("move", { x: 760, y: 560 });
  pen("move", { x: -200, y: 0 });
  pen("move", { x: 60, y: 120 });
  assert.ok(store.getOverlay().marquee, "the pen draws the marquee");
  palm("up");
  pen("up");
  assert.ok(store.getSelection().includes("n1"));
  assert.deepEqual(
    store.getCamera(),
    { x: 0, y: 0, k: 1 },
    "the palm panned nothing",
  );
  assert.equal(store.getTool().touch, false, "a palm does not count as touch");

  // A palm that landed first: the pen's arrival undoes what it started.
  controller.penLeave();
  controller.select([]);
  const before = objectBox(store, "n1");
  const early = finger(controller, 11);
  early("down", N1);
  early("move", { x: N1.x + 30, y: N1.y + 30 });
  pen("down", EMPTY);
  pen("up");
  early("up");
  assert.deepEqual(
    objectBox(store, "n1"),
    before,
    "the palm's move was undone",
  );
  assert.equal(changes.length, 0);

  // The pen left: a finger counts again.
  controller.penLeave();
  const tap = finger(controller, 12);
  tap("down", N1);
  tap("up");
  assert.deepEqual(store.getSelection(), ["n1"]);
  assert.equal(store.getTool().touch, true);
});

test("a tap on a locked object flashes its badge and selects nothing; a long-press there opens the menu", () => {
  const { controller, store, menus, elapse } = editor();
  const one = finger(controller, 1);
  one("down", N3);
  one("up");
  assert.deepEqual(store.getSelection(), []);
  assert.deepEqual(
    store.getOverlay().flash.map((f) => f.id),
    ["n3"],
  );
  one("down", N3);
  elapse();
  one("up");
  assert.equal(menus.length, 1);
  const target = controller.menuTargetAt(menus[0].point);
  assert.equal(target.locked, true);
  assert.deepEqual(target.ids, ["n3"]);
});

// ── The DOM: data-touch, the handles' hit area and the tool row's toggle ───────────────────────

test("a touch marks the canvas, handles grow a 44 px hit area, and the tool row shows the area-select toggle", async () => {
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
  const { WhiteboardEditor, AssetBarSlot } = (
    await runnerImport(`${root}src/whiteboard/editor/whiteboard-editor.tsx`, {
      server: { fs: { strict: false } },
    })
  ).module;
  const { createElement: h, act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  let controller = null;
  await act(async () =>
    view.render([
      // The board's bar slot, where the tool row (and its touch toggle) shows.
      h(AssetBarSlot, { key: "views", name: "views" }),
      h(WhiteboardEditor, {
        key: "editor",
        text: START,
        onChange: () => {},
        onReady: (made) => {
          controller = made;
        },
      }),
    ]),
  );
  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  const toggle = () =>
    document.querySelector('[data-slot="whiteboard-touch-marquee"]');
  assert.equal(canvas.dataset.touch, undefined, "a mouse page is not touch");
  assert.equal(toggle(), null, "no toggle without touch");
  assert.match(canvas.getAttribute("class"), /(^| )group\/board( |$)/);
  assert.equal(canvas.style.touchAction, "none", "the browser pans nothing");

  const touch = (type, x, y) => {
    const event = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
    Object.defineProperty(event, "pointerType", { value: "touch" });
    Object.defineProperty(event, "pointerId", { value: 3 });
    return event;
  };
  await act(async () => {
    canvas.dispatchEvent(touch("pointerdown", N1.x, N1.y));
    canvas.dispatchEvent(touch("pointerup", N1.x, N1.y));
  });
  assert.deepEqual(controller.store.getSelection(), ["n1"], "the tap selects");
  assert.equal(canvas.dataset.touch, "true");
  const handles = document.querySelectorAll("[data-handle]");
  assert.equal(handles.length, 8);
  for (const handle of handles) {
    const classes = handle.getAttribute("class");
    // 8 px handle plus 18 px each side: 44 px, shown only on a touch canvas.
    assert.match(classes, /before:-inset-\[18px\]/);
    assert.match(classes, /group-data-\[touch=true\]\/board:before:block/);
  }
  const button = toggle();
  assert.ok(button, "the toggle shows after a touch");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(button.getAttribute("aria-label"), "Drag to select");
  await act(async () => button.click());
  assert.equal(controller.store.getTool().touchMarquee, true);
  assert.equal(toggle().getAttribute("aria-pressed"), "true");
  assert.ok(toggle().matches(".border-primary.bg-accent"), "looks pressed");
  assert.equal(document.activeElement, canvas, "the canvas keeps focus");
  await act(async () => view.unmount());
  host.remove();
});
