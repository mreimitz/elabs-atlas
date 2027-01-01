/**
 * DG-537, putting Atlas assets on a board: the default size of every kind, the one insert path
 * (`EditorController.placeAssets`), the drop target and its Atlas payload
 * (`src/whiteboard/editor/board-drop.ts`, `atlas-drop.ts`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { insertObjects } from "../../src/spec/whiteboard-edit.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph: the drag a test starts is the one the payload reads.
const { module: ui } = await runnerImport(
  `${root}scripts/tests/fixtures/whiteboard-placement-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const EMPTY = "title: Empty\nwhiteboard: 1\nobjects: []\n";
const SELF = uuid(900);
const A = uuid(901);
const B = uuid(902);
const C = uuid(903);

function knownAssets(over = {}) {
  return {
    selfId: SELF,
    aspectOf: () => null,
    prepareAspect: () => {},
    ...over,
  };
}

function editor(text = small, assets = knownAssets(), viewport) {
  const changes = [];
  const controller = new ui.EditorController(new ui.EditorStore(), {
    onChange: (next) => changes.push(next),
    assets,
    ...(viewport ? { viewport: () => viewport } : {}),
  });
  controller.load(text);
  return { controller, store: controller.store, changes };
}
const object = (store, id) => store.board.objects.find((o) => o.id === id);
const centre = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

test("every document kind has its default size, and an unknown kind gets a card", () => {
  const sizes = Object.fromEntries(
    ui.DOCUMENT_KINDS.map((kind) => {
      const { w, h } = ui.tileSize(kind);
      return [kind, `${w}x${h}`];
    }),
  );
  assert.deepEqual(sizes, {
    diagram: "480x320",
    component: "280x96",
    "catalog-entry": "280x96",
    doc: "360x240",
    image: "480x360",
    story: "320x200",
    "story-template": "280x96",
    project: "280x96",
    product: "280x96",
    theme: "280x96",
    "document-design": "280x96",
    "design-package": "280x96",
    whiteboard: "280x96",
    chart: "720x480",
    // DG-584: a table placed on a board starts as a card.
    table: "280x96",
    // DG-587: so does a workbook.
    workbook: "280x96",
    form: "280x96",
  });
  assert.deepEqual(ui.tileSize(null), { w: 280, h: 96 });
});

test("an image fits 480 by 360 at its own aspect once that is known", () => {
  assert.deepEqual(ui.tileSize("image", 2), { w: 480, h: 240 });
  assert.deepEqual(ui.tileSize("image", 0.5), { w: 180, h: 360 });
  assert.deepEqual(ui.tileSize("image", 4 / 3), { w: 480, h: 360 });
  for (const bad of [null, 0, -1, NaN, Infinity])
    assert.deepEqual(ui.tileSize("image", bad), { w: 480, h: 360 });
  // Nothing else takes an aspect.
  assert.deepEqual(ui.tileSize("diagram", 2), { w: 480, h: 320 });
});

test("placeAsset writes one live placement centred on the point, as one undo step", () => {
  const { controller, store, changes } = editor();
  controller.setTool("hand");
  const at = { x: 3000.5, y: -410.25 };
  const id = controller.placeAsset({ assetId: A, kind: "diagram", at });
  assert.deepEqual(object(store, id), {
    id,
    type: "placement",
    asset: A,
    part: null,
    resolution: "live",
    locked: object(store, id).locked,
    box: { x: 2760.5, y: -570.25, w: 480, h: 320 },
  });
  assert.deepEqual(centre(object(store, id).box), at);
  assert.deepEqual(store.getSelection(), [id]);
  assert.equal(controller.tool, "select");
  assert.equal(changes.length, 1);
  controller.undo();
  assert.equal(store.text, small, "one undo returns the start text");
  assert.equal(controller.history.canUndo, false);
});

test("a scene is its story with a part, in the scene's size", () => {
  const { controller, store } = editor(EMPTY);
  const at = { x: 0, y: 0 };
  const id = controller.placeAsset({
    assetId: A,
    kind: "story",
    part: "opening",
    at,
  });
  const { asset, part, box } = object(store, id);
  assert.deepEqual(
    { asset, part, box },
    { asset: A, part: "opening", box: { x: -160, y: -100, w: 320, h: 200 } },
  );
});

test("without a point the tile goes to the view's centre and steps past one already there", () => {
  const { controller, store } = editor(EMPTY, knownAssets(), {
    width: 1000,
    height: 600,
  });
  store.setCamera({ x: 100, y: 50, k: 0.5 });
  const place = () =>
    object(store, controller.placeAsset({ assetId: A, kind: "doc", at: null }))
      .box;
  const first = place();
  assert.deepEqual(centre(first), { x: 800, y: 500 });
  assert.deepEqual(place(), { ...first, x: first.x + 16, y: first.y + 16 });
});

test("a tile dropped whole inside an unlocked frame joins it; a locked frame takes nothing", () => {
  const board = (lock) =>
    `title: F\nwhiteboard: 1\nobjects:\n  - { id: f1, type: frame, box: { x: 0, y: 0, w: 1000, h: 800 }, title: Area, members: []${lock} }\n`;
  const place = (text, at) => {
    const { controller, store } = editor(text);
    const id = controller.placeAsset({ assetId: A, kind: "diagram", at });
    return [id, object(store, "f1").members];
  };
  const [inside, members] = place(board(""), { x: 500, y: 400 });
  assert.deepEqual(members, [inside]);
  assert.deepEqual(place(board(""), { x: 990, y: 400 })[1], []);
  assert.deepEqual(place(board(", locked: true"), { x: 500, y: 400 })[1], []);
});

test("several assets go in a row with 16 units between them, centred on the point, in one step", () => {
  const { controller, store, changes } = editor(EMPTY);
  const ids = controller.placeAssets(
    [
      { assetId: A, kind: "diagram" },
      { assetId: B, kind: "doc" },
      { assetId: C, kind: "product" },
    ],
    { x: 0, y: 0 },
  );
  const boxes = ids.map((id) => object(store, id).box);
  assert.deepEqual(
    boxes.slice(1).map((b, i) => b.x - (boxes[i].x + boxes[i].w)),
    [16, 16],
  );
  assert.equal(boxes[0].x, -(boxes[2].x + boxes[2].w), "centred across");
  for (const box of boxes) assert.equal(centre(box).y, 0);
  assert.deepEqual(store.getSelection(), ids);
  assert.equal(changes.length, 1);
  controller.undo();
  assert.equal(store.text, EMPTY);
});

test("the 200th placement fits; past the limit nothing is placed and the status says why", () => {
  const filled = insertObjects(
    EMPTY,
    Array.from({ length: 199 }, (_, i) => ({
      type: "placement",
      asset: A,
      resolution: "live",
      box: { x: i * 10, y: 0, w: 100, h: 100 },
    })),
  );
  assert.ok(filled.ok);
  const { controller, store, changes } = editor(filled.text);
  const at = { x: 0, y: 900 };
  const two = [A, B].map((assetId) => ({ assetId, kind: "doc" }));
  assert.deepEqual(controller.placeAssets(two, at), []);
  assert.equal(
    store.getStatus(),
    "A whiteboard holds at most 200 Atlas assets and this one has 199. Nothing was added.",
  );
  assert.equal(changes.length, 0);
  assert.ok(controller.placeAsset({ assetId: B, kind: "doc", at }));
  assert.equal(controller.placeAsset({ assetId: C, kind: "doc", at }), null);
  assert.equal(changes.length, 1);
});

test("the board itself is refused", () => {
  const { controller, store, changes } = editor();
  assert.equal(
    controller.placeAsset({ assetId: SELF, kind: "whiteboard", at: null }),
    null,
  );
  assert.equal(store.getStatus(), "A whiteboard cannot be placed on itself.");
  assert.equal(changes.length, 0);
});

// ── The drop target ──────────────────────────────────────────────────────────

const row = (id, documentKind, kind = "document") => ({
  kind,
  id,
  name: `Row ${documentKind ?? kind}`,
  currentFolderId: null,
  ...(documentKind ? { documentKind } : {}),
});

/** A drag event as the browser gives it: data is readable on the drop only. */
function dragEvent(type, data, x = 0, y = 0) {
  const event = {
    clientX: x,
    clientY: y,
    prevented: false,
    stopped: false,
    preventDefault: () => (event.prevented = true),
    stopPropagation: () => (event.stopped = true),
    dataTransfer: {
      types: Object.keys(data),
      dropEffect: "none",
      getData: (t) => (type === "drop" ? (data[t] ?? "") : ""),
    },
  };
  return event;
}

function target(assets = knownAssets()) {
  const { controller, store } = editor(EMPTY, assets);
  let focused = 0;
  const drop = ui.createBoardDrop({
    payloads: [
      ui.atlasPayload({
        assets: () => controller.assets,
        place: (items, at) => controller.placeAssets(items, at),
      }),
    ],
    toBoard: (x, y) => ({ x: x * 2, y: y * 2 }),
    show: (preview) => store.setDrop(preview),
    dropped: () => (focused += 1),
  });
  const drag = (item, group = null) => {
    ui.setDragging(item, group);
    return { [ui.MANAGED_DRAG_TYPE]: ui.encodeDrag(item) };
  };
  return { drop, store, drag, controller, focused: () => focused };
}

test("a dragged document shows its outline at the pointer and lands exactly there", () => {
  const t = target();
  const data = t.drag(row(A, "diagram"));
  const over = dragEvent("dragover", data, 300, 200);
  t.drop.over(over);
  assert.deepEqual(t.store.getDrop(), {
    kind: "tiles",
    tiles: [{ box: { x: 360, y: 240, w: 480, h: 320 }, name: "Row diagram" }],
  });
  assert.ok(over.prevented && over.stopped);
  assert.equal(over.dataTransfer.dropEffect, "copy");
  assert.equal(t.controller.history.canUndo, false, "nothing is written yet");
  t.drop.drop(dragEvent("drop", data, 300, 200));
  ui.setDragging(null);
  assert.equal(t.store.getDrop(), null);
  const [placed] = t.store.board.objects;
  assert.equal(placed.asset, A);
  assert.deepEqual(placed.box, { x: 360, y: 240, w: 480, h: 320 });
  assert.equal(t.focused(), 1);
});

test("the outline leaves with the drag, and stays while it crosses the canvas's own elements", () => {
  const t = target();
  const data = t.drag(row(A, "doc"));
  const over = () => t.drop.over(dragEvent("dragover", data));
  over();
  t.drop.leave(true);
  assert.ok(t.store.getDrop());
  t.drop.leave(false);
  assert.equal(t.store.getDrop(), null);
  over();
  t.drop.end();
  assert.equal(t.store.getDrop(), null);
  ui.setDragging(null);
  assert.equal(t.store.board.objects.length, 0);
});

test("a folder, the board itself, a foreign drag and other data are not allowed", () => {
  const t = target();
  const refused = (data, why) => {
    const over = dragEvent("dragover", data);
    t.drop.over(over);
    assert.equal(over.prevented, false, `${why}: the browser says no`);
    assert.equal(t.store.getDrop(), null, why);
    t.drop.drop(dragEvent("drop", data));
    assert.equal(t.store.board.objects.length, 0, why);
  };
  refused(t.drag(row(A, undefined, "folder")), "a folder");
  refused(t.drag(row(SELF, "whiteboard")), "the board itself");
  const other = t.drag(row(A, "doc"));
  ui.setDragging(null);
  refused(other, "a drag of another window");
  refused({ "text/plain": "hello" }, "text");
});

test("a drop whose data does not name the dragged row places nothing", () => {
  const t = target();
  t.drag(row(A, "doc"));
  for (const raw of [ui.encodeDrag(row(B, "doc")), "{", "", "null"])
    t.drop.drop(dragEvent("drop", { [ui.MANAGED_DRAG_TYPE]: raw }));
  ui.setDragging(null);
  assert.equal(t.store.board.objects.length, 0);
});

test("a dragged selection places its documents in a row and leaves out folders and the board", () => {
  const t = target();
  const rows = [
    row(A, "diagram"),
    row(uuid(904), undefined, "folder"),
    row(SELF, "whiteboard"),
    row(B, "doc"),
  ];
  const data = t.drag(rows[0], rows);
  t.drop.over(dragEvent("dragover", data));
  const outline = t.store.getDrop().tiles.map((tile) => tile.box);
  assert.equal(outline.length, 2);
  t.drop.drop(dragEvent("drop", data));
  ui.setDragging(null);
  assert.deepEqual(
    t.store.board.objects.map((o) => [o.asset, o.box]),
    [
      [A, outline[0]],
      [B, outline[1]],
    ],
  );
  assert.equal(outline[1].x - (outline[0].x + outline[0].w), 16);
});

test("an image's aspect is asked for while it is dragged and used once it is known", () => {
  let aspect = null;
  const asked = [];
  const t = target(
    knownAssets({
      aspectOf: () => aspect,
      prepareAspect: (id) => asked.push(id),
    }),
  );
  const data = t.drag(row(A, "image"));
  const size = () => {
    t.drop.over(dragEvent("dragover", data));
    const { w, h } = t.store.getDrop().tiles[0].box;
    return [w, h];
  };
  assert.deepEqual(size(), [480, 360]);
  assert.deepEqual(asked, [A]);
  aspect = 3;
  assert.deepEqual(size(), [480, 160]);
  t.drop.drop(dragEvent("drop", data));
  ui.setDragging(null);
  const { box } = t.store.board.objects[0];
  assert.deepEqual([box.w, box.h], [480, 160]);
});

test("a second payload joins the list without a change to the target", () => {
  const { store } = editor(EMPTY);
  const taken = [];
  const drop = ui.createBoardDrop({
    payloads: [
      ui.atlasPayload({ assets: () => undefined, place: () => {} }),
      {
        id: "files",
        effect: "copy",
        matches: (types) => types.includes("Files"),
        preview: () => ({ kind: "pane", hint: "Drop here" }),
        drop: (transfer, point) => taken.push(point),
      },
    ],
    toBoard: (x, y) => ({ x, y }),
    show: (preview) => store.setDrop(preview),
  });
  const over = dragEvent("dragover", { Files: "" }, 5, 6);
  drop.over(over);
  assert.deepEqual(store.getDrop(), { kind: "pane", hint: "Drop here" });
  assert.equal(over.dataTransfer.dropEffect, "copy");
  drop.drop(dragEvent("drop", { Files: "" }, 5, 6));
  assert.deepEqual(taken, [{ x: 5, y: 6 }]);
});

test("loadWhiteboard accepts every placement this path writes", () => {
  const { controller, store } = editor(EMPTY);
  for (const kind of ui.DOCUMENT_KINDS)
    assert.ok(controller.placeAsset({ assetId: A, kind, at: null }), kind);
  assert.deepEqual(loadWhiteboard(store.text).diagnostics, []);
});

// ── A placed asset as a board object ───────────────────────────────────────

const KEYS = { shift: false, mod: false, alt: false };
const key = (controller, k, extra = {}) =>
  controller.onKey({ key: k, ...KEYS, ...extra });
const ratio = ({ w, h }) => Math.round((w / h) * 100) / 100;

/** An editor with one placement of `kind` at the board's origin, selected. */
function withTile(kind, over = {}, part, readable = true) {
  const opened = [];
  const asked = [];
  const assets = knownAssets({
    Picker: () => null,
    ...over,
  });
  const changes = [];
  const controller = new ui.EditorController(new ui.EditorStore(), {
    onChange: (next) => changes.push(next),
    openPicker: (request) => asked.push(request),
    assets,
    tiles: {
      canOpen: () => readable,
      kindOf: () => (readable ? kind : null),
      openAsset: ({ asset }) => readable && opened.push(asset) > 0,
    },
  });
  controller.load(EMPTY);
  const id = controller.placeAsset({
    assetId: A,
    kind,
    ...(part ? { part } : {}),
    at: { x: 0, y: 0 },
  });
  changes.length = 0;
  const { store } = controller;
  return { controller, store, id, opened, asked, changes };
}

test("choosing a scene changes the part of the same placement in one undo step", () => {
  const { controller, store, id, changes } = withTile("story");
  const whole = store.text;
  const before = object(store, id);
  assert.equal(controller.setScene(id, "s2"), true);
  assert.deepEqual(object(store, id), { ...before, part: "s2" });
  assert.equal(store.board.objects.length, 1, "the same placement");
  assert.deepEqual(store.getSelection(), [id]);
  assert.equal(changes.length, 1);
  controller.undo();
  assert.equal(store.text, whole, "one undo brings the whole story back");
  controller.redo();
  assert.equal(object(store, id).part, "s2");

  assert.equal(controller.setScene(id, null), true);
  assert.equal(store.text, whole, "the whole story has no part in the file");

  const count = changes.length;
  assert.equal(controller.setScene(id, null), false);
  assert.equal(changes.length, count, "the same choice writes nothing");
  assert.equal(controller.setScene("no-such-object", "s2"), false);
});

test("a picture keeps its shape in a resize; a document and a typed card are free", () => {
  const shapes = Object.fromEntries(
    [...ui.DOCUMENT_KINDS, null].map((kind) => [kind, ui.keepsAspect(kind)]),
  );
  assert.deepEqual(shapes, {
    diagram: true,
    component: false,
    "catalog-entry": false,
    doc: false,
    image: true,
    story: true,
    "story-template": false,
    project: false,
    product: false,
    theme: false,
    "document-design": false,
    "design-package": false,
    whiteboard: false,
    chart: true,
    // DG-584: a table card resizes freely.
    table: false,
    workbook: false,
    form: false,
    null: true,
  });
  const dragged = (kind, shift) => {
    const { controller, store, id } = withTile(kind);
    const { x, y, w, h } = object(store, id).box;
    const at = (dx, extra) => ({
      point: { x: x + w + dx, y: y + h },
      screen: { x: x + w + dx, y: y + h },
      button: 0,
      ...KEYS,
      shift,
      ...extra,
    });
    controller.pointerDown(at(0, { handle: "se" }));
    controller.pointerMove(at(80));
    controller.pointerUp();
    const { box } = object(store, id);
    assert.equal(box.w, w + 80);
    return ratio(box) === ratio({ w, h });
  };
  assert.equal(dragged("diagram", false), true);
  assert.equal(dragged("diagram", true), false, "Shift turns it round");
  assert.equal(dragged("doc", false), false);
  assert.equal(dragged("doc", true), true);
});

test("Mod and an arrow keep a picture's shape along both axes and leave a document free", () => {
  for (const arrow of ["ArrowRight", "ArrowDown"]) {
    for (const [kind, kept] of [
      ["diagram", true],
      ["doc", false],
    ]) {
      const { controller, store, id } = withTile(kind);
      const before = object(store, id).box;
      assert.equal(key(controller, arrow, { mod: true }), true);
      const { box } = object(store, id);
      assert.ok(box.w > before.w || box.h > before.h, `${kind} ${arrow} grows`);
      assert.equal(
        box.w > before.w && box.h > before.h,
        kept,
        `${kind} ${arrow}`,
      );
      if (kept) assert.equal(ratio(box), ratio(before));
    }
  }
});

test("Enter, a double-click and the menu open the asset and write nothing; F2 does not", () => {
  const { controller, id, opened, changes } = withTile("diagram");
  assert.equal(key(controller, "F2"), false);
  assert.deepEqual(opened, []);
  assert.equal(key(controller, "Enter"), true);
  controller.doubleClick({ x: 10, y: 10 });
  const target = { kind: "board-object", ids: [id] };
  assert.equal(controller.menuApplies("open-asset", target), true);
  controller.menuRun("open-asset", target);
  assert.deepEqual(opened, [A, A, A]);
  assert.equal(changes.length, 0);
  controller.doubleClick({ x: 4000, y: 4000 });
  assert.equal(opened.length, 3, "the empty canvas opens nothing");
});

test("an asset that cannot be opened is offered nowhere", () => {
  const { controller, id, opened } = withTile("diagram", {}, undefined, false);
  assert.equal(key(controller, "Enter"), false);
  controller.doubleClick({ x: 10, y: 10 });
  assert.equal(
    controller.menuApplies("open-asset", { kind: "board-object", ids: [id] }),
    false,
  );
  assert.deepEqual(opened, []);
});

test("Choose scene… is for one unlocked story, whole or with a scene, where there is a picker", () => {
  const target = (id) => ({ kind: "board-object", ids: [id] });
  const offered = ({ controller, id }) =>
    controller.menuApplies("choose-scene", target(id));
  const whole = withTile("story");
  assert.equal(offered(whole), true);
  whole.controller.menuRun("choose-scene", target(whole.id));
  assert.deepEqual(whole.asked, [{ kind: "scene", id: whole.id }]);
  assert.equal(offered(withTile("story", {}, "s1")), true);
  assert.equal(offered(withTile("diagram")), false);
  assert.equal(offered(withTile("story", {}, undefined, false)), false);
  assert.equal(offered(withTile("story", { Picker: undefined })), false);
  whole.controller.menuRun("lock", target(whole.id));
  assert.equal(object(whole.store, whole.id).locked, true);
  assert.equal(whole.controller.canChooseScene(whole.id), false);
});

test("Use approved version and Use latest version change every selected placement as one step", () => {
  const approved = new Set([A]);
  const { controller, store, id, changes } = withTile("diagram");
  controller.host.tiles.hasApproved = ({ asset }) => approved.has(asset);
  const second = controller.placeAsset({
    assetId: A,
    kind: "doc",
    at: { x: 900, y: 0 },
  });
  const other = controller.placeAsset({
    assetId: B,
    kind: "doc",
    at: { x: 1800, y: 0 },
  });
  const target = (...ids) => ({ kind: "board-object", ids });
  const offered = (...ids) =>
    ["use-approved", "use-latest"].filter((command) =>
      controller.menuApplies(command, target(...ids)),
    );
  const versions = () =>
    [id, second, other].map((one) => object(store, one).resolution);
  assert.deepEqual(offered(id), ["use-approved"]);
  assert.deepEqual(offered(id, second), ["use-approved"]);
  assert.deepEqual(offered(other), [], "no approved version is known");
  assert.deepEqual(offered(id, other), [], "nor for every one selected");

  const before = store.text;
  changes.length = 0;
  controller.menuRun("use-approved", target(id, second));
  assert.deepEqual(versions(), ["approved", "approved", "live"]);
  assert.equal(changes.length, 1);
  assert.deepEqual(store.getSelection(), [id, second]);
  assert.deepEqual(offered(id, second), ["use-latest"]);
  assert.deepEqual(loadWhiteboard(store.text).diagnostics, []);
  controller.undo();
  assert.equal(store.text, before, "one undo takes both back");
  controller.redo();

  // Back to latest needs no approved version, as after one was withdrawn.
  approved.clear();
  assert.deepEqual(offered(id, other), ["use-latest"]);
  controller.menuRun("use-latest", target(id, second));
  assert.deepEqual(versions(), ["live", "live", "live"]);
  assert.equal(store.text, before, "the text is the one before the choice");
  assert.deepEqual(offered(id), []);
});

test("the version is offered for placements only, and not for a locked one or an empty canvas", () => {
  const { controller, id } = withTile("diagram");
  controller.host.tiles.hasApproved = () => true;
  const offers = (kind, ids) =>
    controller.menuApplies("use-approved", {
      kind,
      ids,
      point: { x: 0, y: 0 },
    });
  assert.equal(offers("board-object", [id]), true);
  assert.equal(offers("board-canvas", []), false);
  controller.placeText("Words", { x: 2000, y: 0 });
  const [words] = controller.store.getSelection();
  assert.equal(offers("board-object", [id, words]), false);
  controller.menuRun("lock", { kind: "board-object", ids: [id] });
  assert.equal(offers("board-object", [id]), false);
});

test("Add Atlas asset is an entry of the empty canvas and asks for the menu's own point", () => {
  const { controller, id, asked } = withTile("doc");
  const point = { x: 700, y: 300 };
  const canvas = { kind: "board-canvas", ids: [], point };
  assert.equal(controller.menuApplies("add-asset", canvas), true);
  assert.equal(
    controller.menuApplies("add-asset", { kind: "board-object", ids: [id] }),
    false,
  );
  controller.menuRun("add-asset", canvas);
  assert.deepEqual(asked, [{ kind: "add", at: point }]);
  const none = withTile("doc", { Picker: undefined });
  assert.equal(none.controller.menuApplies("add-asset", canvas), false);
  assert.equal(none.controller.addAsset(null), false);
});

test("the scene button stands under the tile, inside it where the canvas ends, and never outside", () => {
  const view = { width: 1000, height: 600 };
  const tile = (over) => ({ x: 300, y: 100, w: 320, h: 200, ...over });
  assert.deepEqual(ui.sceneButtonAt(tile(), view, 12), {
    x: 460,
    y: 312,
    above: false,
  });
  const low = ui.sceneButtonAt(tile({ y: 390 }), view, 12);
  assert.ok(low.above && low.y <= 578, "above the bottom edge and its handle");
  const tall = ui.sceneButtonAt(tile({ y: -100, h: 2000 }), view, 12);
  assert.ok(tall.above && tall.y < 600, "a tile past the canvas's end");
  assert.equal(ui.sceneButtonAt(tile({ x: -300 }), view, 12).x, 84);
  assert.equal(ui.sceneButtonAt(tile({ x: 950 }), view, 12).x, 916);
  for (const away of [{ x: -400 }, { x: 1001 }, { y: -300 }, { y: 601 }])
    assert.equal(ui.sceneButtonAt(tile(away), view, 12), null);
});
