// DG-96 T2 — the base tree starters in workspace/starters/tree/ (the organization pack's own
// starters are checked in that pack's checks/): metadata, body, zero compile
// issues (bar kind-not-implemented until the switch-on), a scene valid against TREE_DEFINITIONS,
// exact node counts, zero geometry errors and warnings in TB, LR and radial, story targets that
// are branch nodes, and cross ends that resolve. The folder is user-editable, so no test asserts
// that nothing else is in it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/tree-starters-entry.ts"),
);
const catalog = m.bundledCatalog();
const startersDir = join(layeredWorkspace(), "starters/tree");
const STARTERS = {
  blank: { label: "Blank", nodes: 3, cross: 0, variant: "tidy" },
  decomposition: {
    label: "Decomposition",
    nodes: 23,
    cross: 2,
    variant: "radial",
  },
};
const describe = (i) =>
  `${i.code} @ ${i.range?.start?.line}:${i.range?.start?.col} ${i.message}`;
const checked = (source) => {
  const r = m.checkText(source, m.ICON_NAMES, { catalog });
  return {
    ...r,
    // Until drawing is switched on, this is the one issue a tree file carries.
    issues: r.issues.filter((i) => i.code !== "kind-not-implemented"),
  };
};
const VIEWS = [
  { variant: "tidy", direction: "TB" },
  { variant: "tidy", direction: "LR" },
  { variant: "radial", direction: "TB" },
];
const BAD_TAGS = new Set(["legacy", "client-managed"]);

/** Every written ref: resolves, is canonical, and names no legacy or client-managed entry. */
function refProblems(source) {
  const { ast } = checked(source);
  const { spec } = m.compileTree(ast);
  const written = [...source.matchAll(/ref: (catalog\/[\w/-]+)/g)].map(
    (x) => x[1],
  );
  const withRef = spec.nodes.filter((n) => n.data?.ref);
  const problems = [];
  if (withRef.length !== written.length)
    problems.push(`${written.length} refs written, ${withRef.length} compiled`);
  for (const n of withRef) {
    const ref = n.data.ref;
    const entry = m.BUNDLED_CATALOG.entries.find(
      (e) => e.name === n.data.catalogEntry,
    );
    if (!entry) problems.push(`${ref}: no catalog entry`);
    else {
      if (ref !== `catalog/${n.data.catalogEntry}`)
        problems.push(`${ref}: not canonical (catalog/${entry.name})`);
      const bad = (entry.tags ?? []).filter((t) => BAD_TAGS.has(t));
      if (bad.length) problems.push(`${ref}: tagged ${bad.join(", ")}`);
    }
  }
  return problems;
}

// Each starter is read, checked and compiled once.
const loaded = {};
for (const id of Object.keys(STARTERS)) {
  const source = await readFile(join(startersDir, `${id}.yaml`), "utf8");
  const r = checked(source);
  loaded[id] = { source, r, built: r.ast?.tree ? m.compileTree(r.ast) : null };
}

for (const [id, expected] of Object.entries(STARTERS)) {
  const { source, r, built } = loaded[id];

  test(`${id}: exists, metadata, body and v2 header`, () => {
    const { label, summary } = m.starterMeta(source);
    assert.equal(label, expected.label);
    assert.ok(summary && summary.length <= 140, `${id}: summary`);
    const body = m.starterBody(source, "tree");
    assert.equal(body, source.replace(/^# starter-(label|summary):.*\n/gm, ""));
    assert.ok(body.startsWith('diagram: "2"\nkind: tree\n'), id);
  });

  test(`${id}: compiles with zero issues and a valid scene`, () => {
    assert.deepEqual(r.issues.map(describe), []);
    assert.ok(built, `${id}: has a tree`);
    const { spec, view } = built;
    assert.deepEqual(m.validateFlowSpec(spec, m.TREE_DEFINITIONS), []);
    assert.equal(
      spec.nodes.filter((n) => n.type === "tree/node").length,
      expected.nodes,
      `${id}: node count`,
    );
    assert.equal(view.variant, expected.variant);
    if (expected.direction) assert.equal(view.direction, expected.direction);
    // compileTree drops a link whose end is unknown: the exact authored count must survive.
    assert.equal(r.ast.tree.cross.length, expected.cross, `${id}: authored`);
    assert.equal(
      spec.edges.filter((e) => e.type === "tree/cross").length,
      expected.cross,
      `${id}: every cross link compiled`,
    );
    assert.ok(r.ast.title && r.ast.description, `${id}: title, description`);
    // Radial ignores direction, so a radial starter never writes one.
    assert.ok(expected.variant !== "radial" || !/^direction:/m.test(source));
  });

  for (const v of VIEWS) {
    const name = v.variant === "radial" ? "radial" : v.direction;
    test(`${id}: zero geometry errors and warnings in ${name}`, () => {
      const layout = m.layoutTree(built.spec, undefined, v);
      const found = m
        .checkTreeGeometry(layout, built.spec)
        .filter((i) => i.severity !== "info")
        .map((i) => `${i.severity} ${i.code}: ${i.message}`);
      assert.deepEqual(found, []);
    });
  }

  test(`${id}: every ref is canonical, resolves, and is not legacy or client-managed`, () => {
    assert.deepEqual(refProblems(source), []);
  });
}
