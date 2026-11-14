// Path highlight: the pure walk, the class assignment, and the real integration diagram.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { pathFrom, withPathClasses, pathLabelCss } = await load(
  "src/interaction/path-highlight.ts",
);
const { compileText } = await load("src/state/compile-text.ts");

const e = (id, source, target, extra = {}) => ({
  id,
  source,
  target,
  ...extra,
});
const ids = (set) => [...set].sort();

test("path follows both directions transitively, not siblings", () => {
  const edges = [
    e("ab", "a", "b"),
    e("bc", "b", "c"),
    e("xb", "x", "b"),
    e("ay", "a", "y"),
  ];
  const p = pathFrom("b", { edges });
  assert.deepEqual(ids(p.nodes), ["a", "b", "c", "x"]);
  assert.deepEqual(ids(p.edges), ["ab", "bc", "xb"]); // "y" is a sibling of b via a
});

test("cycles terminate and cover the loop", () => {
  const edges = [e("ab", "a", "b"), e("bc", "b", "c"), e("ca", "c", "a")];
  const p = pathFrom("a", { edges });
  assert.deepEqual(ids(p.nodes), ["a", "b", "c"]);
  assert.deepEqual(ids(p.edges), ["ab", "bc", "ca"]);
});

test("isolated node, unknown id and no selection", () => {
  const p = pathFrom("z", { edges: [e("ab", "a", "b")] });
  assert.deepEqual(ids(p.nodes), ["z"]);
  assert.equal(p.edges.size, 0);
  assert.equal(pathFrom(null, { edges: [] }), null);
  assert.equal(pathFrom("q", { nodes: [{ id: "a" }], edges: [] }), null);
});

test("hidden edges do not carry the walk; folded-zone proxies do", () => {
  const edges = [
    e("inner", "a", "child", { hidden: true }),
    e("proxy", "a", "zone"),
    e("out", "zone", "b"),
  ];
  const p = pathFrom("a", { edges });
  assert.deepEqual(ids(p.nodes), ["a", "b", "zone"]);
  assert.ok(!p.edges.has("inner"));
});

const zone = (id, collapsed) => ({
  id,
  type: "arch/zone",
  position: { x: 0, y: 0 },
  data: { collapsed },
});
const node = (id) => ({ id, position: { x: 0, y: 0 }, data: {} });

test("class assignment: selected, path, faded; open zones untouched; folded zones are nodes", () => {
  const nodes = [
    node("a"),
    node("b"),
    node("c"),
    zone("open", false),
    zone("folded", true),
    node("d"),
  ];
  const edges = [e("ab", "a", "b"), e("bz", "b", "folded"), e("cd", "c", "d")];
  const out = withPathClasses(nodes, edges, "a");
  const cls = Object.fromEntries(out.nodes.map((n) => [n.id, n.className]));
  assert.deepEqual(cls, {
    a: "hl-selected",
    b: "hl-path",
    folded: "hl-path",
    c: "hl-faded",
    d: "hl-faded",
    open: undefined,
  });
  assert.deepEqual(
    out.edges.map((x) => x.className),
    ["hl-path", "hl-path", "hl-faded"],
  );
});

test("classes clear on no selection, a story step, and keep identity when unchanged", () => {
  const nodes = [node("a"), node("b")];
  const edges = [e("ab", "a", "b")];
  const on = withPathClasses(nodes, edges, "a");
  for (const off of [
    withPathClasses(on.nodes, on.edges, null),
    withPathClasses(on.nodes, on.edges, "a", true),
  ]) {
    assert.ok(off.nodes.every((n) => n.className === undefined));
    assert.ok(off.edges.every((x) => x.className === undefined));
  }
  const again = withPathClasses(on.nodes, on.edges, "a");
  assert.ok(again.nodes.every((n, i) => n === on.nodes[i]));
  // a foreign class survives
  const kept = withPathClasses(
    [{ ...node("a"), className: "mine hl-faded" }],
    [],
    "a",
  );
  assert.equal(kept.nodes[0].className, "mine hl-selected");
});

test("label css keeps path labels and escapes ids", () => {
  const css = pathLabelCss(new Set(['a"b']));
  assert.match(css, /\[data-edge-id="a\\"b"\]/);
});

test("real diagram: path from the source system node", async () => {
  const text = await readFile(
    new URL("./fixtures/integration-patterns.yaml", import.meta.url),
    "utf8",
  );
  const { graph } = compileText(text);
  assert.ok(graph.nodes.length > 3);
  const source = graph.nodes.find((n) => n.id === "source_system");
  assert.ok(source, "source_system node");
  const p = pathFrom("source_system", graph);
  assert.ok(p.nodes.size > 1 && p.edges.size > 0);
  for (const id of p.edges) {
    const edge = graph.edges.find((x) => x.id === id);
    assert.ok(p.nodes.has(edge.source) && p.nodes.has(edge.target));
  }
  // every edge touching the selection is on its path
  for (const edge of graph.edges)
    if (edge.source === "source_system" || edge.target === "source_system")
      assert.ok(p.edges.has(edge.id));
});
