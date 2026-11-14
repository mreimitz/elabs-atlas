// DG-235 — crossing hops (`src/layout/route-hops.ts`, drawn by `src/edges/hop-path.ts`, RS-19
// rule 6): where two orthogonal routes cross, the lower-priority one bridges the other with one
// 8 px hop. Computed on the final routes (after route tidy and compaction) and stored on the
// route, so the viewer, which lays out the published text again, draws the same hops.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { routeHops, withRouteHops, hopRank, HOP_WIDTH } = await load(
  "layout/route-hops.ts",
);
const { hoppedOrthogonalPath } = await load("edges/hop-path.ts");
const { roundedOrthogonalPath } = await load("edges/route-path.ts");
const { tidyRoutes } = await load("layout/route-tidy.ts");
const { compileText } = await load("state/compile-text.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const flow = (source, target, data = {}) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  data,
});
const routesOf = (entries) =>
  new Map(entries.map(([id, points]) => [id, { points }]));

// A data flow running right at y 100, a control flow running down at x 200 across it.
const DATA = [
  { x: 0, y: 100 },
  { x: 400, y: 100 },
];
const CONTROL = [
  { x: 200, y: 0 },
  { x: 200, y: 300 },
];

test("two crossing routes: one hop, on the control route, at the crossing", () => {
  const edges = [flow("a", "b"), flow("c", "d", { kind: "control" })];
  const hops = routeHops(
    edges,
    routesOf([
      ["a->b", DATA],
      ["c->d", CONTROL],
    ]),
  );
  assert.deepEqual([...hops], [["c->d", [{ x: 200, y: 100 }]]]);
  // Written the other way round, the control flow still hops.
  const swapped = routeHops(
    [edges[1], edges[0]],
    routesOf([
      ["a->b", DATA],
      ["c->d", CONTROL],
    ]),
  );
  assert.deepEqual([...swapped], [["c->d", [{ x: 200, y: 100 }]]]);
});

test("priority: control, access, dashed and dotted hop over data; ties go to secondary, then the later flow", () => {
  assert.equal(hopRank({ kind: "control" }), 0);
  assert.equal(hopRank({ kind: "access" }), 0);
  assert.equal(hopRank({ kind: "data", style: "dashed" }), 0);
  assert.equal(hopRank({ style: "dotted" }), 0);
  assert.equal(hopRank({ kind: "data" }), 1);
  assert.equal(hopRank({ kind: "request", style: "solid" }), 1);
  assert.equal(hopRank(undefined), 1);
  const routes = routesOf([
    ["a->b", DATA],
    ["c->d", CONTROL],
  ]);
  const hopper = (edges) => [...routeHops(edges, routes).keys()];
  assert.deepEqual(
    hopper([flow("a", "b", { style: "dashed" }), flow("c", "d")]),
    ["a->b"],
  );
  assert.deepEqual(
    hopper([flow("a", "b", { layoutRole: "secondary" }), flow("c", "d")]),
    ["a->b"],
  );
  assert.deepEqual(hopper([flow("a", "b"), flow("c", "d")]), ["c->d"]);
  assert.deepEqual(hopper([flow("c", "d"), flow("a", "b")]), ["a->b"]);
});

test("no hop beside a bend or an end, between flows that share an end, or over a hidden flow", () => {
  const edges = [flow("a", "b"), flow("c", "d", { kind: "control" })];
  // The control route ends 8 px past the data line: no room for a hop beside its end.
  const short = routesOf([
    ["a->b", DATA],
    [
      "c->d",
      [
        { x: 200, y: 0 },
        { x: 200, y: 108 },
      ],
    ],
  ]);
  assert.equal(routeHops(edges, short).size, 0);
  // The data route ends exactly on the control line: they meet, they do not cross.
  const meet = routesOf([
    [
      "a->b",
      [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
      ],
    ],
    ["c->d", CONTROL],
  ]);
  assert.equal(routeHops(edges, meet).size, 0);
  const crossing = routesOf([
    ["a->b", DATA],
    ["a->d", CONTROL],
  ]);
  assert.equal(
    routeHops([flow("a", "b"), flow("a", "d", { kind: "control" })], crossing)
      .size,
    0,
    "a fan-out from one node",
  );
  assert.equal(
    routeHops(
      [
        flow("a", "b"),
        { ...flow("c", "d", { kind: "control" }), hidden: true },
      ],
      routesOf([
        ["a->b", DATA],
        ["c->d", CONTROL],
      ]),
    ).size,
    0,
  );
});

test("hops closer than two widths on one route merge into the first", () => {
  const edges = [
    flow("c", "d", { kind: "control" }),
    flow("a", "b"),
    flow("e", "f"),
  ];
  const routes = routesOf([
    ["c->d", CONTROL],
    ["a->b", DATA],
    [
      "e->f",
      [
        { x: 0, y: 110 },
        { x: 400, y: 110 },
      ],
    ],
  ]);
  assert.deepEqual(routeHops(edges, routes).get("c->d"), [{ x: 200, y: 100 }]);
});

test("the drawn path: one 8 px hop at the crossing, otherwise exactly the rounded path", () => {
  const route = [
    { x: 200, y: 0 },
    { x: 200, y: 160 },
    { x: 360, y: 160 },
  ];
  assert.equal(
    hoppedOrthogonalPath(route, 8, []),
    roundedOrthogonalPath(route, 8),
  );
  const hopped = hoppedOrthogonalPath(route, 8, [{ x: 200, y: 100 }]);
  const arcs = hopped.match(/ A [^LQ]+/g) ?? [];
  assert.equal(arcs.length, 1, hopped);
  assert.equal(HOP_WIDTH, 8);
  // Down the vertical stretch: from 4 px above the crossing to 4 px below, bulging left.
  assert.match(hopped, / L 200 96 A 4 4 0 0 0 200 104/);
  // Taking the hop out leaves the rounded path.
  assert.equal(
    hopped.replace(" L 200 96 A 4 4 0 0 0 200 104", ""),
    roundedOrthogonalPath(route, 8),
  );
  // Right along a horizontal stretch the hop bulges up (sweep 1); leftwards sweep 0.
  assert.match(
    hoppedOrthogonalPath(DATA, 8, [{ x: 200, y: 100 }]),
    / L 196 100 A 4 4 0 0 1 204 100/,
  );
  assert.match(
    hoppedOrthogonalPath([...DATA].reverse(), 8, [{ x: 200, y: 100 }]),
    / L 204 100 A 4 4 0 0 0 196 100/,
  );
  // A hop that is not on the drawn route is left out.
  assert.equal(
    hoppedOrthogonalPath(route, 8, [{ x: 50, y: 50 }]),
    roundedOrthogonalPath(route, 8),
  );
});

test("hops follow route tidy: a crossing the tidy removed loses its hop, a kept one keeps it", () => {
  // route-tidy.test.mjs's bump: `a`'s flow climbs to y 200 and drops to y 600 before tidy.
  const leaf = (id, parentId, x, y) => ({
    id,
    parentId,
    type: "arch/service",
    data: { title: id },
    position: { x, y },
    width: 100,
    height: 50,
    measured: { width: 100, height: 50 },
  });
  const nodes = [
    {
      id: "z",
      type: "arch/zone",
      data: { title: "z", kind: "generic", owner: "customer" },
      position: { x: 0, y: 0 },
      width: 360,
      height: 500,
    },
    leaf("n", "z", 150, 150),
    leaf("a", "z", 200, 375),
    leaf("b", undefined, 800, 575),
  ];
  const bump = [
    { x: 300, y: 400 },
    { x: 340, y: 400 },
    { x: 340, y: 200 },
    { x: 400, y: 200 },
    { x: 400, y: 600 },
    { x: 800, y: 600 },
  ];
  const edges = [
    flow("a", "b"),
    flow("c", "d", { kind: "control" }), // across the climb, which tidy removes
    flow("e", "f", { kind: "control" }), // across the last stretch, which tidy keeps
  ];
  const routes = routesOf([
    ["a->b", bump],
    [
      "c->d",
      [
        { x: 320, y: 300 },
        { x: 480, y: 300 },
      ],
    ],
    [
      "e->f",
      [
        { x: 600, y: 500 },
        { x: 600, y: 700 },
      ],
    ],
  ]);
  const before = withRouteHops(edges, routes);
  assert.deepEqual(before.get("c->d").hops, [
    { x: 340, y: 300 },
    { x: 400, y: 300 },
  ]);
  const { routes: tidy, tidied } = tidyRoutes(nodes, edges, before);
  assert.deepEqual(tidied, ["a->b"]);
  const after = withRouteHops(edges, tidy);
  assert.equal(after.get("c->d").hops, undefined, "stale hops are dropped");
  assert.equal("hops" in after.get("c->d"), false);
  assert.deepEqual(after.get("e->f").hops, [{ x: 600, y: 600 }]);
  assert.deepEqual(after.get("a->b").points, tidy.get("a->b").points);
});

/** Every flow's stored hops, by id. */
const storedHops = (edges) =>
  new Map(
    edges
      .filter((e) => e.data?.route?.hops)
      .map((e) => [e.id, e.data.route.hops]),
  );

/** The editor's (and viewer's) layout path on a text, nodes sized as the canvas measures them. */
async function laidOutEdges(source, direction) {
  const compiled = compileText(source);
  assert.equal(compiled.ok, true);
  const nodes = compiled.graph.nodes.map((n) => {
    const width = n.type === "arch/note" ? 224 : (n.width ?? 150);
    const height = n.type === "arch/note" ? 72 : (n.height ?? 80);
    return { ...n, width, height, measured: { width, height } };
  });
  const result = await layoutDiagram(nodes, compiled.graph.edges, {
    direction,
    noteAnchors: compiled.view.noteAnchors,
    collapse: compiled.view.collapsed,
  });
  return result.edges;
}

// The inputs with crossings at the canvas's node sizes (integration-patterns, the viewer parity
// fixture, crosses nothing in TB at these sizes).
for (const [fixture, direction] of [
  ["scripts/tests/fixtures/integration-patterns.yaml", "LR"],
])
  test(`viewer parity ${fixture.split("/").pop()} ${direction}: the published text lays out and draws the same hops`, async () => {
    const text = readFileSync(`${root}${fixture}`, "utf8");
    const authored = storedHops(await laidOutEdges(text, direction));
    const published = storedHops(
      await laidOutEdges(sanitizePublishedText(text), direction),
    );
    assert.ok(authored.size > 0, "the fixture has crossings");
    assert.deepEqual(published, authored);
    // The drawn paths match too: the renderer draws them from the route data alone.
    const drawn = (edges) =>
      edges
        .filter((e) => e.data?.route?.hops)
        .map((e) => [
          e.id,
          hoppedOrthogonalPath(e.data.route.points, 8, e.data.route.hops),
        ]);
    const authoredPaths = drawn(await laidOutEdges(text, direction));
    assert.ok(authoredPaths.every(([, d]) => d.includes(" A 4 4 0 0 ")));
    assert.deepEqual(
      drawn(await laidOutEdges(sanitizePublishedText(text), direction)),
      authoredPaths,
    );
  });
