import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { core } from "@atlas/pack-test-kit";

const { parse } = await core("yaml");
const { contractFromManifest } = await core("story-template");
const { parsePresentation } = await core("story-source");
const { compileStory } = await core("story-envelope");
const { iconInventory } = await core("content-compatibility");
const engine = await core("content-engine");
const { checkFixture, expected, isBaseFixture } = await core(
  "presentation-fixtures",
);

// DG-221 step 7 for this pack's own deck (checks/fixtures/presentations/, the pilot): its
// expected.json entries under the contract the server compiles from the pack's corporate story
// design, with the icon inventory the server gives it. The base fixtures run in
// scripts/tests/presentation-fixtures.test.mjs.
const manifest = parse(
  readFileSync(
    new URL(
      "../workspace/templates/corporate.story-template.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const contract = contractFromManifest(manifest, {
  icons: iconInventory(engine, manifest),
});

for (const [file, entries] of Object.entries(expected))
  if (!isBaseFixture(file))
    test(`fixture ${file}`, () => checkFixture(file, entries, contract));

// DG-287 acceptance 8: the pilot deck has no envelope, so it compiles to a story with one route,
// the compiler's default, whose stops are its shown slides in source order. Its hidden slides are
// scenes off the route (no L-405), and it has no sections and no connections.
test("the pilot deck compiles to a story with one default route over its shown slides in order", () => {
  const text = readFileSync(
    new URL("fixtures/presentations/pilot-ai-analysis.md", import.meta.url),
    "utf8",
  );
  const { story, diagnostics } = compileStory(
    text,
    parsePresentation(text).slides,
  );
  assert.deepEqual(diagnostics, []);
  assert.equal(story.envelope, false);
  assert.equal(story.routes.length, 1);
  const [route] = story.routes;
  assert.equal(route.default, true);
  assert.equal(route.implicit, true);
  assert.equal(story.defaultRoute, route.id);
  assert.deepEqual(route.stops, [
    "s-cover",
    "s-value",
    "s-missing",
    "s-layer",
    "s-yours",
    "s-different",
    "s-end",
    "s-legal",
    "s-barc",
  ]);
  assert.deepEqual(route.optional, []);
  assert.deepEqual(
    story.scenes.filter((scene) => scene.hidden).map((scene) => scene.id),
    ["s-appendix", "s-reason-1", "s-reason-2", "s-cost", "s-estate", "s-paths"],
  );
  assert.ok(story.scenes.every((scene) => scene.type === "slide"));
  assert.deepEqual(story.sections, []);
  assert.deepEqual(story.connections, []);
});
