/**
 * Owner decision 2026-10-10 — a zone resized by hand keeps its size in the text:
 * `size: { width, height }` under `layout: manual` (dialect), drawn as the node's box
 * (pipeline), written by the same gesture path as a drag (layout-edits).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = (path) =>
  runnerImport(`${root}src/${path}`, {
    root,
    configFile: false,
    logLevel: "error",
  }).then((result) => result.module);
const compileText = await load("state/compile-text.ts");
const edits = await load("layout/layout-edits.ts");
const pipeline = await load("state/pipeline.ts");
const dialect = await load("spec/dialect/index.ts");

const manualYaml = `diagram: "1"
layout: manual
zones:
  - id: site
    title: Site
    position: { x: 10, y: 20 }
    size: { width: 320, height: 200 }
    children:
      - id: app
        title: App
        position: { x: 16, y: 60 }
nodes:
  - id: user
    title: User
    position: { x: 0, y: 0 }
`;

const compile = (text) => compileText.compileText(text);

test("a manual zone's size compiles to the node's box and keeps the auto-fit off it", () => {
  const compiled = compile(manualYaml);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
  const site = compiled.graph.nodes.find((node) => node.id === "site");
  assert.deepEqual(site.data.size, { width: 320, height: 200 });
  assert.equal(site.data.sizing, "manual");
  const staged = pipeline.stageGraph([], compiled.graph, true);
  const drawn = staged.nodes.find((node) => node.id === "site");
  assert.equal(drawn.width, 320);
  assert.equal(drawn.height, 200);
});

test("a size edited in the text re-boxes the zone on a same-structure patch", () => {
  const before = compile(manualYaml);
  const after = compile(manualYaml.replace("width: 320", "width: 400"));
  const onCanvas = pipeline
    .stageGraph([], before.graph, true)
    .nodes.map((node) => pipeline.unstage(node));
  const patched = pipeline.patchGraph(onCanvas, [], after.graph, before.graph);
  assert.notEqual(patched, null);
  const site = patched.nodes.find((node) => node.id === "site");
  assert.equal(site.width, 400);
  assert.equal(site.height, 200);
});

test("size: under layout: auto is reported on its key, like position:", () => {
  const compiled = compile(manualYaml.replace("layout: manual\n", ""));
  const issue = compiled.issues.find(
    (item) =>
      item.code === "position-without-manual" && item.path.endsWith(".size"),
  );
  assert.ok(issue, JSON.stringify(compiled.issues));
  assert.match(issue.message, /"size:"/);
});

test("a resize gesture writes size: beside the zone's position; a node never gets one", () => {
  const text = manualYaml.replace(
    "    size: { width: 320, height: 200 }\n",
    "",
  );
  const compiled = compile(text);
  assert.equal(compiled.ok, true);
  const next = edits.manualEdit(
    [
      { id: "site", position: { x: 10, y: 20 } },
      { id: "user", position: { x: 0, y: 0 } },
    ],
    [],
    false,
    [
      { id: "site", size: { width: 300.4, height: 180.6 } },
      { id: "user", size: { width: 50, height: 50 } },
    ],
  )(text, compiled);
  assert.notEqual(next, null);
  assert.match(
    next,
    /position: \{ x: 10, y: 20 \}\n {4}size: \{ width: 300, height: 181 \}/,
  );
  assert.equal(next.includes("width: 50"), false);
  const again = compile(next);
  assert.equal(again.ok, true, JSON.stringify(again.issues));
  assert.deepEqual(
    again.graph.nodes.find((node) => node.id === "site").data.size,
    { width: 300, height: 181 },
  );
  // Removing the size by text takes the zone back to auto-fit.
  const auto = compile(text);
  assert.equal(
    auto.graph.nodes.find((node) => node.id === "site").data.size,
    undefined,
  );
  void dialect;
});
