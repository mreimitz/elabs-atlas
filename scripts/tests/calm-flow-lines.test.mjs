// DG-242 — calm flow lines for architecture (owner decision 2026-10-25): every flow kind draws in
// one neutral gray at one thin width, kinds differ by arrowhead and dash only, a small open circle
// stands where a flow leaves and a small arrowhead where it arrives, green (`--primary`) is only
// for flows touching a focal element, and DG-236's blue cross-zone tone is gone. Assertions are on
// the stroke and marker maps, the laid-out scene and the edge's own markup; the organization
// pack's theme tokens are checked by its own pack check of the same name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const style = await load("edges/edge-style.ts");
const { flowSourceDot, SOURCE_DOT_RADIUS } = await load(
  "edges/flow-source-dot.tsx",
);
const { DataFlowEdge } = await load("edges/data-flow-edge.tsx");
const { FLOW_EDGE_DEFAULTS, MarkerType } = await load("compat/flow/index.ts");
const { compileText } = await load("state/compile-text.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { ReactFlowProvider } = await import("@xyflow/react");

const KINDS = ["data", "request", "access", "control", "network"];

// ── Stroke, width and marker maps ───────────────────────────────────────────────────────

test("every kind draws the one gray stroke token at the one thin width, also the export's resting width", () => {
  for (const kind of KINDS) {
    assert.equal(style.KIND_STROKE[kind], "var(--flow-edge)", kind);
    assert.equal(style.flowStroke(kind), "var(--flow-edge)", kind);
    assert.equal(style.KIND_STROKE_WIDTH[kind], style.FLOW_STROKE_WIDTH, kind);
  }
  // The PNG/SVG export puts every flow back to this width (`io/export.ts` `unselect`).
  assert.equal(style.FLOW_STROKE_WIDTH, FLOW_EDGE_DEFAULTS.strokeWidth);
});

test("kinds stay apart by arrowhead and dash only", () => {
  const look = KINDS.map((kind) => [
    String(style.MARKER_TYPE[kind]),
    String(style.resolveDash(style.resolveLineStyle(kind, undefined), false)),
  ]);
  assert.equal(
    new Set(look.map((pair) => pair.join("|"))).size,
    KINDS.length,
    JSON.stringify(look),
  );
  assert.deepEqual(
    Object.fromEntries(KINDS.map((kind, i) => [kind, look[i]])),
    {
      data: [MarkerType.ArrowClosed, "undefined"],
      request: [MarkerType.Arrow, "undefined"],
      access: [MarkerType.Arrow, style.DASH.dashed],
      control: [MarkerType.ArrowClosed, style.DASH.dotted],
      network: ["undefined", "undefined"],
    },
  );
});

test("green only for focal flows; no flow paint is blue or the link tone", () => {
  for (const kind of KINDS) {
    assert.equal(style.flowStroke(kind, { focal: true }), "var(--primary)");
    for (const zoneTone of ["cross", "inner", undefined]) {
      const paint = style.flowStroke(kind, { zoneTone });
      assert.equal(paint, "var(--flow-edge)", `${kind} ${zoneTone}`);
      assert.notEqual(paint, "var(--link)");
      for (const end of ["markerEnd", "markerStart"]) {
        const marker = style.edgeMarkers(kind, "both", { zoneTone })[end];
        if (marker) assert.equal(marker.color, "var(--flow-edge)", kind);
      }
    }
  }
  assert.equal(style.FOCAL_STROKE, "var(--primary)");
});

test("ends: an open circle where a flow leaves, an arrowhead where it arrives", () => {
  assert.deepEqual(style.flowEndMarks("data", "forward"), {
    dot: "source",
    heads: ["target"],
  });
  assert.deepEqual(style.flowEndMarks("data", "back"), {
    dot: "target",
    heads: ["source"],
  });
  assert.deepEqual(style.flowEndMarks("data", "both"), {
    heads: ["source", "target"],
  });
  assert.deepEqual(style.flowEndMarks("network", "forward"), {
    dot: "source",
    heads: [],
  });
  // The heads the edge object carries follow the same rule.
  const ends = (kind, direction) =>
    Object.keys(style.edgeMarkers(kind, direction)).sort();
  assert.deepEqual(ends("data", "forward"), ["markerEnd"]);
  assert.deepEqual(ends("data", "back"), ["markerStart"]);
  assert.deepEqual(ends("data", "both"), ["markerEnd", "markerStart"]);
  assert.deepEqual(ends("network", "forward"), []);
});

// ── The laid-out scene, drawn by the edge itself ─────────────────────────────────────────

const SCENE = `diagram: "1"
title: Calm lines
direction: LR
zones:
  - id: cloud
    title: Cloud
nodes:
  - { id: user, type: actor, title: User }
  - { id: api, title: API }
  - { id: db, type: datastore, title: DB, parent: cloud }
flows:
  - { from: user, to: api, kind: request }
  - { from: api, to: db }
  - { from: user, to: cloud, kind: access }
  - { from: api, to: user, kind: network }
  - { from: db, to: api, direction: both }
`;

async function laidOut() {
  const compiled = compileText(SCENE);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues ?? []));
  const nodes = compiled.graph.nodes.map((n) => {
    const width = n.width ?? 150;
    const height = n.height ?? 80;
    return { ...n, width, height, measured: { width, height } };
  });
  const result = await layoutDiagram(nodes, compiled.graph.edges, {
    direction: "LR",
    noteAnchors: compiled.view.noteAnchors,
    collapse: compiled.view.collapsed,
  });
  return new Map(result.edges.map((e) => [e.id, e]));
}

/** The edge's own markup for a laid-out edge, as the canvas and the viewer render it. */
function draw(edge) {
  const points = edge.data.route.points;
  const first = points[0],
    last = points[points.length - 1];
  const html = renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(
        "svg",
        null,
        createElement(DataFlowEdge, {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceX: first.x,
          sourceY: first.y,
          targetX: last.x,
          targetY: last.y,
          sourcePosition: "right",
          targetPosition: "left",
          markerStart: edge.markerStart ? "url(#head)" : undefined,
          markerEnd: edge.markerEnd ? "url(#head)" : undefined,
          data: edge.data,
        }),
      ),
    ),
  );
  const doc = new JSDOM(`<body>${html}</body>`).window.document;
  return { doc, points, html };
}

/** The point a drawn circle path is centred on (`M x-r y a r r …`). */
const centre = (dot) => {
  const [, x, y] = /^M (-?[\d.e-]+) (-?[\d.e-]+) a/.exec(dot.getAttribute("d"));
  return { x: +x + SOURCE_DOT_RADIUS, y: +y };
};

test("scene: on an orthogonal route the circle is at the leaving end and the head at the arriving end", async () => {
  const edges = await laidOut();
  const edge = edges.get("api->db");
  const { doc, points } = draw(edge);
  assert.ok(points.length >= 2, "routed");
  const line = doc.querySelector('[data-slot="data-flow-edge"]');
  assert.equal(line.getAttribute("marker-end"), "url(#head)");
  assert.equal(line.getAttribute("marker-start"), null);
  const dots = doc.querySelectorAll('[data-slot="flow-source-dot"]');
  assert.equal(dots.length, 1);
  assert.deepEqual(centre(dots[0]), points[0]);
  assert.notDeepEqual(centre(dots[0]), points[points.length - 1]);
  assert.equal(dots[0].getAttribute("stroke"), "var(--flow-edge)");
  assert.equal(dots[0].getAttribute("fill"), "var(--flow-node)");
  // The circle's ring is the line's own width.
  assert.equal(
    dots[0].getAttribute("stroke-width"),
    String(style.FLOW_STROKE_WIDTH),
  );
  // Orthogonal: every segment of the drawn route is horizontal or vertical.
  for (let i = 1; i < points.length; i++)
    assert.ok(
      points[i].x === points[i - 1].x || points[i].y === points[i - 1].y,
      JSON.stringify(points),
    );
});

test("scene: a flow ending on a zone's border has its circle at the leaving end and its head on the zone", async () => {
  const edges = await laidOut();
  const edge = edges.get("user->cloud");
  assert.equal(edge.target, "cloud");
  const { doc, points } = draw(edge);
  const line = doc.querySelector('[data-slot="data-flow-edge"]');
  assert.equal(line.getAttribute("marker-end"), "url(#head)");
  assert.equal(line.getAttribute("marker-start"), null);
  // access: open head, dashed, the same gray.
  assert.equal(line.getAttribute("data-line-style"), "dashed");
  const dots = doc.querySelectorAll('[data-slot="flow-source-dot"]');
  assert.equal(dots.length, 1);
  assert.deepEqual(centre(dots[0]), points[0]);
});

test("scene: network has the circle and no head; direction both has two heads and no circle", async () => {
  const edges = await laidOut();
  const network = draw(edges.get("api->user"));
  const line = network.doc.querySelector('[data-slot="data-flow-edge"]');
  assert.equal(line.getAttribute("marker-end"), null);
  assert.equal(line.getAttribute("marker-start"), null);
  assert.equal(
    network.doc.querySelectorAll('[data-slot="flow-source-dot"]').length,
    1,
  );
  const both = draw(edges.get("db->api"));
  const bothLine = both.doc.querySelector('[data-slot="data-flow-edge"]');
  assert.equal(bothLine.getAttribute("marker-end"), "url(#head)");
  assert.equal(bothLine.getAttribute("marker-start"), "url(#head)");
  assert.equal(
    both.doc.querySelectorAll('[data-slot="flow-source-dot"]').length,
    0,
  );
  assert.equal(flowSourceDot(both.points, "data", "both"), undefined);
});

test("scene: a focal flow draws its line, its heads and its circle in the accent", async () => {
  const compiled = compileText(
    SCENE.replace(
      "{ id: api, title: API }",
      "{ id: api, title: API, emphasis: focal }",
    ),
  );
  assert.equal(compiled.ok, true);
  const edge = compiled.graph.edges.find((e) => e.id === "api->db");
  assert.equal(edge.markerEnd.color, "var(--primary)");
  const { doc } = draw({
    ...edge,
    data: {
      ...edge.data,
      route: {
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 40 },
        ],
      },
    },
  });
  // FlowEdgePath paints its stroke inline.
  const line = doc.querySelector('[data-slot="data-flow-edge"]');
  assert.match(line.getAttribute("style") ?? "", /stroke:\s*var\(--primary\)/);
  const dot = doc.querySelector('[data-slot="flow-source-dot"]');
  assert.equal(dot.getAttribute("stroke"), "var(--primary)");
});

// ── Viewer and export parity ────────────────────────────────────────────────────────────

test("parity: the viewer draws the canvas's edge, and the PNG/SVG export keeps the circle at the same width", async () => {
  // The published viewer mounts the canvas pane, whose edge registry draws `DataFlowEdge`.
  assert.match(
    readFileSync(`${root}src/viewer/main.tsx`, "utf8"),
    /import \{ CanvasPane \} from "\.\.\/panes\/canvas-pane"/,
  );
  assert.match(
    readFileSync(`${root}src/edges/edge-types.ts`, "utf8"),
    /\[FLOW_EDGE_TYPE_KEY\]: DataFlowEdge/,
  );
  // The export removes what is never in the picture (`LEFT_OUT`): React Flow's handles (the old
  // port dots) go, the edge's own circle and line stay.
  const source = readFileSync(`${root}src/io/export.ts`, "utf8");
  const leftOut = /const LEFT_OUT =\s*'([^']+)'/.exec(source)?.[1];
  assert.ok(leftOut, "export.ts LEFT_OUT");
  const edges = await laidOut();
  const { doc } = draw(edges.get("api->db"));
  const dot = doc.querySelector('[data-slot="flow-source-dot"]');
  const line = doc.querySelector('[data-slot="data-flow-edge"]');
  assert.equal(dot.matches(leftOut), false);
  assert.equal(line.matches(leftOut), false);
  // The export's resting width for every flow is the one width the canvas draws.
  assert.match(
    source,
    /path\.style\.strokeWidth = String\(FLOW_EDGE_DEFAULTS\.strokeWidth\)/,
  );
  assert.match(line.getAttribute("style") ?? "", /stroke-width:\s*1\.5/);
  assert.equal(FLOW_EDGE_DEFAULTS.strokeWidth, 1.5);
});

// ── Legend ──────────────────────────────────────────────────────────────────────────────

test("legend: each kind's swatch is the one gray at the one width, with its kind's dash and head and the open circle", async () => {
  const { EdgeKindSwatch } = await load("chrome/diagram-legend.tsx");
  const heads = new Set();
  for (const kind of KINDS) {
    const doc = new JSDOM(
      `<body>${renderToStaticMarkup(createElement(EdgeKindSwatch, { kind }))}</body>`,
    ).window.document;
    const svg = doc.querySelector('[data-slot="diagram-legend-flow-swatch"]');
    assert.equal(svg.getAttribute("data-kind"), kind);
    const line = svg.querySelector("line");
    assert.equal(line.getAttribute("stroke"), "var(--flow-edge)", kind);
    assert.equal(
      line.getAttribute("stroke-width"),
      String(style.FLOW_STROKE_WIDTH),
      kind,
    );
    assert.equal(
      line.getAttribute("stroke-dasharray"),
      style.resolveDash(style.resolveLineStyle(kind, undefined), false) ?? null,
      kind,
    );
    const dot = svg.querySelector('[data-slot="diagram-legend-source-dot"]');
    assert.ok(dot, `${kind}: open circle`);
    assert.equal(dot.getAttribute("stroke"), "var(--flow-edge)");
    assert.notEqual(dot.getAttribute("fill"), "var(--flow-edge)", "open");
    const head = svg.querySelector("path");
    assert.equal(Boolean(head), Boolean(style.MARKER_TYPE[kind]), kind);
    if (head) {
      const closed = head.getAttribute("fill") === "var(--flow-edge)";
      assert.equal(closed, style.MARKER_TYPE[kind] === MarkerType.ArrowClosed);
      if (!closed)
        assert.equal(head.getAttribute("stroke"), "var(--flow-edge)", kind);
    }
    heads.add(svg.innerHTML);
  }
  // Five kinds, five different swatches.
  assert.equal(heads.size, KINDS.length);
  // The other kinds' legend samples (sequence, process, tree, ERD) follow DG-244's one calm
  // gray too: no blue, no warning hue, no flow-edge line, no dotted association.
  const legend = readFileSync(`${root}src/chrome/diagram-legend.tsx`, "utf8");
  assert.deepEqual(
    [
      "var(--info)",
      "var(--link)",
      "text-warning",
      "text-info",
      'stroke="var(--flow-edge)"',
      "KIND_STROKE.data",
      '"1 5"',
    ].filter((paint) => legend.includes(paint)),
    [],
  );
});
