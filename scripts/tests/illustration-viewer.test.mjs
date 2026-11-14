/**
 * DG-174 / DG-175 / DG-182 / DG-183: the published viewer draws an illustration diagram exactly as the
 * canvas does. The viewer compiles the published (sanitised) text with the editor's pipeline and
 * draws the same figure node, so each flat, isometric and free-drawn fixture must publish to the
 * same figure: the same normalized scene or drawing, size, parts and story.
 */
import assert from "node:assert/strict";
import {
  BASE_DIALECT_FIXTURES,
  layeredDialectFixtures,
} from "./helpers/dialect-fixtures.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compileText } = await load("state/compile-text.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { ILLUSTRATION_FIGURE_TYPE } = await load(
  "spec/flow-spec/illustration.ts",
);

const dir = `${layeredDialectFixtures()}/illustration/`;
const fixtures = readdirSync(dir).filter((name) => name.endsWith(".yaml"));

/** The compiled figure node's data and the story's steps of one text. */
function figureOf(text) {
  const compiled = compileText(text);
  assert.equal(compiled.ok, true);
  const figures = compiled.graph.nodes.filter(
    (node) => node.type === ILLUSTRATION_FIGURE_TYPE,
  );
  assert.equal(figures.length, 1);
  return {
    data: figures[0].data,
    story: compiled.ast?.story ?? null,
  };
}

test("every illustration fixture is checked, flat, isometric and free-drawn", () => {
  // The base fixtures, all in the list; an organization pack may add its own (its checks count them).
  const base = readdirSync(`${BASE_DIALECT_FIXTURES}/illustration/`).filter(
    (name) => name.endsWith(".yaml"),
  );
  assert.equal(base.length, 9);
  for (const name of base) assert.ok(fixtures.includes(name), name);
  assert.ok(fixtures.includes("animated-pipeline.yaml"));
  const projections = new Set(
    fixtures.map(
      (name) => figureOf(readFileSync(dir + name, "utf8")).data.projection,
    ),
  );
  assert.deepEqual([...projections].sort(), ["flat", "iso"]);
});

for (const name of fixtures)
  test(`the viewer draws ${name} as the canvas does`, () => {
    const text = readFileSync(dir + name, "utf8");
    const editor = figureOf(text);
    const viewer = figureOf(sanitizePublishedText(text));
    assert.ok(editor.data.partCount > 0);
    if (/^story:/m.test(text)) assert.ok(editor.story?.steps?.length > 0);
    assert.deepEqual(viewer.data, editor.data);
    assert.deepEqual(viewer.story, editor.story);
  });
