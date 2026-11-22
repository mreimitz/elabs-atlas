// DG-427 — a two-way marketecture arrow between neighbours keeps a minimum length: the gap it
// crosses widens until the arrow is BOTH_ARROW_MIN long, counting the padding between each end
// and the gap, so its two heads never overlap. One-way arrows lay out as before; a pinned gap
// stays as written.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compileText } = await load("state/compile-text.ts");
const lg = await load("layout/families/lane-grid.ts");
const K = lg.LANE_GRID_METRICS;
const HEAD = 9; // mk-arrow-edge.tsx draws a 9 px head on each end

const mk = (body) => `diagram: "2"\nkind: marketecture\n${body}`;
const length = (points) =>
  points
    .slice(1)
    .reduce(
      (s, p, i) => s + Math.hypot(p.x - points[i].x, p.y - points[i].y),
      0,
    );
const compiled = (text) => {
  const result = compileText(text);
  assert.deepEqual(
    result.issues.filter((i) => i.severity === "error").map((i) => i.code),
    [],
  );
  return result.graph;
};
const route = (graph, id) => graph.edges.find((e) => e.id === id).data.route;
const box = (graph, id) => {
  const n = graph.nodes.find((node) => node.id === id);
  return { ...n.position, ...n.measured, w: n.width, h: n.height };
};

const STACKED = (arrow) =>
  mk(`regions:
  - { type: row, id: r1, children: [{ id: a, label: A }] }
  - { type: row, id: r2, children: [{ id: b, label: B }] }
arrows:
  - ${arrow}
`);
const SIDE = (arrow) =>
  mk(`regions:
  - type: row
    children:
      - { id: a, label: A }
      - { id: b, label: B }
arrows:
  - ${arrow}
`);
const BANDS = (arrow) =>
  mk(`regions:
  - { type: band, id: top, title: Top, children: [{ id: a, label: A }] }
  - { type: band, id: bottom, title: Bottom, children: [{ id: b, label: B }] }
arrows:
  - ${arrow}
`);

test("a two-way arrow between neighbours is at least BOTH_ARROW_MIN long, heads clear of each other", () => {
  assert.ok(K.BOTH_ARROW_MIN >= 2 * HEAD + 16, "room for a line between heads");
  for (const [name, doc, arrow, id] of [
    ["stacked rows", STACKED, "a <-> b", "a->b"],
    ["tiles side by side", SIDE, "a <-> b", "a->b"],
    [
      "adjacent bands, region to region",
      BANDS,
      "top <-> bottom",
      "top->bottom",
    ],
    ["object form", STACKED, "{ from: a, to: b, direction: both }", "a->b"],
  ]) {
    const { points } = route(compiled(doc(arrow)), id);
    assert.ok(
      length(points) >= K.BOTH_ARROW_MIN,
      `${name}: ${length(points)} px`,
    );
  }
});

test("only the gap the arrow crosses grows; padding around the ends counts toward the length", () => {
  // Tiles in two bands: 16 px band padding on each side plus the 16 px gap is already 48 px,
  // more than the minimum, so the two-way arrow lays out exactly as the one-way one.
  const TILES_IN_BANDS = (arrow) =>
    mk(`regions:
  - { type: band, id: top, children: [{ id: a, label: A }] }
  - { type: band, id: bottom, children: [{ id: b, label: B }] }
arrows:
  - ${arrow}
`);
  const one = compiled(TILES_IN_BANDS("a -> b"));
  const two = compiled(TILES_IN_BANDS("a <-> b"));
  assert.deepEqual(route(two, "a->b").points, route(one, "a->b").points);
  assert.deepEqual(box(two, "b"), box(one, "b"));
  assert.ok(length(route(two, "a->b").points) >= K.BOTH_ARROW_MIN);
  // Stacked rows: only the gap between the rows grows, to exactly the minimum.
  const before = compiled(STACKED("a -> b"));
  const after = compiled(STACKED("a <-> b"));
  assert.equal(length(route(before, "a->b").points), 16, "row gap 16");
  assert.equal(length(route(after, "a->b").points), K.BOTH_ARROW_MIN);
  // The sheet fits the drawing, so the rows give up the extra 24 px; the first stays in place.
  const [a0, a1] = [box(before, "a"), box(after, "a")];
  assert.deepEqual(
    [a1.x, a1.y, a1.w],
    [a0.x, a0.y, a0.w],
    "the first row stays",
  );
});

test("one-way arrows and arrows that are not between neighbours lay out as before", () => {
  const plain = compiled(STACKED("a -> b"));
  const none = compiled(
    mk(`regions:
  - { type: row, id: r1, children: [{ id: a, label: A }] }
  - { type: row, id: r2, children: [{ id: b, label: B }] }
`),
  );
  assert.deepEqual(
    box(plain, "b"),
    box(none, "b"),
    "a one-way arrow reserves nothing",
  );
  // Rows 1 and 3: not neighbours, so no gap is widened.
  const THREE = (arrow) =>
    mk(`regions:
  - { type: row, id: r1, children: [{ id: a, label: A }] }
  - { type: row, id: r2, children: [{ id: m, label: M }] }
  - { type: row, id: r3, children: [{ id: b, label: B }] }
arrows:
  - ${arrow}
`);
  assert.deepEqual(
    box(compiled(THREE("a <-> b")), "b"),
    box(compiled(THREE("a -> b")), "b"),
  );
});

test("a pinned gap stays as written", () => {
  const doc = (gaps) => ({
    root: {
      item: "region",
      type: "stack",
      id: "s",
      ...(gaps ? { gaps } : {}),
      children: [
        {
          item: "region",
          type: "row",
          id: "r1",
          children: [{ item: "tile", id: "a", label: "A" }],
        },
        {
          item: "region",
          type: "row",
          id: "r2",
          children: [{ item: "tile", id: "b", label: "B" }],
        },
      ],
    },
    arrows: [{ id: "a->b", from: "a", to: "b", direction: "both" }],
  });
  const gapOf = (layout) => {
    const r1 = layout.regions.find((r) => r.id === "r1").rect;
    const r2 = layout.regions.find((r) => r.id === "r2").rect;
    return r2.y - (r1.y + r1.height);
  };
  assert.equal(gapOf(lg.layoutLaneGrid(doc())), K.BOTH_ARROW_MIN);
  assert.equal(gapOf(lg.layoutLaneGrid(doc([8]))), 8);
});
