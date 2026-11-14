// DG-94 P4a refine 2 — one module knows what a drawable route, route label and mark look like
// (src/layout/route-geometry.ts). The layout morph, the chrome fit, the process story camera and
// the process edge views all read routes through it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const g = (
  await runnerImport(`${root}src/layout/route-geometry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const rect = { x: 10, y: 20, width: 30, height: 40 };

test("finite rect and point checks", () => {
  assert.equal(g.isFiniteRect(rect), true);
  assert.equal(g.isFiniteRect({ ...rect, width: NaN }), false);
  assert.equal(g.isFiniteRect({ x: 1, y: 2 }), false);
  assert.equal(g.isFiniteRect(null), false);
  assert.equal(g.isFinitePoint({ x: 0, y: -3 }), true);
  assert.equal(g.isFinitePoint({ x: 0, y: Infinity }), false);
  assert.equal(g.isFinitePoint("0,0"), false);
});

test("a drawable route has at least two finite points; anything else has none", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 10 },
  ];
  assert.equal(g.routePoints({ points }), points);
  for (const route of [
    undefined,
    null,
    {},
    { points: "0,0 1,1" },
    { points: [{ x: 0, y: 0 }] },
    {
      points: [
        { x: 0, y: 0 },
        { x: NaN, y: 1 },
      ],
    },
  ])
    assert.equal(g.routePoints(route), undefined, JSON.stringify(route));
});

test("routeLabelBox knows a plain rect, a text block's box and a marketecture label's rect", () => {
  assert.deepEqual(g.routeLabelBox(rect), rect, "architecture (ELK)");
  assert.deepEqual(
    g.routeLabelBox({
      lines: ["Yes"],
      box: rect,
      fontSize: 13,
      lineHeight: 18,
    }),
    rect,
    "process",
  );
  assert.deepEqual(
    g.routeLabelBox({ text: "1:n", box: rect, fontSize: 12 }),
    rect,
    "ERD",
  );
  assert.deepEqual(
    g.routeLabelBox({ text: "feeds", x: 25, y: 40, maxWidth: 120, rect }),
    rect,
    "marketecture arrow",
  );
  for (const label of [
    undefined,
    "Yes",
    { x: 1, y: 2 },
    { box: { ...rect, x: NaN } },
    { rect: { x: 1 } },
    { x: NaN, y: 0, width: 1, height: 1 },
  ])
    assert.equal(g.routeLabelBox(label), undefined, JSON.stringify(label));
});

test("withLabelBox writes a box back in the label's own shape", () => {
  const box = { x: 100, y: 200, width: 60, height: 20 };
  assert.deepEqual(g.withLabelBox(rect, box), box);
  const block = { lines: ["No"], box: rect, fontSize: 13, lineHeight: 18 };
  assert.deepEqual(g.withLabelBox(block, box), { ...block, box });
  // A marketecture label's anchor is the centre of its rect: it moves with the rect.
  const mk = {
    text: "feeds",
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
    maxWidth: 120,
    rect,
  };
  assert.deepEqual(g.withLabelBox(mk, box), {
    ...mk,
    rect: box,
    x: box.x + box.width / 2 + (mk.x - (rect.x + rect.width / 2)),
    y: box.y + box.height / 2 + (mk.y - (rect.y + rect.height / 2)),
  });
});

test("a drawable text label has lines and a finite box; a mark a finite point and angle", () => {
  const ok = { lines: ["Yes"], box: rect, fontSize: 13, lineHeight: 18 };
  assert.equal(g.drawableTextLabel(ok), ok);
  for (const bad of [
    undefined,
    { ...ok, lines: [] },
    { ...ok, lines: "Yes" },
    { ...ok, box: { ...rect, y: NaN } },
    rect,
  ])
    assert.equal(g.drawableTextLabel(bad), undefined, JSON.stringify(bad));
  const mark = { at: { x: 1, y: 2 }, angle: 90 };
  assert.equal(g.drawableMark(mark), mark);
  assert.equal(g.drawableMark({ at: { x: NaN, y: 2 }, angle: 90 }), undefined);
  assert.equal(g.drawableMark({ at: { x: 1, y: 2 } }), undefined);
});

test("no reader keeps its own copy of these checks", async () => {
  for (const file of [
    "src/layout/layout-motion.ts",
    "src/edges/process-edge-style.ts",
    "src/edges/process-edge.tsx",
    "src/chrome/fit-padding.ts",
    "src/story/process-story.ts",
  ]) {
    const source = await readFile(`${root}${file}`, "utf8");
    assert.doesNotMatch(
      source,
      /const (isRect|isPoint|finite) =|function (isRect|isPoint|drawableLabel|drawableMark)\(/,
      file,
    );
    assert.doesNotMatch(source, /label\?\.box \?\? label/, file);
    // The process edge style module no longer reads routes at all; every other reader goes
    // through route-geometry.
    if (!file.endsWith("process-edge-style.ts"))
      assert.match(
        source,
        /route-geometry/,
        `${file} reads routes through the module`,
      );
  }
});
