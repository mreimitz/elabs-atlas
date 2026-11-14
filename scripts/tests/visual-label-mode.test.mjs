// DG-119 B2 — `labelMode: inline | short | numbered` in the visual lens: the lens carries the
// compiler's numbers, the edge data and drawn label follow the label budget rule, the layout
// reserves the budgeted width, and `inline` / unset stay as they were.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkText } = await load("spec/check-text.ts");
const { resolveVisual } = await load("visual/resolve-visual.ts");
const { layoutVisualLens } = await load("visual/lens-lane-grid.ts");
const { buildVisualGraph } = await load("visual/build-visual-graph.ts");
const { laneGutters } = await load("visual/lens-routes.ts");
const { visualLabelModes } = await load("visual/visual-label-mode.ts");
const { VisualFlowLabel } = await load("visual/visual-flow-edge.tsx");
const { compileArch } = await load("spec/compile/compile-arch.ts");

const LONG = "Reads the nightly export of every order";
const body = (root, flows) => `diagram: "1"
${root}nodes: [{id: a}, {id: b}, {id: c}, {id: d}]
flows:
${flows}
visual:
 lanes: [{id: s, role: sources, title: S}, {id: m, role: targets, title: M}, {id: t, role: targets, title: T}]
 boxes:
  - {id: a, lane: s, title: A, members: [a]}
  - {id: b, lane: m, title: B, members: [b]}
  - {id: c, lane: t, title: C, members: [c]}
  - {id: d, lane: t, title: D, members: [d]}
`;
const FLOWS = ` - a -> b: ${LONG}
 - b -> c: Writes
 - a -> c: ${LONG}
 - c -> d: Publishes`;
const build = (yaml) => {
  const checked = checkText(yaml, new Set());
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const resolved = resolveVisual(checked.ast);
  assert.deepEqual(resolved.issues, []);
  return { ast: checked.ast, lens: resolved.lens };
};
const edgesOf = (lens) => buildVisualGraph(lens, layoutVisualLens(lens)).edges;
const dataOf = (edges, label) => edges.find((e) => e.data.label === label).data;
const markup = (data) =>
  renderToStaticMarkup(createElement(VisualFlowLabel, { data }));

test("inline and unset carry no label mode and draw the whole text", () => {
  const unset = build(body("", FLOWS));
  const inline = build(body("labelMode: inline\n", FLOWS));
  for (const { lens } of [unset, inline]) {
    for (const edge of edgesOf(lens)) {
      assert.equal("labelMode" in edge.data, false);
      assert.equal("labelIndex" in edge.data, false);
    }
    const m = markup(dataOf(edgesOf(lens), LONG));
    assert.match(m, new RegExp(`<span class="truncate" title="${LONG}">`));
  }
  assert.deepEqual(
    edgesOf(unset.lens).map((e) => e.id),
    edgesOf(inline.lens).map((e) => e.id),
  );
});

test("short draws the label budget's cut and keeps the full text for hover and focus", () => {
  const { lens } = build(body("labelMode: short\n", FLOWS));
  const edges = edgesOf(lens);
  const data = dataOf(edges, LONG);
  assert.equal(data.labelMode, "short");
  const m = markup(data);
  assert.match(m, />Reads the</);
  assert.match(m, />nightly export…</);
  assert.match(m, new RegExp(`aria-label="${LONG}"`));
  assert.match(m, /data-label-mode="short"/);
  // The hover card sits inside the label box: it must not clip it.
  assert.doesNotMatch(m, /overflow-hidden/);
  // A label that fits is plain text: no trigger.
  const fits = markup(dataOf(edges, "Writes"));
  assert.doesNotMatch(fits, /<button/);
  assert.match(fits, />Writes</);
});

test("numbered draws the compiler's number, shared by flows with the same text", () => {
  const { ast, lens } = build(body("labelMode: numbered\n", FLOWS));
  const edges = edgesOf(lens);
  const long = dataOf(edges, LONG);
  assert.equal(long.labelMode, "numbered");
  assert.equal(long.labelIndex, 1);
  assert.equal(dataOf(edges, "Writes").labelIndex, 2);
  assert.equal(dataOf(edges, "Publishes").labelIndex, 3);
  const m = markup(long);
  assert.match(m, new RegExp(`aria-label="1: ${LONG}"`));
  assert.match(m, />1</);
  assert.match(m, />1<\/button>/);
  assert.doesNotMatch(m, />Reads/);
  // The same numbers the technical lens (and so the legend) uses.
  const compiled = compileArch(ast);
  for (const edge of compiled.spec.edges) {
    const visual = edges.find((e) => e.data.label === edge.data.label)?.data;
    assert.equal(visual.labelIndex, edge.data.labelIndex);
  }
});

test("flows written with the same text merge into one visual edge with one number", () => {
  const flows = ` - a -> b: ${LONG}
 - a -> b: ${LONG}
 - b -> c: Writes`;
  const { lens } = build(body("labelMode: numbered\n", flows));
  const edges = edgesOf(lens);
  assert.equal(edges.length, 2);
  const merged = edges.find((e) => e.data.label === LONG);
  assert.equal(merged.data.labelIndex, 1);
  assert.equal(markup(merged.data).match(/aria-label=/g).length, 1);
});

test("a flow's own labelMode wins; modes do not merge into one connector", () => {
  const flows = ` - a -> b: {label: "${LONG}", labelMode: short}
 - a -> b: {label: "${LONG}", labelMode: inline}
 - b -> c: {label: Writes, labelMode: numbered}`;
  const { lens } = build(body("", flows));
  const edges = edgesOf(lens);
  assert.equal(edges.length, 3);
  const modes = edges
    .filter((e) => e.data.label === LONG)
    .map((e) => e.data.labelMode ?? "inline")
    .sort();
  assert.deepEqual(modes, ["inline", "short"]);
  assert.equal(dataOf(edges, "Writes").labelIndex, 1);
});

test("the corridor is sized by the drawn label, not the whole text", () => {
  const widest = (mode) => {
    const { lens } = build(body(mode, ` - a -> b: ${LONG}\n - b -> c: Writes`));
    return laneGutters(lens)["s"];
  };
  const inline = widest("");
  const short = widest("labelMode: short\n");
  const numbered = widest("labelMode: numbered\n");
  assert.ok(short < inline, `${short} < ${inline}`);
  assert.ok(numbered <= short, `${numbered} <= ${short}`);
});

test("visualLabelModes numbers by distinct text in flow order", () => {
  const { ast } = build(body("labelMode: numbered\n", FLOWS));
  assert.deepEqual(
    visualLabelModes(ast).map((m) => m.labelIndex),
    [1, 2, 1, 3],
  );
});

test("a flow whose label a step marker replaces takes no number, as in the technical lens", () => {
  const flows = ` - {from: a, to: b, label: First, step: 1}
 - b -> c: Second
 - c -> d: Third`;
  const { ast, lens } = build(body("labelMode: numbered\n", flows));
  const compiled = compileArch(ast).spec.edges;
  const technical = Object.fromEntries(
    compiled.map((e) => [e.data.label, e.data.labelIndex]),
  );
  assert.equal(technical.First, undefined);
  const edges = edgesOf(lens);
  for (const label of ["First", "Second", "Third"])
    assert.equal(dataOf(edges, label).labelIndex, technical[label]);
  assert.deepEqual(
    visualLabelModes(ast).map((m) => m.labelIndex),
    [undefined, 1, 2],
  );
});
