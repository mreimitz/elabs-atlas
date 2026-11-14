// Route tidying (`src/layout/route-tidy.ts`): a detour in an orthogonal route — an up-and-down
// bump, a staircase — is replaced by the straight segment or an L between the window's ends
// when that path is clear of boxes, zone headers, foreign zones and other flows' labels, and
// does not run along another route. Ends and the direction out of them are kept.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { tidyRoutes } = await server.ssrLoadModule(
  `${root}src/layout/route-tidy.ts`,
);

const leaf = (id, parentId, x, y, width = 100, height = 50) => ({
  id,
  parentId,
  type: "arch/service",
  data: { title: id },
  position: { x, y },
  width,
  height,
  measured: { width, height },
});
const zone = (id, x, y, width, height) => ({
  id,
  type: "arch/zone",
  data: { title: id, kind: "generic", owner: "customer" },
  position: { x, y },
  width,
  height,
});
const edge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
});

// `a` sits low in a zone, `b` far right and lower still; ELK took `a`'s flow up to a border
// port beside a neighbour's, along the gap and back down: an up-and-down bump.
const BUMP = [
  { x: 300, y: 400 }, // a's right handle
  { x: 340, y: 400 },
  { x: 340, y: 200 }, // up to the border port
  { x: 400, y: 200 },
  { x: 400, y: 600 }, // down past where it came from
  { x: 800, y: 600 }, // b's left handle
];
const scene = () => [
  zone("z", 0, 0, 360, 500),
  leaf("n", "z", 150, 150), // the neighbour whose port the bump was ordered beside
  leaf("a", "z", 200, 375),
  leaf("b", undefined, 800, 575),
];

test("an up-and-down bump becomes one step; the route keeps its ends and leaves them the same way", () => {
  const routes = new Map([["a->b", { points: BUMP }]]);
  const { routes: out, tidied } = tidyRoutes(scene(), [edge("a", "b")], routes);
  assert.deepEqual(tidied, ["a->b"]);
  assert.deepEqual(out.get("a->b").points, [
    { x: 300, y: 400 },
    { x: 400, y: 400 },
    { x: 400, y: 600 },
    { x: 800, y: 600 },
  ]);
});

test("a shorter path is taken only where it is clear of boxes and other flows' labels", () => {
  // A box in the way of both L shapes: the route stays as it was.
  const blocked = [...scene(), leaf("wall", "z", 330, 380, 20, 60)];
  const kept = tidyRoutes(
    blocked,
    [edge("a", "b")],
    new Map([["a->b", { points: BUMP }]]),
  );
  assert.deepEqual(kept.tidied, []);
  assert.deepEqual(kept.routes.get("a->b").points, BUMP);
  // Another flow's label on the straight run at y 400: the other L (down first) is taken.
  const labelled = new Map([
    ["a->b", { points: BUMP }],
    [
      "n->b",
      {
        points: [
          { x: 250, y: 175 },
          { x: 800, y: 175 },
        ],
        label: { x: 360, y: 390, width: 40, height: 20 },
      },
    ],
  ]);
  const held = tidyRoutes(scene(), [edge("a", "b"), edge("n", "b")], labelled);
  assert.deepEqual(held.routes.get("a->b").points, [
    { x: 300, y: 400 },
    { x: 340, y: 400 },
    { x: 340, y: 600 },
    { x: 800, y: 600 },
  ]);
});

test("the shorter path never runs along another route's segment", () => {
  const routes = new Map([
    ["a->b", { points: BUMP }],
    // Another route already runs down x 400 between y 175 and 560: the step goes down x 340.
    [
      "n->b",
      {
        points: [
          { x: 250, y: 175 },
          { x: 400, y: 175 },
          { x: 400, y: 560 },
          { x: 800, y: 560 },
        ],
      },
    ],
  ]);
  const { routes: out } = tidyRoutes(
    scene(),
    [edge("a", "b"), edge("n", "b")],
    routes,
  );
  assert.deepEqual(out.get("a->b").points, [
    { x: 300, y: 400 },
    { x: 340, y: 400 },
    { x: 340, y: 600 },
    { x: 800, y: 600 },
  ]);
});

test("a route's ELK label stays only while its segment does", () => {
  const onBump = { x: 350, y: 190, width: 40, height: 20 }; // on the segment along the gap
  const onKept = { x: 500, y: 590, width: 40, height: 20 }; // on the last segment
  for (const [label, keeps] of [
    [onBump, false],
    [onKept, true],
  ]) {
    const routes = new Map([["a->b", { points: BUMP, label }]]);
    const { routes: out } = tidyRoutes(scene(), [edge("a", "b")], routes);
    assert.equal(out.get("a->b").label !== undefined, keeps);
  }
});
