/**
 * DG-533 D3: the pure half of the whiteboard scope resolver (server/managed/whiteboard-scope.mjs).
 * `readScopeInput` takes closed, well-formed scopes only; `resolveWhiteboardScope` answers each
 * scope type of the shared small fixture (plus a layout, which the fixture has none of) with
 * the stored geometry, and a scope naming nothing with the typed `target-missing` answer. The
 * read check is proved against PostgreSQL in scripts/integration/managed-whiteboard.test.mjs
 * (K8, K9).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import {
  objectBox,
  readScopeInput,
  resolveWhiteboardScope,
} from "../../server/managed/whiteboard-scope.mjs";

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** wb-small plus a two-cell layout and a step showing it. */
const withLayout = (text) =>
  text
    .replace(
      "areas:\n",
      `  - id: l-grid
    type: layout
    layout: grid
    title: Review grid
    box: { x: -200, y: 600, w: 800, h: 400 }
    cells:
      - { id: cell-a, box: { x: 0, y: 0, w: 400, h: 400 }, members: [] }
      - { id: cell-b, box: { x: 400, y: 0, w: 400, h: 400 }, members: [] }
areas:\n`,
    )
    .concat(
      "  - id: st-4\n    caption: The review grid.\n    view: { layout: l-grid }\n",
    );

const { board, diagnostics } = loadWhiteboard(withLayout(small));
assert.deepEqual(diagnostics, []);
const resolve = (scope) => resolveWhiteboardScope(board, readScopeInput(scope));

test("each scope resolves to the stored geometry", () => {
  assert.deepEqual(resolve({ type: "frame", id: "f-ingest" }), {
    ok: true,
    scope: "frame",
    id: "f-ingest",
    box: { x: -200, y: -100, w: 760, h: 520 },
  });
  assert.deepEqual(resolve({ type: "layout", id: "l-grid" }), {
    ok: true,
    scope: "layout",
    id: "l-grid",
    box: { x: -200, y: 600, w: 800, h: 400 },
    layout: "grid",
    cells: [
      { id: "cell-a", box: { x: 0, y: 0, w: 400, h: 400 }, members: [] },
      { id: "cell-b", box: { x: 400, y: 0, w: 400, h: 400 }, members: [] },
    ],
  });
  assert.deepEqual(resolve({ type: "step", id: "st-1" }), {
    ok: true,
    scope: "step",
    id: "st-1",
    view: { frame: "f-ingest" },
    box: { x: -200, y: -100, w: 760, h: 520 },
  });
  assert.deepEqual(resolve({ type: "step", id: "st-2" }).box, {
    x: -200,
    y: -100,
    w: 1360,
    h: 300,
  });
  // st-3 shows s-db (700,40,180,120) and n3 (920,20,160,160).
  assert.deepEqual(resolve({ type: "step", id: "st-3" }), {
    ok: true,
    scope: "step",
    id: "st-3",
    view: { objects: ["s-db", "n3"] },
    box: { x: 700, y: 20, w: 380, h: 160 },
  });
  assert.deepEqual(resolve({ type: "step", id: "st-4" }).box, {
    x: -200,
    y: 600,
    w: 800,
    h: 400,
  });
  assert.deepEqual(resolve({ type: "area", name: "Hot path" }), {
    ok: true,
    scope: "area",
    id: "a-hot",
    name: "Hot path",
    box: { x: -200, y: -100, w: 1360, h: 300 },
  });
  assert.deepEqual(
    resolve({ type: "rect", rect: { x: 1.5, y: -2, w: 3, h: 4 } }),
    {
      ok: true,
      scope: "rect",
      box: { x: 1.5, y: -2, w: 3, h: 4 },
    },
  );
  assert.deepEqual(resolve({ type: "object", id: "n1" }), {
    ok: true,
    scope: "object",
    id: "n1",
    objectType: "sticky",
    box: { x: -160, y: -40, w: 160, h: 160 },
  });
  // Ink: `at` plus the extent of its relative points.
  assert.deepEqual(resolve({ type: "object", id: "i-mark" }), {
    ok: true,
    scope: "object",
    id: "i-mark",
    objectType: "ink",
    box: { x: -180, y: 380, w: 92, h: 6.25 },
  });
  // A connector with one free end: that point (no size of its own).
  assert.deepEqual(resolve({ type: "object", id: "c-free" }).box, {
    x: 1000.5,
    y: 460.25,
    w: 0,
    h: 0,
  });
  // A connector between two objects has no extent of its own.
  assert.equal(resolve({ type: "object", id: "c-calls" }).box, null);
  const whole = resolve({ type: "board" });
  assert.equal(whole.overview, null);
  assert.deepEqual(whole.box, whole.bounds);
  assert.deepEqual(whole.bounds, { x: -200, y: -100, w: 1360, h: 1100 });
});

test("a scope naming nothing is the typed target-missing answer", () => {
  for (const [scope, ref] of [
    [{ type: "frame", id: "f-gone" }, "f-gone"],
    // An object of another type is not that scope.
    [{ type: "frame", id: "n1" }, "n1"],
    [{ type: "layout", id: "f-ingest" }, "f-ingest"],
    [{ type: "object", id: "zz" }, "zz"],
    [{ type: "step", id: "st-9" }, "st-9"],
    // Areas are named by name, not by ID.
    [{ type: "area", name: "a-hot" }, "a-hot"],
  ])
    assert.deepEqual(resolve(scope), {
      ok: false,
      code: "target-missing",
      scope: scope.type,
      ref,
    });
});

test("only closed, well-formed scopes are taken", () => {
  for (const scope of [
    null,
    "frame",
    [],
    {},
    { type: "shape", id: "s-api" },
    { type: "board", id: "x" },
    { type: "frame" },
    { type: "frame", id: "1bad" },
    { type: "frame", id: 7 },
    { type: "frame", id: "f-ingest", extra: true },
    { type: "area", name: "" },
    { type: "area", name: "  " },
    { type: "area", name: "x".repeat(257) },
    { type: "area", id: "a-hot" },
    { type: "rect", rect: { x: 0, y: 0, w: 0, h: 1 } },
    { type: "rect", rect: { x: 0, y: 0, w: 1, h: -1 } },
    { type: "rect", rect: { x: Number.NaN, y: 0, w: 1, h: 1 } },
    { type: "rect", rect: { x: Infinity, y: 0, w: 1, h: 1 } },
    { type: "rect", rect: { x: "0", y: 0, w: 1, h: 1 } },
    { type: "rect", rect: { x: 0, y: 0, w: 1 } },
    { type: "rect", rect: { x: 0, y: 0, w: 1, h: 1, z: 1 } },
    { type: "rect", rect: [0, 0, 1, 1] },
  ])
    assert.throws(
      () => readScopeInput(scope),
      (error) => error.code === "invalid-input",
      JSON.stringify(scope),
    );
});

test("ink and free connector ends reach step boxes and the board bounds", () => {
  const yaml = small
    .replace("{ x: 1000.5, y: 460.25 }", "{ x: 2000.5, y: -300.25 }")
    .replace("[92, 4]]", "[92, 4], [-20, 3000]]")
    .concat(
      "  - id: st-ink\n    view: { objects: [i-mark] }\n  - id: st-free\n    view: { objects: [c-free, i-mark] }\n",
    );
  const loaded = loadWhiteboard(yaml);
  assert.deepEqual(loaded.diagnostics, []);
  const run = (scope) =>
    resolveWhiteboardScope(loaded.board, readScopeInput(scope));
  assert.deepEqual(run({ type: "object", id: "i-mark" }).box, {
    x: -200,
    y: 380,
    w: 112,
    h: 3000,
  });
  // DG-539: a step's box is the shared walkthrough rule (`stepBox`), which
  // widens ink by half the width its brush draws (here 2 on each side), so
  // the reader, a Story scene and this read show the whole stroke; the
  // object read above stays the stored geometry.
  assert.deepEqual(run({ type: "step", id: "st-ink" }).box, {
    x: -202,
    y: 378,
    w: 116,
    h: 3004,
  });
  assert.deepEqual(run({ type: "step", id: "st-free" }).box, {
    x: -202,
    y: -300.25,
    w: 2202.5,
    h: 3682.25,
  });
  assert.deepEqual(run({ type: "board" }).bounds, {
    x: -200,
    y: -300.25,
    w: 2200.5,
    h: 3680.25,
  });
});

test("a stroke of 200,000 points has its box", () => {
  const points = Array.from({ length: 200_000 }, (_, i) => [i / 100, i % 7]);
  const stroke = { id: "i1", type: "ink", at: { x: 10, y: 20 }, points };
  assert.deepEqual(objectBox({ objects: [stroke] }, stroke), {
    x: 10,
    y: 20,
    w: 1999.99,
    h: 6,
  });
});

test("ink coordinates carry no float noise", () => {
  const yaml = small
    .replace("at: { x: -180, y: 380 }", "at: { x: 0.1, y: 0.1 }")
    .replace(
      "[[0, 0, 0.5], [40.5, 6.25, 0.6], [92, 4]]",
      "[[0.2, 0.2], [0.2, 0.2]]",
    );
  const loaded = loadWhiteboard(yaml);
  assert.deepEqual(loaded.diagnostics, []);
  assert.deepEqual(
    resolveWhiteboardScope(
      loaded.board,
      readScopeInput({ type: "object", id: "i-mark" }),
    ).box,
    { x: 0.3, y: 0.3, w: 0, h: 0 },
  );
});

test("the scope resolver reads a board by the same rule the document reads use", () => {
  // DG-533 carry-over: the scope resolver once kept its own copy of the
  // document read check. It now calls `readChecks(c).readAccess`, the rule
  // `authorizeTarget` applies, and decides nothing itself.
  const source = (file) =>
    readFileSync(
      new URL(`../../server/managed/${file}`, import.meta.url),
      "utf8",
    );
  const scope = source("whiteboard-scope.mjs");
  assert.match(scope, /checks\.readAccess\(/);
  assert.doesNotMatch(scope, /checks\.(decide|authors|factsOrNull)\(/);
  assert.doesNotMatch(scope, /"publication\.read"|"document\.read"/);
  const used = source("used-in-services.mjs");
  const authorize = used.slice(
    used.indexOf("async function authorizeTarget("),
    used.indexOf(
      "return Object.freeze({",
      used.indexOf("async function authorizeTarget("),
    ),
  );
  assert.match(authorize, /readAccess\(tx, actor, state, documentId\)/);
  assert.doesNotMatch(authorize, /decide\(|authors\(/);
});
