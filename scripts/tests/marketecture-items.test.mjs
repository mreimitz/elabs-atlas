// The marketecture `items:` option: the dialect (values, unknown value, not-for-kind, schema,
// completions), that `classic` is the original layout exactly, that a file without the key draws
// `feature` (owner decision 2026-10-07), and that every icon-led style lays the layered fixture
// out without overlaps or clipping.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/marketecture-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const base = await readFile(
  join(root, "scripts/tests/fixtures/marketecture-items.yaml"),
  "utf8",
);
const STYLES = ["icon-top", "icon-badge", "feature"];
const withItems = (value) =>
  value === undefined
    ? base
    : base.replace("title:", `items: ${value}\ntitle:`);
const check = (text) => m.checkText(text, m.ICON_NAMES, {});
const real = (result) =>
  result.issues.filter((i) => i.code !== "kind-not-implemented");
const layoutOf = (value) => {
  const result = check(withItems(value));
  assert.deepEqual(real(result), [], String(value));
  return m.layoutLaneGrid(m.marketectureDocument(result.ast));
};
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("items accepts the four values; an absent key stays unset in the AST", () => {
  for (const value of ["classic", ...STYLES]) {
    const r = check(withItems(value));
    assert.deepEqual(real(r), [], value);
    assert.equal(r.ast.marketecture.itemStyle, value);
  }
  assert.equal(check(base).ast.marketecture.itemStyle, undefined);
});

test("an unknown items value is a positioned not-in-enum error and draws the default", () => {
  const r = check(withItems("huge"));
  assert.deepEqual(
    real(r).map((i) => `${i.code}@${i.range?.start.line}`),
    ["not-in-enum@3"],
  );
  assert.equal(r.ast.marketecture.itemStyle, undefined);
});

test("items is not-for-kind outside a marketecture", () => {
  for (const kind of ["process", "sequence", "erd", "tree"]) {
    assert.ok(m.NOT_FOR_KIND[kind].includes("items"), kind);
    const r = check(`diagram: "2"\nkind: ${kind}\nitems: feature\n`);
    assert.ok(
      r.issues.some((i) => i.code === "not-for-kind" && i.path === "items"),
      `${kind}: ${JSON.stringify(r.issues.map((i) => i.code))}`,
    );
  }
});

test("the v2 schema and the editor's completions carry items", async () => {
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  assert.deepEqual(schema.$defs.rootMarketectureItems.enum, [
    "classic",
    ...STYLES,
  ]);
  const branch = schema.oneOf.find((b) =>
    b.title.endsWith("kind: marketecture"),
  );
  assert.ok(branch.properties.items);
  for (const other of ["process", "sequence", "erd", "tree", "architecture"]) {
    const b = schema.oneOf.find((x) => x.title.endsWith(`kind: ${other}`));
    assert.equal(b.properties.items, undefined, other);
  }
  const found = m
    .schemasAt(["items"], 'diagram: "2"\nkind: marketecture\nitems: x\n')
    .flatMap((s) => s.enum ?? []);
  assert.deepEqual(found, ["classic", ...STYLES]);
});

test("classic retains its compact items with the improved region heading rhythm", () => {
  assert.equal(
    hash(layoutOf("classic")),
    "d7b859c38821fb7b9c8b4459cab558ba2f0e75b367197dc9a735d23adf8166a1",
    "classic layout drifted from the reviewed heading upgrade",
  );
});

test("a file without items draws feature (owner decision 2026-10-07)", () => {
  assert.deepEqual(layoutOf(undefined), layoutOf("feature"));
  assert.notDeepEqual(layoutOf(undefined), layoutOf("classic"));
});

test("each icon-led style lays out without overlaps, clipped text or escapes", () => {
  const classic = layoutOf("classic");
  for (const style of STYLES) {
    const layout = layoutOf(style);
    assert.deepEqual(m.checkLaneGridGeometry(layout), [], style);
    const tile = (l, id) => l.tiles.find((t) => t.id === id);
    const bigger = tile(layout, "finance").rect;
    assert.ok(
      bigger.height > tile(classic, "finance").rect.height,
      `${style}: items grow`,
    );
    // More than four items in a region: every style uses the badge layout (icon left of text).
    const icon = tile(layout, "finance").icon;
    assert.ok(
      icon.x < tile(layout, "finance").lines[0].rect.x,
      `${style}: badge layout`,
    );
    for (const t of layout.tiles) {
      // Text sits inside its frame; the icon too.
      for (const line of [...t.lines, ...t.captionLines]) {
        assert.ok(
          line.rect.y >= t.rect.y,
          `${style} ${t.id}: text above frame`,
        );
        assert.ok(
          line.rect.y + line.rect.height <= t.rect.y + t.rect.height,
          `${style} ${t.id}: text below frame`,
        );
      }
      if (t.icon) {
        assert.ok(t.icon.y >= t.rect.y, `${style} ${t.id}: icon above frame`);
        assert.ok(
          t.icon.x >= t.rect.x &&
            t.icon.x + t.icon.width <= t.rect.x + t.rect.width,
          `${style} ${t.id}: icon outside frame`,
        );
      }
    }
    // Headings: a band's title is a left column; a panel's header band reserves 48 px.
    const band = layout.regions.find((r) => r.id === "outcomes");
    assert.equal(band.header.x, band.rect.x, style);
    assert.equal(band.header.height, band.rect.height, style);
    assert.ok(band.header.width < band.rect.width / 4, style);
    assert.ok(
      layout.regions.find((r) => r.id === "platform").header.height === 48,
    );
    // Bands stay one row: a band with more than four items is no taller than 100 px.
    assert.ok(band.rect.height <= 100, `${style}: band ${band.rect.height}`);
    // Cards keep their members and caption inside.
    const card = tile(layout, "framework");
    assert.equal(card.members.length, 2);
    const last = card.captionLines.at(-1).rect;
    assert.ok(last.y + last.height <= card.rect.y + card.rect.height, style);
  }
});

test("a tile in a region of at most four items keeps the icon above the label (stack styles)", () => {
  const stacked = (style) => {
    const t = layoutOf(style).tiles.find((x) => x.id === "lakehouse");
    return t.icon.y + t.icon.height <= t.lines[0].rect.y;
  };
  assert.equal(stacked("icon-top"), true);
  assert.equal(stacked("feature"), true);
  assert.equal(stacked("icon-badge"), false);
});

test("cards align title, members and captions to a shared content inset", () => {
  for (const style of STYLES) {
    const card = layoutOf(style).tiles.find((t) => t.id === "framework");
    assert.equal(card.icon.x - card.rect.x, 16, style);
    assert.equal(card.members[0].rect.x, card.caption.x, style);
    assert.equal(card.caption.x - card.rect.x, 16, style);
    assert.ok(
      card.members[0].rect.y >= card.label.y + card.label.height + 8,
      style,
    );
    assert.ok(
      card.caption.y + card.caption.height <=
        card.rect.y + card.rect.height - 16,
      style,
    );
  }
});

test("items reaches the scene: tiles and regions carry itemStyle, classic carries none", () => {
  const scene = (value) =>
    m.compileMarketecture(check(withItems(value)).ast).spec.nodes;
  for (const n of scene("classic"))
    assert.equal(n.data.laneGrid?.itemStyle, undefined, n.id);
  const nodes = scene("feature");
  assert.deepEqual(scene(undefined), nodes, "no items key draws feature");
  assert.equal(
    nodes.find((n) => n.id === "lakehouse").data.laneGrid.itemStyle,
    "feature",
  );
  assert.equal(
    nodes.find((n) => n.id === "outcomes").data.laneGrid.itemStyle,
    "feature",
  );
});
