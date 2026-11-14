import assert from "node:assert/strict";
import { test, after } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compileText } = await load("state/compile-text.ts");
const { layoutDiagram } = await load("layout/layout-from-spec.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { isNotePlaceholder } = await load("nodes/note-placeholder.ts");
const text = readFileSync(
  new URL("./fixtures/integration-patterns.yaml", import.meta.url),
  "utf8",
);

/** The editor's layout path on a compiled text, nodes sized as the canvas measures them. */
async function laidOut(source, { direction, collapse }) {
  const compiled = compileText(source);
  assert.equal(compiled.ok, true);
  const nodes = compiled.graph.nodes.map((n) => {
    const width = n.type === "arch/note" ? 224 : (n.width ?? 150);
    const height = n.type === "arch/note" ? 72 : (n.height ?? 80);
    return { ...n, width, height, measured: { width, height } };
  });
  const result = await layoutDiagram(nodes, compiled.graph.edges, {
    direction: direction ?? compiled.spec.layout.direction,
    noteAnchors: compiled.view.noteAnchors,
    collapse: collapse ?? compiled.view.collapsed,
  });
  return {
    compiled,
    nodes: new Map(
      result.nodes.map((n) => [
        n.id,
        [Math.round(n.position.x), Math.round(n.position.y)],
      ]),
    ),
  };
}

test("a published note keeps its room but draws nothing and keeps no words", () => {
  const published = sanitizePublishedText(text);
  assert.doesNotMatch(published, /access gateway is used/);
  const notes = compileText(published)
    .graph.nodes.filter((n) => n.type === "arch/note")
    .map((n) => n.data);
  assert.equal(notes.length, 4);
  assert.ok(notes.every((note) => isNotePlaceholder(note.text)));
});

for (const [name, view, own] of [
  ["file values", {}, {}],
  [
    "direction override and a folded zone",
    { direction: "TB", collapsed: ["cloud_platform"] },
    { direction: "TB", collapse: ["cloud_platform"] },
  ],
]) {
  test(`viewer layout equals editor layout: ${name}`, async () => {
    const editor = await laidOut(text, own);
    const viewer = await laidOut(
      sanitizePublishedText(text, undefined, undefined, view),
      {},
    );
    for (const [id, at] of editor.nodes)
      assert.deepEqual(viewer.nodes.get(id), at, `${id} moved in the viewer`);
    assert.equal(viewer.nodes.size, editor.nodes.size);
  });
}
