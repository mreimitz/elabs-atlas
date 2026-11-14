// Story markers stand clear of lines and borders (`src/story/marker-placement.ts`): a node's
// marker row keeps `MARKER_CLEARANCE` from the box and moves out of the way of routes, sibling
// boxes and the parent zone's header; a flow's marker stands beside its label's segment, across
// the line from the label, never on the line.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { nodeMarkerSpot, edgeMarkerSpot, MARKER_CLEARANCE } =
  await server.ssrLoadModule(`${root}src/story/marker-placement.ts`);
const { MARKER_SIZE } = await server.ssrLoadModule(
  `${root}src/story/story-nav.ts`,
);

const box = { x: 100, y: 100, width: 200, height: 72 };

test("a node's row stands above its left corner, a clearance away from the border", () => {
  const spot = nodeMarkerSpot(box, 24, { routes: [], boxes: [] });
  assert.deepEqual(spot, { x: 100, y: 100 - MARKER_CLEARANCE - MARKER_SIZE });
});

test("a route running over the row moves it: above-right, then below", () => {
  // A vertical route down into the node's top-left quarter.
  const down = [
    { x: 110, y: 0 },
    { x: 110, y: 100 },
  ];
  const right = nodeMarkerSpot(box, 24, { routes: [down], boxes: [] });
  assert.deepEqual(right, { x: 300 - 24, y: 70 });
  // And one into the top-right quarter as well: below the box.
  const downRight = [
    { x: 290, y: 0 },
    { x: 290, y: 100 },
  ];
  const below = nodeMarkerSpot(box, 24, {
    routes: [down, downRight],
    boxes: [],
  });
  assert.deepEqual(below, { x: 100, y: 172 + MARKER_CLEARANCE });
});

test("the parent zone's header strip and a sibling box are in the way like a route", () => {
  const header = { x: 80, y: 50, width: 400, height: 44 };
  const topOfZone = nodeMarkerSpot({ ...box, y: 94 }, 24, {
    routes: [],
    boxes: [],
    header,
  });
  assert.ok(topOfZone.y >= 94 + 72, "not in the header: below the box");
  const neighbour = { x: 100, y: 40, width: 200, height: 50 }; // ends 10 px above the box
  const sibling = nodeMarkerSpot(box, 24, { routes: [], boxes: [neighbour] });
  assert.ok(sibling.y !== 70, "not on the neighbour");
});

test("a flow's marker stands across the line from its label, a clearance off the line", () => {
  const points = [
    { x: 0, y: 50 },
    { x: 400, y: 50 },
  ];
  const offset = MARKER_SIZE / 2 + MARKER_CLEARANCE;
  // Label above the line: marker below it.
  assert.deepEqual(
    edgeMarkerSpot(points, { x: 180, y: 20, width: 40, height: 16 }),
    { x: 200, y: 50 + offset },
  );
  // Label below the line: marker above it.
  assert.deepEqual(
    edgeMarkerSpot(points, { x: 180, y: 60, width: 40, height: 16 }),
    { x: 200, y: 50 - offset },
  );
  // Label on the line (ELK centre) or none: below.
  assert.deepEqual(
    edgeMarkerSpot(points, { x: 180, y: 42, width: 40, height: 16 }),
    { x: 200, y: 50 + offset },
  );
  assert.deepEqual(edgeMarkerSpot(points, undefined), {
    x: 200,
    y: 50 + offset,
  });
  // A vertical segment: beside it, across from the label.
  const vertical = [
    { x: 50, y: 0 },
    { x: 50, y: 400 },
  ];
  assert.deepEqual(
    edgeMarkerSpot(vertical, { x: 10, y: 190, width: 30, height: 20 }),
    { x: 50 + offset, y: 200 },
  );
});

test("the marker follows the label's segment of a bent route", () => {
  const points = [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
    { x: 100, y: 300 },
    { x: 400, y: 300 },
  ];
  const spot = edgeMarkerSpot(points, {
    x: 230,
    y: 270,
    width: 40,
    height: 16,
  });
  assert.equal(spot.y, 300 + MARKER_SIZE / 2 + MARKER_CLEARANCE);
  assert.equal(spot.x, 250);
});
