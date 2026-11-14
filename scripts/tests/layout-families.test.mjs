// DG-91 D2 — the LayoutFamily registry: a stub family registered for a kind is selected by that
// kind and used by a layout call routed through the registry, `architecture` (and no kind, and a
// kind without a family) stay on `layered`, and the ELK path is the same code and gives the same
// answer (the byte-identical proof is layout-baseline.test.mjs).
import assert from "node:assert/strict";
import { afterEach, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const families = await load("layout/families/index.ts");
const { layeredFamily } = await load("layout/families/layered.ts");
const { sequenceFamily } = await load("layout/families/sequence.ts"); // DG-92
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { familyFor, registerFamily, resetFamilies, layoutWithFamily } = families;

afterEach(() => resetFamilies());

const node = (id, parentId, zone = false) => ({
  id,
  parentId,
  type: zone ? "arch/zone" : "arch/service",
  data: zone
    ? { title: id, kind: "generic", owner: "customer" }
    : { title: id },
  position: { x: 0, y: 0 },
  width: 120,
  height: 80,
  measured: { width: 120, height: 80 },
});
const scene = () => ({
  nodes: [node("zone", undefined, true), node("a", "zone"), node("b", "zone")],
  edges: [
    {
      id: "a->b",
      source: "a",
      target: "b",
      type: "arch/flow",
      sourceHandle: "out:out",
      targetHandle: "in:in",
      data: { kind: "data" },
    },
  ],
});
const options = { direction: "LR", noteAnchors: {}, collapse: [] };
const probe = () => undefined;

/** A family that is not ELK: lays nodes on a row and routes each edge straight. */
const stubFamily = (calls) => ({
  id: "stub-row",
  measure(s) {
    calls.push("measure");
    return new Map(s.nodes.map((n) => [n.id, { width: 10, height: 10 }]));
  },
  async layout(s, sizes) {
    calls.push("layout");
    assert.equal(sizes.get("a").width, 10);
    return {
      nodes: s.nodes.map((n, i) => ({ ...n, position: { x: i * 50, y: 0 } })),
      edges: s.edges,
      engine: "none",
      ms: 0,
    };
  },
  async relayout(s) {
    calls.push("relayout");
    return { nodes: s.nodes, edges: s.edges, engine: "none", ms: 0 };
  },
  route(s, geometry) {
    calls.push("route");
    return geometry.edges.map((e) => ({
      ...e,
      data: { ...e.data, route: "stub" },
    }));
  },
  manual: "reorder",
  axes: { direction: false },
});

// DG-96: the kind without a family is derived (fixtures/stand-in-kind.mjs), not hard-coded: the
// first undrawn kind without its own vocabulary. The cases that need one skip when none is left.
const KIND = STAND_IN;
const needsKind = { skip: KIND ? false : NO_STAND_IN };

test("architecture, no kind and a kind without a family all resolve to layered", (t) => {
  assert.equal(familyFor("architecture"), layeredFamily);
  assert.equal(familyFor(undefined), layeredFamily);
  if (KIND) assert.equal(familyFor(KIND), layeredFamily);
  else t.diagnostic(NO_STAND_IN);
  // DG-92 S4a: sequence ships with its own family, registered by default.
  assert.equal(familyFor("sequence"), sequenceFamily);
  assert.equal(layeredFamily.id, "layered");
  assert.equal(layeredFamily.manual, "free");
  assert.deepEqual(layeredFamily.axes, { direction: true });
});

test(
  "a stub registered for a kind without a family is selected by kind and used by a routed layout call",
  needsKind,
  async () => {
    const calls = [];
    const stub = stubFamily(calls);
    registerFamily(KIND, stub);
    assert.equal(familyFor(KIND), stub);
    assert.equal(familyFor("architecture"), layeredFamily);

    const result = await layoutWithFamily(
      familyFor(KIND),
      scene(),
      options,
      probe,
    );
    assert.deepEqual(calls, ["measure", "layout", "route"]);
    assert.equal(result.engine, "none"); // ELK did not run
    assert.deepEqual(
      result.nodes.map((n) => n.position.x),
      [0, 50, 100],
    );
    assert.equal(result.edges[0].data.route, "stub");
  },
);

test(
  "architecture still goes through ELK, unchanged, while a stub is registered",
  needsKind,
  async () => {
    const calls = [];
    registerFamily(KIND, stubFamily(calls));
    const viaRegistry = await layoutWithFamily(
      familyFor("architecture"),
      scene(),
      options,
      probe,
    );
    const direct = await layoutDiagram(scene().nodes, scene().edges, options);
    assert.deepEqual(calls, []); // the stub was never touched
    assert.equal(viaRegistry.engine, "elk");
    // Same nodes and routed edges as the ELK entry point (`ms` is wall time).
    assert.deepEqual(
      { nodes: viaRegistry.nodes, edges: viaRegistry.edges },
      { nodes: direct.nodes, edges: direct.edges },
    );
    assert.ok(viaRegistry.edges[0].data.route);
  },
);

test("unregister restores what was there, and resetFamilies drops every stub", (t) => {
  const stub = stubFamily([]);
  const other = { ...stubFamily([]), id: "other" };
  if (KIND) {
    const undo = registerFamily(KIND, stub);
    const undoOther = registerFamily(KIND, other);
    undo(); // not the current registration: leaves `other` in place
    assert.equal(familyFor(KIND), other);
    undoOther(); // back to what it replaced
    assert.equal(familyFor(KIND), stub);
    undo();
    assert.equal(familyFor(KIND), layeredFamily);
  } else t.diagnostic(NO_STAND_IN);

  registerFamily("architecture", stub);
  assert.equal(familyFor("architecture"), stub);
  registerFamily("sequence", other);
  resetFamilies();
  assert.equal(familyFor("architecture"), layeredFamily);
  assert.equal(familyFor("sequence"), sequenceFamily);
});
