// DG-117 F: the generated Layout guide reads the dialect definitions and its recipes validate.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(join(root, file), {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const g = await load("src/spec/dialect/layout-guide.ts");
const defs = await load("src/spec/dialect/definitions.ts");
const { checkText } = await load("src/spec/check-text.ts");
const { ICON_NAMES } = await load("src/icons/icon-names.ts");

const KINDS = ["architecture", "marketecture"];
const definitionOf = {
  architecture: {
    diagram: defs.ROOT_DEF,
    zone: defs.ZONE_DEF,
    node: defs.NODE_DEF,
    flow: defs.FLOW_DEF,
  },
  marketecture: {
    diagram: defs.ROOT_DEF_MARKETECTURE,
    region: defs.REGION_DEF,
    tile: defs.TILE_DEF,
    caption: defs.CAPTION_DEF,
  },
};

for (const kind of KINDS) {
  test(`${kind}: every key exists in the definitions with a description`, () => {
    const { keys } = g.layoutGuide(kind);
    assert.ok(keys.length >= 10);
    for (const k of keys) {
      const f = definitionOf[kind][k.element]?.fields[k.key];
      assert.ok(f, `${k.element}.${k.key} missing from definitions`);
      assert.ok(k.description.length > 20, `${k.element}.${k.key} description`);
      assert.equal(k.description, f.description?.trim());
      assert.deepEqual(k.values, f.values);
      if (f.default !== undefined) assert.equal(k.default, f.default);
      else assert.equal(k.default, undefined);
    }
  });

  test(`${kind}: every recipe passes the dialect check with no errors`, () => {
    const { recipes } = g.layoutGuide(kind);
    // DG-122 C: architecture adds "Story acts" to its three; DG-232 adds
    // "Identity bar under a cluster".
    assert.equal(recipes.length, kind === "architecture" ? 6 : 3);
    for (const r of recipes) {
      const result = checkText(r.yaml, ICON_NAMES);
      const errors = result.issues.filter(
        (i) => i.severity === "error" && i.code !== "kind-not-implemented",
      );
      assert.deepEqual(
        errors.map((i) => `${i.code}: ${i.message}`),
        [],
        r.title,
      );
      assert.ok(r.when.length > 20);
    }
  });

  test(`${kind}: text names every key and recipe, and is deterministic`, () => {
    const a = g.layoutGuide(kind);
    assert.equal(a.text, g.layoutGuide(kind).text);
    assert.match(a.text, /^## Layout/);
    for (const k of a.keys)
      assert.ok(a.text.includes(`\`${k.element}.${k.key}\``));
    for (const r of a.recipes)
      assert.ok(a.text.includes(r.title) && a.text.includes(r.yaml.trim()));
  });
}

test("the key list covers only keys that exist", () => {
  for (const ref of g.LAYOUT_KEYS)
    assert.ok(
      definitionOf[ref.kind][ref.element].fields[ref.key],
      JSON.stringify(ref),
    );
});

test("DG-118 C: zone.notes is listed with inside as its default", () => {
  const key = g
    .layoutGuide("architecture")
    .keys.find((k) => k.element === "zone" && k.key === "notes");
  assert.ok(key);
  assert.deepEqual(key.values, ["inside", "margin"]);
  assert.equal(key.default, "inside");
  assert.match(key.description, /margin/);
});
