// A pack check (docs/organization-pack.md, "Checks"), DG-357: the neutral pack's two showcase
// starters, layered over the base starters from this pack's `workspace/starters/` (`starters.folder`),
// so only a neutral install lists them. The capability tree and the marketecture overview pass
// what the base starter tests ask of the base starters (scripts/tests/tree-starters.test.mjs,
// scripts/tests/marketecture-starters.test.mjs): metadata, body and v2 header, zero compile
// issues, a valid scene with exact counts, zero geometry issues in every view and a readable
// sheet scale, and canonical base catalog refs.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "../../../scripts/tests/helpers/vite-server.mjs";
import { layeredWorkspace } from "../../../scripts/tests/helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const tree = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/tree-starters-entry.ts"),
);
const mk = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/marketecture-entry.ts"),
);
const layered = layeredWorkspace();
const describe = (i) =>
  `${i.code} @ ${i.range?.start?.line}:${i.range?.start?.col} ${i.message}`;
// Until drawing is switched on, kind-not-implemented is the one issue such a file carries.
const checked = (m, source) => {
  const r = m.checkText(source, m.ICON_NAMES, { catalog: m.bundledCatalog() });
  return {
    ...r,
    issues: r.issues.filter((i) => i.code !== "kind-not-implemented"),
  };
};

const TREE = "platform-capabilities";
const MARKETECTURE = "data-platform-overview";
const PACK_FILES = {
  [TREE]: "pack/neutral/workspace/starters/tree/platform-capabilities.yaml",
  [MARKETECTURE]:
    "pack/neutral/workspace/starters/marketecture/data-platform-overview.yaml",
};

test("both showcases ship in the neutral pack, not in the base starters, and the layered workspace lists them", () => {
  assert.ok(!existsSync(join(root, "workspace/starters/tree", `${TREE}.yaml`)));
  assert.ok(
    !existsSync(
      join(root, "workspace/starters/marketecture", `${MARKETECTURE}.yaml`),
    ),
  );
  for (const [id, file] of Object.entries(PACK_FILES)) {
    const kind = id === TREE ? "tree" : "marketecture";
    assert.equal(
      readFileSync(join(layered, "starters", kind, `${id}.yaml`), "utf8"),
      readFileSync(join(root, file), "utf8"),
      id,
    );
  }
});

const treeSource = readFileSync(join(root, PACK_FILES[TREE]), "utf8");
const treeChecked = checked(tree, treeSource);
const treeBuilt = treeChecked.ast?.tree
  ? tree.compileTree(treeChecked.ast)
  : null;

test(`${TREE}: metadata, body and v2 header`, () => {
  const { label, summary } = tree.starterMeta(treeSource);
  assert.equal(label, "Platform capabilities");
  assert.ok(summary && summary.length <= 140, "summary");
  const body = tree.starterBody(treeSource, "tree");
  assert.equal(
    body,
    treeSource.replace(/^# starter-(label|summary):.*\n/gm, ""),
  );
  assert.ok(body.startsWith('diagram: "2"\nkind: tree\n'));
});

test(`${TREE}: compiles with zero issues and a valid scene`, () => {
  assert.deepEqual(treeChecked.issues.map(describe), []);
  assert.ok(treeBuilt, "has a tree");
  const { spec, view } = treeBuilt;
  assert.deepEqual(tree.validateFlowSpec(spec, tree.TREE_DEFINITIONS), []);
  assert.equal(spec.nodes.filter((n) => n.type === "tree/node").length, 59);
  assert.equal(view.variant, "tidy");
  assert.equal(view.direction, "LR");
  assert.equal(treeChecked.ast.tree.cross.length, 3);
  assert.equal(spec.edges.filter((e) => e.type === "tree/cross").length, 3);
  assert.ok(treeChecked.ast.title && treeChecked.ast.description);
});

for (const v of [
  { variant: "tidy", direction: "TB" },
  { variant: "tidy", direction: "LR" },
  { variant: "radial", direction: "TB" },
]) {
  const name = v.variant === "radial" ? "radial" : v.direction;
  test(`${TREE}: zero geometry errors and warnings in ${name}`, () => {
    const layout = tree.layoutTree(treeBuilt.spec, undefined, v);
    const found = tree
      .checkTreeGeometry(layout, treeBuilt.spec)
      .filter((i) => i.severity !== "info")
      .map((i) => `${i.severity} ${i.code}: ${i.message}`);
    assert.deepEqual(found, []);
  });
}

test(`${TREE}: every ref is canonical and resolves in the base catalog`, () => {
  const written = [...treeSource.matchAll(/ref: (catalog\/[\w/-]+)/g)].map(
    (x) => x[1],
  );
  const withRef = treeBuilt.spec.nodes.filter((n) => n.data?.ref);
  assert.equal(withRef.length, written.length);
  for (const n of withRef) {
    const entry = tree.BUNDLED_CATALOG.entries.find(
      (e) => e.name === n.data.catalogEntry,
    );
    assert.ok(entry, `${n.data.ref}: no catalog entry`);
    assert.equal(n.data.ref, `catalog/${n.data.catalogEntry}`);
    const bad = (entry.tags ?? []).filter((t) =>
      ["legacy", "client-managed"].includes(t),
    );
    assert.deepEqual(bad, [], n.data.ref);
  }
});

const mkSource = readFileSync(join(root, PACK_FILES[MARKETECTURE]), "utf8");
const geometry = (layout) =>
  mk.checkLaneGridGeometry(layout).map((i) => `${i.code}: ${i.message}`);

test(`${MARKETECTURE}: metadata, body and v2 header`, () => {
  const { label, summary } = tree.starterMeta(mkSource);
  assert.ok(label && label.length <= 40, `label ${label}`);
  assert.ok(summary && summary.length <= 140, "summary");
  const body = tree.starterBody(mkSource, "marketecture");
  assert.equal(body, mkSource.replace(/^# starter-(label|summary):.*\n/gm, ""));
  assert.ok(body.startsWith('diagram: "2"\nkind: marketecture\n'));
  assert.ok(!/^# starter-/m.test(body));
});

test(`${MARKETECTURE}: compiles with zero issues`, () => {
  const r = checked(mk, mkSource);
  assert.deepEqual(r.issues.map(describe), []);
  assert.ok(r.ast?.marketecture, "has a marketecture");
  assert.ok(mk.compileMarketecture(r.ast).spec, "compiled");
});

test(`${MARKETECTURE}: zero geometry issues at natural size and on a 16:9 sheet, readable scale`, () => {
  const doc = mk.marketectureDocument(checked(mk, mkSource).ast);
  const natural = mk.layoutLaneGrid(doc);
  assert.deepEqual(geometry(natural), [], "natural");
  assert.deepEqual(natural.unrouted, [], "every arrow routed");
  const sheeted = mk.layoutLaneGrid({ ...doc, sheet: { aspect: 16 / 9 } });
  assert.deepEqual(geometry(sheeted), [], "16:9");
  assert.ok(sheeted.sheet, "sheet");
  assert.ok(
    sheeted.sheet.scale >= 0.6,
    `sheet scale ${sheeted.sheet.scale.toFixed(2)}`,
  );
});
