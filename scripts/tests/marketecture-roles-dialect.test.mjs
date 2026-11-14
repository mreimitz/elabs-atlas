// DG-121 C — the marketecture role, emphasis, span and sheet keys end to end: their diagnostics,
// the scene data the lane-grid family reads, the Slide lens under each sheet intent, publishing,
// the renderers' role and hero styling, and the commerce-capabilities fixture (RS-09 1.3), which
// fills 16:9 with equal pillars and aligned arrow chips from roles alone.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { compileText } = await load("src/state/compile-text.ts");
const mg = await load("src/state/marketecture-graph.ts");
const lg = await load("src/layout/families/lane-grid.ts");
const types = await load("src/spec/dialect/types.ts");
const { sanitizePublishedText } = await load("src/viewer/manifest.ts");
const { TileNode } = await load("src/nodes/marketecture/tile-node.tsx");
const { RegionNode } = await load("src/nodes/marketecture/region-node.tsx");

const mk = (body) => `diagram: "2"\nkind: marketecture\n${body}`;
const at = (i) => `${i.code} @ ${i.range?.start.line}:${i.range?.start.col}`;
const issuesOf = (text) =>
  compileText(text)
    .issues.filter((i) => i.stage !== "flow-spec")
    .map(at);
const layoutOf = (graph) =>
  lg.layoutLaneGridScene({ nodes: graph.nodes, edges: graph.edges });
const rootOf = (graph) =>
  graph.nodes.find((n) => n.type === "mk/region" && !n.parentId);
const byId = (graph, id) => graph.nodes.find((n) => n.id === id);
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

const VALID = mk(`sheet: "4:3"
regions:
  - id: top
    type: band
    role: layer
    children:
      - { id: wide, label: Wide, span: 2 }
      - { id: lead, label: Lead, emphasis: hero }
      - { id: quiet, label: Quiet, emphasis: muted }
      - { id: sized, label: Sized, emphasis: hero, size: chip }
  - id: base
    type: band
    role: foundation
    children: [One, Two, Three]
`);

test("the dialect constants match the engine: one default sheet, the same vocabularies", () => {
  assert.equal(types.DEFAULT_MK_SHEET, lg.LANE_GRID_DEFAULT_SHEET);
  assert.equal(types.DEFAULT_MK_SHEET, "16:9");
  assert.deepEqual([...types.MK_SHEETS], ["16:9", "4:3", "free"]);
  assert.deepEqual(
    [...types.MK_REGION_ROLES],
    ["layer", "pillar", "platform", "foundation", "hub", "aside"],
  );
  assert.deepEqual([...types.MK_TILE_EMPHASES], ["hero", "normal", "muted"]);
});

test("valid role, emphasis, span and sheet report nothing and reach the scene", () => {
  const compiled = compileText(VALID);
  assert.deepEqual(compiled.issues, []);
  const { graph } = compiled;
  assert.equal(rootOf(graph).data.laneGrid.sheetIntent, "4:3");
  assert.equal(byId(graph, "top").data.laneGrid.role, "layer");
  assert.equal(byId(graph, "base").data.laneGrid.role, "foundation");
  assert.equal(byId(graph, "wide").data.laneGrid.span, 2);
  // Emphasis sets the size only when none is written: hero is a card, muted a bullet.
  assert.equal(byId(graph, "lead").data.laneGrid.emphasis, "hero");
  assert.equal(byId(graph, "lead").data.geometry.size, "card");
  assert.equal(byId(graph, "quiet").data.geometry.size, "bullet");
  assert.equal(byId(graph, "sized").data.geometry.size, "chip");
  // 4:3 fills that aspect.
  const sheet = layoutOf(graph).sheet;
  assert.ok(Math.abs(sheet.rect.width / sheet.rect.height - 4 / 3) < 0.01);
});

test("wrong values, a span beyond its grid and a key on the wrong entry are reported on the key", () => {
  assert.deepEqual(
    issuesOf(
      mk(`sheet: wide
regions:
  - id: a
    type: band
    role: banana
    emphasis: hero
    children:
      - { label: T, emphasis: loud, role: layer }
      - { label: U, span: 0 }
      - { label: V, span: 13 }
      - { text: Caption, role: pillar }
      - { badge: New, emphasis: muted }
  - id: g
    type: grid
    columns: 2
    children:
      - { label: W, span: 3 }
      - { label: X, span: 2 }
`),
    ).sort(),
    [
      "bad-span @ 19:27",
      "not-for-element @ 10:37",
      "not-for-element @ 13:26",
      "not-for-element @ 14:23",
      "not-for-element @ 8:5",
      "not-in-enum @ 10:31",
      "not-in-enum @ 3:8",
      "not-in-enum @ 7:11",
      "out-of-range @ 11:27",
      "out-of-range @ 12:27",
    ].sort(),
  );
  const messages = compileText(
    mk(
      "regions:\n  - type: grid\n    children:\n      - { label: W, span: 4 }\n      - { label: T, role: layer }\n",
    ),
  ).issues.map((i) => `${i.code}: ${i.message}`);
  assert.ok(
    messages.some((m) =>
      /^bad-span: This entry spans 4 cells but its grid has 3 columns/.test(m),
    ),
    messages.join("\n"),
  );
  assert.ok(
    messages.some((m) =>
      /^not-for-element: Only a region has a role \(layer, .*\); this entry is a tile/.test(
        m,
      ),
    ),
    messages.join("\n"),
  );
});

test("Slide: a filling sheet writes no root justify; sheet: free keeps justify: center", () => {
  const body =
    "regions:\n  - type: band\n    role: layer\n    children: [A, B, C]\n";
  const filled = compileText(mk(body)).graph;
  assert.equal(rootOf(filled).data.laneGrid.sheetIntent, undefined);
  assert.equal("justify" in rootOf(filled).data.laneGrid, false);
  assert.ok(rootOf(filled).data.laneGrid.sheet);
  const free = compileText(mk(`sheet: free\n${body}`)).graph;
  assert.equal(rootOf(free).data.laneGrid.sheetIntent, "free");
  assert.equal(rootOf(free).data.laneGrid.justify, "center");
  // Neither lens writes the document: switching lenses and back is the compile's graph.
  const canvas = mg.withMarketectureLayout(filled, "canvas");
  assert.equal("justify" in rootOf(canvas).data.laneGrid, false);
  assert.equal("sheet" in rootOf(canvas).data.laneGrid, false);
});

test("publishing keeps sheet, role, span and emphasis, and the published file lays out the same", () => {
  const published = sanitizePublishedText(VALID);
  for (const key of [
    "role: layer",
    "role: foundation",
    "span: 2",
    "emphasis: hero",
    "emphasis: muted",
  ])
    assert.ok(published.includes(key), key);
  assert.equal(
    rootOf(compileText(published).graph).data.laneGrid.sheetIntent,
    "4:3",
  );
  const ids = (g) => g.nodes.map((n) => [n.id, n.position, n.width, n.height]);
  assert.deepEqual(
    ids(compileText(published).graph),
    ids(compileText(VALID).graph),
  );
});

test("renderers: platform and foundation regions are muted, a hero tile has a tinted frame", () => {
  const { graph } = compileText(VALID);
  const base = render(byId(graph, "base"), RegionNode);
  assert.match(base, /data-role="foundation"/);
  assert.match(
    base,
    /background:color-mix\(in oklab, var\(--mk-region-muted\) 55%/,
  );
  const top = render(byId(graph, "top"), RegionNode);
  assert.match(top, /data-role="layer"/);
  assert.doesNotMatch(top, /color-mix/);
  const lead = render(byId(graph, "lead"), TileNode);
  assert.match(lead, /data-emphasis="hero"/);
  assert.match(lead, /data-size="card"/);
  assert.match(lead, /--mk-region-accent/);
  assert.doesNotMatch(
    render(byId(graph, "wide"), TileNode),
    /--mk-region-accent/,
  );
});

test("commerce capabilities (RS-09 1.3): roles alone fill 16:9 with equal pillars and aligned chips", async (t) => {
  const text = await readFile(
    `${root}/scripts/fixtures/layout-quality/commerce-capabilities.yaml`,
    "utf8",
  );
  for (const key of ["weight", "justify", "slot", "sheet"])
    assert.doesNotMatch(
      text,
      new RegExp(`^\\s*-?\\s*${key}:|[{,]\\s*${key}:`, "m"),
      key,
    );
  const compiled = compileText(text);
  assert.deepEqual(compiled.issues, []);
  const bounds = [];
  for (const lens of ["slide", "canvas"]) {
    const layout = layoutOf(mg.withMarketectureLayout(compiled.graph, lens));
    assert.deepEqual(lg.checkLaneGridGeometry(layout), [], lens);
    const { rect } = layout.sheet;
    const aspect = rect.width / rect.height;
    const fill =
      (layout.bounds.width * layout.bounds.height) / (rect.width * rect.height);
    const pillars = ["orders", "fulfilment", "service"].map(
      (id) => layout.regions.find((r) => r.id === id).rect,
    );
    const widths = pillars.map((r) => r.width);
    const chips = layout.arrows.map(
      (a) => a.label.rect.y + a.label.rect.height / 2,
    );
    t.diagnostic(
      `${lens}: sheet ${rect.width}x${rect.height} aspect ${aspect.toFixed(4)}, bounds ${layout.bounds.width}x${layout.bounds.height}, fill ${(fill * 100).toFixed(1)}%, pillars ${widths.join("/")}, chip y ${chips.join("/")}`,
    );
    assert.ok(
      Math.abs(aspect / (16 / 9) - 1) < 0.01,
      `${lens} aspect ${aspect}`,
    );
    // The regions fill 16:9 up to one uniform margin in both lenses (no empty band below or
    // beside them). On the Slide lens the 1.5x upscale cap (DG-93 D2b1) grows the frame, and the
    // regions grow with it (owner decision 2026-10-11), so its bounds are at least Canvas's.
    bounds.push(layout.bounds);
    const mx = rect.width - layout.bounds.width;
    const my = rect.height - layout.bounds.height;
    assert.ok(Math.abs(mx - my) <= 2, `${lens} margins ${mx} / ${my}`);
    assert.ok(
      Math.max(...widths) - Math.min(...widths) <= 2,
      `${lens} pillars ${widths}`,
    );
    assert.equal(chips.length, 3);
    assert.ok(
      Math.max(...chips) - Math.min(...chips) <= 2,
      `${lens} chips ${chips}`,
    );
  }
  assert.ok(
    bounds[0].width >= bounds[1].width && bounds[0].height >= bounds[1].height,
    "the Slide frame never shrinks the regions below Canvas",
  );
  // sheet: free (the Slide lens before DG-121) centres the spare height around the regions;
  // the default gives it to them. Measured as the root height the top-level regions cover.
  const covered = (layout) => {
    const top = layout.regions.filter((r) => r.depth === 1);
    const span =
      Math.max(...top.map((r) => r.rect.y + r.rect.height)) -
      Math.min(...top.map((r) => r.rect.y));
    return span / layout.bounds.height;
  };
  const filled = layoutOf(compiled.graph);
  const free = layoutOf(compileText(`${text.trimEnd()}\nsheet: free\n`).graph);
  t.diagnostic(
    `regions cover ${(100 * covered(filled)).toFixed(1)}% of the root height (16:9), ${(100 * covered(free)).toFixed(1)}% (free)`,
  );
  assert.ok(covered(filled) > 0.9, "the regions take the spare height");
  assert.ok(covered(free) < covered(filled), "free is not stretched");
});
