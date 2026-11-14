/**
 * DG-118, unit level: a zone floor is only true for the layout run that produced it.
 *
 * 118-A pinned the old behaviour here (both tests passed then): `keepFloors`
 * (src/nodes/use-zone-autofit.ts) kept the previous floor of any folded or hidden zone without
 * asking whether the band that produced it still existed, and `fitZones` then sized that zone
 * to the kept floor (382 px) instead of its content (a one-node zone, 148 px): the
 * "400 px single-node zone". 118-B changed both on purpose:
 *  - every `ZoneFloors` map carries `run` (`floorRun`: direction plus every node's id, parent,
 *    type and written zone direction, folded or not) and `bands` (each floor's band members);
 *  - `keepFloors` keeps a previous floor only for a zone folded in the same run, while its band
 *    still stands (every member there, none hidden unless all are);
 *  - `fitZones` ignores a floor whose band no longer stands, so a zone is
 *    max(header, content, current floor).
 * The two 118-A characterization tests are replaced by the tests below, which assert the
 * opposite outcome for the same inputs (named "was: ...").
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { fitZones, keepFloors } = await server.ssrLoadModule(
  `${root}src/nodes/use-zone-autofit.ts`,
);

const zone = (id, extra = {}) => ({
  id,
  type: "arch/zone",
  position: { x: 0, y: 0 },
  width: 200,
  height: 120,
  data: { title: id, owner: "customer", ...extra.data },
  ...extra.node,
});
const leaf = (id, parentId) => ({
  id,
  parentId,
  type: "arch/node",
  position: { x: 16, y: 60 },
  measured: { width: 160, height: 72 },
  data: { title: id },
});

const { floorRun, zoneFloorsOf } = await server.ssrLoadModule(
  `${root}src/nodes/use-zone-autofit.ts`,
);
const { layoutDiagram, relayoutVisible } = await server.ssrLoadModule(
  `${root}src/layout/layout-from-spec.ts`,
);
const { foldZone, unfoldZone } = await server.ssrLoadModule(
  `${root}src/layout/zone-folds.ts`,
);

const heightOf = (nodes, id) => nodes.find((n) => n.id === id).height;
// The one-node zone's own need: a 72 px leaf at y 60 plus the 16 px padding.
const CONTENT = 60 + 72 + 16;
// `returns` was banded with a tall sibling: its floor is the sibling's height.
const band = (run, members = ["returns", "tall"]) =>
  zoneFloorsOf(
    members.map((id) => [id, { height: 382 }]),
    run,
    new Map(members.map((id) => [id, members])),
  );
const estate = ({ returns = {}, tall = {} } = {}) => [
  zone("returns", { node: returns }),
  leaf("r1", "returns"),
  zone("tall", { node: tall }),
  leaf("t1", "tall"),
];
const folded = { data: { collapsed: true } };

test("was: keepFloors kept a hidden zone's floor from any layout; now a floor from an earlier run is dropped", () => {
  // 118-A pinned: kept { height: 382 }. The layout that gave the floor (run-1) is not the one
  // on the canvas (run-2: an edit, a direction change), so its band says nothing any more.
  const kept = keepFloors(
    zoneFloorsOf([], "run-2", new Map()),
    band("run-1"),
    estate({ returns: { hidden: true } }),
  );
  assert.equal(kept.has("returns"), false);
  assert.equal(kept.run, "run-2");
});

test("was: fitZones sized a zone to a stale floor (382 px); now it is max(header, content)", () => {
  // 118-A pinned: 382 px for 148 px of content. The stale floor is dropped by keepFloors, and
  // the zone comes back at its content once unfolded.
  const stale = keepFloors(
    zoneFloorsOf([], "run-2", new Map()),
    band("run-1"),
    estate({ returns: { hidden: true } }),
  );
  const fitted = fitZones(estate(), undefined, undefined, stale);
  assert.equal(heightOf(fitted, "returns"), CONTENT);
  assert.equal(heightOf(fitZones(estate()), "returns"), CONTENT);
});

test("a floor survives a fold within the same run while its band stands", () => {
  // Fold `returns` on the canvas: its relayout has no band (one expanded peer), but the same
  // run keeps its floor, so the unfold, restored at the band size, is not refitted smaller.
  const kept = keepFloors(
    zoneFloorsOf([], "run-1", new Map()),
    band("run-1"),
    estate({ returns: folded }),
  );
  assert.deepEqual(kept.get("returns"), { height: 382 });
  assert.deepEqual(kept.bands.get("returns"), ["returns", "tall"]);
  assert.equal(
    heightOf(fitZones(estate(), undefined, undefined, kept), "returns"),
    382,
  );
  // Both members folded away inside their parent come back as one: the band still stands.
  const both = keepFloors(
    zoneFloorsOf([], "run-1", new Map()),
    band("run-1"),
    estate({ returns: { hidden: true }, tall: { hidden: true } }),
  );
  assert.deepEqual([...both.keys()].sort(), ["returns", "tall"]);
});

test("a floor is dropped when a band member is hidden or deleted", () => {
  const same = zoneFloorsOf([], "run-1", new Map());
  // `tall` hidden while `returns` is only collapsed: the band no longer stands.
  const hidden = estate({ returns: folded, tall: { hidden: true } });
  assert.equal(keepFloors(same, band("run-1"), hidden).has("returns"), false);
  // `tall` deleted by an edit of the same structure otherwise.
  const deleted = estate({ returns: folded }).filter(
    (n) => n.id !== "tall" && n.parentId !== "tall",
  );
  assert.equal(keepFloors(same, band("run-1"), deleted).has("returns"), false);
  // A shown zone's floor is not kept either (the next layout's floors are the truth).
  assert.equal(keepFloors(same, band("run-1"), estate()).size, 0);
  // fitZones ignores a current floor whose band lost a member since that layout.
  const shown = estate({ tall: { hidden: true } });
  assert.equal(
    heightOf(fitZones(shown, undefined, undefined, band("run-1")), "returns"),
    CONTENT,
  );
});

test("a zone never exceeds max(header, content) without a current floor", () => {
  const plain = fitZones(estate());
  const width = plain.find((n) => n.id === "returns").width;
  for (const floors of [
    keepFloors(
      zoneFloorsOf([], "run-2", new Map()),
      band("run-1"),
      estate({ returns: folded }),
    ),
    band("run-1", ["returns", "gone"]),
  ]) {
    const zoneBox = fitZones(estate(), undefined, undefined, floors).find(
      (n) => n.id === "returns",
    );
    assert.deepEqual([zoneBox.width, zoneBox.height], [width, CONTENT]);
  }
});

// Layout level: the run identity of real `layered` layouts (the peer bands of
// semantic-layout.test.mjs: `dev` with two nodes beside `prod` with three, top to bottom).
const peerNode = (id, parentId, isZone = false) => ({
  id,
  parentId,
  type: isZone ? "arch/zone" : "arch/service",
  data: isZone
    ? { title: id, kind: "generic", owner: "customer" }
    : { title: id },
  position: { x: 0, y: 0 },
  width: 120,
  height: 80,
  measured: { width: 120, height: 80 },
});
const flow = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "data" },
});
const peers = (withProd = true) => ({
  nodes: [
    peerNode("users"),
    peerNode("estate", undefined, true),
    peerNode("dev", "estate", true),
    peerNode("d1", "dev"),
    peerNode("d2", "dev"),
    ...(withProd
      ? [
          peerNode("prod", "estate", true),
          peerNode("p1", "prod"),
          peerNode("p2", "prod"),
          peerNode("p3", "prod"),
        ]
      : []),
  ],
  edges: [
    flow("users", "d1"),
    flow("d1", "d2"),
    ...(withProd
      ? [flow("users", "p1"), flow("p1", "p2"), flow("p2", "p3")]
      : []),
  ],
});
const options = { direction: "TB", noteAnchors: {}, collapse: [] };

test("a layout's floors carry its run and band; a fold keeps the run, an edit does not", async () => {
  const first = await layoutDiagram(peers().nodes, peers().edges, options);
  const floor = first.zoneFloors.get("dev")?.height;
  assert.ok(floor, JSON.stringify([...first.zoneFloors]));
  assert.equal(first.zoneFloors.run, floorRun(peers().nodes, "TB"));
  assert.deepEqual(first.zoneFloors.bands.get("dev"), ["dev", "prod"]);
  // A canvas fold of `dev`: same nodes, same run, so its floor is kept for the unfold.
  const fold = foldZone({ nodes: first.nodes, edges: first.edges }, "dev");
  const again = await relayoutVisible(fold.nodes, fold.edges, options);
  assert.equal(again.zoneFloors.run, first.zoneFloors.run);
  assert.equal(
    keepFloors(again.zoneFloors, first.zoneFloors, again.nodes).get("dev")
      ?.height,
    floor,
  );
  // The same fold after an edit deleted `prod` (another run): the floor is gone, and the
  // unfolded `dev` is its content, not the deleted sibling's height.
  const edited = peers(false);
  const editedFirst = await layoutDiagram(edited.nodes, edited.edges, options);
  const editedFold = foldZone(
    { nodes: editedFirst.nodes, edges: editedFirst.edges },
    "dev",
  );
  const later = await relayoutVisible(
    editedFold.nodes,
    editedFold.edges,
    options,
  );
  assert.notEqual(later.zoneFloors.run, first.zoneFloors.run);
  const kept = keepFloors(later.zoneFloors, first.zoneFloors, later.nodes);
  assert.equal(kept.has("dev"), false);
  const unfolded = unfoldZone(
    { nodes: later.nodes, edges: later.edges },
    "dev",
  );
  const fitted = heightOf(
    fitZones(unfolded.nodes, undefined, undefined, kept),
    "dev",
  );
  assert.ok(fitted < floor - 100, JSON.stringify({ fitted, floor }));
  // A direction change is another run too.
  assert.notEqual(floorRun(peers().nodes, "LR"), first.zoneFloors.run);
});

test("characterization: fitZones reads a zone's own width/height before its measured size (DG-118 candidate 2)", () => {
  // A stale `measured` does not leak into a zone: its own size wins (sizeOf), so candidate 2
  // can only come from a leaf child's `measured`, which is what React Flow last drew.
  const nodes = [
    zone("z", {
      node: { width: 200, height: 120, measured: { width: 900, height: 900 } },
    }),
    leaf("k", "z"),
  ];
  const fitted = fitZones(nodes).find((n) => n.id === "z");
  assert.ok(fitted.height < 900 && fitted.width < 900);
});
