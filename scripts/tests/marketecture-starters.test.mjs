/**
 * DG-93 D2b2 - the six base marketecture kind starters: metadata, body, zero compile issues, zero
 * lane-grid geometry issues at natural size and on a 16:9 sheet, and a readable sheet scale. The
 * organization pack's showcase starters, layered over them, are a pack check
 * (pack/<id>/checks/<this file name>).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const opts = { root, configFile: false, logLevel: "error" };
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/marketecture-entry.ts"),
  opts,
);
const { module: core } = await runnerImport(
  join(root, "src/workspace/starters-core.ts"),
  opts,
);
const catalog = m.bundledCatalog();
const dir = join(layered, "starters/marketecture");
const EXPECTED = [
  "blank",
  "capability-map",
  "hub",
  "journey",
  "pillars",
  "stack",
];
const MIN_SCALE = 0.6;
const text = (id) => readFileSync(join(dir, `${id}.yaml`), "utf8");
const describe = (i) =>
  `${i.code} @ ${i.range?.start.line}:${i.range?.start.col} ${i.message}`;
// The pipeline (D2b1) drops `kind-not-implemented` once drawing is on; until then it is the one
// issue a marketecture file carries.
const checked = (id) => {
  const r = m.checkText(text(id), m.ICON_NAMES, { catalog });
  return {
    ...r,
    issues: r.issues.filter((i) => i.code !== "kind-not-implemented"),
  };
};
/** The lane-grid document the scene describes: what drawing lays out. */
const documentOf = (id) => {
  const r = checked(id);
  assert.ok(r.ast, `${id}: parsed`);
  return m.marketectureDocument(r.ast);
};
const geometry = (layout) =>
  m.checkLaneGridGeometry(layout).map((i) => `${i.code}: ${i.message}`);

test("the six base starters exist, nothing else is in the base folder, and the layered folder keeps them", () => {
  const base = join(root, "workspace/starters/marketecture");
  assert.deepEqual(
    readdirSync(base)
      .map((n) => n.replace(/\.yaml$/, ""))
      .sort(),
    EXPECTED,
  );
  assert.ok(readdirSync(base).every((n) => n.endsWith(".yaml")));
  const layeredNames = readdirSync(dir);
  assert.ok(layeredNames.every((n) => n.endsWith(".yaml")));
  for (const id of EXPECTED) assert.ok(layeredNames.includes(`${id}.yaml`), id);
});

for (const id of EXPECTED) {
  test(`${id}: metadata, body and v2 header`, () => {
    const source = text(id);
    const { label, summary } = core.starterMeta(source);
    assert.ok(label && label.length <= 40, `${id}: label ${label}`);
    assert.ok(summary && summary.length <= 140, `${id}: summary`);
    const body = core.starterBody(source, "marketecture");
    assert.equal(body, source.replace(/^# starter-(label|summary):.*\n/gm, ""));
    assert.ok(body.startsWith('diagram: "2"\nkind: marketecture\n'), id);
    assert.ok(!/^# starter-/m.test(body));
  });

  test(`${id}: compiles with zero issues`, () => {
    const r = checked(id);
    assert.deepEqual(r.issues.map(describe), []);
    assert.ok(r.ast?.marketecture, `${id}: has a marketecture`);
    const { spec } = m.compileMarketecture(r.ast);
    assert.ok(spec, `${id}: compiled`);
  });

  test(`${id}: zero geometry issues at natural size and on a 16:9 sheet, readable scale`, () => {
    const doc = documentOf(id);
    const natural = m.layoutLaneGrid(doc);
    assert.deepEqual(geometry(natural), [], `${id} natural`);
    assert.deepEqual(natural.unrouted, [], `${id}: every arrow routed`);
    const sheeted = m.layoutLaneGrid({ ...doc, sheet: { aspect: 16 / 9 } });
    assert.deepEqual(geometry(sheeted), [], `${id} 16:9`);
    assert.ok(sheeted.sheet, `${id}: sheet`);
    const scale = sheeted.sheet.scale;
    console.log(
      `# ${id}: regions ${natural.regions.length - 1}, tiles ${natural.tiles.length}, scale ${scale.toFixed(2)}`,
    );
    assert.ok(scale >= MIN_SCALE, `${id}: sheet scale ${scale.toFixed(2)}`);
  });
}
