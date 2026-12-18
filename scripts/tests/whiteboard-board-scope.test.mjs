/**
 * DG-541: the spots of a board as links and comments name them (`src/whiteboard/board-scope.ts`),
 * the words for what a person pointed at, and the threads a board draws. The canvas itself is
 * proved in the browser by `whiteboardReviewWalk`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { resolveWhiteboardScope } from "../../server/managed/whiteboard-scope.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const scopes = await load("src/whiteboard/board-scope.ts");
const { pickLabel } = await load("src/whiteboard/pick-label.ts");
const model = await load("src/comments/model.ts");
const { boardThreads } = await load("src/comments/store.ts");

const { board } = loadWhiteboard(`whiteboard: 1
title: Work
objects:
  - { id: n1, type: sticky, text: "Cache first\\nthen ship", box: { x: 0, y: 0, w: 100, h: 60 } }
  - { id: n2, type: sticky, box: { x: 200.12, y: 100, w: 100, h: 60 } }
  - { id: f1, type: frame, title: Ingest, box: { x: 500, y: 0, w: 400, h: 300 }, members: [] }
  - { id: c1, type: connector, from: { object: n1, anchor: right }, to: { object: n2, anchor: left } }
areas:
  - { id: a1, name: Wide, rect: { x: -500, y: -500, w: 900, h: 900 } }
  - { id: a2, name: Hot path, rect: { x: -100, y: -100, w: 90, h: 90 } }
steps:
  - { id: s1, view: { frame: f1 } }
  - { id: s2, view: { objects: [n1, n2] } }
  - { id: s3, view: { area: a2 } }
`);

const SCREEN = { x: 10.456, y: 20, w: 800, h: 600 };
const at = (x, y) => ({ x, y });

test("each scope has its place on the board, and one that is gone has none", () => {
  const box = (scope) => scopes.scopeBox(board, scope);
  assert.deepEqual(box({ type: "object", id: "n1" }), {
    x: 0,
    y: 0,
    w: 100,
    h: 60,
  });
  const frame = { x: 500, y: 0, w: 400, h: 300 };
  assert.deepEqual(box({ type: "frame", id: "f1" }), frame);
  assert.deepEqual(box({ type: "step", id: "s1" }), frame);
  assert.deepEqual(box({ type: "step", id: "s3" }), board.areas[1].rect);
  assert.deepEqual(box({ type: "area", name: "Hot path" }), {
    x: -100,
    y: -100,
    w: 90,
    h: 90,
  });
  assert.equal(box({ type: "step", id: "s2" }).x, 0);
  assert.ok(box({ type: "object", id: "c1" }).w > 0, "a connector has a place");
  for (const scope of [
    { type: "object", id: "n9" },
    { type: "frame", id: "n1" },
    { type: "layout", id: "f1" },
    { type: "area", name: "Gone" },
    { type: "step", id: "s9" },
  ])
    assert.equal(box(scope), null, JSON.stringify(scope));
});

test("the browser finds a link's place where the server does", () => {
  for (const scope of [
    { type: "object", id: "n1" },
    { type: "frame", id: "f1" },
    { type: "area", name: "Wide" },
    { type: "step", id: "s1" },
    { type: "step", id: "s2" },
    { type: "step", id: "s3" },
    { type: "rect", rect: SCREEN },
    { type: "object", id: "n9" },
    { type: "layout", id: "f1" },
  ]) {
    const server = resolveWhiteboardScope(board, scope);
    assert.deepEqual(
      scopes.scopeBox(board, scope),
      server.ok ? server.box : null,
      JSON.stringify(scope),
    );
  }
});

test("a pick's address names the thing, the area around several, or what is on screen", () => {
  const scope = (ids, point = at(0, 0)) =>
    scopes.scopeOfPick(board, { ids, point }, SCREEN);
  assert.deepEqual(scope(["n1"]), { type: "object", id: "n1" });
  assert.deepEqual(scope(["f1"]), { type: "frame", id: "f1" });
  assert.deepEqual(scope(["n1", "n2"]), {
    type: "rect",
    rect: { x: 0, y: 0, w: 300.12, h: 160 },
  });
  // The smallest named area under the pointer, not the one around it.
  assert.deepEqual(scope([], at(-50, -50)), { type: "area", name: "Hot path" });
  assert.deepEqual(scope([], at(-400, -400)), { type: "area", name: "Wide" });
  assert.deepEqual(scope([], at(5000, 5000)), {
    type: "rect",
    rect: { x: 10.46, y: 20, w: 800, h: 600 },
  });
});

test("a comment anchors on the thing itself, and on the empty board on the spot", () => {
  const anchor = (ids, point = at(7, 8)) =>
    scopes.anchorOfPick(board, { ids, point });
  assert.deepEqual(anchor(["n1"]), { kind: "whiteboard", object: "n1" });
  assert.deepEqual(anchor(["c1"]), { kind: "whiteboard", object: "c1" });
  assert.deepEqual(anchor(["f1"]), { kind: "whiteboard", frame: "f1" });
  assert.deepEqual(anchor([]), {
    kind: "whiteboard",
    rect: { x: 7, y: 8, w: 1, h: 1 },
  });
  assert.deepEqual(anchor(["n1", "n2"]).rect, {
    x: 0,
    y: 0,
    w: 300.12,
    h: 160,
  });
});

test("a comment follows its target, and keeps the last place of a removed one", () => {
  const old = { x: 1, y: 2, w: 3, h: 4 };
  const place = (anchor) =>
    scopes.anchorPlace(board, { kind: "whiteboard", ...anchor });
  assert.deepEqual(place({ object: "n1", box: old }), {
    box: { x: 0, y: 0, w: 100, h: 60 },
    gone: false,
  });
  assert.deepEqual(place({ object: "n9", box: old }), { box: old, gone: true });
  // An ID that now names something other than a frame is not the frame that was commented on.
  assert.deepEqual(place({ frame: "n1", box: old }), { box: old, gone: true });
  assert.equal(place({ object: "n9" }), null);
  assert.deepEqual(place({ rect: old }), { box: old, gone: false });
});

test("the screen's rectangle undoes the camera", () => {
  assert.deepEqual(scopes.visibleRect({ x: -100, y: 50, k: 2 }, 800, 600), {
    x: 50,
    y: -25,
    w: 400,
    h: 300,
  });
});

test("the menu names one thing by its words, several by their number", () => {
  assert.equal(pickLabel(board, ["n1"]), "Cache first");
  assert.equal(pickLabel(board, ["f1"]), "Ingest");
  assert.equal(pickLabel(board, ["n1", "n2"]), "2 selected");
  const long = {
    ...board,
    objects: [{ ...board.objects[0], text: "word ".repeat(20) }],
  };
  assert.ok(pickLabel(long, ["n1"]).length <= 40);
  assert.ok(pickLabel(long, ["n1"]).endsWith("…"));
  // An empty sticky, a connector, the empty board and a thing just removed still have words.
  for (const ids of [["n2"], ["c1"], [], ["n9"]])
    assert.ok(pickLabel(board, ids).length > 0);
});

const thread = (id, anchor, extra = {}) => ({
  id,
  documentId: "d",
  anchor,
  anchorLabel: "x",
  revisionId: "r",
  publicationId: null,
  publicationNumber: null,
  proposalId: null,
  mode: "comment",
  status: "open",
  createdBy: "p",
  author: null,
  createdAt: "2026-12-17T00:00:00Z",
  resolvedBy: null,
  resolvedAt: null,
  resolvedNote: null,
  resolvedRevisionId: null,
  orphaned: false,
  orphanedRevisionId: null,
  patch: null,
  ...extra,
});

test("a whiteboard anchor is read in its three forms, and a broken one is refused", () => {
  const box = { x: 0, y: 0, w: 0, h: 5 };
  for (const anchor of [
    { kind: "whiteboard", object: "n1", box },
    { kind: "whiteboard", object: "n1" },
    { kind: "whiteboard", frame: "f1", box },
    { kind: "whiteboard", rect: { x: -1.5, y: 2, w: 3, h: 4 } },
  ])
    assert.deepEqual(model.parseThread(thread("t", anchor)).anchor, anchor);
  for (const anchor of [
    { kind: "whiteboard" },
    { kind: "whiteboard", rect: { x: 0, y: 0, w: 1 } },
    { kind: "whiteboard", object: "n1", box: { x: "0", y: 0, w: 1, h: 1 } },
  ])
    assert.throws(
      () => model.parseThread(thread("t", anchor)),
      model.CommentPayloadError,
      JSON.stringify(anchor),
    );
});

test("a board draws its own threads, a removed target's among them", () => {
  const threads = [
    thread("a", { kind: "whiteboard", object: "n1" }),
    thread("b", { kind: "whiteboard", object: "n9" }, { orphaned: true }),
    thread("c", { kind: "element", elementId: "n1" }),
    thread("d", { kind: "whiteboard", object: "n2" }, { status: "resolved" }),
  ].map((entry) => ({
    ...entry,
    participantIds: [],
    participantCount: 0,
    firstEntry: null,
  }));
  const state = {
    visible: true,
    host: {},
    threads,
    filter: { status: "open" },
  };
  assert.deepEqual(
    boardThreads(state).map((entry) => entry.id),
    ["a", "b"],
  );
  assert.deepEqual(boardThreads({ ...state, visible: false }), []);
  assert.deepEqual(boardThreads({ ...state, host: null }), []);
});
