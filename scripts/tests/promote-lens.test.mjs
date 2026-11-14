/**
 * DG-93 D4b — "Promote lens to marketecture diagram" on every architecture example and template
 * of the frozen corpus (scripts/fixtures/kind-baseline/corpus): the promoted file is a v2
 * marketecture that compiles with zero issues (its `ws/` refs resolved against the corpus, so
 * the drill-ins are checked too), lays out with zero lane-grid geometry issues at natural size
 * and on a 16:9 sheet, carries the source's title and description, and every tile references
 * the source. Deterministic: promoting twice gives the same text.
 */
import assert from "node:assert/strict";
import {
  BASE_KIND_CORPUS,
  layeredCorpus,
} from "./helpers/dialect-fixtures.mjs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const opts = { root, configFile: false, logLevel: "error" };
const load = async (file) =>
  (await runnerImport(join(root, file), opts)).module;
const m = await load("scripts/tests/fixtures/marketecture-entry.ts");
const { promoteLens, sourceRef, PROMOTE_UI } = await load(
  "src/visual/promote-lens.ts",
);
const { resolveVisual } = await load("src/visual/resolve-visual.ts");
const { buildComponentTable } = await load("src/spec/compose/resolver.ts");
const { marketectureItems } = await load("src/spec/dialect/ids.ts");

const corpus = layeredCorpus();
const catalog = m.bundledCatalog();
const SHEET = { aspect: 16 / 9, maxScale: 1.5 };
const read = (path) => readFileSync(join(corpus, path), "utf8");
/** Every corpus file, as the resolver's file snapshot (`components/…`, `examples/…`). */
const files = new Map();
for (const folder of readdirSync(corpus))
  for (const walk of [folder]) {
    const visit = (rel) => {
      for (const entry of readdirSync(join(corpus, rel), {
        withFileTypes: true,
      })) {
        const path = `${rel}/${entry.name}`;
        if (entry.isDirectory()) visit(path);
        else if (path.endsWith(".yaml"))
          files.set(path, { text: read(path), mtime: 1 });
      }
    };
    visit(walk);
  }
const sources = [...files.keys()].filter(
  (path) => path.startsWith("examples/") || path.startsWith("templates/"),
);
const describe = (i) =>
  `${i.code} @ ${i.range?.start.line}:${i.range?.start.col} ${i.message}`;

function promote(path) {
  const checked = m.checkText(read(path), m.ICON_NAMES, { catalog, files });
  assert.ok(checked.ast, `${path}: parsed`);
  const components = buildComponentTable(checked.ast, files, {
    catalog,
    iconNames: m.ICON_NAMES,
  });
  const { lens } = resolveVisual(checked.ast, { catalog, components });
  assert.ok(lens, `${path}: has a visual lens`);
  return {
    ast: checked.ast,
    result: promoteLens(
      {
        lens,
        sourcePath: path,
        title: checked.ast.title,
        description: checked.ast.description,
      },
      m.ICON_NAMES,
    ),
  };
}

// The base corpus's architecture examples and templates, each promoted below; an organization
// pack's corpus adds its own, and how many it adds is a pack check
// (pack/<id>/checks/corpus-lenses.test.mjs).
const BASE_SOURCES = ["examples/clickhouse-cloud-stack.yaml"];

test("the corpus has architecture examples and templates to promote", () => {
  assert.deepEqual(
    sources.filter((path) => existsSync(join(BASE_KIND_CORPUS, path))).sort(),
    BASE_SOURCES,
    sources.join(", "),
  );
});

for (const path of sources) {
  test(`${path}: promotes to a marketecture that compiles, lays out and drills back`, () => {
    const { ast, result } = promote(path);
    assert.ok(result, `${path}: promoted`);
    const checked = m.checkText(result.text, m.ICON_NAMES, { catalog, files });
    assert.deepEqual(checked.issues.map(describe), [], `${path}: issues`);
    assert.equal(checked.ast.kind, "marketecture");
    assert.equal(checked.ast.sourceVersion, "2");
    assert.equal(
      checked.ast.title,
      PROMOTE_UI.title(ast.title ?? path.split("/").at(-1)),
    );
    if (ast.description) assert.equal(checked.ast.description, ast.description);
    // Every tile drills into the source architecture, and that ref resolves.
    const tiles = marketectureItems(checked.ast.marketecture.regions).filter(
      (item) => item.item === "tile",
    );
    assert.equal(tiles.length, result.tiles);
    assert.ok(tiles.length > 0);
    for (const tile of tiles) {
      assert.equal(tile.ref, sourceRef(path), `${path}: ${tile.id} ref`);
      assert.equal(tile.size, "card");
    }
    const entry = checked.components?.get(path);
    assert.equal(entry?.status, "ok", `${path}: the source resolves`);
    assert.equal(entry.kind, "architecture");
    // Regions: an optional band, then one row of columns.
    const top = checked.ast.marketecture.regions;
    assert.equal(top.at(-1).type, "row");
    assert.ok(top.at(-1).children.every((child) => child.type === "column"));
    if (top.length === 2) assert.equal(top[0].type, "band");
    assert.ok(top.length <= 2);
    // Geometry: the compiled document at natural size and on the 16:9 sheet.
    const doc = m.marketectureDocument(checked.ast);
    const natural = m.checkLaneGridGeometry(m.layoutLaneGrid(doc));
    const sheeted = m.checkLaneGridGeometry(
      m.layoutLaneGrid({ ...doc, sheet: SHEET }),
    );
    assert.deepEqual(
      natural.map((i) => i.message),
      [],
      `${path}: natural`,
    );
    assert.deepEqual(
      sheeted.map((i) => i.message),
      [],
      `${path}: 16:9`,
    );
    // Arrows: every kept flow is drawn; every lens flow between tiles is kept or named.
    assert.equal((checked.ast.marketecture.arrows ?? []).length, result.arrows);
    if (result.omitted.length)
      assert.match(result.text, /^# Flows not drawn as arrows/m);
    assert.equal(result.folder, path.split("/").slice(0, -1).join("/"));
    assert.equal(
      result.stem,
      `${path
        .split("/")
        .at(-1)
        .replace(/\.yaml$/, "")}-overview`,
    );
    // Deterministic.
    assert.equal(promote(path).result.text, result.text);
  });
}

test("a lens with flows keeps arrows between promoted tiles", () => {
  const counts = sources.map((path) => promote(path).result.arrows);
  assert.ok(
    counts.some((count) => count > 0),
    `arrows per source: ${counts.join(", ")}`,
  );
});
