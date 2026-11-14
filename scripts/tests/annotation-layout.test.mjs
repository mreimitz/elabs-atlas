import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { layoutDiagram, layoutManual, relayoutVisible } =
  await server.ssrLoadModule("/src/layout/layout-from-spec.ts");
const { foldZone, unfoldZone } = await server.ssrLoadModule(
  "/src/layout/zone-folds.ts",
);
const node = (
  id,
  parentId,
  width,
  height,
  type = "arch/service",
  data = {},
) => ({
  id,
  parentId,
  type,
  data: {
    title: id,
    ...(type === "arch/zone" ? { kind: "generic", owner: "customer" } : {}),
    ...data,
  },
  position: { x: 0, y: 0 },
  width,
  height,
  measured: { width, height },
});

test("multiple annotations stack beside their anchor without overlapping the following step", async () => {
  const nodes = [
    node("a", undefined, 160, 80),
    node("b", undefined, 160, 80),
    node("note:0", undefined, 224, 180, "arch/note"),
    node("note:1", undefined, 224, 96, "arch/note"),
  ];
  const noteAnchors = { "note:0": "a", "note:1": "a" };
  const result = await layoutDiagram(nodes, [edge("a", "b")], {
    direction: "TB",
    noteAnchors,
    collapse: [],
  });
  const b = boxes(result.nodes);
  near(b.get("note:0").x, b.get("note:1").x, "annotation column");
  near(b.get("note:0").y, b.get("a").y, "first annotation top");
  assert.ok(
    b.get("note:1").y >= b.get("note:0").y + b.get("note:0").height + 20,
  );
  clearNotes(result, noteAnchors);
});

test("annotation direction follows its enclosing zone rather than the root", async () => {
  const nodes = [
    node("z", undefined, 100, 100, "arch/zone", { direction: "LR" }),
    node("a", "z", 160, 80),
    node("b", "z", 160, 80),
    node("note:a", "z", 224, 120, "arch/note"),
  ];
  const noteAnchors = { "note:a": "a" };
  const result = await layoutDiagram(nodes, [edge("a", "b")], {
    direction: "TB",
    noteAnchors,
    collapse: [],
  });
  const b = boxes(result.nodes);
  near(b.get("note:a").x, b.get("a").x, "LR annotation left");
  assert.ok(b.get("note:a").y > b.get("a").y + b.get("a").height);
  clearNotes(result, noteAnchors);
});

test("notes on expanded and collapsed zones remain beside that zone and keep their authored parent", async () => {
  const nodes = [
    node("outer", undefined, 100, 100, "arch/zone"),
    node("z", "outer", 100, 100, "arch/zone"),
    node("a", "z", 160, 80),
    node("b", "outer", 160, 80),
    node("note:z", "outer", 224, 120, "arch/note"),
    node("note:a", "z", 224, 90, "arch/note"),
  ];
  const noteAnchors = { "note:z": "z", "note:a": "a" };
  for (const collapse of [[], ["z"]]) {
    const result = await layoutDiagram(nodes, [edge("a", "b")], {
      direction: "TB",
      noteAnchors,
      collapse,
    });
    assert.equal(result.engine, "elk");
    const b = boxes(result.nodes);
    near(b.get("note:z").y, b.get("z").y, "zone annotation top");
    assert.ok(b.get("note:z").x > b.get("z").x + b.get("z").width);
    assert.equal(result.nodes.find((n) => n.id === "note:z").parentId, "outer");
    if (collapse.length)
      assert.equal(result.nodes.find((n) => n.id === "note:a").hidden, true);
    else clearNotes(result, noteAnchors);
  }
});

test("absent and unavailable note anchors preserve the no-annotation layout", async () => {
  const nodes = [node("a", undefined, 160, 80), node("b", undefined, 160, 80)];
  const edges = [edge("a", "b")];
  const base = await layoutDiagram(nodes, edges, {
    direction: "TB",
    noteAnchors: {},
    collapse: [],
  });
  const missing = await layoutDiagram(nodes, edges, {
    direction: "TB",
    noteAnchors: { missing: "a" },
    collapse: [],
  });
  assert.deepEqual(missing.nodes, base.nodes);
  assert.deepEqual(missing.edges, base.edges);
});

test("manual layout retains authored component positions and the existing beside-right note policy", () => {
  const nodes = [
    node("a", undefined, 160, 80),
    node("note:a", undefined, 224, 90, "arch/note"),
  ];
  nodes[0].position = { x: 120, y: 200 };
  const result = layoutManual(nodes, [], {
    direction: "LR",
    noteAnchors: { "note:a": "a" },
    collapse: [],
  });
  assert.equal(result.engine, "none");
  assert.deepEqual(result.nodes[0].position, { x: 120, y: 200 });
  assert.deepEqual(result.nodes[1].position, { x: 304, y: 200 });
});

test("named composite handles route from their real coordinates around annotations", async () => {
  const nodes = [
    node("a", undefined, 240, 118, "arch/composite", { ports: ["rfc"] }),
    node("b", undefined, 160, 80),
    node("note:a", undefined, 224, 180, "arch/note"),
  ];
  const connection = { ...edge("a", "b"), sourceHandle: "out:inner:rfc" };
  connection.data.innerSource = "rfc";
  const noteAnchors = { "note:a": "a" };
  const result = await layoutDiagram(nodes, [connection], {
    direction: "TB",
    noteAnchors,
    collapse: [],
    handleAnchors: new Map([
      [
        "a",
        new Map([
          [
            "out:inner:rfc",
            { id: "out:inner:rfc", side: "right", x: 240, y: 38 },
          ],
        ]),
      ],
    ]),
  });
  clearNotes(result, noteAnchors);
  const b = boxes(result.nodes),
    start = result.edges[0].data.route.points[0];
  near(start.x, b.get("a").x + 240, "named port x");
  near(start.y, b.get("a").y + 38, "named port y");
});

test("annotated zone routes attach to real borders and do not retain virtual endpoints", async () => {
  const nodes = [
    node("z", undefined, 100, 100, "arch/zone"),
    node("a", "z", 160, 80),
    node("b", undefined, 160, 80),
    node("note:z", undefined, 224, 120, "arch/note"),
  ];
  const connection = edge("z", "b");
  connection.data.floating = true;
  const noteAnchors = { "note:z": "z" };
  const result = await layoutDiagram(nodes, [connection], {
    direction: "TB",
    noteAnchors,
    collapse: [],
  });
  clearNotes(result, noteAnchors);
  const zone = boxes(result.nodes).get("z"),
    route = result.edges[0].data.route,
    start = route.points[0];
  assert.ok(
    Math.min(
      Math.abs(start.x - zone.x),
      Math.abs(start.x - zone.x - zone.width),
      Math.abs(start.y - zone.y),
      Math.abs(start.y - zone.y - zone.height),
    ) < 1,
    "route starts on the actual zone border",
  );
  assert.ok(!route.via?.source?.startsWith("__annotation"));
  assert.ok(!route.via?.target?.startsWith("__annotation"));
});

test("repeated collapse and expansion restores annotation geometry without accumulating space", async () => {
  const f = target(),
    options = { direction: "TB", noteAnchors: f.noteAnchors };
  let graph = await layoutDiagram(f.nodes, f.edges, {
    ...options,
    collapse: [],
  });
  const baseline = boxes(graph.nodes);
  for (let i = 0; i < 2; i++) {
    graph = foldZone(graph, "caller");
    graph = await relayoutVisible(graph.nodes, graph.edges, options);
    assert.equal(graph.nodes.find((n) => n.id === "note:0").hidden, true);
    graph = unfoldZone(graph, "caller");
    graph = await relayoutVisible(graph.nodes, graph.edges, options);
    for (const [id, box] of boxes(graph.nodes)) {
      const original = baseline.get(id);
      for (const key of ["x", "y", "width", "height"])
        near(box[key], original[key], `${id} ${key} remains stable`);
    }
  }
});
const edge = (source, target) => ({
  id: `${source}->${target}`,
  source,
  target,
  type: "arch/flow",
  sourceHandle: "out:out",
  targetHandle: "in:in",
  data: { kind: "request", protocol: "SAP RFC" },
});
const target = () => ({
  nodes: [
    node("caller", undefined, 100, 100, "arch/zone", { direction: "TB" }),
    node("sap", undefined, 100, 100, "arch/zone"),
    node("application", "caller", 240, 92),
    node("connector", "caller", 240, 118),
    node("function", "sap", 240, 118),
    node("note:0", "caller", 224, 72, "arch/note"),
    node("note:1", "caller", 224, 108, "arch/note"),
    node("note:2", "sap", 224, 108, "arch/note"),
  ],
  edges: [edge("application", "connector"), edge("connector", "function")],
  noteAnchors: {
    "note:0": "application",
    "note:1": "connector",
    "note:2": "function",
  },
});
const boxes = (nodes) => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return new Map(
    nodes.map((n) => {
      let { x, y } = n.position;
      for (
        let parent = byId.get(n.parentId);
        parent;
        parent = byId.get(parent.parentId)
      ) {
        x += parent.position.x;
        y += parent.position.y;
      }
      return [n.id, { x, y, width: n.width, height: n.height }];
    }),
  );
};
const near = (a, b, reason) =>
  assert.ok(Math.abs(a - b) < 1, `${reason}: ${a} vs ${b}`);
const overlap = (a, b) =>
  a.x < b.x + b.width - 0.1 &&
  a.x + a.width > b.x + 0.1 &&
  a.y < b.y + b.height - 0.1 &&
  a.y + a.height > b.y + 0.1;
function clearNotes(result, noteAnchors) {
  const b = boxes(result.nodes);
  for (const id of Object.keys(noteAnchors)) {
    const note = b.get(id);
    for (const n of result.nodes.filter(
      (n) => !n.hidden && n.type !== "arch/zone" && n.id !== id,
    ))
      assert.equal(overlap(note, b.get(n.id)), false, `${id} overlaps ${n.id}`);
    for (const e of result.edges.filter((e) => !e.hidden)) {
      const route = e.data?.route;
      assert.ok(route, `${e.id} keeps a route`);
      if (route.label)
        assert.equal(
          overlap(note, route.label),
          false,
          `${id} overlaps ${e.id} label`,
        );
      for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1],
          z = route.points[i];
        const segment = {
          x: Math.min(a.x, z.x),
          y: Math.min(a.y, z.y),
          width: Math.max(0.2, Math.abs(a.x - z.x)),
          height: Math.max(0.2, Math.abs(a.y - z.y)),
        };
        assert.equal(overlap(note, segment), false, `${e.id} crosses ${id}`);
      }
    }
    const parent = result.nodes.find((n) => n.id === id).parentId;
    if (parent) {
      const zone = b.get(parent);
      assert.ok(
        note.x >= zone.x &&
          note.y >= zone.y &&
          note.x + note.width <= zone.x + zone.width + 1 &&
          note.y + note.height <= zone.y + zone.height + 1,
        `${id} stays within ${parent}`,
      );
    }
  }
}

test("SAP-style top-down chain keeps its main axis and a top-aligned annotation column across zones", async () => {
  const f = target();
  const result = await layoutDiagram(f.nodes, f.edges, {
    direction: "TB",
    noteAnchors: f.noteAnchors,
    collapse: [],
  });
  assert.equal(result.engine, "elk");
  const b = boxes(result.nodes);
  assert.ok(
    b.get("caller").width <= 584,
    "caller does not retain an unused mirror annotation column",
  );
  for (const id of ["connector", "function"])
    near(b.get(id).x, b.get("application").x, `${id} stays on the main axis`);
  for (const [id, anchor] of Object.entries(f.noteAnchors)) {
    near(b.get(id).y, b.get(anchor).y, `${id} aligns with its anchor`);
    near(b.get(id).x, b.get("note:0").x, `${id} stays in the note column`);
    assert.ok(b.get(id).x >= b.get(anchor).x + b.get(anchor).width + 20);
  }
  clearNotes(result, f.noteAnchors);
  assert.deepEqual(
    result.nodes.map((n) => [n.id, n.parentId]),
    f.nodes.map((n) => [n.id, n.parentId]),
  );
  assert.deepEqual(
    result.edges.map((e) => e.id),
    f.edges.map((e) => e.id),
  );
});

for (const direction of ["TB", "LR"]) {
  test(`${direction}: measured tall notes reserve space without changing the main chain's alignment`, async () => {
    const nodes = [
      node("a", undefined, 240, 92),
      node("b", undefined, 160, 118),
      node("c", undefined, 200, 80),
      node("note:a", undefined, 224, 360, "arch/note"),
      node("note:c", undefined, 300, 96, "arch/note"),
    ];
    const edges = [edge("a", "b"), edge("b", "c")];
    const noteAnchors = { "note:a": "a", "note:c": "c" };
    const result = await layoutDiagram(nodes, edges, {
      direction,
      noteAnchors,
      collapse: [],
    });
    assert.equal(result.engine, "elk");
    const b = boxes(result.nodes),
      cross = direction === "TB" ? "x" : "y",
      dim = direction === "TB" ? "width" : "height";
    for (const id of ["b", "c"])
      near(
        b.get("a")[cross] + b.get("a")[dim] / 2,
        b.get(id)[cross] + b.get(id)[dim] / 2,
        `${id} stays aligned`,
      );
    near(
      b.get("note:a")[cross],
      b.get("note:c")[cross],
      "annotations share a rail despite varying anchor sizes",
    );
    clearNotes(result, noteAnchors);
    const again = await layoutDiagram(nodes, edges, {
      direction,
      noteAnchors,
      collapse: [],
    });
    assert.deepEqual(again.nodes, result.nodes);
  });
}
