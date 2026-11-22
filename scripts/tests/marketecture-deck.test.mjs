// DG-417 (RS-36 contract A4, A6, A7) — marketecture two-way arrows (`a <-> b`, `direction`),
// a region's title drawn as a filled label cell (`titlePlacement: cell`, `titleFill`), and the
// sheet key (`legend: auto | none | { fill or outline: label }`): diagnostics, the generated
// schema, the compiled scene, the drawing, publishing, the hosted guide, and the deck fixtures
// F1–F3. A diagram without the keys compiles and draws exactly as before.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compileText } = await load("state/compile-text.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { TileNode } = await load("nodes/marketecture/tile-node.tsx");
const { RegionNode } = await load("nodes/marketecture/region-node.tsx");
const { MkArrowEdgeView } = await load("edges/mk-arrow-edge.tsx");
const { isMkElementTile } = await load(
  "nodes/marketecture/marketecture-data.ts",
);
const { legendRowWidth, LEGEND_BAND } = await load(
  "layout/families/lane-grid-legend.ts",
);
const { planRegions } = await load("layout/marketecture-plan.ts");
const { fillProperty } = await load("spec/dialect/fill-names.ts");
const { ReactFlowProvider } = await import("@xyflow/react");

const mk = (body) => `diagram: "2"\nkind: marketecture\n${body}`;
const issuesOf = (text) =>
  compileText(text).issues.filter((i) => i.stage !== "flow-spec");
const brief = (i) => `${i.severity ?? "error"} ${i.code} ${i.path}`;
const byId = (graph, id) => graph.nodes.find((n) => n.id === id);
const fixture = (name) =>
  readFileSync(join(root, "src/spec/dialect/__fixtures__", name), "utf8");
const DECK = [
  "valid-marketecture-deck-platform.yaml",
  "valid-marketecture-deck-offline-ai.yaml",
  "valid-marketecture-deck-hybrid.yaml",
];

const renderNode = (node, Component) =>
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
const renderEdge = (edge) =>
  renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(
        "svg",
        null,
        createElement(MkArrowEdgeView, {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          data: edge.data,
          selected: false,
          sourceX: 0,
          sourceY: 0,
          targetX: 0,
          targetY: 0,
        }),
      ),
    ),
  );

// ── A4: two-way arrows ────────────────────────────────────────────────────────────────

const ARROWS = mk(`regions:
  - type: row
    children:
      - { id: a, label: A }
      - { id: b, label: B }
      - { id: c, label: C }
arrows:
  - a <-> b
  - b <-> c: sync
  - { from: a, to: c, direction: both }
  - { from: c, to: a, direction: forward }
`);

test("a <-> b and direction: both compile as a two-way arrow; the default id is from->to as for a -> b", () => {
  assert.deepEqual(issuesOf(ARROWS).map(brief), []);
  const { ast, graph } = compileText(ARROWS);
  assert.deepEqual(
    ast.marketecture.arrows.map((a) => [a.id, a.from, a.to, a.direction]),
    [
      ["a->b", "a", "b", "both"],
      ["b->c", "b", "c", "both"],
      ["a->c", "a", "c", "both"],
      ["c->a", "c", "a", undefined],
    ],
  );
  assert.equal(ast.marketecture.arrows[1].label, "sync");
  const edge = (id) => graph.edges.find((e) => e.id === id);
  assert.equal(edge("a->b").data.laneGrid.direction, "both");
  assert.equal("direction" in edge("c->a").data.laneGrid, false);
});

test("direction: another value is not-in-enum; a direction inside a <-> value is refused", () => {
  const bad = mk(`regions:
  - type: row
    children: [{ id: a, label: A }, { id: b, label: B }]
arrows:
  - { from: a, to: b, direction: back }
`);
  assert.deepEqual(issuesOf(bad).map(brief), [
    "error not-in-enum arrows[0].direction",
  ]);
  const twice = mk(`regions:
  - type: row
    children: [{ id: a, label: A }, { id: b, label: B }]
arrows:
  - "a <-> b": { direction: forward }
`);
  const issues = issuesOf(twice);
  assert.equal(issues.length, 1, issues.map(brief).join("; "));
  assert.match(issues[0].message, /already draws a head at each end/);
});

test("<-> is a marketecture arrow only: process next and cross-lane arrows still read ->", async () => {
  const ids = await load("spec/dialect/ids.ts");
  assert.ok(new RegExp(ids.MK_ARROW_PATTERN).test("a <-> b"));
  assert.ok(new RegExp(ids.MK_ARROW_PATTERN).test("a -> b"));
  for (const name of ["NEXT_ARROW_PATTERN", "CROSS_ARROW_PATTERN"]) {
    if (!(name in ids)) continue;
    assert.equal(new RegExp(ids[name]).test("a <-> b"), false, name);
    assert.ok(new RegExp(ids[name]).test("a -> b"), name);
  }
});

test("a two-way arrow draws a head at each end; a one-way arrow one head, as before", () => {
  const { graph } = compileText(ARROWS);
  const both = renderEdge(graph.edges.find((e) => e.id === "a->b"));
  assert.equal(both.match(/data-slot="mk-arrow-head"/g)?.length, 2);
  assert.match(both, /data-end="source"/);
  assert.match(both, /data-direction="both"/);
  const one = renderEdge(graph.edges.find((e) => e.id === "c->a"));
  assert.equal(one.match(/data-slot="mk-arrow-head"/g)?.length, 1);
  assert.doesNotMatch(one, /data-end|data-direction/);
  // The head and line take the canvas ink a dark canvas sets, else today's arrow colour.
  assert.match(one, /var\(--atlas-diagram-canvas-ink, var\(--mk-arrow\)\)/);
});

// ── A6: title cells ───────────────────────────────────────────────────────────────────

const CELL = mk(`regions:
  - id: tiers
    type: row
    role: layer
    title: Consumers
    titlePlacement: cell
    children:
      - { id: a, label: Alpha, fill: accent }
      - { id: b, label: Beta }
  - id: band
    type: band
    title: Shared
    titlePlacement: cell
    titleFill: contrast
    children: [One, Two]
`);

test("titlePlacement: cell draws the title as the region's first cell, as wide as a tile, filled infra by default", () => {
  assert.deepEqual(issuesOf(CELL).map(brief), []);
  const { graph } = compileText(CELL);
  const tiers = byId(graph, "tiers");
  assert.equal(tiers.data.laneGrid.title, undefined, "no header");
  assert.equal(tiers.data.laneGrid.cellTitle, "Consumers");
  const cell = byId(graph, "tiers.title");
  assert.equal(cell.parentId, "tiers");
  assert.equal(cell.data.laneGrid.titleCell, true);
  assert.equal(cell.data.laneGrid.label, "Consumers");
  assert.equal(cell.data.laneGrid.fill, "infra");
  assert.equal(byId(graph, "band.title").data.laneGrid.fill, "contrast");
  // One cell of the row, as wide and tall as its tile siblings, before them.
  const [c, a, b] = ["tiers.title", "a", "b"].map(
    (id) => byId(graph, id).data.geometry.outer,
  );
  assert.ok(c.x < a.x && a.x < b.x);
  assert.ok(Math.abs(c.width - a.width) <= 1, `${c.width} vs ${a.width}`);
  assert.equal(c.height, a.height);
  // A title cell is the region's title, not an element: not selectable, counted or keyed as a tile.
  assert.equal(cell.selectable, false);
  assert.equal(cell.focusable, false);
  assert.equal(isMkElementTile(cell), false);
  assert.equal(isMkElementTile(byId(graph, "a")), true);
  assert.match(tiers.ariaLabel, /Consumers/);
});

test("a title cell draws its words centred and bold on its fill", () => {
  const { graph } = compileText(CELL);
  const html = renderNode(byId(graph, "tiers.title"), TileNode);
  assert.match(html, /data-title-cell="true"/);
  assert.match(html, /data-fill="infra"/);
  assert.match(html, /background:var\(--atlas-brand-diagram-infra\)/);
  assert.match(html, /font-bold/);
  assert.match(html, />Consumers</);
  const region = renderNode(byId(graph, "tiers"), RegionNode);
  assert.doesNotMatch(region, />Consumers</, "the header is not drawn");
});

test("a title cell is not a reorder slot: the plan's items and gaps are the authored children only", () => {
  const { graph } = compileText(CELL);
  const tiers = planRegions(graph.nodes).get("tiers");
  assert.deepEqual(
    tiers.items.map((i) => i.id),
    ["a", "b"],
  );
  assert.equal(tiers.gaps.length, 1, "one gap, between a and b");
  assert.equal(tiers.title, "Consumers");
  // The room the entries share starts after the title cell.
  const cell = byId(graph, "tiers.title").data.geometry.outer;
  assert.ok(tiers.content.x >= cell.x + cell.width);
});

test("a story step that lights a region lights its title cell with it, as it lit the header", async () => {
  const { storyDimmedNodes, DIMMED } = await load(
    "interaction/use-canvas-interaction.ts",
  );
  const { graph } = compileText(CELL);
  const dimmed = (lit) =>
    new Set(
      storyDimmedNodes(graph.nodes, new Set(lit))
        .filter((n) => n.domAttributes?.[DIMMED] === "true")
        .map((n) => n.id),
    );
  const region = dimmed(["tiers"]);
  assert.equal(region.has("tiers"), false);
  assert.equal(region.has("tiers.title"), false);
  assert.equal(region.has("a"), true);
  const tile = dimmed(["a"]);
  assert.equal(tile.has("tiers.title"), true);
  assert.equal(tile.has("a"), false);
});

test("titlePlacement: cell needs a horizontal region with a title; titleFill without it is a warning", () => {
  const issues = issuesOf(
    mk(`regions:
  - id: col
    type: column
    title: Side
    titlePlacement: cell
    children: [One]
  - id: bare
    type: row
    titlePlacement: cell
    children: [Two]
  - id: tall
    type: row
    direction: column
    title: Tall
    titlePlacement: cell
    children: [Three]
  - id: g
    type: grid
    title: Grid
    titlePlacement: cell
    children: [Four]
  - id: head
    type: band
    title: Head
    titleFill: accent
    children: [Five]
  - id: up
    type: band
    title: Up
    titlePlacement: sideways
    children: [Six]
`),
  );
  assert.deepEqual(issues.map(brief), [
    "error bad-region regions[0].titlePlacement",
    "error bad-region regions[1].titlePlacement",
    "error bad-region regions[2].titlePlacement",
    "error bad-region regions[3].titlePlacement",
    "warning bad-region regions[4].titleFill",
    "error not-in-enum regions[5].titlePlacement",
  ]);
  // The value is not used: the header is drawn as today.
  const { graph } = compileText(
    mk(`regions:
  - id: col
    type: column
    title: Side
    titlePlacement: cell
    children: [One]
`),
  );
  assert.equal(byId(graph, "col").data.laneGrid.title, "Side");
  assert.equal(byId(graph, "col.title"), undefined);
});

// ── A7: the sheet key ─────────────────────────────────────────────────────────────────

const FILLED = (legend) =>
  mk(`${legend}regions:
  - id: top
    type: row
    children:
      - { id: a, label: A, fill: accent }
      - { id: b, label: B, outline: dashed }
      - { id: c, label: C, fill: accent }
      - { id: d, label: D, fill: paper }
`);

test("legend: auto keys each fill and outline the file uses, in first-use order, with the role's label", () => {
  const { ast, graph, issues } = compileText(FILLED("legend: auto\n"));
  assert.deepEqual(
    issues.filter((i) => i.stage !== "flow-spec"),
    [],
  );
  const entries = ast.marketecture.legend;
  assert.deepEqual(
    entries.map((e) => [e.key, e.swatch, e.label]),
    [
      ["accent", "fill", "Accent"],
      ["dashed", "outline", "Dashed outline"],
      ["paper", "fill", "Paper"],
    ],
  );
  const sheet = byId(graph, "@marketecture");
  assert.deepEqual(sheet.data.laneGrid.legend, entries);
  // It takes part in layout: the regions end a band above the root's bottom.
  const top = byId(graph, "top").data.geometry.rect;
  const rootRect = sheet.data.geometry.rect;
  assert.ok(
    rootRect.y + rootRect.height - (top.y + top.height) >= LEGEND_BAND,
    "room for the key under the regions",
  );
  assert.ok(rootRect.width >= legendRowWidth(entries));
  const html = renderNode(sheet, RegionNode);
  assert.match(html, /data-slot="mk-legend"/);
  assert.equal(html.match(/data-slot="mk-legend-entry"/g)?.length, 3);
  assert.ok(
    html.includes(`background:var(${fillProperty("accent")})`),
    "the accent swatch",
  );
  assert.match(html, /data-swatch="outline"/);
  assert.match(html, /stroke-dasharray="4 3"/);
  assert.match(html, /var\(--atlas-diagram-canvas-ink, /);
  assert.match(html, />Dashed outline</);
});

test("a legend map keys exactly its entries, in written order; an unknown key is not-in-enum", () => {
  const { ast } = compileText(
    FILLED("legend:\n  paper: Open formats\n  dashed: Optional\n"),
  );
  assert.deepEqual(
    ast.marketecture.legend.map((e) => [e.key, e.label]),
    [
      ["paper", "Open formats"],
      ["dashed", "Optional"],
    ],
  );
  const issues = issuesOf(
    FILLED("legend:\n  acent: Analytics\n  paper: 3\n  infra: Base\n"),
  );
  assert.deepEqual(issues.map(brief), [
    "error not-in-enum legend.acent",
    "error wrong-type legend.paper",
  ]);
  assert.match(issues[0].message, /Did you mean "accent"/);
  // The schema refuses the same map.
  const v2 = schemaValidator();
  assert.equal(
    v2(parse(FILLED("legend:\n  acent: Analytics\n"))),
    false,
    "unknown key",
  );
  assert.ok(v2(parse(FILLED("legend:\n  accent: Analytics\n"))));
});

test("legend: none, or no legend, draws no key and lays out as today", () => {
  const plain = compileText(FILLED(""));
  const none = compileText(FILLED("legend: none\n"));
  for (const { ast, graph } of [plain, none]) {
    assert.equal(ast.marketecture.legend, undefined);
    const sheet = byId(graph, "@marketecture");
    assert.equal(sheet.data.laneGrid.legend, undefined);
    assert.equal(sheet.data.laneGrid.padding, undefined);
    assert.doesNotMatch(renderNode(sheet, RegionNode), /mk-legend/);
  }
  // auto without a single fill or outline has nothing to key.
  const bare = compileText(
    mk("legend: auto\nregions:\n  - type: row\n    children: [A, B]\n"),
  );
  assert.equal(bare.ast.marketecture.legend, undefined);
});

// ── Additivity, schema, publishing, guide, fixtures ───────────────────────────────────

test("a diagram without the new keys compiles to the scene it compiled to before", () => {
  const before = mk(`regions:
  - id: tiers
    type: row
    role: layer
    title: Consumers
    children: [{ id: a, label: A }, { id: b, label: B }]
arrows:
  - a -> b
`);
  const { graph } = compileText(before);
  assert.equal(byId(graph, "tiers").data.laneGrid.title, "Consumers");
  assert.equal(byId(graph, "tiers").data.laneGrid.cellTitle, undefined);
  assert.equal(byId(graph, "tiers.title"), undefined);
  assert.equal("direction" in graph.edges[0].data.laneGrid, false);
  const sheet = byId(graph, "@marketecture").data.laneGrid;
  for (const key of ["legend", "padding", "minWidth"])
    assert.equal(key in sheet, false, key);
  for (const node of graph.nodes)
    if (node.type === "mk/tile")
      assert.equal("titleCell" in node.data.laneGrid, false);
});

let validator;
function schemaValidator() {
  if (validator) return validator;
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  validator = ajv.compile(
    JSON.parse(
      readFileSync(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  return validator;
}

test("the v2 schema has the keys: <-> sugar, direction, titlePlacement, titleFill, the legend map", () => {
  const v2 = schemaValidator();
  assert.ok(v2(parse(ARROWS)), JSON.stringify(v2.errors));
  assert.ok(v2(parse(CELL)), JSON.stringify(v2.errors));
  assert.equal(
    v2(
      parse(
        mk(
          "regions:\n  - type: row\n    children: [{ id: a, label: A }, { id: b, label: B }]\narrows:\n  - { from: a, to: b, direction: back }\n",
        ),
      ),
    ),
    false,
  );
  assert.equal(
    v2(
      parse(
        mk(
          "regions:\n  - type: row\n    title: T\n    titlePlacement: side\n    children: [A]\n",
        ),
      ),
    ),
    false,
  );
});

test("the editor completes the new keys in a marketecture file", async () => {
  const { schemasAt } = await load("editor/yaml-schema.ts");
  const text = mk("regions:\n  - type: row\n");
  const keys = (path) =>
    schemasAt(path, text).flatMap((x) => Object.keys(x.properties ?? {}));
  for (const key of ["titlePlacement", "titleFill"])
    assert.ok(keys(["regions", 0]).includes(key), key);
  assert.ok(keys(["arrows", 0]).includes("direction"));
  const legend = schemasAt(["legend"], text);
  const map = legend
    .flatMap((x) => x.anyOf ?? [])
    .find((branch) => branch.type === "object");
  assert.ok(map, "the legend offers a map");
  for (const key of ["accent", "infra", "dashed", "solid"])
    assert.ok(key in map.properties, key);
});

test("publishing keeps the new keys", () => {
  const published = sanitizePublishedText(
    `${CELL}legend:\n  accent: Analytics\narrows:\n  - { from: a, to: b, direction: both }\n`,
  );
  for (const key of ["titlePlacement:", "titleFill:", "direction:", "legend:"])
    assert.ok(published.includes(key), key);
  assert.ok(published.includes("Analytics"));
  const sugar = sanitizePublishedText(ARROWS);
  assert.ok(sugar.includes("a <-> b"), sugar);
});

test("the hosted guide tells marketecture writers about <->, direction, title cells and the legend", async () => {
  const { KIND_GUIDES } =
    await import("../../server/managed/mcp/kind-guide.mjs");
  const text = KIND_GUIDES.marketecture.rules.join("\n");
  assert.match(text, /a <-> b/);
  assert.match(text, /direction: both/);
  assert.match(text, /titlePlacement: cell/);
  assert.match(text, /titleFill/);
  assert.match(text, /legend: auto/);
});

test("the deck fixtures F1–F3 validate with no issue, in the checker and the schema", () => {
  const v2 = schemaValidator();
  for (const name of DECK) {
    const text = fixture(name);
    assert.deepEqual(issuesOf(text).map(brief), [], name);
    assert.ok(v2(parse(text)), `${name}: ${JSON.stringify(v2.errors)}`);
    const { graph } = compileText(text);
    assert.ok(graph.nodes.length > 10, name);
  }
  // F1 is the title-cell and legend slide; F2 and F3 the two-way arrows.
  const f1 = compileText(fixture(DECK[0]));
  assert.equal(
    f1.graph.nodes.filter((n) => n.data.laneGrid?.titleCell).length,
    5,
  );
  assert.equal(f1.ast.marketecture.legend.length, 6);
  for (const name of DECK.slice(1)) {
    const { graph } = compileText(fixture(name));
    assert.ok(
      graph.edges.some((e) => e.data.laneGrid.direction === "both"),
      name,
    );
  }
});
