// DG-93 D2b1 — the marketecture kind switched on end to end: the scene → React Flow projection
// (marketecture registry + attached lane-grid layout), the Slide and Canvas lenses, the structure
// key and patch path, the family's own layout matching the attached one, stories, the legend, the
// publish sanitizer and snapshot, the built-in blank, and the renderers' markup.
import assert from "node:assert/strict";
import { BASE_DIALECT_FIXTURES } from "./helpers/dialect-fixtures.mjs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { compileText } = await load("src/state/compile-text.ts");
const { structureKey, patchGraph } = await load("src/state/pipeline.ts");
const mg = await load("src/state/marketecture-graph.ts");
const lg = await load("src/layout/families/lane-grid.ts");
const { familyFor, layoutWithFamily } = await load(
  "src/layout/families/index.ts",
);
const { sanitizePublishedText } = await load("src/viewer/manifest.ts");
const { createViewerSnapshot } = await load("src/viewer/create-snapshot.ts");
const { buildLegendForKind } = await load("src/chrome/build-legend.ts");
const starters = await load("src/home/starters.ts");
const { TileNode } = await load("src/nodes/marketecture/tile-node.tsx");
const { RegionNode } = await load("src/nodes/marketecture/region-node.tsx");
const { bundledCatalog } = await load("src/catalog/catalog-bundle.ts");

/** A base dialect fixture (src/spec/dialect/__fixtures__/), whichever pack is active. */
const fixture = (name) => readFile(`${BASE_DIALECT_FIXTURES}/${name}`, "utf8");
const starter = (name) =>
  readFile(`${layered}/starters/marketecture/${name}.yaml`, "utf8");
const full = await fixture("valid-marketecture-overview.yaml");
const min = await fixture("valid-marketecture-min.yaml");
const STARTERS = [
  "blank",
  "stack",
  "pillars",
  "hub",
  "capability-map",
  "journey",
];
// The organization pack's showcase starters, and the cases that compile its full fixture (its tiles
// name the pack's capability catalog), are a pack check (pack/<id>/checks/<this file name>); the
// cases below that compile `full` run there on that original too.
const layoutOf = (graph) =>
  lg.layoutLaneGridScene({ nodes: graph.nodes, edges: graph.edges });

for (const name of STARTERS)
  test(`starter ${name}: zero issues, zero geometry issues, Slide scale <= 1.5`, async () => {
    const compiled = compileText(await starter(name), {
      catalog: bundledCatalog(),
    });
    assert.deepEqual(
      compiled.issues.map((i) => i.code),
      [],
      name,
    );
    const slide = layoutOf(compiled.graph);
    assert.deepEqual(lg.checkLaneGridGeometry(slide), [], `${name} slide`);
    assert.ok(slide.sheet.scale <= 1.5 + 1e-9, `${name} ${slide.sheet.scale}`);
    const canvas = layoutOf(
      mg.withMarketectureLayout(compiled.graph, "canvas"),
    );
    assert.deepEqual(lg.checkLaneGridGeometry(canvas), [], `${name} canvas`);
  });

test("the family's own layout lands on exactly the attached geometry (nothing moves)", async () => {
  const compiled = compileText(full);
  const family = familyFor("marketecture");
  assert.equal(family.id, "lane-grid");
  for (const lens of ["slide", "canvas"]) {
    const graph = mg.withMarketectureLayout(compiled.graph, lens);
    const result = await layoutWithFamily(
      family,
      graph,
      { direction: "LR", noteAnchors: {}, collapse: [] },
      undefined,
    );
    assert.equal(result.engine, "none");
    const before = new Map(graph.nodes.map((n) => [n.id, n]));
    for (const node of result.nodes) {
      const was = before.get(node.id);
      assert.deepEqual(node.position, was.position, `${lens} ${node.id}`);
      assert.equal(node.width, was.width, `${lens} ${node.id}`);
    }
    for (const edge of result.edges)
      assert.deepEqual(
        edge.data.route,
        graph.edges.find((e) => e.id === edge.id).data.route,
      );
  }
});

test("structure key: every word lays out again; a lens never edits the text", () => {
  const a = compileText(full);
  const b = compileText(full.replace("Ask in plain words", "Ask in words"));
  assert.match(structureKey(a), /^\["marketecture"/);
  assert.notEqual(structureKey(a), structureKey(b));
  assert.equal(structureKey(a), structureKey(compileText(full)));
  // A same-structure patch keeps the laid-out geometry and routes.
  const patched = patchGraph(
    a.graph.nodes,
    a.graph.edges,
    compileText(full).graph,
  );
  assert.equal(patched.nodes, a.graph.nodes, "nothing changed");
});

test("stories frame their targets and light their arrows", () => {
  const { view } = compileText(full);
  const [outcomes, access] = view.story.steps;
  assert.deepEqual(outcomes.nodeIds, ["outcomes"]);
  assert.deepEqual(access.edgeIds, ["clients->mcp"]);
  assert.deepEqual(access.nodeIds.sort(), ["clients", "mcp"]);
  assert.deepEqual(access.callouts, [
    { at: "mcp", text: "One protocol for every client." },
  ]);
  assert.equal(compileText(min).view.story.steps.length, 0);
});

test("marketecture automatic legends explain regions, capabilities and drawn arrows", () => {
  for (const text of [full, min]) {
    const { graph } = compileText(text);
    const legend = buildLegendForKind(
      "marketecture",
      graph.nodes,
      graph.edges,
      "auto",
    );
    assert.ok(legend.symbols.some((symbol) => symbol.id === "tile"));
    assert.equal(
      buildLegendForKind("marketecture", graph.nodes, graph.edges, "none"),
      null,
    );
    const edgeLegend = buildLegendForKind(
      "marketecture",
      graph.nodes,
      graph.edges,
      ["edges"],
    );
    assert.deepEqual(
      (edgeLegend.symbols ?? []).map((symbol) => symbol.id),
      graph.edges.length ? ["arrow"] : [],
    );
  }
});

/** Refine round 1: a `ws/`-ref tile without an id, named by an arrow and a story step. */
const WS_TILE = [
  'diagram: "2"',
  "kind: marketecture",
  "title: Pipeline",
  "regions:",
  "  - type: row",
  "    children:",
  "      - { ref: ws/parts/ingest.yaml, label: Data intake }",
  "      - { id: analyze, label: Analyze }",
  "  - type: panel",
  "    ref: ws/parts/hub.yaml",
  "    children:",
  "      - Shared hub",
  "arrows:",
  "  - ingest -> analyze: feeds",
  "  - hub -> ingest",
  "story:",
  "  steps:",
  "    - title: Intake",
  "      targets: [ingest, ingest->analyze]",
  "",
].join("\n");

test("publishing a ws/-ref tile keeps its derived id, so arrows and stories still resolve", async () => {
  const before = compileText(WS_TILE);
  assert.deepEqual(before.issues, [], "the editor compiles it cleanly");
  assert.ok(
    before.graph.nodes.some((n) => n.id === "ingest"),
    "derived from the ref",
  );
  assert.ok(
    before.graph.nodes.some((n) => n.id === "hub"),
    "region id from the ref",
  );
  const published = sanitizePublishedText(WS_TILE);
  // DG-115 (was: the ws/ refs dropped): the refs stay, beside the derived ids.
  assert.match(published, /ref: ws\/parts\/ingest\.yaml/);
  assert.match(published, /id: ingest/);
  assert.match(published, /id: hub/);
  const after = compileText(published);
  assert.deepEqual(after.issues, [], "no unknown-endpoint once published");
  const model = (g) =>
    g.nodes.map((n) => [n.id, n.position, n.width, n.height, n.ariaLabel]);
  assert.deepEqual(model(after.graph), model(before.graph));
  assert.deepEqual(
    after.graph.edges.map((e) => [e.id, e.data.route.points]),
    before.graph.edges.map((e) => [e.id, e.data.route.points]),
  );
  assert.deepEqual(after.view.story.steps, before.view.story.steps);
  const snapshot = await createViewerSnapshot({
    text: WS_TILE,
    theme: "light",
    catalog: [],
    iconNames: new Set(),
    // DG-115 (was: no document needed): both referenced diagrams are embedded.
    loadDocument: async (path) =>
      `diagram: '1'\ntitle: ${path}\nnodes:\n  - { id: a, title: A }\n`,
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
    "embedded/component-2.yaml",
  ]);
  assert.match(snapshot.documents["published.yaml"], /id: ingest/);
  assert.match(
    snapshot.documents["published.yaml"],
    /ref: ws\/embedded\/component-\d\.yaml/,
  );
});

test("a card's member icons are embedded in the published snapshot", async () => {
  const text = [
    'diagram: "2"',
    "kind: marketecture",
    "regions:",
    "  - type: panel",
    "    title: Storage",
    "    children:",
    "      - label: Lake",
    "        size: card",
    "        icon: aws/athena",
    "        members:",
    "          - { label: Objects, icon: aws/simple-storage-service }",
    "          - { label: Warehouse, icon: snowflake/snowflake }",
    "          - Plain row",
    "",
  ].join("\n");
  assert.deepEqual(compileText(text).issues, []);
  const loaded = [];
  const snapshot = await createViewerSnapshot({
    text,
    theme: "light",
    catalog: [],
    iconNames: new Set([
      "aws/athena",
      "aws/simple-storage-service",
      "snowflake/snowflake",
    ]),
    loadDocument: async (path) => {
      throw new Error(`no document should be needed: ${path}`);
    },
    loadIcon: async (name) => {
      loaded.push(name);
      return { label: name, src: "data:image/svg+xml;base64,PHN2Zy8+" };
    },
  });
  assert.deepEqual(Object.keys(snapshot.icons).sort(), [
    "aws/athena",
    "aws/simple-storage-service",
    "snowflake/snowflake",
  ]);
  assert.match(
    snapshot.documents["published.yaml"],
    /icon: snowflake\/snowflake/,
  );
});

test("Create: Marketecture is creatable; the built-in blank compiles with no issue", () => {
  assert.equal(starters.assertCreatableKind("marketecture"), "marketecture");
  const text = starters.buildText({
    kind: "marketecture",
    role: "diagram",
    name: "Slide",
    description: "",
    starterText: null,
  });
  assert.match(text, /^diagram: "2"\nkind: marketecture\n/);
  const compiled = compileText(text);
  assert.deepEqual(compiled.issues, []);
  assert.ok(compiled.marketecture);
  assert.equal(compiled.spec.title, "Slide");
});

test("renderers draw every part from the geometry", () => {
  const { graph } = compileText(full);
  const render = (node, Component) =>
    renderToStaticMarkup(
      createElement(
        ReactFlowProvider,
        null,
        createElement(Component, {
          id: node.id,
          data: node.data,
          selected: false,
          type: node.type,
        }),
      ),
    );
  const mcp = graph.nodes.find((n) => n.id === "mcp");
  const card = render(mcp, TileNode);
  assert.match(card, /data-size="card"/);
  assert.equal((card.match(/data-slot="mk-card-member"/g) ?? []).length, 3);
  const agents = graph.nodes.find((n) => n.data.laneGrid?.label === "Agents");
  const agentMarkup = render(agents, TileNode);
  assert.match(agentMarkup, /data-slot="mk-badge"[^>]*>preview</);
  // A styled chip puts badges below its label. They must not steal the label's width.
  const labelWidth = Number(
    /data-slot="mk-tile-label"[^>]*style="[^"]*?width:([\d.]+)px/.exec(
      agentMarkup,
    )?.[1],
  );
  assert.ok(
    labelWidth >= agents.data.geometry.label.width,
    "below-label badges preserve the full label column",
  );
  const outcomes = graph.nodes.find((n) => n.id === "outcomes");
  assert.equal(
    (render(outcomes, RegionNode).match(/data-slot="mk-chevron"/g) ?? [])
      .length,
    2,
  );
  const rootNode = graph.nodes.find((n) => n.id === "@marketecture");
  // D2c: the root draws no frame, header or chevron; only the (idle) reorder scaffolding that
  // top-level regions need: an empty live region.
  assert.equal(
    render(rootNode, RegionNode),
    `<div class="relative" data-slot="mk-root" style="width:${rootNode.data.geometry.rect.width}px;height:${rootNode.data.geometry.rect.height}px"><span role="status" aria-live="polite" data-slot="mk-reorder-status" class="sr-only"></span></div>`,
    "the root stack draws nothing visible",
  );
  const panel = graph.nodes.find((n) => n.id === "ecosystems");
  assert.match(render(panel, RegionNode), /data-type="panel"/);
});
