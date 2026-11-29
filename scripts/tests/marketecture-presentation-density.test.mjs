// DG-463 — presentation density (`density: presentation`) on three slide shapes, each from its
// fixture beside the other marketecture fixtures: pillars of different tile counts in one row
// fill their columns, a column of long list lines wraps left-aligned with its bullets and is
// measured as tall as its lines, and a chevron row's free text and list lines draw at the
// presentation sizes on a dark canvas. Each layout passes the lane-grid geometry check; the same
// files under standard density keep their compact sizes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(join(root, path), {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { compileText } = await load("src/state/compile-text.ts");
const lg = await load("src/layout/families/lane-grid.ts");
const items = await load("src/layout/families/lane-grid-items.ts");
const { visualTextWidth } = await load("src/layout/text-width.ts");
const { TileNode } = await load("src/nodes/marketecture/tile-node.tsx");
const { CaptionNode } = await load("src/nodes/marketecture/text-nodes.tsx");

const fixture = (name) =>
  readFile(join(root, "scripts/tests/fixtures", name), "utf8");
const PILLARS = await fixture("marketecture-presentation-pillars.yaml");
const BULLETS = await fixture("marketecture-presentation-bullets.yaml");
const CHEVRONS = await fixture("marketecture-presentation-chevrons.yaml");
const standard = (text) => text.replace(/^density: presentation\n/m, "");

/** The compiled scene (geometry attached) and the full layout of a marketecture text. */
const laidOut = (text) => {
  const compiled = compileText(text);
  assert.deepEqual(
    compiled.issues.filter((i) => i.stage !== "flow-spec"),
    [],
  );
  const { graph } = compiled;
  const layout = lg.layoutLaneGridScene({
    nodes: graph.nodes,
    edges: graph.edges,
  });
  return { graph, layout };
};
const regionOf = (layout, id) => layout.regions.find((r) => r.id === id);
const tilesIn = (layout, id) => layout.tiles.filter((t) => t.parent === id);
const render = (graph, id, Component) => {
  const node = graph.nodes.find((n) => n.id === id);
  return renderToStaticMarkup(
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
};
const tagsOf = (html, slot) =>
  [
    ...html.matchAll(new RegExp(`<[a-z]+[^>]*data-slot="${slot}"[^>]*>`, "g")),
  ].map((match) => match[0]);
// The presentation sizes of list lines and free text: 18 px text on 24 px lines.
const SIZE = { font: 18, line: 24 };
/** The shared estimate counts a 12 px glyph: the width of `text` drawn at 18 px. */
const at18 = (text) => Math.ceil((visualTextWidth(text) * SIZE.font) / 12);

test("presentation: pillar tiles of different counts fill their column's inner height", () => {
  const { layout } = laidOut(PILLARS);
  assert.deepEqual(lg.checkLaneGridGeometry(layout), []);
  const pillars = ["ingest", "store", "serve", "govern"];
  for (const id of pillars) {
    const { content } = regionOf(layout, id);
    const tiles = tilesIn(layout, id).sort((a, b) => a.rect.y - b.rect.y);
    assert.ok(tiles.length >= 2, id);
    const top = tiles[0].outer.y;
    const bottom = tiles.at(-1).outer.y + tiles.at(-1).outer.height;
    assert.ok(Math.abs(top - content.y) <= 1, `${id}: first tile at the top`);
    assert.ok(
      Math.abs(bottom - (content.y + content.height)) <= 1,
      `${id}: tiles fill the column (bottom ${bottom}, inner bottom ${content.y + content.height})`,
    );
    // The space between consecutive tiles stays the column's gap.
    for (let i = 1; i < tiles.length; i++)
      assert.equal(
        tiles[i].outer.y - (tiles[i - 1].outer.y + tiles[i - 1].outer.height),
        12,
        `${id}: gap ${i}`,
      );
  }
  // The two pillars of one tile count still line their tiles up (the role's slot rows).
  const rows = (id) =>
    tilesIn(layout, id).map((t) => [t.rect.y, t.rect.height]);
  assert.deepEqual(rows("ingest"), rows("serve"));
  // Standard density keeps today's slot rows: the tiles keep their own height.
  const plain = laidOut(standard(PILLARS)).layout;
  assert.deepEqual(lg.checkLaneGridGeometry(plain), []);
  const store = tilesIn(plain, "store");
  assert.ok(store.every((t) => t.rect.height === store[0].rect.height));
  assert.ok(
    tilesIn(plain, "ingest").at(-1).outer.y +
      tilesIn(plain, "ingest").at(-1).outer.height <
      regionOf(plain, "ingest").content.y +
        regionOf(plain, "ingest").content.height,
    "standard: a short pillar keeps its free space",
  );
});

test("presentation: a bullet item wraps left-aligned, keeps its bullet and is measured as tall as its lines", () => {
  const { graph, layout } = laidOut(BULLETS);
  assert.deepEqual(lg.checkLaneGridGeometry(layout), []);
  const labels = {
    "step-demo": "Offline demo on a laptop without network access",
    "step-pilot":
      "Pilot with one team for two weeks and collect their feedback",
    "step-train": "Training sessions for every support group",
    "step-docs": "Short guide",
  };
  for (const [id, text] of Object.entries(labels)) {
    const tile = layout.tiles.find((t) => t.id === id);
    assert.equal(tile.size, "bullet", id);
    // No truncation: the lines hold every word, none ends in an ellipsis.
    assert.equal(tile.lines.map((l) => l.text).join(" "), text, id);
    assert.ok(
      tile.lines.every((l) => !l.text.endsWith("…")),
      `${id}: not cut`,
    );
    // Left-aligned after the bullet: every line starts at the label's x, one indent in.
    assert.ok(tile.label.x > tile.rect.x, `${id}: indented`);
    for (const line of tile.lines) {
      assert.equal(line.rect.x, tile.label.x, `${id}: "${line.text}" left`);
      assert.equal(line.rect.height, SIZE.line, `${id}: line height`);
      assert.ok(
        at18(line.text) <= tile.rect.x + tile.rect.width - line.rect.x,
        `${id}: "${line.text}" fits its line`,
      );
    }
    // The bullet: a dot left of the text, centred on the first line.
    assert.ok(tile.icon, `${id}: a bullet`);
    assert.ok(tile.icon.x + tile.icon.width <= tile.label.x, `${id}: dot left`);
    const mid = tile.icon.y + tile.icon.height / 2;
    assert.ok(
      Math.abs(mid - (tile.lines[0].rect.y + SIZE.line / 2)) <= 1,
      `${id}: dot on the first line`,
    );
    // Measured height: every wrapped line (and the caption's) fits inside the item.
    const captionH = tile.caption ? tile.caption.height : 0;
    assert.ok(
      tile.rect.height >= tile.lines.length * SIZE.line + captionH,
      `${id}: ${tile.rect.height} holds ${tile.lines.length} lines`,
    );
    const last = (tile.captionLines.at(-1) ?? tile.lines.at(-1)).rect;
    assert.ok(
      last.y + last.height <= tile.rect.y + tile.rect.height,
      `${id}: last line inside`,
    );
  }
  // The long labels really wrap at the larger size.
  const demo = layout.tiles.find((t) => t.id === "step-demo");
  assert.ok(demo.lines.length >= 2, "the long label wraps");
  const train = layout.tiles.find((t) => t.id === "step-train");
  assert.equal(
    train.captionLines.map((l) => l.text).join(" "),
    "Recorded for later viewing by new joiners",
  );
  // The renderer draws the dot and left-aligned label lines at the list size.
  const html = render(graph, "step-demo", TileNode);
  assert.equal(tagsOf(html, "mk-bullet-dot").length, 1, "a bullet dot");
  const lines = tagsOf(html, "mk-tile-label");
  assert.equal(lines.length, demo.lines.length);
  for (const tag of lines) {
    assert.match(tag, /\btext-start\b/);
    assert.doesNotMatch(tag, /\btext-center\b/);
    assert.match(tag, new RegExp(`font-size:${SIZE.font}px`));
  }
});

test("presentation: a chevron row's stage text and bullets draw at the presentation sizes on a dark canvas", () => {
  const { graph, layout } = laidOut(CHEVRONS);
  assert.deepEqual(lg.checkLaneGridGeometry(layout), []);
  assert.equal(
    graph.nodes.find((n) => n.type === "mk/region" && !n.parentId).data.laneGrid
      .density,
    "presentation",
  );
  assert.equal(layout.connectors.length, 2, "two chevrons");
  const stages = ["explore", "build", "run"];
  for (const stage of stages) {
    const [text] = layout.captions.filter((c) => c.parent === stage);
    assert.ok(text, `${stage}: stage text`);
    const caption = graph.nodes.find((n) => n.id === text.id);
    assert.equal(caption.data.laneGrid.density, "presentation");
    // Wrapped at the presentation size, every line on a 24 px line, none cut.
    assert.ok(text.lines.length >= 2, `${stage}: the stage text wraps`);
    assert.equal(text.rect.height, text.lines.length * SIZE.line);
    for (const line of text.lines) {
      assert.equal(line.rect.height, SIZE.line, `${stage}: line height`);
      assert.ok(
        at18(line.text) <= text.rect.x + text.rect.width - line.rect.x,
        `${stage}: "${line.text}" fits`,
      );
    }
    for (const bullet of tilesIn(layout, stage)) {
      assert.equal(bullet.size, "bullet");
      assert.ok(bullet.icon, `${bullet.id}: a bullet`);
      for (const line of bullet.lines)
        assert.equal(line.rect.height, SIZE.line, bullet.id);
    }
    const html = render(graph, text.id, CaptionNode);
    assert.match(html, new RegExp(`font-size:${SIZE.font}px`), stage);
    const bulletHtml = render(graph, tilesIn(layout, stage)[0].id, TileNode);
    assert.match(bulletHtml, new RegExp(`font-size:${SIZE.font}px`));
    assert.equal(tagsOf(bulletHtml, "mk-bullet-dot").length, 1);
  }
  // Standard density keeps the compact stage text and list lines (additive).
  const plain = laidOut(standard(CHEVRONS));
  assert.deepEqual(lg.checkLaneGridGeometry(plain.layout), []);
  for (const caption of plain.layout.captions) {
    assert.ok(
      caption.lines.every((l) => l.rect.height === 18),
      caption.id,
    );
    const node = plain.graph.nodes.find((n) => n.id === caption.id);
    assert.equal("density" in node.data.laneGrid, false);
    assert.doesNotMatch(
      render(plain.graph, caption.id, CaptionNode),
      /font-size/,
    );
  }
  // A file without `items` draws `feature`: its list lines keep that style's own lines.
  const feature = items.itemMetricsOf("feature");
  for (const bullet of plain.layout.tiles)
    assert.ok(
      bullet.lines.every((l) => l.rect.height === feature.labelLine),
      bullet.id,
    );
});
