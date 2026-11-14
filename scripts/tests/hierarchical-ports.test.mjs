// Phase 2: a connection that crosses the border of a zone ELK lays out in a run of its own
// (an arrangement, a changed direction, or a zone directly inside such a zone) is split at
// hierarchical ports (decorateElkGraph) and joined again (collectRoutes). Each case asserts one
// continuous orthogonal route from the real source handle to the real target handle, and that
// ELK was given no edge re-targeted to a zone border.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import ELK from "elkjs/lib/elk.bundled.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
// A live server: runElk imports elkjs on first use, after the module has loaded.
const server = await ssrTestServer(root);
after(() => server.close());
const { runElk } = await server.ssrLoadModule(`${root}src/layout/run-elk.ts`);

/** Run `fn` while recording every graph ELK is given (and optionally replacing `layout`). */
async function recording(fn, replace) {
  const original = ELK.prototype.layout;
  const inputs = [];
  const outputs = [];
  ELK.prototype.layout = function (graph, ...rest) {
    inputs.push(structuredClone(graph));
    const done = replace
      ? replace.call(this, graph, original)
      : original.call(this, graph, ...rest);
    done.then(
      (out) => outputs.push(out),
      () => {},
    );
    return done;
  };
  try {
    return { value: await fn(), inputs, outputs };
  } finally {
    ELK.prototype.layout = original;
  }
}

const leaf = (id, parentId, width = 120, height = 60) => ({
  id,
  parentId,
  type: "arch/service",
  data: {},
  position: { x: 0, y: 0 },
  width,
  height,
  measured: { width, height },
});
const zone = (id, parentId) => ({
  ...leaf(id, parentId, 400, 300),
  type: "arch/zone",
});

/** The layout's groups: every zone that holds a node. */
const groupsOf = (nodes) => {
  const children = new Map();
  for (const n of nodes)
    if (n.parentId)
      children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  return [...children].map(([id, kids]) => ({ id, children: kids }));
};

const FLOW = {
  LR: { source: "right", target: "left" },
  TB: { source: "bottom", target: "top" },
};

/** Lay `nodes`/`edges` out through runElk with handles on every leaf end. */
async function layout(nodes, edges, options) {
  const direction = options.direction;
  const zones = new Set(groupsOf(nodes).map((g) => g.id));
  const handles = new Map(
    edges.map((e) => [
      e.id,
      options.handles?.get(e.id) ?? {
        ...(zones.has(e.source) ? {} : { source: FLOW[direction].source }),
        ...(zones.has(e.target) ? {} : { target: FLOW[direction].target }),
      },
    ]),
  );
  const routing = {
    labels: options.labels ?? new Map(),
    handles,
    zoneMinWidth: options.zoneMinWidth ?? new Map(),
  };
  const { value, inputs, outputs } = await recording(
    () =>
      runElk(nodes, edges, {
        direction,
        zoneDirection: options.zoneDirection ?? new Map(),
        composition: options.composition ?? new Map(),
        groups: groupsOf(nodes),
        routing,
      }),
    options.replace,
  );
  return { result: value, inputs, outputs, handles };
}

/** Absolute boxes of the laid-out nodes. */
function boxes(result) {
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const box = (id) => {
    let x = 0;
    let y = 0;
    for (let n = byId.get(id); n; n = byId.get(n.parentId)) {
      x += n.position.x;
      y += n.position.y;
    }
    const n = byId.get(id);
    return { x, y, width: n.width, height: n.height };
  };
  return new Map(result.nodes.map((n) => [n.id, box(n.id)]));
}

const handlePoint = (b, side) =>
  side === "left"
    ? { x: b.x, y: b.y + b.height / 2 }
    : side === "right"
      ? { x: b.x + b.width, y: b.y + b.height / 2 }
      : side === "top"
        ? { x: b.x + b.width / 2, y: b.y }
        : { x: b.x + b.width / 2, y: b.y + b.height };

const close = (a, b) =>
  Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5;

/** One continuous orthogonal route from the real source handle to the real target handle. */
function assertRoute({ result, handles }, edge) {
  const route = result.routes.get(edge.id);
  assert.ok(route, `${edge.id}: no route`);
  assert.equal(
    route.via,
    undefined,
    `${edge.id}: route stops at a lifted zone`,
  );
  const points = route.points;
  assert.ok(
    points.length >= 2,
    `${edge.id}: route has ${points.length} points`,
  );
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    assert.ok(
      Math.abs(a.x - b.x) <= 0.5 || Math.abs(a.y - b.y) <= 0.5,
      `${edge.id}: segment ${i} is not orthogonal`,
    );
    assert.ok(!close(a, b), `${edge.id}: repeated point ${i}`);
  }
  const at = boxes(result);
  const sides = handles.get(edge.id);
  assert.ok(
    close(points[0], handlePoint(at.get(edge.source), sides.source)),
    `${edge.id}: starts at ${JSON.stringify(points[0])}, not at ${edge.source}'s ${sides.source} handle`,
  );
  assert.ok(
    close(points.at(-1), handlePoint(at.get(edge.target), sides.target)),
    `${edge.id}: ends at ${JSON.stringify(points.at(-1))}, not at ${edge.target}'s ${sides.target} handle`,
  );
  return route;
}

/** No ELK edge ends on a compound node itself (only on leaves or ports). */
function assertNothingLifted(inputs) {
  for (const graph of inputs) {
    const compound = new Set();
    const ports = new Set();
    const edges = [];
    const visit = (n) => {
      if (n.children?.length) compound.add(n.id);
      for (const p of n.ports ?? []) ports.add(p.id);
      edges.push(...(n.edges ?? []));
      for (const c of n.children ?? []) visit(c);
    };
    visit(graph);
    const lifted = edges.filter(
      (e) =>
        !e.id.startsWith("__layout") &&
        [e.sources[0], e.targets[0]].some(
          (end) => !ports.has(end) && compound.has(end),
        ),
    );
    assert.deepEqual(
      lifted.map((e) => e.id),
      [],
      "edges re-targeted to a zone border",
    );
  }
}

/** ELK input ports on compound nodes, i.e. hierarchical ports. */
function hierarchicalPorts(graph) {
  const out = [];
  const visit = (n) => {
    if (n.children?.length)
      out.push(
        ...(n.ports ?? [])
          .filter((p) => !p.id.startsWith("__layout"))
          .map((p) => p.id),
      );
    for (const c of n.children ?? []) visit(c);
  };
  visit(graph);
  return out;
}

for (const direction of ["LR", "TB"]) {
  test(`an edge into a stage of a sequence crosses through ports (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("seq"),
      zone("s1", "seq"),
      leaf("a1", "s1"),
      zone("s2", "seq"),
      leaf("b1", "s2"),
      leaf("b2", "s2"),
    ];
    const edges = [
      { id: "src-b1", source: "src", target: "b1" },
      { id: "a1-b2", source: "a1", target: "b2" },
      { id: "b1-b2", source: "b1", target: "b2" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([["seq", { arrangement: "sequence" }]]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    assert.ok(
      hierarchicalPorts(laid.inputs[0]).includes("seq::in:src-b1"),
      "the sequence zone has a port for the crossing edge",
    );
    // Stage order is kept.
    const at = boxes(laid.result);
    const axis = direction === "LR" ? "x" : "y";
    assert.ok(at.get("s1")[axis] < at.get("s2")[axis]);
  });

  test(`start-aligned stages with crossing edges keep their leading borders aligned (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("seq"),
      zone("s1", "seq"),
      leaf("a1", "s1"),
      leaf("a2", "s1"),
      leaf("a3", "s1"),
      zone("s2", "seq"),
      leaf("b1", "s2"),
      leaf("sink"),
    ];
    const edges = [
      { id: "src-a2", source: "src", target: "a2" },
      { id: "a3-b1", source: "a3", target: "b1" },
      { id: "b1-sink", source: "b1", target: "sink" },
    ];
    const options = {
      direction,
      composition: new Map([
        ["seq", { arrangement: "sequence", align: "start" }],
      ]),
    };
    const laid = await layout(nodes, edges, options);
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const cross = direction === "LR" ? "y" : "x";
    assert.ok(
      Math.abs(at.get("s1")[cross] - at.get("s2")[cross]) <= 0.5,
      `leading borders ${at.get("s1")[cross]} and ${at.get("s2")[cross]}`,
    );
    // Deterministic.
    const again = await layout(nodes, edges, options);
    assert.deepEqual(
      [...again.result.routes].map(([id, r]) => [id, r.points]),
      [...laid.result.routes].map(([id, r]) => [id, r.points]),
    );
  });

  test(`edges into and out of parallel branches cross through ports (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("par"),
      zone("p1", "par"),
      leaf("x1", "p1"),
      leaf("x2", "p1"),
      zone("p2", "par"),
      leaf("y1", "p2"),
      leaf("sink"),
    ];
    const edges = [
      { id: "src-y1", source: "src", target: "y1" },
      { id: "x1-x2", source: "x1", target: "x2" },
      { id: "x2-sink", source: "x2", target: "sink" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([["par", { arrangement: "parallel" }]]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const cross = direction === "LR" ? "y" : "x";
    assert.ok(at.get("p1")[cross] < at.get("p2")[cross], "branches stack");
  });

  test(`an edge reaches a node two direction changes deep (${direction})`, async () => {
    const other = direction === "LR" ? "TB" : "LR";
    const nodes = [
      leaf("src"),
      zone("outer"),
      leaf("o1", "outer"),
      zone("inner", "outer"),
      leaf("deep", "inner"),
      leaf("i2", "inner"),
    ];
    const edges = [
      { id: "src-deep", source: "src", target: "deep" },
      { id: "deep-i2", source: "deep", target: "i2" },
      { id: "o1-deep", source: "o1", target: "deep" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      zoneDirection: new Map([
        ["outer", other],
        ["inner", direction],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    assert.ok(
      ["outer::in:src-deep", "inner::in:src-deep"].every((p) =>
        hierarchicalPorts(laid.inputs[0]).includes(p),
      ),
      "one port per crossed border",
    );
  });

  test(`plain zones directly inside a separate zone are crossed through ports (${direction})`, async () => {
    // Formerly ELK returned the q1a -> q2a edge without a route (the zones are runs of their
    // own inside `sep`), and an edge from a zone nested in q1 needs a port on that zone too.
    const nodes = [
      leaf("src"),
      zone("sep"),
      zone("q1", "sep"),
      leaf("q1a", "q1"),
      zone("q1n", "q1"),
      leaf("q1x", "q1n"),
      zone("q2", "sep"),
      leaf("q2a", "q2"),
      leaf("sink"),
    ];
    const edges = [
      { id: "q1a-q2a", source: "q1a", target: "q2a" },
      { id: "q1x-sink", source: "q1x", target: "sink" },
      { id: "src-q1x", source: "src", target: "q1x" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      zoneDirection: new Map([["sep", direction === "LR" ? "TB" : "LR"]]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    assert.ok(
      hierarchicalPorts(laid.inputs[0]).includes("q1n::out:q1x-sink"),
      "the zone between the end and the run's border has a port",
    );
  });

  test(`a back arrow keeps its authored ends and a continuous route (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("seq"),
      zone("s1", "seq"),
      leaf("a1", "s1"),
      zone("s2", "seq"),
      leaf("b1", "s2"),
    ];
    // Written `src <- b1`: drawn from src to b1, ranked from b1 to src.
    const flow = FLOW[direction];
    const edges = [
      { id: "a1-b1", source: "a1", target: "b1" },
      { id: "back", source: "src", target: "b1", data: { direction: "back" } },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([["seq", { arrangement: "sequence" }]]),
      handles: new Map([
        ["back", { source: flow.target, target: flow.source }],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const axis = direction === "LR" ? "x" : "y";
    assert.ok(
      at.get("src")[axis] > at.get("b1")[axis],
      "ranked by the real direction",
    );
  });

  test(`a labelled crossing edge gets its label on the route (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("seq"),
      zone("s1", "seq"),
      leaf("a1", "s1"),
      zone("s2", "seq"),
      leaf("b1", "s2"),
    ];
    const edges = [
      { id: "src-b1", source: "src", target: "b1" },
      { id: "a1-b1", source: "a1", target: "b1" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([["seq", { arrangement: "sequence" }]]),
      labels: new Map([["src-b1", { width: 90, height: 24 }]]),
    });
    assert.equal(laid.result.engine, "elk");
    const route = assertRoute(laid, edges[0]);
    assertRoute(laid, edges[1]);
    assertNothingLifted(laid.inputs);
    const { label } = route;
    assert.ok(label, "label placed");
    assert.equal(label.width, 90);
    assert.equal(label.height, 24);
    const touches = route.points.slice(1).some((b, i) => {
      const a = route.points[i];
      return (
        Math.max(a.x, b.x) >= label.x - 0.5 &&
        Math.min(a.x, b.x) <= label.x + label.width + 0.5 &&
        Math.max(a.y, b.y) >= label.y - 0.5 &&
        Math.min(a.y, b.y) <= label.y + label.height + 0.5
      );
    });
    assert.ok(touches, "the label sits on its route");
    // The label rides on one segment only.
    const labelled = [];
    const visit = (n) => {
      for (const e of n.edges ?? []) if (e.labels?.length) labelled.push(e.id);
      for (const c of n.children ?? []) visit(c);
    };
    visit(laid.inputs[0]);
    assert.deepEqual(labelled, ["src-b1#0"]);
  });
}

for (const direction of ["LR", "TB"]) {
  test(`peers fed from outside a zone that flows across its parent share a layer (${direction})`, async () => {
    // A port across a zone's own flow would put each fed node at a level of its own.
    const own = direction === "LR" ? "TB" : "LR";
    const nodes = [
      leaf("src"),
      zone("z"),
      zone("a", "z"),
      leaf("a1", "a"),
      zone("b", "z"),
      leaf("b1", "b"),
      leaf("b2", "b"),
    ];
    const edges = [
      { id: "src-a1", source: "src", target: "a1" },
      { id: "src-b1", source: "src", target: "b1" },
      { id: "b1-b2", source: "b1", target: "b2" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      zoneDirection: new Map([["z", own]]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const along = own === "TB" ? "y" : "x";
    assert.equal(at.get("a")[along], at.get("b")[along], "one layer of z");
  });

  test(`a parallel zone is crossed by straight bridges and keeps its branches flush (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("par"),
      zone("p1", "par"),
      leaf("x1", "p1"),
      leaf("x2", "p1"),
      zone("p2", "par"),
      leaf("y1", "p2"),
      leaf("sink"),
    ];
    const edges = [
      { id: "src-x1", source: "src", target: "x1" },
      { id: "src-y1", source: "src", target: "y1" },
      { id: "x1-x2", source: "x1", target: "x2" },
      { id: "y1-sink", source: "y1", target: "sink" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([
        ["par", { arrangement: "parallel", align: "start" }],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    // No ELK edge inside `par` touches its ports: they are connected outside only.
    for (const graph of laid.inputs)
      for (const edge of graph.edges ?? [])
        for (const [end, other] of [
          [edge.sources[0], edge.targets[0]],
          [edge.targets[0], edge.sources[0]],
        ])
          if (end.startsWith("par::"))
            assert.ok(
              !["p1", "p2", "x1", "x2", "y1"].some(
                (id) => other.startsWith(`${id}::`) || other === id,
              ),
              `${edge.id} runs inside par`,
            );
    // The last pass fixed the ports level with the branches: the crossing is straight.
    const at = boxes(laid.result);
    const route = laid.result.routes.get("src-y1").points;
    const border = direction === "LR" ? "x" : "y";
    const across = direction === "LR" ? "y" : "x";
    const edge0 = at.get("par")[border];
    const crossing = route
      .slice(1)
      .map((b, i) => [route[i], b])
      .find(
        ([a, b]) =>
          Math.min(a[border], b[border]) <= edge0 + 0.5 &&
          Math.max(a[border], b[border]) >= edge0 - 0.5 &&
          Math.abs(a[border] - b[border]) > 0.5,
      );
    assert.ok(crossing, "the route crosses par's leading border");
    assert.ok(
      Math.abs(crossing[0][across] - crossing[1][across]) <= 0.5,
      "straight through the border strip",
    );
    // Start-aligned branches keep par's leading border (no routing channel inside).
    const lead = direction === "LR" ? "x" : "y";
    const pad = direction === "LR" ? 16 : 60;
    assert.ok(Math.abs(at.get("p1")[lead] - at.get("p2")[lead]) <= 0.5);
    assert.ok(
      Math.abs(at.get("p1")[lead] - (at.get("par")[lead] + pad)) <= 0.5,
      `p1 at ${at.get("p1")[lead]}, par at ${at.get("par")[lead]}`,
    );
  });
}

/**
 * The segment of `route` that crosses the line `axis` = `at` within `span` on the other axis
 * (a zone's border side), if any.
 */
const crossingAt = (route, axis, at, span = [-Infinity, Infinity]) => {
  const other = axis === "x" ? "y" : "x";
  return route
    .slice(1)
    .map((b, i) => [route[i], b])
    .find(
      ([a, b]) =>
        Math.min(a[axis], b[axis]) <= at + 0.5 &&
        Math.max(a[axis], b[axis]) >= at - 0.5 &&
        Math.abs(a[axis] - b[axis]) > 0.5 &&
        a[other] >= span[0] - 0.5 &&
        a[other] <= span[1] + 0.5,
    );
};
const straightAcross = (route, axis, at, span) => {
  const segment = crossingAt(route, axis, at, span);
  const other = axis === "x" ? "y" : "x";
  return (
    segment !== undefined &&
    Math.abs(segment[0][other] - segment[1][other]) <= 0.5
  );
};
/** ELK edges (by id) that carried a label in `graph`. */
const labelled = (graph) => {
  const out = [];
  const visit = (n) => {
    for (const e of n.edges ?? []) if (e.labels?.length) out.push(e.id);
    for (const c of n.children ?? []) visit(c);
  };
  visit(graph);
  return out;
};
/** Whether `box` lies nearer the route's first point (`TAIL`) or last point (`HEAD`). */
const nearEnd = (route, box, end) => {
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const d = (p) => Math.hypot(p.x - c.x, p.y - c.y);
  const [first, last] = [route.points[0], route.points.at(-1)];
  return end === "HEAD" ? d(last) < d(first) : d(first) < d(last);
};
for (const direction of ["LR", "TB"]) {
  test(`a bridged parallel zone inside a start-aligned stage still crosses straight (${direction})`, async () => {
    // A support-bundle-like parallel zone in stage `a` of a start-aligned sequence; flows
    // join the stages, so both are frozen to align them — after `par`'s ports are fixed.
    const nodes = [
      zone("seq"),
      zone("a", "seq"),
      zone("par", "a"),
      leaf("t", "par"),
      leaf("s", "par"),
      zone("b", "seq"),
      leaf("b1", "b"),
    ];
    const edges = [
      { id: "t-b1", source: "t", target: "b1" },
      { id: "b1-s", source: "b1", target: "s" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([
        ["seq", { arrangement: "sequence", align: "start" }],
        ["par", { arrangement: "parallel", align: "start" }],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const [axis, extent] =
      direction === "LR" ? ["x", "width"] : ["y", "height"];
    const par = at.get("par");
    // One straight line from the bundle's border to the branch's handle (a bridge whose
    // port was never fixed gets a dog-leg inside the border strip).
    const into = laid.result.routes.get("b1-s").points;
    const outOf = laid.result.routes.get("t-b1").points;
    const other = direction === "LR" ? "y" : "x";
    const span = [
      par[other],
      par[other] + par[direction === "LR" ? "height" : "width"],
    ];
    const lead = par[axis];
    const trail = par[axis] + par[extent];
    assert.ok(straightAcross(into, axis, lead, span), "straight in");
    assert.deepEqual(
      crossingAt(into, axis, lead, span)[1],
      into.at(-1),
      "the line in ends at s's handle",
    );
    assert.ok(straightAcross(outOf, axis, trail, span), "straight out");
    assert.deepEqual(
      crossingAt(outOf, axis, trail, span)[0],
      outOf[0],
      "the line out starts at t's handle",
    );
    const cross = direction === "LR" ? "y" : "x";
    assert.ok(Math.abs(at.get("a")[cross] - at.get("b")[cross]) <= 0.5);
  });

  test(`stages nested two levels deep are all aligned (${direction})`, async () => {
    const nodes = [
      leaf("src"),
      zone("outer"),
      zone("x", "outer"),
      zone("x1", "x"),
      leaf("x1a", "x1"),
      leaf("x1b", "x1"),
      zone("x2", "x"),
      leaf("x2a", "x2"),
      zone("y", "outer"),
      leaf("y1", "y"),
    ];
    const edges = [
      { id: "src-x1a", source: "src", target: "x1a" },
      { id: "x1a-x1b", source: "x1a", target: "x1b" },
      { id: "x1b-x2a", source: "x1b", target: "x2a" },
      { id: "x2a-y1", source: "x2a", target: "y1" },
    ];
    const start = { arrangement: "sequence", align: "start" };
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([
        ["outer", start],
        ["x", start],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    assert.ok(laid.inputs.length >= 3, "a pass per level after the first");
    for (const edge of edges) assertRoute(laid, edge);
    assertNothingLifted(laid.inputs);
    const at = boxes(laid.result);
    const cross = direction === "LR" ? "y" : "x";
    assert.ok(Math.abs(at.get("x1")[cross] - at.get("x2")[cross]) <= 0.5);
    assert.ok(Math.abs(at.get("x")[cross] - at.get("y")[cross]) <= 0.5);
  });

  for (const placement of ["HEAD", "TAIL"])
    test(`a ${placement} label on a split edge rides on its ${placement === "HEAD" ? "last" : "first"} segment (${direction})`, async () => {
      const nodes = [
        leaf("src"),
        zone("seq"),
        zone("s1", "seq"),
        leaf("a1", "s1"),
        zone("s2", "seq"),
        leaf("b1", "s2"),
      ];
      const edges = [
        { id: "src-b1", source: "src", target: "b1" },
        { id: "a1-b1", source: "a1", target: "b1" },
      ];
      const laid = await layout(nodes, edges, {
        direction,
        composition: new Map([["seq", { arrangement: "sequence" }]]),
        labels: new Map([["src-b1", { width: 80, height: 20, placement }]]),
      });
      const route = assertRoute(laid, edges[0]);
      assert.deepEqual(labelled(laid.inputs[0]), [
        placement === "HEAD" ? "src-b1#2" : "src-b1#0",
      ]);
      assert.ok(route.label, "label placed");
      assert.ok(nearEnd(route, route.label, placement), `by the ${placement}`);
    });

  test(`a label next to a bridge moves onto the neighbouring segment (${direction})`, async () => {
    // `p -> sink` leaves the parallel zone by a bridge first: the TAIL label goes on #1.
    const nodes = [
      zone("par"),
      leaf("p", "par"),
      leaf("q", "par"),
      leaf("sink"),
    ];
    const edges = [
      { id: "p-sink", source: "p", target: "sink" },
      { id: "q-sink", source: "q", target: "sink" },
    ];
    const laid = await layout(nodes, edges, {
      direction,
      composition: new Map([["par", { arrangement: "parallel" }]]),
      labels: new Map([
        ["p-sink", { width: 80, height: 20, placement: "TAIL" }],
      ]),
    });
    assert.equal(laid.result.engine, "elk");
    for (const edge of edges) assertRoute(laid, edge);
    const route = laid.result.routes.get("p-sink");
    assert.deepEqual(labelled(laid.inputs[0]), ["p-sink#1"]);
    assert.ok(route.label, "label placed");
    assert.ok(nearEnd(route, route.label, "TAIL"), "by the tail");
  });
}

test("a zone ELK grows after routing its content keeps ELK's own route (TB)", async () => {
  // A top-to-bottom stage directly inside a separate sequence reads its header minimum one
  // way in its own run and the other way in its parent's, which grows it afterwards: its
  // bottom port moves off the inner route's end, in line with it.
  const nodes = [
    zone("seq"),
    zone("p1", "seq"),
    leaf("p1a", "p1"),
    leaf("p1b", "p1"),
    zone("p2", "seq"),
    leaf("g", "p2"),
  ];
  const edges = [
    { id: "p1a-g", source: "p1a", target: "g" },
    { id: "p1b-g", source: "p1b", target: "g" },
  ];
  const laid = await layout(nodes, edges, {
    direction: "TB",
    composition: new Map([
      ["seq", { arrangement: "sequence", align: "start" }],
    ]),
    zoneMinWidth: new Map([
      ["p1", 160],
      ["p2", 160],
    ]),
  });
  assert.equal(laid.result.engine, "elk");
  for (const edge of edges) {
    const route = assertRoute(laid, edge);
    // Through ELK's own port on p1's border: not redrawn by the repair router.
    const at = new Map();
    const visit = (n, x, y) => {
      for (const c of n.children ?? []) {
        const ax = x + (c.x ?? 0);
        const ay = y + (c.y ?? 0);
        for (const port of c.ports ?? [])
          at.set(port.id, { x: ax + port.x, y: ay + port.y });
        visit(c, ax, ay);
      }
    };
    visit(laid.outputs.at(-1), 0, 0);
    const port = at.get(`p1::out:${edge.id}`);
    assert.ok(port, `p1::out:${edge.id}`);
    assert.ok(
      route.points.some(
        (p, i) =>
          i > 0 &&
          [route.points[i - 1], p].every(
            (q) => Math.abs(q.x - port.x) <= 0.5,
          ) &&
          Math.min(route.points[i - 1].y, p.y) <= port.y + 0.5 &&
          Math.max(route.points[i - 1].y, p.y) >= port.y - 0.5,
      ),
      `${edge.id} runs through ELK's port at ${JSON.stringify(port)}`,
    );
  }
});

test("a split edge ELK leaves without a route is redrawn between its real handles", async () => {
  const nodes = [
    leaf("src"),
    zone("seq"),
    zone("s1", "seq"),
    leaf("a1", "s1"),
    zone("s2", "seq"),
    leaf("b1", "s2"),
  ];
  const edges = [
    { id: "src-b1", source: "src", target: "b1" },
    { id: "a1-b1", source: "a1", target: "b1" },
  ];
  const laid = await layout(nodes, edges, {
    direction: "LR",
    composition: new Map([["seq", { arrangement: "sequence" }]]),
    // As an ELK defect would: one inner segment comes back without sections.
    async replace(graph, original) {
      const out = await original.call(this, graph);
      const visit = (n) => {
        for (const e of n.edges ?? [])
          if (e.id === "src-b1#1") delete e.sections;
        for (const c of n.children ?? []) visit(c);
      };
      visit(out);
      return out;
    },
  });
  assert.equal(laid.result.engine, "elk");
  assertRoute(laid, edges[0]);
  assertRoute(laid, edges[1]);
});

test("an ELK error on a graph without ports is not retried", async () => {
  const nodes = [leaf("a"), leaf("b")];
  const edges = [{ id: "a-b", source: "a", target: "b" }];
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const laid = await layout(nodes, edges, {
      direction: "LR",
      replace() {
        return Promise.reject(new Error("ELK failure (test)"));
      },
    });
    assert.equal(laid.result.engine, "dagre", "flow's own fallback");
    assert.equal(laid.inputs.length, 1, "no second ELK run");
    assert.ok(
      !warnings.some((w) => /hierarchical-port/.test(String(w[0]))),
      "no port retry",
    );
  } finally {
    console.warn = warn;
  }
});

test("if ELK rejects the port graph, the layout falls back to lifted edges", async () => {
  const nodes = [
    leaf("src"),
    zone("seq"),
    zone("s1", "seq"),
    leaf("a1", "s1"),
    zone("s2", "seq"),
    leaf("b1", "s2"),
  ];
  const edges = [
    { id: "src-b1", source: "src", target: "b1" },
    { id: "a1-b1", source: "a1", target: "b1" },
  ];
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const laid = await layout(nodes, edges, {
      direction: "LR",
      composition: new Map([["seq", { arrangement: "sequence" }]]),
      // Reject any graph with a hierarchical port, as an ELK defect would.
      replace(graph, original) {
        if (hierarchicalPorts(graph).length > 0)
          return Promise.reject(new Error("UnsupportedGraphException (test)"));
        return original.call(this, graph);
      },
    });
    assert.equal(laid.result.engine, "elk", "no dagre fallback");
    assert.equal(laid.inputs.length, 2, "one retry");
    assert.ok(hierarchicalPorts(laid.inputs[0]).length > 0);
    assert.deepEqual(hierarchicalPorts(laid.inputs[1]), []);
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0][0]), /lifted edges/);
    // The former behaviour: the crossing end stops at the sequence zone.
    const route = laid.result.routes.get("src-b1");
    assert.ok(route);
    assert.deepEqual(route.via, { target: "seq" });
  } finally {
    console.warn = warn;
  }
});
