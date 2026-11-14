// DG-94 P4a refine 2 — the chrome fit (src/chrome/fit-padding.ts) returns its box with its padding
// (`chromeFit`), reads route labels of every shape through route-geometry, and walks the nodes
// once per fit. Architecture and sequence retain their baseline; marketecture uses the 2026-10-07 heading rhythm.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const fit = await load("src/chrome/fit-padding.ts");
const cases = await load("scripts/tests/fixtures/fit-cases.mjs");
cases.stubComputedStyle();
const limits = { minZoom: 0.05, maxZoom: 2 };
const round = (n) => Math.round(n * 1e4) / 1e4;

/**
 * The viewport main's `chromeFitPadding` + `getViewportForBounds(diagramBounds)` gave for each
 * case (`graph/pane/edges|dom`, x, y, zoom rounded to 1e-4), captured on main `ce46730` with
 * these same inputs (scripts/tests/fixtures/fit-cases.mjs).
 */
const MAIN = {
  "architecture/desk/edges": [74, 264.5161, 1.5032],
  "architecture/desk/dom": [82, 149.3548, 1.671],
  "architecture/deskChrome/edges": [88.5, 246.0484, 1.4597],
  "architecture/deskChrome/dom": [82, 182.3548, 1.671],
  "architecture/phone/edges": [34, 352.8065, 0.4613],
  "architecture/phone/dom": [35, 344.0968, 0.5194],
  "sequence-full/desk/edges": [381.9448, 19.7403, 0.5942],
  "sequence-full/desk/dom": [381.9448, 19.7403, 0.5942],
  "sequence-full/deskChrome/edges": [433.9448, 19.7403, 0.5942],
  "sequence-full/deskChrome/dom": [433.9448, 19.7403, 0.5942],
  "sequence-full/phone/edges": [19.6209, 187.4179, 0.4806],
  "sequence-full/phone/dom": [19.6209, 187.4179, 0.4806],
  "sequence-min/desk/edges": [256, 160, 2],
  "sequence-min/desk/dom": [256, 160, 2],
  "sequence-min/deskChrome/edges": [256, 160, 2],
  "sequence-min/deskChrome/dom": [256, 160, 2],
  "sequence-min/phone/edges": [18.0857, 298.5714, 1.0286],
  "sequence-min/phone/dom": [18.0857, 298.5714, 1.0286],
};

// DG-353: the marketecture case lays out the active pack's fixture (valid-marketecture-full.yaml);
// "marketecture fits its larger headings" is that pack's check (pack/<id>/checks/).
test("architecture and sequence retain their fit", async () => {
  const graphs = await cases.fitGraphs(load, root, [
    "architecture",
    "sequence-full",
    "sequence-min",
  ]);
  assert.deepEqual(
    Object.keys(graphs)
      .flatMap((name) =>
        Object.keys(cases.PANES).flatMap((pane) => [
          `${name}/${pane}/edges`,
          `${name}/${pane}/dom`,
        ]),
      )
      .sort(),
    Object.keys(MAIN).sort(),
  );
  for (const [name, graph] of Object.entries(graphs))
    for (const [paneName, spec] of Object.entries(cases.PANES))
      for (const withEdges of [true, false]) {
        const key = `${name}/${paneName}/${withEdges ? "edges" : "dom"}`;
        const pane = cases.makePane(spec);
        const edges = withEdges ? graph.edges : undefined;
        const frame = fit.chromeFit(pane, graph.nodes, limits, edges);
        assert.deepEqual(frame.bounds, fit.diagramBounds(graph.nodes), key);
        const viewport = fit.frameViewport(
          frame,
          spec.width,
          spec.height,
          limits,
        );
        assert.deepEqual(
          [round(viewport.x), round(viewport.y), round(viewport.zoom)],
          MAIN[key],
          key,
        );
        assert.deepEqual(
          fit.chromeFitViewport(pane, graph.nodes, limits, edges),
          viewport,
          `${key}: chromeFitViewport`,
        );
      }
});

/** One marketecture arrow whose label rect reaches far past both tiles. */
const mkGraph = () => ({
  nodes: [
    {
      id: "a",
      type: "mk/tile",
      position: { x: 0, y: 0 },
      width: 100,
      height: 60,
      data: {},
    },
    {
      id: "b",
      type: "mk/tile",
      position: { x: 300, y: 0 },
      width: 100,
      height: 60,
      data: {},
    },
  ],
  edges: [
    {
      id: "a->b",
      source: "a",
      target: "b",
      type: "mk/arrow",
      data: {
        route: {
          points: [
            { x: 100, y: 30 },
            { x: 300, y: 30 },
          ],
          label: {
            text: "a very long arrow label",
            x: 200,
            y: 30,
            maxWidth: 600,
            rect: { x: -100, y: 20, width: 600, height: 20 },
          },
        },
      },
    },
  ],
});

test("a marketecture arrow label is reserved in the fit (its rect, of which main counted the anchor)", () => {
  const { nodes, edges } = mkGraph();
  const W = 800;
  const H = 600;
  const pane = cases.makePane({ width: W, height: H });
  const viewport = fit.chromeFitViewport(pane, nodes, limits, edges);
  const rect = edges[0].data.route.label.rect;
  const left = rect.x * viewport.zoom + viewport.x;
  const right = (rect.x + rect.width) * viewport.zoom + viewport.x;
  assert.ok(left >= 32, `label rect starts ${left.toFixed(1)} px in`);
  assert.ok(right <= W - 32, `label rect ends ${(W - right).toFixed(1)} px in`);
  // Without the label the tiles alone would be framed tighter (zoomed in further).
  const bare = fit.chromeFitViewport(pane, nodes, limits, [
    { ...edges[0], data: { route: { points: edges[0].data.route.points } } },
  ]);
  assert.ok(bare.zoom > viewport.zoom, "the label widens the frame");
});

test("a drawing of no size gets px padding, never a plain number React Flow reads as a fraction", () => {
  const pane = cases.makePane({ width: 800, height: 600 });
  const dot = [
    { id: "a", position: { x: 5, y: 5 }, width: 0, height: 0, data: {} },
  ];
  const frame = fit.chromeFit(pane, dot, limits);
  assert.equal(typeof frame.padding, "string");
  assert.match(frame.padding, /^\d+px$/);
  assert.equal(fit.chromeFit(pane, [], limits), null, "nothing laid out");
  assert.equal(typeof fit.chromeFitPadding(pane, [], limits), "string");
  assert.equal(fit.chromeFitViewport(pane, [], limits), null);
  // The padding's box travels with it: no export infers the box from the padding's type.
  assert.equal(fit.fitTarget, undefined);
});

test("one fit walks the node box once (the box travels with the padding)", () => {
  const { nodes, edges } = mkGraph();
  let walks = 0;
  const counted = new Proxy(nodes, {
    get(target, key, receiver) {
      if (key === Symbol.iterator) walks += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  const pane = cases.makePane({ width: 800, height: 600 });
  fit.chromeFitViewport(pane, counted, limits, edges);
  assert.equal(walks, 1, "diagramBounds runs once per fit");
});
