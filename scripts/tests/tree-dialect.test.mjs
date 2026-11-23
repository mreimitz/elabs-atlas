// DG-96 P1 — the tree vocabulary: nested nodes (string shorthand, any depth up to the bound),
// cross links, variant and direction, derived ids, catalog supply, positioned diagnostics, the v2
// schema branch, editor completions and snippets, the scene compiler and its contract, and the
// single pipeline switch (left off).
import assert from "node:assert/strict";
import {
  BASE_DIALECT_FIXTURES,
  layeredDialectFixtures,
  layeredKindCatalog,
} from "./helpers/dialect-fixtures.mjs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import {
  NO_STAND_IN,
  STAND_IN,
  standInKind,
} from "./fixtures/stand-in-kind.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/tree-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const catalog = m.bundledCatalog();
const check = (text, sources = { catalog }) =>
  m.checkText(text, m.ICON_NAMES, sources);
const tree = (body) => `diagram: "2"\nkind: tree\n${body}`;
const label = (i) => `${i.code} @ ${i.range?.start.line}:${i.range?.start.col}`;
/** Issues other than the expected kind-not-implemented, as `code@line:col`. */
const codes = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`);
const fixturesDir = layeredDialectFixtures();
const fixture = (name) => readFile(join(fixturesDir, name), "utf8");
/** A base dialect fixture (src/spec/dialect/__fixtures__/), whichever pack is active. */
const baseFixture = (name) =>
  readFile(join(BASE_DIALECT_FIXTURES, name), "utf8");
const treeFixtures = async (prefix = "", dir = fixturesDir) =>
  (await readdir(dir)).filter((n) =>
    new RegExp(`^${prefix}.*-tree-.*\\.yaml$`).test(n),
  );
const T = m.treeContract;
const compile = (text) => m.compileTree(check(text).ast);

/**
 * Every invariant of the scene contract (src/spec/flow-spec/tree.ts) on one compiled scene;
 * returns the scene's nodes and edges split by type.
 */
function assertContract(result, name) {
  const { spec, view, origin } = result;
  assert.deepEqual(m.validateFlowSpec(spec, m.TREE_DEFINITIONS), [], name);
  assert.equal(spec.kind, "tree", name);
  assert.equal(spec.flow, "1", name);
  assert.deepEqual(spec.layout, { engine: "elk", direction: view.direction });
  assert.ok(m.TREE_VARIANTS.includes(view.variant), name);
  const nodes = spec.nodes;
  const links = spec.edges.filter((e) => e.type === T.TREE_LINK_TYPE);
  const cross = spec.edges.filter((e) => e.type === T.TREE_CROSS_TYPE);
  assert.equal(links.length + cross.length, spec.edges.length, name);
  // One id space; nodes before edges in no particular contract, but no id twice.
  const ids = [...nodes, ...spec.edges].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, `${name}: ids unique`);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    assert.equal(n.type, T.TREE_NODE_TYPE, name);
    assert.equal(n.parent, undefined, `${name}: no containment`);
    assert.equal(n.position, undefined, `${name}: no positions`);
    assert.equal(typeof n.data.title, "string", `${name}: ${n.id} title`);
  }
  // Preorder: every node follows its parent; orders are dense in array order.
  assert.deepEqual(
    nodes.map((n) => n.data.order),
    nodes.map((_, i) => i),
    `${name}: dense preorder`,
  );
  const roots = nodes.filter((n) => n.data.parent === undefined);
  assert.deepEqual(
    view.roots,
    roots.map((n) => n.id),
  );
  for (const n of nodes) {
    const parent =
      n.data.parent === undefined ? undefined : byId.get(n.data.parent);
    if (n.data.parent !== undefined) assert.ok(parent, `${name}: ${n.id}`);
    assert.equal(n.data.depth, parent ? parent.data.depth + 1 : 0, n.id);
    if (parent) assert.ok(parent.data.order < n.data.order, `${n.id} after`);
    const siblings = nodes.filter((x) => x.data.parent === n.data.parent);
    assert.equal(n.data.sibling, siblings.indexOf(n), `${name}: ${n.id}`);
    assert.equal(
      n.data.childCount,
      nodes.filter((x) => x.data.parent === n.id).length,
      `${name}: ${n.id} childCount`,
    );
  }
  // Exactly one link per non-root node, in the preorder of the child.
  assert.equal(links.length, nodes.length - roots.length, `${name}: links`);
  const children = nodes.filter((n) => n.data.parent !== undefined);
  links.forEach((e, i) => {
    assert.equal(e.target, children[i].id, `${name}: link ${i}`);
    assert.equal(e.source, children[i].data.parent, `${name}: link ${i}`);
    assert.equal(e.id, `${T.TREE_LINK_PREFIX}${e.source}->${e.target}`);
    assert.equal(e.data.order, i);
    assert.deepEqual([e.sourcePort, e.targetPort], ["out", "in"]);
  });
  cross.forEach((e, i) => {
    assert.equal(e.data.order, i, `${name}: cross order`);
    assert.ok(byId.has(e.source) && byId.has(e.target), e.id);
    assert.notEqual(e.source, e.target, e.id);
    assert.deepEqual([e.sourcePort, e.targetPort], ["out", "in"]);
  });
  // Every scene entry points back to its dialect entry.
  for (const i of nodes.keys()) assert.ok(origin[`nodes[${i}]`], name);
  for (const i of spec.edges.keys()) assert.ok(origin[`edges[${i}]`], name);
  const rf = m.toReactFlow(spec, m.TREE_DEFINITIONS);
  assert.equal(rf.nodes.length, nodes.length, name);
  assert.equal(rf.edges.length, spec.edges.length, name);
  return { nodes, links, cross };
}

/** `[code, path]` of every issue but the expected kind-not-implemented. */
const paths = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => [i.code, i.path]);

test("every tree fixture reports exactly its expected, positioned issues", async () => {
  // The base fixtures; an organization pack may add its own (its checks count those).
  assert.equal((await treeFixtures("", BASE_DIALECT_FIXTURES)).length, 9);
  const names = await treeFixtures();
  for (const name of names) {
    const text = await fixture(name);
    const expected = [...text.matchAll(/^# expect: (.+)$/gm)]
      .map((x) => x[1].trim())
      .sort();
    const r = m.checkArchYaml(text, m.ICON_NAMES, { catalog });
    assert.deepEqual(r.issues.map(label).sort(), expected, name);
    for (const i of r.issues) assert.ok(i.range, `${name}: ${i.code} unplaced`);
    for (const [, at, want] of text.matchAll(
      /^# expect-suggestion: (\S+ @ \S+) = (.+)$/gm,
    ))
      assert.equal(
        r.issues.find((i) => label(i) === at)?.suggestion,
        want.trim(),
        `${name}: ${at}`,
      );
    // The pipeline (switched off) never produces a flow-spec issue for them.
    assert.deepEqual(
      check(text).issues.filter((i) => i.stage === "flow-spec"),
      [],
      name,
    );
  }
});

test("the vocabulary exists only under diagram 2 + kind tree; nodes are tree nodes there", (t) => {
  const body =
    "nodes: [{ id: a, title: A }]\ncross: [a -> a]\nvariant: radial\n";
  // A kind without its own vocabulary, derived (fixtures/stand-in-kind.mjs), beside a v1 file.
  if (!STAND_IN) t.diagnostic(NO_STAND_IN);
  const heads = [
    'diagram: "1"\n',
    ...(STAND_IN ? [`diagram: "2"\nkind: ${STAND_IN}\n`] : []),
  ];
  for (const head of heads) {
    const r = check(`${head}${body}`);
    assert.deepEqual(
      r.issues
        .filter((i) => i.code !== "kind-not-implemented")
        .map((i) => [i.code, i.path]),
      [
        ["unknown-prop", "cross"],
        ["unknown-prop", "variant"],
      ],
      head,
    );
    assert.equal(Object.hasOwn(r.ast, "tree"), false, head);
    assert.deepEqual(
      r.ast.nodes.map((n) => n.id),
      ["a"],
      `${head}: architecture nodes`,
    );
    assert.equal(r.ast.direction, "LR", head);
  }
  const r = check(tree("nodes: [{ id: a, title: A }, B]\n"));
  assert.deepEqual(codes(r), []);
  assert.deepEqual(r.ast.nodes, [], "never read as architecture nodes");
  assert.deepEqual(
    r.ast.tree.nodes.map((n) => [n.id, n.form]),
    [
      ["a", "object"],
      ["b", "string"],
    ],
  );
  assert.equal(r.ast.direction, "TB");
  assert.equal(r.ast.tree.variant, "tidy");
  // Shared root keys stay valid; layout: manual is accepted and carries no positions.
  const shared = check(
    tree(
      "title: T\ndescription: D\ndocumentation: Doc\ntheme: base\nlegend: none\nlayout: manual\nstyles: {}\ncomponent: { description: A tree }\ndirection: LR\nvariant: tidy\nnodes: [{ id: s, children: [t] }]\nnotes: [{ at: s, text: N }]\nstory: { steps: [{ title: One, targets: [s, t] }] }\n",
    ),
  );
  assert.deepEqual(codes(shared), []);
  assert.equal(shared.ast.layout, "manual");
  assert.equal(shared.ast.direction, "LR");
  const scene = m.compileTree(shared.ast);
  assert.equal(scene.view.layout, "manual");
  assert.ok(scene.spec.nodes.every((n) => n.position === undefined));
});

test("diagnostics: one table, each mistake reported once and on its own line and column", () => {
  const rows = [
    ["blank title", "nodes:\n  - Root\n  - '  '\n", ["bad-node@5:5"]],
    ["empty title", "nodes: ['']\n", ["wrong-type@3:9"]],
    [
      "nameless node",
      "nodes:\n  - { icon: lucide/user }\n",
      ["missing-prop@4:5"],
    ],
    ["title: with no value", "nodes:\n  - title:\n", ["missing-prop@4:5"]],
    ["explicit empty title", "nodes:\n  - { id: a, title: '' }\n", []],
    ["a list entry", "nodes:\n  - [a]\n", ["wrong-type@4:5"]],
    [
      "children not a list",
      "nodes:\n  - { title: A, children: B }\n",
      ["wrong-type@4:27"],
    ],
    ["bad id", "nodes: [{ id: 1a, title: A }]\n", ["bad-id@3:15"]],
    [
      // DG-116: a tree node draws another kind's diagram in a frame (was unknown-prop@4:30).
      "expand is a tree key",
      "nodes:\n  - { title: A, ref: ws/a/b, expand: true }\n",
      [],
    ],
    ["unknown variant", "variant: mindmap\nnodes: [A]\n", ["not-in-enum@3:10"]],
    [
      "radial with direction",
      "variant: radial\ndirection: TB\nnodes: [A]\n",
      ["direction-ignored@4:12"],
    ],
    ["radial alone", "variant: radial\nnodes: [A]\n", []],
    ["tidy with direction", "variant: tidy\ndirection: LR\nnodes: [A]\n", []],
    [
      "radial with a bad direction: the direction's own error only",
      "variant: radial\ndirection: up\nnodes: [A]\n",
      ["not-in-enum@4:12"],
    ],
    [
      "cross not sugar",
      "nodes: [A, B]\ncross:\n  - a to b\n",
      ["bad-cross@5:5"],
    ],
    [
      "cross self link",
      "nodes: [A, B]\ncross:\n  - { from: a, to: a }\n",
      ["bad-cross@5:20"],
    ],
    [
      "cross unknown end",
      "nodes: [Alpha, B]\ncross:\n  - alpah -> b\n",
      ["unknown-endpoint@5:5"],
    ],
    [
      "cross repeats the hierarchy",
      "nodes: [{ title: A, children: [B] }]\ncross:\n  - b -> a\n",
      ["redundant-cross@5:5"],
    ],
    [
      "cross between cousins",
      "nodes: [{ title: A, children: [{ title: B, children: [C] }, D] }]\ncross:\n  - c -> d\n  - a -> c\n",
      [],
    ],
    [
      "cross id clash",
      "nodes: [{ id: a, title: A }, B]\ncross:\n  - { id: a, from: a, to: b }\n",
      ["duplicate-id@5:11"],
    ],
    [
      "cross label wrong type",
      "nodes: [A, B]\ncross:\n  - { from: a, to: b, label: [x] }\n",
      ["wrong-type@5:30"],
    ],
    [
      "duplicate node id",
      "nodes:\n  - { id: a, title: A }\n  - { id: a, title: Again }\n",
      ["duplicate-id@5:11"],
    ],
    [
      "unknown note and story targets",
      "nodes: [A]\nnotes: [{ at: b, text: N }]\nstory: { steps: [{ title: S, targets: [a, b] }] }\n",
      ["unknown-note-target@4:15", "unknown-story-target@5:43"],
    ],
  ];
  for (const [name, body, want] of rows) {
    const r = check(tree(body));
    assert.deepEqual(codes(r), want, name);
  }
  // Quick fixes for the two typos that have one.
  assert.equal(
    check(tree("variant: radal\nnodes: [A]\n")).issues.at(-1).suggestion,
    "radial",
  );
  assert.equal(
    check(tree("nodes: [Alpha, B]\ncross:\n  - alpah -> b\n")).issues.at(-1)
      .suggestion,
    "alpha",
  );
  // Severities of the new codes.
  const severity = (body, code) =>
    check(tree(body)).issues.find((i) => i.code === code)?.severity;
  assert.equal(severity("nodes: ['  ']\n", "bad-node"), "error");
  assert.equal(severity("nodes: [A]\ncross: [a -> a]\n", "bad-cross"), "error");
  assert.equal(
    severity(
      "nodes: [{ title: A, children: [B] }]\ncross: [a -> b]\n",
      "redundant-cross",
    ),
    "warning",
  );
  assert.equal(
    severity(
      "variant: radial\ndirection: LR\nnodes: [A]\n",
      "direction-ignored",
    ),
    "info", // DG-96 T3: kept by the shape control, so only a note
  );
});

test("the nesting is bounded: a pathological depth is one bad-node, never a deep walk", () => {
  const max = m.MAX_TREE_DEPTH;
  // A block-style chain far deeper than the bound.
  // (Far deeper still, the YAML parser itself stops with yaml-syntax before normalize runs.)
  const levels = 200;
  let text = "nodes:\n";
  for (let i = 1; i <= levels; i++) {
    const pad = "  ".repeat(2 * (i - 1));
    text += i === 1 ? `  - title: L${i}\n` : `${pad}  - title: L${i}\n`;
    if (i < levels) text += `${pad}    children:\n`;
  }
  const r = check(tree(text));
  assert.deepEqual(
    r.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.path.split(".children").length - 1]),
    [["bad-node", max]],
  );
  // Every node stays in the flat AST (ids do not shift once the file is fixed); the scene draws
  // the first `max` levels.
  assert.equal(r.ast.tree.nodes.length, levels);
  const { nodes } = assertContract(m.compileTree(r.ast), "deep chain");
  assert.equal(nodes.length, max);
  assert.equal(Math.max(...nodes.map((n) => n.data.depth)), max - 1);
  // Exactly at the bound: no issue at all.
  const ok = check(
    tree(
      `nodes:\n  - ${"{ title: x, children: [".repeat(max - 1)}leaf${" ] }".repeat(max - 1)}\n`,
    ),
  );
  assert.deepEqual(codes(ok), []);
  assert.equal(ok.ast.tree.nodes.length, max);
});

test("cross sugar: string, shorthand label or mapping, null, and the map form; positioned ends", () => {
  const r = check(
    tree(
      "nodes: [A, B, C]\ncross:\n  - a -> b\n  - a -> c: feeds\n  - b -> c: 42\n  - c ->a:\n      label: back\n      id: loop\n  - b -> a:\n  - { id: m, from: c, to: b, label: true }\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(
    r.ast.tree.cross.map((e) => [e.form, e.id, e.from, e.to, e.label]),
    [
      ["string", "a->b", "a", "b", undefined],
      ["shorthand", "a->c", "a", "c", "feeds"],
      ["shorthand", "b->c", "b", "c", "42"],
      ["shorthand", "loop", "c", "a", "back"],
      ["shorthand", "b->a", "b", "a", undefined],
      ["object", "m", "c", "b", "true"],
    ],
  );
  const bad = check(
    tree(
      "nodes: [A, B]\ncross:\n  - a => b\n  - a -> b: { to: b }\n  - a -> b: [x]\n  - a -> bb\n  - 'a -> b: quoted'\n",
    ),
  );
  assert.deepEqual(codes(bad), [
    "bad-cross@5:5",
    "bad-cross@6:5",
    "bad-cross@7:5",
    "unknown-endpoint@8:10",
    "bad-cross@9:5",
  ]);
  assert.equal(
    bad.issues.find((i) => i.path === "cross[3].to").suggestion,
    "b",
  );
  assert.match(bad.issues.at(-1).message, /quoted as one string/);
});

test("the scene of every valid fixture follows the contract", async () => {
  for (const name of await treeFixtures("valid")) {
    assertContract(compile(await fixture(name)), name);
  }
});

test("a deep and a wide tree and a forest compile to dense, unique, fully linked scenes", () => {
  // Deep: a chain at the bound.
  const deep = tree(
    `nodes:\n  - ${"{ title: d, children: [".repeat(m.MAX_TREE_DEPTH - 1)}d${" ] }".repeat(m.MAX_TREE_DEPTH - 1)}\n`,
  );
  const d = assertContract(compile(deep), "deep");
  assert.equal(d.nodes.length, m.MAX_TREE_DEPTH);
  assert.equal(d.links.length, m.MAX_TREE_DEPTH - 1);
  // Wide: one root, 300 children with two leaves each (the same titles, so derived ids step).
  let wide = "nodes:\n  - title: Root\n    children:\n";
  for (let i = 0; i < 300; i++)
    wide += `      - { title: Branch, children: [Leaf, Leaf] }\n`;
  const w = assertContract(compile(tree(wide)), "wide");
  assert.equal(w.nodes.length, 1 + 300 * 3);
  assert.equal(w.links.length, w.nodes.length - 1);
  assert.equal(w.nodes.find((n) => n.id === "root").data.childCount, 300);
  // A forest: links = nodes − roots.
  const f = assertContract(
    compile(
      tree("nodes: [A, { title: B, children: [C, D] }, E]\ncross: [a -> e]\n"),
    ),
    "forest",
  );
  assert.deepEqual(
    f.nodes
      .filter((n) => n.data.parent === undefined)
      .map((n) => [n.id, n.data.sibling]),
    [
      ["a", 0],
      ["b", 1],
      ["e", 2],
    ],
  );
  assert.equal(f.links.length, 5 - 3);
  assert.equal(f.cross.length, 1);
});

test("reported entries are left out of the scene, once: a repeated id drops its subtree", () => {
  const r = check(
    tree(
      "nodes:\n  - id: a\n    children:\n      - { id: b }\n      - id: a\n        children: [{ id: c, children: [{ id: b }] }]\n      - { id: d }\ncross:\n  - a -> c\n  - a -> a\n  - { id: d, from: a, to: b }\n  - b -> d\n  - b -> d\n",
    ),
  );
  // `a -> c` names a node inside the dropped subtree: quiet. The second `b -> d` repeats the first.
  assert.deepEqual(codes(r), [
    "duplicate-id@7:13",
    "bad-cross@12:10",
    "duplicate-id@13:11",
    "redundant-cross@15:5",
  ]);
  const { spec } = m.compileTree(r.ast);
  assert.deepEqual(
    spec.nodes.map((n) => [n.id, n.data.order, n.data.sibling]),
    [
      ["a", 0, 0],
      ["b", 1, 0],
      ["d", 2, 1],
    ],
  );
  assert.deepEqual(
    spec.edges.map((e) => [e.id, e.data.order]),
    [
      ["link:a->b", 0],
      ["link:a->d", 1],
      ["b->d", 0],
      ["b->d#2", 1],
    ],
  );
  assert.equal(spec.nodes[0].data.childCount, 2);
});

test("a link id never equals another scene id, even an authored bad one", () => {
  const r = check(
    tree(
      "nodes: [{ id: a, children: [b] }, c]\ncross:\n  - { id: 'link:a->b', from: a, to: c }\n",
    ),
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.path]),
    [["bad-id", "cross[0].id"]],
  );
  const { spec } = m.compileTree(r.ast);
  assert.deepEqual(
    spec.edges.map((e) => [e.type, e.id]),
    [
      [T.TREE_LINK_TYPE, "link:a->b#2"],
      [T.TREE_CROSS_TYPE, "link:a->b"],
    ],
  );
  assert.deepEqual(m.validateFlowSpec(spec, m.TREE_DEFINITIONS), []);
});

test("the switch is on (DG-96 T3); taken out, a tree is drawn from its shared keys", async () => {
  const text = await baseFixture("valid-tree-catalog.yaml");
  assert.equal(m.IMPLEMENTED_KINDS.includes("tree"), true);
  m.IMPLEMENTED_KINDS.splice(m.IMPLEMENTED_KINDS.indexOf("tree"), 1);
  let off;
  try {
    off = check(text);
    assert.equal(m.compilesAsTree(off.ast), false, "switched off");
  } finally {
    m.IMPLEMENTED_KINDS.push("tree");
  }
  assert.equal(m.compilesAsTree(off.ast), true, "the switch is back on");
  assert.equal(off.tree, undefined);
  assert.notEqual(off.view, null, "compiled through compileArch");
  assert.deepEqual(
    off.spec.nodes,
    [],
    "no zones or architecture nodes to draw",
  );
  // Through compileArch the file reports the warning and nothing else: its story and notes name
  // tree ids, which the tree validator resolved.
  assert.deepEqual(
    off.issues.map((i) => i.code),
    ["kind-not-implemented"],
  );
  assert.equal(off.ok, true);
  const on = check(text);
  assert.equal(m.compilesAsTree(on.ast), true);
  assert.equal(on.view, null);
  assert.deepEqual(on.tree.roots, ["cloud"]);
  assert.deepEqual(on.issues, []);
  assert.equal(on.ok, true);
  assert.deepEqual(on.spec, m.compileTree(on.ast).spec);
});

test("refine 1: references into a dropped subtree are quiet; the drop is reported once", () => {
  const r = check(
    tree(
      "nodes: [{ id: a, title: A }, { id: a, title: B, children: [Cee] }]\ncross: [cee -> a]\nnotes: [{ at: cee, text: N }]\nstory: { steps: [{ title: S, targets: [cee, cee->a], callouts: [{ at: cee, text: C }] }] }\n",
    ),
  );
  assert.deepEqual(paths(r), [["duplicate-id", "nodes[1].id"]]);
  const scene = m.compileTree(r.ast);
  assert.deepEqual(
    scene.spec.nodes.map((n) => n.id),
    ["a"],
  );
  assert.deepEqual(scene.spec.edges, []);
  // Past the level bound too: one bad-node, then nothing about the nodes below it.
  const max = m.MAX_TREE_DEPTH;
  const deep = check(
    tree(
      `nodes:\n  - ${"{ title: x, children: [".repeat(max)}{ id: far }${" ] }".repeat(max)}\ncross: [x -> far]\nnotes: [{ at: far, text: N }]\n`,
    ),
  );
  assert.deepEqual(
    paths(deep).map(([code]) => code),
    ["bad-node"],
  );
  // A name that is nowhere in the file is still reported.
  assert.deepEqual(
    paths(check(tree("nodes: [A]\nnotes: [{ at: nowhere, text: N }]\n"))),
    [["unknown-note-target", "notes[0].at"]],
  );
});

test("refine 2: node ids never depend on cross-link ids; a cross id equal to a node id is duplicate-id", () => {
  const r = check(
    tree(
      "nodes: [Alpha, Beta]\ncross:\n  - { id: alpha, from: alpha, to: beta }\n  - { id: link, from: beta, to: alpha }\n",
    ),
  );
  assert.deepEqual(
    r.ast.tree.nodes.map((n) => n.id),
    ["alpha", "beta"],
  );
  assert.deepEqual(paths(r), [["duplicate-id", "cross[0].id"]]);
  assert.deepEqual(
    m.compileTree(r.ast).spec.edges.map((e) => [e.id, e.source, e.target]),
    [["link", "beta", "alpha"]],
  );
  // Against an authored node id, the same. A node inside a dropped subtree reserves no id (round
  // 3, 4): only the drop is reported.
  assert.deepEqual(
    paths(
      check(
        tree(
          "nodes: [{ id: a }, { id: a, children: [{ id: deep }] }, b]\ncross: [{ id: deep, from: a, to: b }]\n",
        ),
      ),
    ),
    [["duplicate-id", "nodes[1].id"]],
  );
});

test("refine 4: the same cross link twice warns on the repeat; the reverse direction is allowed", () => {
  const r = check(
    tree(
      "nodes: [A, B]\ncross:\n  - a -> b: feeds\n  - b -> a: reads\n  - { id: again, from: a, to: b, label: feeds }\n",
    ),
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code !== "kind-not-implemented")
      .map((i) => [i.code, i.path, i.severity]),
    [["redundant-cross", "cross[2]", "warning"]],
  );
  // The earlier link is named as written (round 2, item 9), never by its path.
  assert.match(r.issues.at(-1).message, /repeats "a -> b: feeds"/);
  assert.doesNotMatch(r.issues.at(-1).message, /cross\[/);
  // Still drawn: a warning never removes the link.
  assert.deepEqual(
    m.compileTree(r.ast).spec.edges.map((e) => e.id),
    ["a->b", "b->a", "again"],
  );
});

test("refine 5: number and boolean titles are read as written, in shorthand and in title", async () => {
  const r = check(
    tree(
      "nodes:\n  - title: 2026\n    children: [2024, 2025.10, 0x1F, true, 1e3]\n  - { title: false }\n",
    ),
  );
  assert.deepEqual(paths(r), []);
  assert.deepEqual(
    r.ast.tree.nodes.map((n) => [n.id, n.title]),
    [
      ["node-2026", "2026"],
      ["node-2024", "2024"],
      ["node-2025-10", "2025.10"],
      ["node-0x1f", "0x1F"],
      ["true", "true"],
      ["node-1e3", "1e3"],
      ["false", "false"],
    ],
  );
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v2 = ajv.compile(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  assert.ok(
    v2({
      diagram: "2",
      kind: "tree",
      nodes: [{ title: 2026, children: [2024, true] }, { title: false }],
    }),
  );
});

test("refine 7: one cross mistake, one issue: a bad-id end is not looked up, a self link is the self link", () => {
  assert.deepEqual(
    paths(check(tree("nodes: [B]\ncross: [{ from: 1a, to: b }]\n"))),
    [["bad-id", "cross[0].from"]],
  );
  assert.deepEqual(paths(check(tree("nodes: [B]\ncross: [zz -> zz]\n"))), [
    ["bad-cross", "cross[0].to"],
  ]);
  // An unknown end beside a known one is still unknown-endpoint, once.
  assert.deepEqual(paths(check(tree("nodes: [B]\ncross: [b -> zz]\n"))), [
    ["unknown-endpoint", "cross[0].to"],
  ]);
});

test("refine 9: one table says which root keys a kind reads in its own shape", async () => {
  assert.deepEqual(
    Object.entries(m.OWN_KEYS).filter(([, keys]) => keys.length),
    [
      ["marketecture", ["legend"]],
      ["sequence", ["notes"]],
      ["tree", ["nodes"]],
    ],
  );
  // The schema's architecture position rule applies exactly where zones and nodes keep their
  // architecture shape.
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  assert.deepEqual(
    schema.oneOf
      .slice(1)
      .filter((b) => b.if !== undefined)
      .map((b) => b.properties.kind.const),
    m.DIAGRAM_KINDS.filter((k) =>
      ["zones", "nodes"].every(
        (key) =>
          !m.NOT_FOR_KIND[k].includes(key) && !m.OWN_KEYS[k].includes(key),
      ),
    ),
  );
});

test("refine 12: the stand-in kind is derived, and is none once every kind has a vocabulary", () => {
  assert.equal(STAND_IN, standInKind(m));
  assert.ok(STAND_IN === undefined || !m.IMPLEMENTED_KINDS.includes(STAND_IN));
  assert.equal(
    standInKind({ ...m, IMPLEMENTED_KINDS: [...m.DIAGRAM_KINDS] }),
    undefined,
  );
  assert.equal(
    standInKind({
      ...m,
      OWN_KEYS: Object.fromEntries(m.DIAGRAM_KINDS.map((k) => [k, ["x"]])),
    }),
    undefined,
  );
  assert.match(NO_STAND_IN, /^skipped: /);
});

test("refine 13: the catalog fixture is valid against the frozen baseline catalog too", async () => {
  const frozen = JSON.parse(await readFile(layeredKindCatalog(), "utf8"));
  const entries = Array.isArray(frozen)
    ? frozen
    : (frozen.entries ?? Object.values(frozen));
  const r = m.checkArchYaml(
    await baseFixture("valid-tree-catalog.yaml"),
    m.ICON_NAMES,
    { catalog: m.catalogLookupOf(entries) },
  );
  // DG-96 T3: switched on, the file has no issue at all.
  assert.deepEqual(
    r.issues.map((i) => i.code),
    [],
  );
  assert.equal(r.ok, true);
});

// ── P1 refine round 2 (delta review): one test per item ──────────────────────────────

test("round 2, 1: a note or callout naming a cross link is reported whether or not it is drawn", () => {
  const r = check(
    tree(
      "nodes: [A, B]\ncross: [a -> zz, a -> b]\nnotes: [{ at: a->zz, text: N }, { at: a->b, text: N }]\nstory: { steps: [{ title: S, targets: [a->zz, a->b], callouts: [{ at: a->zz, text: C }] }] }\n",
    ),
  );
  assert.deepEqual(paths(r), [
    ["unknown-endpoint", "cross[0].to"],
    ["unknown-note-target", "notes[0].at"],
    ["unknown-note-target", "notes[1].at"],
    ["unknown-story-target", "story.steps[0].callouts[0].at"],
  ]);
});

test("round 2, 2 and 3: tree endpoints survive a mid-edit buffer and offer drawn nodes only", () => {
  const ids = (text) => m.endpointMetadata(text, catalog).map((e) => e.id);
  // An unfinished flow mapping is a YAML error; the nodes above it are still offered.
  assert.deepEqual(
    ids(tree("nodes: [Alpha, Beta]\ncross:\n  - { from: alpha, to: ")),
    ["alpha", "beta"],
  );
  // A dropped subtree offers nothing. When the first `x` in the text sits inside one, the `x`
  // offered is the drawn one, with the drawn node's title.
  const text = tree(
    "nodes:\n  - { id: a }\n  - { id: a, children: [{ id: x, title: Hidden X }, Inner] }\n  - { id: x, title: Drawn X }\n",
  );
  assert.deepEqual(
    m.endpointMetadata(text, catalog).map((e) => [e.id, e.title]),
    [
      ["a", "a"],
      ["x", "Drawn X"],
    ],
  );
  assert.deepEqual(
    m.compileTree(check(text).ast).spec.nodes.map((n) => n.data.title),
    ["a", "Drawn X"],
  );
});

test("round 2, 6: .nan and .inf are refused and not drawn, by the dialect and the schema alike", async () => {
  const r = check(tree("nodes: [.nan, .inf, A, { id: x, title: -.inf }]\n"));
  assert.deepEqual(paths(r), [
    ["wrong-type", "nodes[0]"],
    ["wrong-type", "nodes[1]"],
    ["wrong-type", "nodes[3].title"],
  ]);
  assert.deepEqual(
    m.compileTree(r.ast).spec.nodes.map((n) => [n.id, n.data.title]),
    [
      ["a", "A"],
      ["x", "x"],
    ],
  );
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const v2 = ajv.compile(
    JSON.parse(
      await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
    ),
  );
  for (const nodes of [[NaN], [Infinity], [{ id: "x", title: -Infinity }]])
    assert.equal(v2({ diagram: "2", kind: "tree", nodes }), false);
});

test("round 2, 7 and 9: a repeat needs the same ends and label, and names the earlier link as written", () => {
  const warned = (cross) =>
    check(tree(`nodes: [A, B]\ncross:\n${cross}`)).issues.filter(
      (i) => i.code === "redundant-cross",
    );
  assert.deepEqual(warned("  - a -> b: reads\n  - a -> b: writes\n"), []);
  assert.deepEqual(warned("  - a -> b\n  - a -> b: writes\n"), []);
  const plain = warned("  - a -> b\n  - a -> b\n");
  assert.deepEqual(
    plain.map((i) => i.path),
    ["cross[1]"],
  );
  assert.match(plain[0].message, /repeats "a -> b",/);
  const mixed = warned(
    "  - { id: first, from: a, to: b, label: x }\n  - a -> b: x\n",
  );
  assert.match(mixed[0].message, /repeats the cross link "first"/);
  for (const i of [...plain, ...mixed])
    assert.doesNotMatch(i.message, /cross\[/);
});

test("round 2, 10: each kind's vocabulary overrides exactly the architecture keys OWN_KEYS lists", () => {
  // The vocabulary schemas (what each branch declares) against the table normalize and the editor
  // read: two sources. `direction` is re-declared by process and tree with the same meaning and
  // values (only the default differs), so it is not an own-shape key.
  const architecture = new Set(Object.keys(m.buildArchSchema().properties));
  const vocabulary = {
    sequence: m.sequenceSchemas().properties,
    marketecture: m.marketectureSchemas().properties,
    process: m.processSchemas().properties,
    tree: m.treeSchemas().properties,
  };
  for (const kind of m.DIAGRAM_KINDS) {
    const overrides = Object.keys(vocabulary[kind] ?? {})
      .filter((key) => architecture.has(key) && key !== "direction")
      .sort();
    assert.deepEqual(overrides, [...m.OWN_KEYS[kind]].sort(), kind);
  }
});

test("round 2, 14: the stand-in is never a kind with starters or a layout family of its own", () => {
  assert.equal(
    standInKind(m, { hasStarters: () => true, hasOwnFamily: () => false }),
    undefined,
  );
  assert.equal(
    standInKind(m, { hasStarters: () => false, hasOwnFamily: () => true }),
    undefined,
  );
  if (STAND_IN)
    assert.equal(
      standInKind(m, {
        hasStarters: (k) => k === STAND_IN,
        hasOwnFamily: () => false,
      }) === STAND_IN,
      false,
    );
});

// ── P1 refine rounds 3 and 4 (delta reviews): one test per item ──────────────────────

// Alias shapes that made a walk that follows aliases crash, stall or balloon (rounds 3 and 4).
/** An alias inside the node it names. */
const recursiveAlias = "nodes: &x\n  - id: a\n    children: *x\n";
/** A 7-level fan-out of 10 aliases (10^7 values when followed). */
const aliasBomb = (() => {
  let text = "a: &a [x, x, x, x, x, x, x, x, x, x]\n";
  const names = "abcdefgh";
  for (let i = 1; i < names.length; i++)
    text += `${names[i]}: &${names[i]} [${Array(10)
      .fill(`*${names[i - 1]}`)
      .join(", ")}]\n`;
  return text;
})();
/** 1500 distinct aliases chained through map keys (a call stack 1500 deep when followed). */
const keyChain = (() => {
  let text = "defs:\n  ? &c0 x\n  : 1\n";
  for (let i = 1; i < 1500; i++) text += `  ? &c${i} [*c${i - 1}]\n  : 1\n`;
  return `${text}deep: *c1499\n`;
})();
/** 10,000 distinct aliases (each `resolve` searches the whole document: quadratic). */
const manyAliases = `one: &one 1\nrefs:\n${"  - *one\n".repeat(10_000)}`;
/** A map with long non-scalar keys, aliased 500 times (paths and keys per aliased value). */
const wideKeys = (() => {
  const key = (i) =>
    `[${Array.from({ length: 20 }, (_, j) => `k${i}-${j}`).join(", ")}]`;
  let text = "wide: &wide\n";
  for (let i = 0; i < 100; i++) text += `  ? ${key(i)}\n  : ${i}\n`;
  return `${text}copies:\n${"  - *wide\n".repeat(500)}`;
})();
const syntaxError = "  - : : x\n";
const aliasShapes = {
  "recursive alias": recursiveAlias,
  "alias fan-out": `${aliasBomb}nodes:\n  - id: a\n`,
  "alias chain in keys": `${keyChain}nodes:\n  - id: a\n`,
  "10,000 aliases": `${manyAliases}\nnodes:\n  - id: a\n`,
  "aliased wide keys": `${wideKeys}nodes:\n  - id: a\n`,
};

/** Runs `run` with `Alias.resolve` counted (never followed: each call is counted, then made). */
function countingResolve(run) {
  const resolve = m.Alias.prototype.resolve;
  let calls = 0;
  m.Alias.prototype.resolve = function (...args) {
    calls += 1;
    return resolve.apply(this, args);
  };
  try {
    return { result: run(), calls: () => calls };
  } finally {
    m.Alias.prototype.resolve = resolve;
  }
}

/** YAML nodes and pairs in a parsed document. */
function yamlNodes(doc) {
  let count = 0;
  m.visit(doc, {
    Node: () => {
      count += 1;
    },
    Pair: () => {
      count += 1;
    },
  });
  return count;
}

/** Values in a plain value read by the walk (one per walk step), without recursion. */
function rawValues(raw) {
  let count = 0;
  const stack = [raw];
  while (stack.length > 0) {
    const value = stack.pop();
    count += 1;
    if (Array.isArray(value)) stack.push(...value);
    else if (value !== null && typeof value === "object")
      stack.push(...Object.values(value));
  }
  return count;
}

test("round 4, 1: the tolerant walk never follows an alias; its work is bounded by the document", () => {
  for (const [name, body] of Object.entries(aliasShapes))
    for (const text of [tree(body), tree(`${body}${syntaxError}`)]) {
      const { result, calls } = countingResolve(() =>
        m.parseArchYaml(text, { tolerant: true }),
      );
      assert.equal(calls(), 0, name);
      const nodes = yamlNodes(result.doc);
      assert.ok(rawValues(result.raw) <= nodes + 1, name);
      assert.ok(
        result.sourceMap.values.size + result.sourceMap.keys.size <= 2 * nodes,
        name,
      );
    }
  // An alias reads as null; its anchor's value is read where it is written.
  const cycle = m.parseArchYaml(tree(recursiveAlias), { tolerant: true });
  assert.deepEqual(cycle.raw.nodes, [{ id: "a", children: null }]);
  const shared = tree(
    "shared: &s { title: Same }\nnodes:\n  - { id: a, title: A }\n  - *s\n",
  );
  const tolerant = m.parseArchYaml(shared, { tolerant: true });
  assert.deepEqual(tolerant.raw.shared, { title: "Same" });
  assert.deepEqual(tolerant.raw.nodes, [{ id: "a", title: "A" }, null]);
  // The strict walk follows the alias, with the same issues (DG-98: from one table of anchors,
  // not a `resolve` per alias; scripts/tests/bounded-yaml.test.mjs).
  const strict = m.parseArchYaml(shared);
  assert.deepEqual(strict.raw.nodes[1], { title: "Same" });
  assert.deepEqual(tolerant.issues, strict.issues);
  // The control: the counter sees a resolve.
  const { calls } = countingResolve(() =>
    m.visit(strict.doc, {
      Alias: (_key, alias) => {
        alias.resolve(strict.doc);
      },
    }),
  );
  assert.equal(calls(), 1);
});

test("round 4, 1: editor endpoints never call resolve on any buffer, architecture or tree", () => {
  for (const [name, body] of Object.entries(aliasShapes))
    for (const text of [
      `diagram: "1"\n${body}`,
      `diagram: "1"\n${body}${syntaxError}`,
      tree(body),
      tree(`${body}${syntaxError}`),
    ]) {
      const { result, calls } = countingResolve(() =>
        m.endpointMetadata(text, catalog).map((e) => e.id),
      );
      assert.equal(calls(), 0, name);
      assert.ok(result.includes("a"), `${name}: ${result}`);
    }
  // (DG-98: a tree buffer now follows aliases through the bounded walk, which keeps its own table
  // of anchors.) Architecture walks the plain document as before (an alias is not followed): `a`
  // once.
  assert.deepEqual(
    m
      .endpointMetadata(`diagram: "1"\n${recursiveAlias}`, catalog)
      .map((e) => e.id),
    ["a"],
  );
});

test("round 3, 2: below the level bound nothing is reported, the bound's own children list included", () => {
  const max = m.MAX_TREE_DEPTH;
  const r = check(
    tree(
      `nodes:\n  - ${"{ title: x, children: [".repeat(max - 1)}{ title: edge, children: ["   ", "", { id: "Bad id", zz: 1 }, Deep] }${" ] }".repeat(max - 1)}\n`,
    ),
  );
  assert.deepEqual(
    paths(r).map(([code, path]) => [
      code,
      path.split(".children").length - 1,
      path.endsWith(".children"),
    ]),
    [["bad-node", max, true]],
  );
  // The level-32 node, its two node children ("" and "   " add none) and the chain above it.
  assert.equal(r.ast.tree.nodes.length, max + 2);
});

test("round 3, 3: a ref naming a glyph supplies nothing in completions, as in the compile", () => {
  const withGlyph = new Map([
    ...catalog,
    [
      "lucide/activity",
      {
        name: "lucide/activity",
        vendor: "lucide",
        label: "Activity",
        icon: "lucide/activity",
        description: "A glyph",
      },
    ],
  ]);
  const text = tree("nodes: [{ ref: catalog/lucide/activity }]\n");
  assert.deepEqual(m.endpointMetadata(text, withGlyph), [
    { id: "activity", title: "activity" },
  ]);
  const r = check(text);
  assert.deepEqual(paths(r), [["ref-missing", "nodes[0].ref"]]);
  assert.equal(m.compileTree(r.ast).spec.nodes[0].data.icon, undefined);
});

test("round 3, 4: a node inside a dropped subtree reserves no id: a cross link with it is drawn", () => {
  for (const hidden of ["{ id: x }", "X"]) {
    const r = check(
      tree(
        `nodes: [{ id: a }, { id: a, children: [${hidden}] }, B]\ncross: [{ id: x, from: a, to: b }]\n`,
      ),
    );
    assert.deepEqual(paths(r), [["duplicate-id", "nodes[1].id"]], hidden);
    assert.deepEqual(
      m
        .compileTree(r.ast)
        .spec.edges.filter((e) => !e.id.startsWith(T.TREE_LINK_PREFIX))
        .map((e) => [e.id, e.source, e.target]),
      [["x", "a", "b"]],
      hidden,
    );
  }
});

test("round 3, 5: an empty label repeats an unlabelled cross link", () => {
  const r = check(
    tree('nodes: [A, B]\ncross: [a -> b, { from: a, to: b, label: "" }]\n'),
  );
  const warned = r.issues.filter((i) => i.code === "redundant-cross");
  assert.deepEqual(
    warned.map((i) => i.path),
    ["cross[1]"],
  );
  assert.match(warned[0].message, /repeats "a -> b",/);
});

test("round 3, 6: a cross id equal to a fallback node id names an untitled node", () => {
  const r = check(
    tree(
      'nodes: [{ title: "" }, { title: "!!!" }, B]\ncross:\n  - { id: node, from: b, to: node }\n  - { id: node-2, from: b, to: node-2 }\n',
    ),
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code === "duplicate-id")
      .map((i) => [i.path, i.message]),
    [
      [
        "cross[0].id",
        'The id "node" is already the id of an untitled node; give this link another id.',
      ],
      [
        "cross[1].id",
        'The id "node-2" is already the id of node "!!!" (given to it); give this link another id.',
      ],
    ],
  );
});

test("round 4, 2: a legacy catalog name completes as the compile titles it", () => {
  // The editor's catalog is keyed by name only (catalog-service.ts); the compile's lookup adds
  // each entry's legacy name (catalogLookupOf).
  const editorCatalog = new Map(
    [...catalog.values()].map((entry) => [entry.name, entry]),
  );
  assert.equal(editorCatalog.has("aws/activate"), false);
  const text = tree("nodes: [{ ref: catalog/aws/activate }]\n");
  const [endpoint] = m.endpointMetadata(text, editorCatalog);
  assert.equal(endpoint.id, "activate");
  assert.equal(endpoint.title, "Activate");
  assert.equal(
    m.compileTree(check(text).ast).spec.nodes[0].data.title,
    "Activate",
  );
});

test("round 4, 3: a buffer parsed once is read from that parse", () => {
  const text = tree("nodes: [A, B]\ncross: [a -> b]\n");
  const source = m.parseYamlSource(text);
  const parsed = m.parseArchYaml(text, { tolerant: true, source });
  assert.equal(parsed.doc, source.doc);
  assert.equal(parsed.sourceMap.lineCounter, source.lineCounter);
  assert.deepEqual(parsed.raw, m.parseArchYaml(text).raw);
  assert.deepEqual(parsed.issues, m.parseArchYaml(text).issues);
});

test("round 4, 5: a ref whose last segment gives no id says the id was given, not made from it", () => {
  const r = check(
    tree(
      'nodes: [{ ref: "ws/a/---" }, { ref: "ws/a/---", title: Docs }, { ref: ws/a/web }, B]\ncross:\n  - { id: node, from: b, to: web }\n  - { id: node-2, from: b, to: web }\n  - { id: web, from: b, to: node }\n',
    ),
  );
  assert.deepEqual(
    r.ast.tree.nodes.map((n) => [n.id, n.idFrom]),
    [
      ["node", "fallback"],
      ["node-2", "fallback"],
      ["web", "ref"],
      ["b", "title"],
    ],
  );
  assert.deepEqual(
    r.issues
      .filter((i) => i.code === "duplicate-id")
      .map((i) => [i.path, i.message]),
    [
      [
        "cross[0].id",
        'The id "node" is already the id of an untitled node; give this link another id.',
      ],
      [
        "cross[1].id",
        'The id "node-2" is already the id of node "Docs" (given to it); give this link another id.',
      ],
      [
        "cross[2].id",
        'The id "web" is already the id of node "web" (made from its ref); give this link another id.',
      ],
    ],
  );
});
