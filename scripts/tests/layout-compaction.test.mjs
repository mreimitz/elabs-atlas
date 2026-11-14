// Cross-axis compaction of the architecture layout (`src/layout/compaction.ts`): the stack
// that sets a container's extent across the flow slides into free room beside its layer, the
// zone shrinks to its content, routes follow, and the plan trace says so. A move that would
// cost a label its place for too little, or put a label or route over a box, is dropped.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compactLayout } = await load("layout/compaction.ts");
const { NODE_SPACING } = await load("layout/spacing.ts");
const { noteEnvelopes } = await load("layout/note-envelopes.ts");
const { NOTE_GAP } = await load("layout/place-notes.ts");
const { checkDiagramResolved } = await load("server-surface.ts");
const { layoutReport } = await load("layout/layout-report.ts");
// ── The pure function ───────────────────────────────────────────────────────────────────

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
const zone = (id, parentId, x, y, width, height, data = {}) => ({
  id,
  parentId,
  type: "arch/zone",
  data: { title: id, kind: "generic", owner: "customer", ...data },
  position: { x, y },
  width,
  height,
});
const edge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
});

/**
 * A zone in LR: a chain `a -> b` along the top and, in the layer after `b`, a fan of three
 * sinks hanging from `b`'s level downward (ELK's placement), with free room above `b`'s level
 * on the right (the chain's first layer is tall: a nested box `tall` sits under `a`).
 *
 *   tall(60..310)  a(60..110)   b(360..410)   s1(360..410) s2(458..508) s3(556..606)
 */
function fanScene() {
  const nodes = [
    zone("z", undefined, 0, 0, 760, 700),
    leaf("tall", "z", 16, 60, 100, 250),
    leaf("a", "z", 180, 60),
    leaf("b", "z", 330, 360),
    leaf("s1", "z", 480, 360),
    leaf("s2", "z", 480, 360 + 50 + NODE_SPACING),
    leaf("s3", "z", 480, 360 + 2 * (50 + NODE_SPACING)),
  ];
  const edges = [
    edge("a", "b"),
    edge("b", "s1"),
    edge("b", "s2"),
    edge("b", "s3"),
  ];
  const routes = new Map([
    [
      "a->b",
      {
        points: [
          { x: 280, y: 85 },
          { x: 305, y: 85 },
          { x: 305, y: 385 },
          { x: 330, y: 385 },
        ],
      },
    ],
    [
      "b->s1",
      {
        points: [
          { x: 430, y: 385 },
          { x: 480, y: 385 },
        ],
      },
    ],
    [
      "b->s2",
      {
        points: [
          { x: 430, y: 385 },
          { x: 455, y: 385 },
          { x: 455, y: 483 },
          { x: 480, y: 483 },
        ],
      },
    ],
    [
      "b->s3",
      {
        points: [
          { x: 430, y: 385 },
          { x: 455, y: 385 },
          { x: 455, y: 581 },
          { x: 480, y: 581 },
        ],
      },
    ],
  ]);
  return { nodes, edges, routes };
}
const byId = (nodes) => new Map(nodes.map((n) => [n.id, n]));

test("the fan that sets the zone's height slides up into the free room and the zone shrinks", () => {
  const { nodes, edges, routes } = fanScene();
  const out = compactLayout(nodes, edges, routes, { direction: "LR" });
  const n = byId(out.nodes);
  const end = (id) => n.get(id).position.y + n.get(id).height;
  // The tight stack s1, s2, s3 (gaps of NODE_SPACING) moved up as far as the zone gains from
  // it: the zone is now as tall as its tallest column (`tall`, ending at 310), and `b`, the
  // other box that ended at the extent, moved up alongside.
  assert.equal(end("s3"), end("tall"));
  assert.equal(end("b"), end("tall"));
  assert.ok(
    n.get("s1").position.y - 60 < NODE_SPACING / 2,
    "the stack is at the lead, give or take less than the minimum gain",
  );
  assert.equal(
    n.get("s2").position.y - n.get("s1").position.y,
    50 + NODE_SPACING,
    "the stack keeps its gaps",
  );
  // Nothing else moved.
  assert.equal(n.get("a").position.y, 60);
  assert.equal(n.get("tall").position.y, 60);
  // The zone gave up exactly the room its content gave up: s3's old end (606) is now tall's (310).
  assert.equal(n.get("z").height, 700 - (606 - 310));
  assert.deepEqual(
    [
      ...new Set(
        out.moves.map(
          (m) => `${m.container}:${m.ids.join(",")}:${m.direction}`,
        ),
      ),
    ],
    ["z:s1,s2,s3:LR", "z:b:LR"],
  );
  assert.equal(
    out.moves
      .filter((m) => m.ids.includes("s3"))
      .reduce((sum, m) => sum + m.by, 0),
    606 - 310,
  );
});

test("routes follow the boxes: a moved end takes its end segment along and stays orthogonal", () => {
  const { nodes, edges, routes } = fanScene();
  const out = compactLayout(nodes, edges, routes, { direction: "LR" });
  const n = byId(out.nodes);
  const handle = (id, side) => ({
    x: n.get(id).position.x + (side === "left" ? 0 : n.get(id).width),
    y: n.get(id).position.y + n.get(id).height / 2,
  });
  for (const id of ["a->b", "b->s1", "b->s2", "b->s3"]) {
    const points = out.routes.get(id).points;
    const [source, target] = id.split("->");
    assert.deepEqual(
      points[0],
      handle(source, "right"),
      `${id} starts at the source handle`,
    );
    assert.deepEqual(
      points.at(-1),
      handle(target, "left"),
      `${id} ends at the target handle`,
    );
    for (let i = 1; i < points.length; i++)
      assert.ok(
        points[i].x === points[i - 1].x || points[i].y === points[i - 1].y,
        `${id} stays orthogonal: ${JSON.stringify(points)}`,
      );
    assert.ok(
      points.length >= 2 && points.length <= 4,
      `${id} keeps its shape`,
    );
  }
  // `b` and `s3` end up level: the straight route between them stays one segment.
  assert.equal(out.routes.get("b->s3").points.length, 2);
  // A straight route whose target moved gets a step at its middle rather than a diagonal.
  assert.equal(out.routes.get("b->s1").points.length, 4);
  assert.deepEqual(out.touched, new Set(["a->b", "b->s1", "b->s2", "b->s3"]));
});

test("a stack with less than half a node spacing of room stays where ELK put it", () => {
  const { nodes, edges, routes } = fanScene();
  const n = byId(nodes);
  // Only 20 px above s1: not worth a bend.
  n.get("s1").position.y = 80;
  n.get("s2").position.y = 80 + 50 + NODE_SPACING;
  n.get("s3").position.y = 80 + 2 * (50 + NODE_SPACING);
  n.get("b").position.y = 80;
  const out = compactLayout(nodes, edges, routes, { direction: "LR" });
  assert.equal(out.moves.length, 0);
  assert.ok(20 < NODE_SPACING / 2);
  assert.equal(byId(out.nodes).get("s1").position.y, 80);
});

test("a parent compacts with its zone's new size: the zone is compacted on demand", () => {
  const { nodes, edges, routes } = fanScene();
  // The zone sits at the root with a box below it, in its column; the root's extent is that
  // box, which cannot move until the zone above it shrinks.
  const scene = [
    ...nodes,
    leaf("below", undefined, 300, 700 + NODE_SPACING, 100, 50),
  ];
  const out = compactLayout(scene, edges, routes, { direction: "LR" });
  const n = byId(out.nodes);
  assert.equal(n.get("z").height, 700 - (606 - 310), "the zone shrank");
  // `below` was the root's lowest box; once the zone shrank, the root moved it up to the
  // zone's new bottom plus the spacing.
  assert.equal(n.get("below").position.y, n.get("z").height + NODE_SPACING);
  assert.ok(
    out.moves.some((m) => m.container === undefined && m.ids.includes("below")),
  );
});

test("TB: the same rule across the other axis (stacks slide left, zones get narrower)", () => {
  // A wide box in the first layer, then a chain, then a row of three sinks that starts where
  // `b` is, right of the wide box's end.
  const nodes = [
    zone("z", undefined, 0, 0, 800, 400),
    leaf("wide", "z", 16, 60, 250, 50),
    leaf("a", "z", 16, 160),
    leaf("b", "z", 330, 260),
    leaf("s1", "z", 330, 340, 100, 40),
    leaf("s2", "z", 330 + 100 + NODE_SPACING, 340, 100, 40),
    leaf("s3", "z", 330 + 2 * (100 + NODE_SPACING), 340, 100, 40),
  ];
  const edges = [
    edge("a", "b"),
    edge("b", "s1"),
    edge("b", "s2"),
    edge("b", "s3"),
  ];
  const routes = new Map(
    edges.map((e) => [
      e.id,
      {
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 10 },
        ],
      },
    ]),
  );
  const out = compactLayout(nodes, edges, routes, { direction: "TB" });
  const n = byId(out.nodes);
  const right = (id) => n.get(id).position.x + n.get(id).width;
  // The row slid left until its end met the next end (b's); with less than the minimum gain
  // of room left before the lead, neither it nor `b` moves further.
  assert.equal(right("s3"), right("b"));
  assert.equal(right("b"), 430);
  assert.ok(n.get("s1").position.x - 16 < NODE_SPACING / 2);
  assert.equal(
    n.get("z").width,
    800 - (330 + 2 * (100 + NODE_SPACING) + 100 - 430),
  );
  assert.ok(out.moves.every((m) => m.direction === "TB"));
});

test("a zone with an arrangement, a manually sized zone and a peer-band member keep ELK's placement", () => {
  const { nodes, edges, routes } = fanScene();
  const fixed = compactLayout(nodes, edges, routes, {
    direction: "LR",
    fixed: new Set(["z"]),
  });
  assert.equal(fixed.moves.length, 0);
  const manual = compactLayout(
    nodes.map((n) =>
      n.id === "z" ? { ...n, data: { ...n.data, sizing: "manual" } } : n,
    ),
    edges,
    routes,
    { direction: "LR" },
  );
  assert.equal(manual.moves.length, 0);
  // A band member keeps the band's extent, and is not compacted for a parent's sake.
  const banded = compactLayout(nodes, edges, routes, {
    direction: "LR",
    keepExtent: new Set(["z"]),
  });
  assert.equal(byId(banded.nodes).get("z").height, 700);
  assert.equal(banded.moves.length, 0);
});

const checked = async (text) => {
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(result.spec, "compiles");
  return result;
};

test("a compaction that would cost a label its place for little is dropped and traced", async () => {
  // Five boxes, no zones: moving Bravo and Delta up beside the note saves a third of the
  // height, but Delta's three-line label (`Both ways`, protocol, schedule) then finds no
  // place beside the short route: the layout before stands.
  const text = `diagram: "1"
title: Flows
nodes:
  - id: a
    title: Alpha
    subtitle: First system
  - id: b
    title: Bravo
  - id: c
    title: Charlie
  - id: d
    title: Delta
  - id: n1
    type: note
    title: Remember
flows:
  - a -> b: { label: Forward call, style: dashed }
  - a <- c: { label: Answer back, style: dotted }
  - a <-> d: { label: Both ways, protocol: HTTPS 443, schedule: nightly }
  - b -> c: { label: A very long label that the numbered mode lists under the drawing, labelMode: numbered }
`;
  const report = await layoutReport(await checked(text), {
    labelGrowth: false,
  });
  const rules = report.trace.map((e) => e.rule);
  assert.ok(rules.includes("compaction.dropped"), rules.join(", "));
  assert.ok(!rules.includes("compaction.stack"));
  const entry = report.trace.find((e) => e.rule === "compaction.dropped");
  assert.match(entry.detail, /not compacted/);
  // Delta keeps its label beside the route (the only numbered label is the written one).
  const numbered = report.trace.filter((e) => e.rule === "labels.fallback");
  assert.equal(numbered.length, 0, JSON.stringify(numbered));
});

test("a note reserves room on its side only: a noted node's envelope is not mirrored", () => {
  // `noteEnvelopes` hands ELK the anchor inflated by its notes. In LR the note goes below the
  // anchor: the envelope is the box plus one note and one gap, with the anchor at its top and
  // its handles at the real box's side middles; in TB the note goes right of it.
  const anchor = leaf("c", "z", 0, 0, 120, 72);
  const note = {
    id: "note:0",
    parentId: "z",
    type: "arch/note",
    data: {},
    position: { x: 0, y: 0 },
    width: 100,
    height: 40,
    measured: { width: 100, height: 40 },
  };
  const nodes = [
    zone("z", undefined, 0, 0, 400, 300),
    leaf("b", "z", 0, 0, 120, 72),
    anchor,
    note,
  ];
  for (const [direction, grown, same] of [
    ["LR", "height", "width"],
    ["TB", "width", "height"],
  ]) {
    const envelopes = noteEnvelopes(nodes, { "note:0": "c" }, direction);
    const planned = envelopes.plan(envelopes.main);
    const c = planned.find((n) => n.id === "c");
    const box = { width: 120, height: 72 };
    const cross = direction === "LR" ? 40 : 100;
    assert.equal(
      c[grown],
      box[grown] + cross + NOTE_GAP,
      `${direction}: one note and one gap`,
    );
    assert.equal(c[same], box[same]);
    const handle = envelopes.layoutHandle(
      "c",
      direction === "LR" ? "left" : "top",
    );
    assert.deepEqual(
      handle,
      direction === "LR"
        ? { id: "left", side: "left", x: 0, y: 36 }
        : { id: "top", side: "top", x: 60, y: 0 },
      `${direction}: the handle stays at the real box's side middle`,
    );
  }
});
