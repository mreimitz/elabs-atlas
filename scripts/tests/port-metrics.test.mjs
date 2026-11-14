// DG-235 — port geometry metrics (`portMetrics` in src/layout/layout-metrics.ts, RS-19 rule 7):
// portCornerDistance, perpendicularExit and labelStrokeGap, counted on synthetic routes, and
// present in the layout report's `metrics` and in the quality harness JSON.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { measureYaml, qualityFixturesDir } from "../layout-quality.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { layoutGeometry, portMetrics, PORT_GEOMETRY } = await load(
  "layout/layout-metrics.ts",
);
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");

/** Two 100 × 40 services side by side, 100 px apart, and a zone holding them. */
const nodes = [
  {
    id: "z",
    type: "arch/zone",
    position: { x: 0, y: 0 },
    width: 400,
    height: 200,
  },
  {
    id: "a",
    type: "arch/service",
    parentId: "z",
    position: { x: 0, y: 0 },
    width: 100,
    height: 40,
  },
  {
    id: "b",
    type: "arch/service",
    parentId: "z",
    position: { x: 200, y: 0 },
    width: 100,
    height: 40,
  },
];
const geo = layoutGeometry(nodes);
const edge = (points, route = {}) => ({
  id: "e",
  source: "a",
  target: "b",
  data: { route: { points, ...route } },
});
const measure = (...edges) => portMetrics(edges, geo);

test("a straight route from mid-side to mid-side counts nothing", () => {
  assert.deepEqual(
    measure(
      edge([
        { x: 100, y: 20 },
        { x: 200, y: 20 },
      ]),
    ),
    {
      portCornerDistance: 0,
      perpendicularExit: 0,
      labelStrokeGap: 0,
    },
  );
  assert.equal(PORT_GEOMETRY.cornerMin, 8);
});

test("portCornerDistance counts each end closer than 8 px to a corner of its side", () => {
  // 4 px below the top corner at both ends.
  assert.equal(
    measure(
      edge([
        { x: 100, y: 4 },
        { x: 200, y: 4 },
      ]),
    ).portCornerDistance,
    2,
  );
  // Exactly 8 px is enough.
  assert.equal(
    measure(
      edge([
        { x: 100, y: 8 },
        { x: 200, y: 8 },
      ]),
    ).portCornerDistance,
    0,
  );
});

test("perpendicularExit counts an end whose first segment runs along its side or inward", () => {
  // Leaves a's right side downwards (along the side), then turns to b.
  const along = edge([
    { x: 100, y: 20 },
    { x: 100, y: 60 },
    { x: 150, y: 60 },
    { x: 150, y: 20 },
    { x: 200, y: 20 },
  ]);
  assert.equal(measure(along).perpendicularExit, 1);
  // Leaves a's right side going left, back into the box.
  const inward = edge([
    { x: 100, y: 20 },
    { x: 90, y: 20 },
    { x: 90, y: 60 },
    { x: 200, y: 60 },
    { x: 200, y: 20 },
  ]);
  // Both ends wrong: a's exit points inward, b's last segment runs along its left side.
  assert.equal(measure(inward).perpendicularExit, 2);
  // A repeated first point is skipped: the first segment that moves decides.
  const repeated = edge([
    { x: 100, y: 20 },
    { x: 100, y: 20 },
    { x: 200, y: 20 },
  ]);
  assert.equal(measure(repeated).perpendicularExit, 0);
});

test("an end drawn into a referenced diagram (`route.via`) is not measured", () => {
  const via = edge(
    [
      { x: 100, y: 4 },
      { x: 200, y: 4 },
    ],
    {
      via: { source: "a::inner" },
    },
  );
  assert.equal(measure(via).portCornerDistance, 1);
});

test("labelStrokeGap counts a beside label nearer than 6 px or farther than 10 px from its line", () => {
  const line = [
    { x: 100, y: 20 },
    { x: 200, y: 20 },
  ];
  const label = (gap) => ({ x: 130, y: 20 + gap, width: 40, height: 12 });
  for (const [gap, count] of [
    [6, 0],
    [8, 0],
    [10, 0],
    [3, 1],
    [14, 1],
  ])
    assert.equal(
      measure(edge(line, { label: label(gap) })).labelStrokeGap,
      count,
      `gap ${gap}`,
    );
  // The ink box, where present, is the one measured.
  assert.equal(
    measure(edge(line, { label: label(20), labelInk: label(6) }))
      .labelStrokeGap,
    0,
  );
  // A label on its own line (masked) and a numbered or midpoint label are not beside labels.
  assert.equal(
    measure(edge(line, { label: { x: 130, y: 14, width: 40, height: 12 } }))
      .labelStrokeGap,
    0,
  );
  for (const labelPlaced of ["numbered", "midpoint"])
    assert.equal(
      measure(edge(line, { label: label(3), labelPlaced })).labelStrokeGap,
      0,
      labelPlaced,
    );
});

const PORT_KEYS = ["portCornerDistance", "perpendicularExit", "labelStrokeGap"];

test("the layout report's architecture metrics carry the three port counts", async () => {
  const text = await readFile(
    `${qualityFixturesDir}/peer-environments.yaml`,
    "utf8",
  );
  const checked = await checkDiagramResolved(text, async () => null);
  const report = await layoutReport(checked);
  for (const key of PORT_KEYS)
    assert.equal(typeof report.metrics[key], "number", key);
});

test("the quality harness JSON carries the three port counts", async () => {
  const text = await readFile(
    `${qualityFixturesDir}/peer-environments.yaml`,
    "utf8",
  );
  const row = await measureYaml(text, "LR");
  for (const key of PORT_KEYS) assert.equal(typeof row[key], "number", key);
});
