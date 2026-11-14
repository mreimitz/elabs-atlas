// DG-119 C — `labelPlacement: beside | turn` (src/layout/label-placement.ts): the label gets no
// box in ELK and Atlas places it next to its route after the layout, with a collision check and
// a `numbered` fallback. The dialect key is DG-119 D; these tests set `data.labelPlacement` on
// the compiled edges directly. Estimate sizing, no browser.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const {
  placeLabels,
  labelPlacementOf,
  labelReserve,
  LABEL_GAP,
  LABEL_RESERVE_MAX,
} = await load("layout/label-placement.ts");
const { estimateLabelCluster } = await load("layout/node-size-estimate.ts");
const { labelInk } = await load("edges/edge-label-size.ts");
// ── placeLabels on hand-made scenes ─────────────────────────────────────────────────────

const EMPTY = { nodes: [], zones: [], labels: [], routes: [] };
const SIZE = { width: 60, height: 20 };
const along = (points, extra = {}) => ({
  id: "f",
  placement: "beside",
  size: SIZE,
  points,
  ...extra,
});
const sceneWith = (points, more = {}) => ({
  ...EMPTY,
  routes: [{ id: "f", points }],
  ...more,
});

test("beside: above the longest horizontal segment, centred, offset by the gap", () => {
  const points = [
    { x: 0, y: 100 },
    { x: 40, y: 100 },
    { x: 40, y: 200 },
    { x: 400, y: 200 },
  ];
  const [o] = placeLabels([along(points)], sceneWith(points));
  assert.equal(o.applied, "beside");
  assert.equal(o.anchor, 2, "the longest segment");
  assert.equal(o.side, "above");
  assert.deepEqual(o.box, {
    x: 220 - 30,
    y: 200 - LABEL_GAP - 20,
    width: 60,
    height: 20,
  });
  assert.equal(o.tried, 1);
});

test("beside: a blocked side tries the other side, then the next segment", () => {
  const points = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  // A node right above the segment: the label goes below it.
  const above = sceneWith(points, {
    nodes: [{ id: "n", x: 0, y: 40, width: 300, height: 50 }],
  });
  const [o] = placeLabels([along(points)], above);
  assert.equal(o.side, "below");
  assert.equal(o.box.y, 100 + LABEL_GAP);
  assert.equal(o.tried, 4, "three positions above, then the first below");
});

test("beside: nothing clear falls back to numbered, with the reason", () => {
  const points = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  const boxed = sceneWith(points, {
    nodes: [
      { id: "top", x: -50, y: 40, width: 400, height: 55 },
      { id: "bottom", x: -50, y: 105, width: 400, height: 55 },
    ],
  });
  let asked = 0;
  const [o] = placeLabels(
    [
      along(points, {
        numberedSize: () => {
          asked++;
          return { width: 16, height: 36, ink: { dy: 0, height: 16 } };
        },
      }),
    ],
    boxed,
  );
  assert.equal(asked, 1);
  assert.equal(o.applied, "numbered");
  assert.match(o.reason, /node `top`/);
  // The circled index is centred on the segment's midpoint (its ink: the top row).
  assert.deepEqual(o.ink, { x: 142, y: 92, width: 16, height: 16 });
  assert.deepEqual(o.box, { x: 142, y: 92, width: 16, height: 36 });
  // A flow with no text to number is drawn on its route as it is.
  const [bare] = placeLabels([along(points)], boxed);
  assert.equal(bare.applied, "midpoint");
});

test("beside: the label keeps clear of other routes, labels, zone headers and borders", () => {
  const points = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  const crossing = [
    { x: 150, y: 0 },
    { x: 150, y: 95 },
  ];
  const [a] = placeLabels(
    [along(points)],
    sceneWith(points, { routes: [{ id: "g", points: crossing }] }),
  );
  assert.notEqual(a.box.x, 120, "not centred over the crossing route");
  const [b] = placeLabels(
    [along(points)],
    sceneWith(points, {
      labels: [{ id: "g", x: 100, y: 60, width: 100, height: 30 }],
    }),
  );
  assert.ok(b.box.x + 60 <= 100 || b.box.x >= 200 || b.side === "below");
  const [c] = placeLabels(
    [along(points)],
    sceneWith(points, {
      zones: [{ id: "z", x: -20, y: 50, width: 340, height: 200, header: 44 }],
    }),
  );
  assert.equal(c.side, "below", "the zone header strip above is avoided");
  const [d] = placeLabels(
    [along(points)],
    sceneWith(points, {
      zones: [{ id: "z", x: -20, y: 90, width: 340, height: 200, header: 0 }],
    }),
  );
  assert.equal(
    d.side,
    "below",
    "a box across the zone's top border is avoided",
  );
});

test("beside: each placed label is an obstacle for the next, in request order", () => {
  const points = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  const twin = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  const out = placeLabels([along(points), { ...along(twin), id: "g" }], {
    ...EMPTY,
    routes: [],
  });
  assert.equal(out[0].side, "above");
  assert.notDeepEqual(out[1].box, out[0].box);
});

test("turn: the outside corner of the first bend; a straight route sits beside", () => {
  // Right, then down: the outside corner is up and to the right of the bend.
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 200 },
  ];
  const [o] = placeLabels(
    [along(points, { placement: "turn" })],
    sceneWith(points),
  );
  assert.equal(o.applied, "turn");
  assert.equal(o.anchor, 1);
  assert.equal(o.side, "outside");
  assert.deepEqual(o.box, {
    x: 100 + LABEL_GAP,
    y: -LABEL_GAP - 20,
    width: 60,
    height: 20,
  });
  const straight = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
  ];
  const [s] = placeLabels(
    [along(straight, { placement: "turn" })],
    sceneWith(straight),
  );
  assert.equal(s.applied, "beside");
  assert.equal(s.straight, true);
});

test("labelPlacementOf: center and turn when written, anything else is beside (DG-119 E)", () => {
  assert.equal(labelPlacementOf({ labelPlacement: "center" }), "center");
  assert.equal(labelPlacementOf({ labelPlacement: "beside" }), "beside");
  assert.equal(labelPlacementOf({ labelPlacement: "turn" }), "turn");
  assert.equal(labelPlacementOf({ labelPlacement: "between" }), "beside");
  assert.equal(labelPlacementOf({}), "beside");
  assert.equal(labelPlacementOf(undefined), "beside");
});

test("labelReserve: what the label needs beside a straight line, capped (DG-119 E)", () => {
  const ink = { dy: 0, height: 16 };
  // LR: width + 2 × clearance − 2 × rank gap; a narrow label needs nothing.
  assert.equal(labelReserve({ width: 90, height: 36, ink }, "LR", 32), 34);
  assert.equal(labelReserve({ width: 40, height: 36, ink }, "LR", 32), 0);
  assert.equal(
    labelReserve({ width: 400, height: 36, ink }, "LR", 32),
    LABEL_RESERVE_MAX.LR,
  );
  // TB: the ink height, not the cluster's.
  assert.equal(labelReserve({ width: 400, height: 68, ink }, "TB", 24), 0);
  assert.equal(
    labelReserve(
      { width: 90, height: 100, ink: { dy: 0, height: 70 } },
      "TB",
      24,
    ),
    LABEL_RESERVE_MAX.TB,
  );
});

test("numbered fallback: no clear midpoint puts the number beside the line, clear of nodes", () => {
  // A horizontal route that hugs a node below it: a 40 px tall number centred on the line
  // would cover the node, and the words find no place, so the number goes above the line,
  // between two nodes there.
  const points = [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ];
  const below = { id: "n", x: 100, y: 106, width: 100, height: 60 };
  const left = { id: "l", x: 0, y: 60, width: 120, height: 30 };
  const right = { id: "r", x: 180, y: 60, width: 120, height: 30 };
  const [o] = placeLabels(
    [
      along(points, {
        size: { width: 400, height: 20 },
        numberedSize: () => ({ width: 20, height: 40 }),
      }),
    ],
    sceneWith(points, { nodes: [below, left, right] }),
  );
  assert.equal(o.applied, "numbered");
  assert.equal(o.side, "above");
  assert.ok(o.ink.y + o.ink.height <= 100, JSON.stringify(o.ink));
});

test("the ink rule matches the estimate's grid: a label-only cluster draws its top row", () => {
  const one = { label: "Insights" };
  const size = estimateLabelCluster(one);
  assert.equal(labelInk(one, size).height, 16);
  const two = { label: "Collected results", labelMode: "short" };
  assert.equal(labelInk(two, estimateLabelCluster(two)).height, 32);
  const chip = { label: "Insights", protocol: "HTTPS" };
  const full = estimateLabelCluster(chip);
  assert.deepEqual(labelInk(chip, full), { dy: 0, height: full.height });
});
