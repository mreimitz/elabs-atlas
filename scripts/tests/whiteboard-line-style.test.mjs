import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveWhiteboardLineStyle } from "../../src/spec/whiteboard-line-style.mjs";
import { SHAPES } from "../../src/spec/whiteboard-source.mjs";
import { runnerImport } from "vite";

const {
  module: { sketchConnectorPath, sketchShapePaths },
} = await runnerImport(
  fileURLToPath(
    new URL("../../src/whiteboard/sketch-path.ts", import.meta.url),
  ),
  {
    root: fileURLToPath(new URL("../..", import.meta.url)),
  },
);

test("P5 authored overrides survive default changes without writing geometry or bindings", () => {
  const box = Object.freeze({ x: -120, y: -12, w: 110, h: 80 });
  const from = Object.freeze({ object: "a", anchor: "left" });
  const to = Object.freeze({ object: "b", anchor: "right" });
  const objects = Object.freeze(
    [
      { type: "shape", box },
      { type: "connector", from, to },
      { type: "shape", box, line: null, pattern: null },
      { type: "shape", box, line: "clean" },
      { type: "connector", from, to, pattern: "dotted" },
      { type: "frame", box },
      { type: "placement", box },
    ].map(Object.freeze),
  );
  const original = JSON.stringify(objects);
  const previous = { line: "clean", pattern: "solid" };
  const next = { line: "sketch", pattern: "dashed" };
  assert.deepEqual(
    objects.map((object) => resolveWhiteboardLineStyle(object)),
    [
      previous,
      previous,
      previous,
      previous,
      { line: "clean", pattern: "dotted" },
      null,
      null,
    ],
  );
  assert.deepEqual(
    objects.map((object) => resolveWhiteboardLineStyle(object, next)),
    [
      next,
      next,
      next,
      { line: "clean", pattern: "dashed" },
      { line: "sketch", pattern: "dotted" },
      null,
      null,
    ],
  );
  assert.equal(JSON.stringify(objects), original);
});

test("P6 every shape has a nonempty deterministic closed Sketch path seeded by its ID", () => {
  const box = Object.freeze({ x: -120, y: -12, w: 110, h: 80 });
  const paths = new Set();
  for (const shape of SHAPES) {
    const render = sketchShapePaths("object-a", shape, box);
    assert.match(render.outline, /^M.+Z$/);
    assert.deepEqual(
      sketchShapePaths("object-a", shape, structuredClone(box)),
      render,
    );
    assert.notEqual(
      sketchShapePaths("object-b", shape, box).outline,
      render.outline,
    );
    assert.equal(Boolean(render.detail), shape === "cylinder");
    paths.add(render.outline);
  }
  assert.equal(paths.size, SHAPES.length);
});

test("P6 connectors keep exact endpoint bindings while the seeded body is repeatable", () => {
  const from = Object.freeze({ x: -100.25, y: 8.01 });
  const to = Object.freeze({ x: 104.09, y: 63.25 });
  const render = sketchConnectorPath("connector-a", from, to);
  assert.match(render, /^M-100\.25 8\.01 C/);
  assert.match(render, / 104\.09 63\.25$/);
  assert.equal(sketchConnectorPath("connector-a", from, to), render);
  assert.notEqual(sketchConnectorPath("connector-b", from, to), render);
  assert.equal(sketchConnectorPath("connector-a", from, from), "M-100.25 8.01");
});

test("zero-area shapes do not emit an invalid SVG path", () => {
  for (const shape of SHAPES)
    assert.deepEqual(
      sketchShapePaths("empty", shape, { x: 1, y: 2, w: 0, h: 0 }),
      { outline: "" },
    );
});
