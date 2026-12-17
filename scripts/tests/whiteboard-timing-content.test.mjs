// DG-537: `whiteboard-timing.mjs --surface editor` measures boards with real content, or stops.
// Which assets its placements get, how many previews must be drawn, when the run stops and what a
// hover must show, without a browser; the server is a recorder of the calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { whiteboardYaml } from "./fixtures/whiteboard-boards.mjs";
import { fixtureBoard } from "./helpers/whiteboard-hold-previews.mjs";
import {
  addStarterContent,
  expectedPreviews,
  actionsFor,
  gesturesFor,
  hoverMissed,
  hoverPath,
  judgePreviews,
  makeAssets,
  middlePlacement,
  notDrawn,
  picturePng,
  placeAssets,
  planAssets,
  previewStop,
  SCENE,
  storeBoard,
} from "./helpers/whiteboard-timing-content.mjs";

import { SURFACES } from "./helpers/whiteboard-timing-surfaces.mjs";

const placements = (board) =>
  board.objects.filter((o) => o.type === "placement");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const isStored = (id) => id.startsWith("00000000-");

/** A server that keeps every call and answers as the hosted routes do. */
function recorder() {
  const calls = [];
  let made = 0;
  const api = async (method, path, sent = {}) => {
    calls.push({ method, path, ...sent });
    if (path === "/api/v1/personal") return { body: { root: { id: "root" } } };
    if (method === "GET")
      return { body: { headRevisionId: "head" }, etag: '"1"' };
    const id = uuid((made += 1));
    return path.endsWith("/media/items")
      ? { body: { id: `item-${made}`, assetId: id } }
      : { body: { id } };
  };
  return { api, posts: () => calls.filter((c) => c.method === "POST") };
}

test("every asset the representative board names becomes one real asset, all kinds among them", () => {
  const board = fixtureBoard("representative-v2");
  const plan = planAssets(board);
  assert.deepEqual(
    plan.map((asset) => asset.name),
    [...new Set(placements(board).map((p) => p.asset))],
  );
  const count = (kind) => plan.filter((asset) => asset.kind === kind).length;
  assert.deepEqual(
    ["diagram", "chart", "doc", "image", "story"].map(count),
    [6, 2, 6, 4, 2],
  );
  assert.throws(
    () =>
      planAssets({ objects: [{ id: "p", type: "placement", asset: "other" }] }),
    /p: no kind of asset is known for "other"/,
  );
});

test("the placements show the made assets live; objects, boxes and order stay", () => {
  const board = fixtureBoard("representative-v2");
  const assets = planAssets(board).map((a, i) => ({ ...a, id: uuid(i + 1) }));
  const placed = placeAssets(board, assets);
  const shape = (b) => b.objects.map((o) => [o.id, o.type, o.box]);
  assert.deepEqual(shape(placed), shape(board));
  assert.equal(new Set(placements(placed).map((p) => p.asset)).size, 20);
  assert.ok(placements(placed).every((p) => p.resolution === "live"));
  assert.deepEqual(
    placements(placed).flatMap((p) => p.part ?? []),
    [SCENE],
  );
  assert.deepEqual(
    placed.objects.filter((o) => o.type !== "placement"),
    board.objects.filter((o) => o.type !== "placement"),
  );
  assert.deepEqual(loadWhiteboard(whiteboardYaml(placed)).diagnostics, []);
  assert.throws(() => placeAssets(board, assets.slice(1)), /was not made/);
});

test("the assets are made by the app's routes; a saved image from a filed picture", async () => {
  const { api, posts } = recorder();
  const plan = planAssets(fixtureBoard("representative-v2"));
  const made = await makeAssets(api, plan);
  assert.equal(new Set(made.map((asset) => asset.id)).size, 20);
  const to = (end) => posts().filter((c) => c.path.endsWith(end));
  assert.equal(to("/stories").length, 2);
  const kinds = to("/documents").map((c) => c.json.kind);
  assert.equal(kinds.filter((k) => k === "chart").length, 2);
  assert.equal(kinds.filter((k) => k === "diagram").length, 6);
  // Six placed documents and the one that carries the pictures.
  assert.equal(kinds.filter((k) => k === "doc").length, 7);
  const saved = to("/image-assets");
  assert.equal(saved.length, 4);
  // The stored picture's ID, never the Media entry's.
  assert.ok(saved.every((c) => isStored(c.json.assetId)));
});

test("the starter content is added batch by batch until it is complete, or the run ends", async () => {
  const answers = ["absent", "running", 409, "incomplete", "complete"];
  const methods = [];
  const admin = async (method, path) => {
    assert.equal(path, "/api/v1/admin/starter-content");
    methods.push(method);
    const answer = answers.shift();
    if (typeof answer === "number")
      throw Object.assign(new Error(`answered ${answer}`), { status: answer });
    return { body: { state: answer } };
  };
  await addStarterContent(admin, { pause: 1 });
  assert.deepEqual(methods, ["GET", "POST", "POST", "POST", "POST"]);
  answers.push("absent", 403);
  await assert.rejects(addStarterContent(admin, { pause: 1 }), /answered 403/);
  await assert.rejects(
    addStarterContent(async () => ({ body: { state: "incomplete" } }), {
      limit: 20,
      pause: 5,
    }),
    /not complete after 0.02 s \(incomplete\)/,
  );
});

test("a board with pictures is made first, and saved with pictures filed with it", async () => {
  const { api, posts } = recorder();
  const board = fixtureBoard("stress-v2");
  const stored = await storeBoard(api, "stress", board);
  const [create, ...rest] = posts();
  assert.equal(create.path, "/api/v1/documents");
  assert.doesNotMatch(create.json.yaml, /media/);
  assert.deepEqual(loadWhiteboard(create.json.yaml).diagnostics, []);
  const save = rest.pop();
  assert.equal(rest.length, 50);
  assert.ok(
    rest.every((c) => c.path === `/api/v1/documents/${stored.id}/media/items`),
  );
  assert.equal(new Set(rest.map((c) => c.file.toString("base64"))).size, 50);
  assert.equal(save.path, `/api/v1/documents/${stored.id}/revisions`);
  assert.equal(save.headers["If-Match"], '"1"');
  const images = loadWhiteboard(save.json.yaml).board.objects.filter(
    (o) => o.type === "image",
  );
  assert.equal(images.length, 50);
  assert.ok(images.every((o) => isStored(o.media)));
  assert.equal(stored.board.objects.length, board.objects.length);
});

test("a board without pictures is stored in one call", async () => {
  const { api, posts } = recorder();
  const board = fixtureBoard("representative-v2");
  assert.ok((await storeBoard(api, "plain", board)).board === board);
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].json.yaml, whiteboardYaml(board));
});

test("the board with layouts has four, filled, with the middle of the first one free", () => {
  const board = fixtureBoard("representative-layouts");
  const { diagnostics } = loadWhiteboard(whiteboardYaml(board));
  assert.deepEqual(diagnostics, []);
  const layouts = board.objects.filter((o) => o.type === "layout");
  assert.deepEqual(
    layouts.map((o) => [
      o.layout,
      o.cells.filter((c) => c.members.length).length,
    ]),
    [
      ["grid", 4],
      ["bento", 5],
      ["card-grid", 3],
      ["card", 1],
    ],
  );
  assert.equal(layouts[0].cells.length, 6);
  assert.equal(board.objects.length, 124);
  const inView = board.objects.map((o) => o.id);
  assert.equal(SURFACES.editor.subject(inView, board), layouts[0].id);
  const plain = fixtureBoard("representative-v2");
  assert.match(SURFACES.editor.subject(inView, plain), /^st/);
});

test("the pictures are PNGs, each number another", () => {
  assert.equal(picturePng(1).subarray(1, 4).toString(), "PNG");
  assert.ok(!picturePng(1).equals(picturePng(2)));
});

const at = (id, x, y, w = 300, type = "placement") => ({
  id,
  type,
  box: { x, y, w, h: 200 },
});
const view = { camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 600 };

test("expected are the placements and pictures within one screen, wide enough to have a preview", () => {
  const board = {
    objects: [
      at("shown", 10, 10),
      at("picture", 10, 10, 200, "image"),
      at("sticky", 10, 10, 200, "sticky"),
      at("right", 2000, 0),
      at("too-far-right", 2001, 0),
      at("left", -1300, 0),
      at("too-far-left", -1301, 0),
      at("below", 0, 1200),
      at("too-far-below", 0, 1201),
      at("above", 0, -800),
      at("too-far-above", 0, -801),
      at("narrow", 0, 0, 119),
      at("wide-enough", 0, 0, 120),
      { id: "line", type: "connector" },
    ],
  };
  assert.deepEqual(expectedPreviews(board, view), [
    "shown",
    "picture",
    "right",
    "left",
    "below",
    "above",
    "wide-enough",
  ]);
  // The camera counts: zoomed out, all of them are small.
  const camera = { x: 0, y: 0, k: 0.25 };
  assert.deepEqual(expectedPreviews(board, { ...view, camera }), []);
});

const drawn = (id, kind, more) => ({
  id,
  kind,
  state: "ready",
  small: false,
  picture: true,
  text: 0,
  instead: null,
  ...more,
});

test("only a ready tile that really has its preview counts as drawn", () => {
  assert.equal(notDrawn(drawn("a", "diagram"), "diagram"), null);
  assert.equal(notDrawn(drawn("a", null), undefined), null);
  const words = { picture: false, text: 40 };
  assert.equal(notDrawn(drawn("a", "doc", words), "doc"), null);
  assert.equal(notDrawn(drawn("a", "story", words), "story"), null);
  // Words are no diagram, and `ready` alone is nothing.
  assert.match(notDrawn(drawn("a", "diagram", words), "diagram"), /nothing/);
  const nothing = { picture: false };
  for (const kind of ["diagram", "chart", "doc", "image", "story"])
    assert.match(notDrawn(drawn("a", kind, nothing), kind), /nothing/);
  for (const state of ["restricted", "missing", "error", "loading", "partial"])
    assert.equal(notDrawn(drawn("a", "doc", { state }), "doc"), state);
  assert.equal(
    notDrawn(drawn("a", "image", { small: true }), "image"),
    "small",
  );
  assert.match(
    notDrawn(drawn("a", "chart", { instead: "its card" }), "chart"),
    /its card/,
  );
  assert.match(notDrawn(drawn("a", "doc"), "chart"), /a doc tile/);
  assert.equal(notDrawn(undefined, "doc"), "not on the page");
});

test("the run stops, naming both counts, when fewer previews are drawn than expected", () => {
  const kinds = new Map([
    ["a", "diagram"],
    ["b", "doc"],
    ["c", "chart"],
  ]);
  const tiles = [
    drawn("a", "diagram"),
    drawn("b", null, { state: "restricted", picture: false }),
    drawn("far", "diagram"),
  ];
  const found = judgePreviews(["a", "b", "c"], tiles, kinds);
  assert.equal(found.expected, 3);
  assert.equal(found.drawn, 1);
  assert.equal(
    previewStop(found, 20, "before gestures"),
    "before gestures: 3 previews expected, 1 drawn. Not drawn: b (doc: restricted), c (chart: not on the page)",
  );
  assert.equal(previewStop(judgePreviews(["a"], tiles, kinds), 20, ""), null);
});

test("content that is nowhere near the screen stops the run; a board without any does not", () => {
  const none = judgePreviews([], [], new Map());
  assert.match(previewStop(none, 20, "x"), /none of the board's 20/);
  assert.equal(previewStop(none, 0, "x"), null);
});

test("the editor has hover and ink by default; the study keeps its five gestures", () => {
  const five = ["pan", "zoom", "drag", "marquee", "resize"];
  assert.deepEqual(gesturesFor("study"), five);
  assert.deepEqual(gesturesFor("editor"), [...five, "hover", "ink"]);
  assert.deepEqual(gesturesFor("editor", "hover,pan"), ["hover", "pan"]);
  assert.throws(() => gesturesFor("study", "hover"), /--gestures hover/);
  assert.throws(() => gesturesFor("study", "ink"), /--gestures ink/);
  assert.equal(actionsFor("study").includes("ink"), false);
  assert.equal(actionsFor("editor").includes("ink"), true);
  assert.deepEqual(actionsFor("editor", "ink"), ["ink"]);
  assert.throws(() => actionsFor("study", "ink"), /--actions ink/);
  assert.throws(() => gesturesFor("editor", "hoover"), /--gestures hoover/);
});

test("a hover goes over each tile and empty space between them, at a steady speed", () => {
  const stops = [
    { x: 0, y: 0 },
    { x: 600, y: 0 },
  ];
  const path = hoverPath(stops, { x: 300, y: 400 });
  // Four legs of 500 px at 1200 px a second.
  const leg = (500 / 1200) * 1000;
  const near = (ms, x, y) => {
    const p = path(ms);
    assert.ok(Math.hypot(p.x - x, p.y - y) < 0.01, `${ms}: ${p.x},${p.y}`);
  };
  near(0, 0, 0);
  near(leg / 2, 150, 200);
  near(leg, 300, 400);
  near(2 * leg, 600, 0);
  near(3 * leg, 300, 400);
  near(4.5 * leg, 150, 200);
  assert.deepEqual(hoverPath([{ x: 5, y: 6 }], null)(900), { x: 5, y: 6 });
});

test("a hover that showed nothing is no run", () => {
  const wants = { placements: true, empty: true };
  assert.equal(hoverMissed({ open: 1, outline: 9, clear: 3 }, wants), null);
  assert.match(
    hoverMissed({ open: 0, outline: 9, clear: 3 }, wants),
    /"Open asset" never appeared/,
  );
  assert.match(
    hoverMissed({ open: 9, outline: 9, clear: 0 }, wants),
    /never left/,
  );
  const plain = { placements: false, empty: false };
  assert.equal(hoverMissed({ open: 0, outline: 1, clear: 0 }, plain), null);
  assert.match(
    hoverMissed({ open: 0, outline: 0, clear: 9 }, plain),
    /no object was outlined/,
  );
});

test("the planted lost asset is the one placed nearest the middle", () => {
  const board = fixtureBoard("representative-v2");
  assert.equal(middlePlacement(board).id, "pl11");
  assert.throws(
    () => middlePlacement(fixtureBoard("stress-v2")),
    /no placement to lose/,
  );
});
