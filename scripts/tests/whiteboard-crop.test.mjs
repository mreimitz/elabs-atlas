/**
 * DG-536: cropping an image on the board.
 *
 * - `picture-crop.ts`: where a cropped picture stands, and how its window moves and sizes. The
 *   window never leaves the picture, and what is stored draws where it was shown.
 * - The editor's crop mode at the controller: a drag, a handle, a finger and the keys change the
 *   window; nothing is written before Apply or Enter; that is one step, and undo gives the first
 *   text back byte for byte. Cancel, Escape and another selection write nothing.
 * - It is offered for one unlocked image whose picture is loaded, and for nothing else.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { updateObjects } from "../../src/spec/whiteboard-edit.mjs";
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
const { cropView, movedWindow, sizedWindow, storedCrop } = await load(
  "src/whiteboard/picture-crop.ts",
);
const { EditorController } = await load(
  "src/whiteboard/editor/editor-controller.ts",
);
const { EditorStore } = await load("src/whiteboard/editor/editor-store.ts");

// ── Geometry ───────────────────────────────────────────────────────────────

const WIDE = { width: 800, height: 400 };
const rect = (x, y, w, h) => ({ x, y, w, h });

test("a whole picture stands centred in its box; a window fills the box with its part", () => {
  assert.deepEqual(cropView(rect(0, 0, 400, 400), undefined, WIDE), {
    whole: rect(0, 100, 400, 200),
    window: rect(0, 100, 400, 200),
  });
  // The right half of an 800 by 400 picture is square.
  assert.deepEqual(
    cropView(rect(10, 20, 100, 100), rect(0.5, 0, 0.5, 1), WIDE),
    {
      whole: rect(-90, 20, 200, 100),
      window: rect(10, 20, 100, 100),
    },
  );
  // A picture without a size of its own fills the box with its window.
  assert.deepEqual(
    cropView(rect(0, 0, 100, 50), rect(0, 0, 0.5, 0.5), {
      width: 0,
      height: 0,
    }),
    { whole: rect(0, 0, 200, 100), window: rect(0, 0, 100, 50) },
  );
});

test("the window moves and sizes inside the picture only, and never becomes flat", () => {
  const view = { whole: rect(0, 0, 200, 100), window: rect(50, 20, 100, 50) };
  assert.deepEqual(movedWindow(view, { x: 10, y: -5 }), rect(60, 15, 100, 50));
  assert.deepEqual(
    movedWindow(view, { x: 999, y: -999 }),
    rect(100, 0, 100, 50),
  );
  assert.deepEqual(
    sizedWindow(view, "se", { x: 999, y: 10 }),
    rect(50, 20, 150, 60),
  );
  assert.deepEqual(
    sizedWindow(view, "nw", { x: -999, y: -999 }),
    rect(0, 0, 150, 70),
  );
  assert.deepEqual(
    sizedWindow(view, "e", { x: -10, y: 30 }),
    rect(50, 20, 90, 50),
  );
  for (const handle of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
    const inward = {
      x: handle.includes("w") ? 999 : -999,
      y: handle.includes("n") ? 999 : -999,
    };
    const { w, h } = sizedWindow(view, handle, inward);
    assert.ok(w >= 8 && h >= 8, `${handle}: ${w} by ${h}`);
  }
});

test("what is stored for a window draws where the window was", () => {
  const view = {
    whole: rect(0, 0, 317, 211),
    window: rect(33.3, 17.7, 101.1, 93.9),
  };
  const { box, crop } = storedCrop(view);
  for (const value of [...Object.values(box)])
    assert.equal(value, Math.round(value * 100) / 100);
  const again = cropView(box, crop, { width: 317, height: 211 });
  for (const part of ["whole", "window"])
    for (const key of ["x", "y", "w", "h"])
      assert.ok(
        Math.abs(again[part][key] - view[part][key]) < 0.1,
        `${part}.${key}`,
      );
  assert.equal(storedCrop({ ...view, window: view.whole }).crop, null);
  // A window at the far edge is still one the board takes.
  const far = storedCrop({
    whole: rect(0, 0, 3000, 3000),
    window: rect(2992, 2992, 8, 8),
  });
  assert.ok(far.crop.x + far.crop.w <= 1 && far.crop.w > 0);
});

// ── The mode ───────────────────────────────────────────────────────────────

const MEDIA = "11111111-1111-4111-8111-111111111111";
const BOARD = `# The picture of the week
title: Cropped
whiteboard: 1
objects:
  - id: im1 # ours
    type: image
    media: ${MEDIA}
    box: { x: 0, y: 0, w: 400, h: 200 }
    alt: Two halves
  - id: im2
    type: image
    media: ${MEDIA}
    box: { x: 0, y: 600, w: 400, h: 200 }
    alt: Locked
    locked: true
  - id: n1
    type: sticky
    box: { x: 800, y: 0, w: 160, h: 160 }
    text: Beside it
`;
const PICTURE = { url: "blob:one", ...WIDE };
const KEYS = { shift: false, mod: false, alt: false };

function editor({ picture = PICTURE, text = BOARD } = {}) {
  const changes = [];
  const controller = new EditorController(new EditorStore(), {
    onChange: (next) => changes.push(next),
    later: () => {},
    tiles: { pictureOf: () => picture },
  });
  controller.load(text);
  const at = (x, y, more = {}) => ({
    point: { x, y },
    screen: { x, y },
    button: 0,
    ...KEYS,
    ...more,
  });
  const drag = (from, to, more = {}) => {
    controller.pointerDown(at(...from, more));
    controller.pointerMove(at(...to, { ...more, handle: null }));
    controller.pointerUp(more);
  };
  const key = (name, more = {}) =>
    controller.onKey({ key: name, ...KEYS, ...more });
  const image = () =>
    controller.store.board.objects.find((o) => o.id === "im1");
  return {
    controller,
    store: controller.store,
    changes,
    at,
    drag,
    key,
    image,
    window: () => controller.pending.get()?.view.window,
    start() {
      controller.select(["im1"]);
      assert.equal(
        controller.menuRun("crop", controller.menuTargetAt(null)),
        true,
      );
      assert.equal(controller.pending.get().kind, "crop");
    },
  };
}

test("a handle sizes the window and a drag moves it; Apply writes both as one step, and undo gives the first text back", () => {
  const e = editor();
  e.start();
  assert.equal(e.store.getTransforming?.() ?? true, true);
  e.drag([0, 100], [200, 100], { handle: "w" });
  assert.deepEqual(e.window(), rect(200, 0, 200, 200));
  e.drag([300, 100], [250, 100]);
  assert.deepEqual(e.window(), rect(150, 0, 200, 200));
  assert.deepEqual(e.changes, [], "nothing is written yet");
  assert.equal(e.controller.keepPending(), true);
  assert.deepEqual(e.image().box, rect(150, 0, 200, 200));
  assert.deepEqual(e.image().crop, rect(0.375, 0, 0.5, 1));
  assert.equal(e.changes.length, 1);
  assert.match(e.store.text, /# The picture of the week/);
  assert.match(e.store.text, /id: im1 # ours/);
  assert.deepEqual(e.store.getSelection(), ["im1"]);
  e.controller.undo();
  assert.equal(e.store.text, BOARD);
  e.controller.redo();
  assert.deepEqual(e.image().crop, rect(0.375, 0, 0.5, 1));
});

test("a cropped image opens with its window, and pulling it out to the whole picture removes the crop", () => {
  const cropped = updateObjects(BOARD, [
    { id: "im1", set: { box: rect(0, 0, 200, 200), crop: rect(0, 0, 0.5, 1) } },
  ]);
  assert.ok(cropped.ok);
  const e = editor({ text: cropped.text });
  e.start();
  assert.deepEqual(e.controller.pending.get().view.whole, rect(0, 0, 400, 200));
  e.drag([200, 100], [900, 100], { handle: "e" });
  e.key("Enter");
  assert.equal(e.image().crop, undefined);
  assert.deepEqual(e.image().box, rect(0, 0, 400, 200));
  assert.doesNotMatch(e.store.text, /crop/);
});

test("the arrow keys move the window, with Mod they size it, with Shift finely; Enter keeps", () => {
  const e = editor();
  e.start();
  assert.equal(e.key("ArrowLeft", { mod: true }), true);
  const step = 400 - e.window().w;
  assert.ok(step > 1);
  e.key("ArrowLeft", { mod: true, shift: true });
  assert.ok(400 - e.window().w - step < step, "Shift is the fine step");
  e.key("ArrowRight");
  assert.ok(e.window().x > 0);
  e.key("ArrowDown");
  assert.equal(e.window().y, 0, "there is nowhere to go down");
  assert.equal(e.store.board.objects.find((o) => o.id === "n1").box.x, 800);
  e.key("Enter");
  assert.equal(e.changes.length, 1);
  assert.ok(e.image().crop.w < 1);
});

test("Escape, Mod+Z, another selection and Apply without a change write nothing", () => {
  const ways = {
    Escape: (e) => e.key("Escape"),
    "Mod+Z": (e) => e.controller.undo(),
    "another selection": (e) => e.controller.select(["n1"]),
  };
  for (const [name, leave] of Object.entries(ways)) {
    const e = editor();
    e.start();
    e.drag([0, 100], [200, 100], { handle: "w" });
    leave(e);
    assert.equal(e.controller.pending.get(), null, name);
    assert.equal(e.store.text, BOARD, name);
    assert.deepEqual(e.changes, [], name);
    assert.equal(e.controller.undo(), undefined);
    assert.equal(e.store.text, BOARD, name);
  }
  const e = editor();
  e.start();
  e.key("Enter");
  assert.deepEqual(e.changes, []);
});

test("a finger moves the window after its threshold, a second finger takes that back, and the crop goes on", () => {
  const e = editor();
  e.start();
  e.drag([0, 100], [200, 100], { handle: "w" });
  const before = e.window();
  const one = { pointerType: "touch", pointerId: 1 };
  const two = { pointerType: "touch", pointerId: 2 };
  e.controller.pointerDown(e.at(300, 100, one));
  e.controller.pointerMove(e.at(297, 100, one));
  assert.deepEqual(e.window(), before, "under 8 px nothing moves");
  e.controller.pointerMove(e.at(240, 100, one));
  assert.equal(e.window().x, 140);
  e.controller.pointerDown(e.at(500, 300, two));
  assert.deepEqual(e.window(), before);
  e.controller.pointerUp(two);
  e.controller.pointerUp(one);
  assert.equal(e.controller.pending.get().kind, "crop");
  assert.deepEqual(e.changes, []);
});

test("an image that arrives during a crop leaves it open on its own image; a removed one ends it", () => {
  const e = editor();
  e.start();
  e.drag([0, 100], [200, 100], { handle: "w" });
  const moved = updateObjects(e.store.text, [
    { id: "n1", set: { text: "New" } },
  ]);
  e.controller.run("An upload", moved, ["n1"]);
  assert.deepEqual(e.store.getSelection(), ["im1"]);
  assert.deepEqual(e.window(), rect(200, 0, 200, 200));
  e.controller.load(
    BOARD.replace(/ {2}- id: im1[\s\S]*?(?= {2}- id: im2)/, ""),
  );
  assert.equal(e.controller.pending.get(), null);
});

test("a crop is offered for one unlocked image whose picture is there", () => {
  const offered = (e, ids) => {
    e.controller.select(ids);
    return e.controller.menuApplies("crop", e.controller.menuTargetAt(null));
  };
  const e = editor();
  assert.equal(offered(e, ["im1"]), true);
  assert.equal(offered(e, ["n1"]), false);
  assert.equal(offered(e, ["im1", "n1"]), false);
  assert.equal(offered(e, ["im2"]), false, "locked");
  assert.equal(
    offered(editor({ picture: null }), ["im1"]),
    false,
    "not loaded",
  );
});

test("the stored crop is one the board's own reader takes", () => {
  const e = editor();
  e.start();
  e.drag([0, 0], [133.337, 61.119], { handle: "nw" });
  e.key("Enter");
  assert.deepEqual(loadWhiteboard(e.store.text).diagnostics, []);
});
