// DG-293 criterion 12, DG-294 and DG-227: the dispatch module (src/spec/story-ops/dispatch.ts)
// joins the four operation tables (structure, scene, section, slide) behind one entry point,
// which the studio's command log and the DG-227 MCP `operations` replay share. Every fixture set
// of the four tables replays through it byte for byte, and a name outside them is refused.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const {
  DISPATCHED_OPERATIONS,
  dispatchStoryOperation,
  dispatchStoryOperations,
  previewDispatchedOperation,
} = await server.ssrLoadModule(`${root}src/spec/story-ops/dispatch.ts`);
const { STORY_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/story-ops.ts`,
);
const { SCENE_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/scene-ops.ts`,
);
const { SECTION_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/section-ops.ts`,
);
const { SLIDE_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/slide-ops.ts`,
);
// RS-32 stories rework: the scene structure and slide element tables.
const { SCENE_STRUCTURE_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/scene-structure-ops.ts`,
);
const { SLIDE_ELEMENT_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/slide-element-ops.ts`,
);
const { REGION_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/region-ops.ts`,
);
const { SCENE_BEATS_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/scene-beats-ops.ts`,
);

test("the dispatch holds every name of the eight tables exactly once", () => {
  const tables = [
    STORY_OPERATIONS,
    Object.keys(SCENE_OPERATIONS),
    Object.keys(SECTION_OPERATIONS),
    Object.keys(SLIDE_OPERATIONS),
    Object.keys(SCENE_STRUCTURE_OPERATIONS),
    Object.keys(SLIDE_ELEMENT_OPERATIONS),
    Object.keys(REGION_OPERATIONS),
    Object.keys(SCENE_BEATS_OPERATIONS),
  ];
  const all = tables.flat();
  assert.equal(new Set(all).size, all.length, "a name appears in two tables");
  assert.deepEqual([...DISPATCHED_OPERATIONS].sort(), [...all].sort());
  assert.ok(Object.isFrozen(DISPATCHED_OPERATIONS));
});

test("every section fixture replays through the dispatch, byte for byte, with its preview", async () => {
  const replay = (
    await Promise.all(
      testFixtureEntries("tests/fixtures/stories/edits/")
        .filter(({ name }) =>
          /^section-operations(-[a-z0-9-]+)?\.json$/.test(name),
        )
        .map(async ({ file }) => JSON.parse(await readFile(file, "utf8"))),
    )
  ).flat();
  assert.ok(replay.length >= 5, `${replay.length} section fixtures`);
  for (const fixture of replay) {
    const operation = structuredClone(fixture.operation);
    if (fixture.sourceFile)
      operation.source.text = await readTestFixture(fixture.sourceFile);
    const before = await readTestFixture(fixture.before);
    const result = dispatchStoryOperation(before, operation);
    assert.equal(result.ok, true, `${fixture.description}: ${result.message}`);
    assert.equal(
      result.text,
      await readTestFixture(fixture.after),
      fixture.description,
    );
    assert.equal(
      result.preview ?? null,
      fixture.preview ?? null,
      fixture.description,
    );
    const preview = previewDispatchedOperation(before, operation);
    assert.deepEqual(
      preview,
      { ok: true, preview: fixture.preview ?? null },
      fixture.description,
    );
  }
});

test("a name outside the tables is refused, never run, including inherited object names", async () => {
  const text = await read("tests/fixtures/stories/minimal-mixed.md");
  for (const op of [
    "toString",
    "hasOwnProperty",
    "constructor",
    "__proto__",
    "valueOf",
    "setLayout",
    5,
  ]) {
    const result = dispatchStoryOperation(text, { op });
    assert.equal(result.ok, false, String(op));
    assert.equal(result.reason, "unknown-operation", String(op));
  }
  assert.equal(dispatchStoryOperation(text, null).reason, "unknown-operation");
});

test("a run mixing tables applies in order and stops at its first refusal with that index", async () => {
  const fixture = JSON.parse(
    await read("tests/fixtures/story-ops/scene-ops/scene-explanation.json"),
  );
  const before = await readTestFixture(fixture.before);
  const ok = dispatchStoryOperations(before, fixture.operations);
  assert.equal(ok.ok, true);
  const refused = dispatchStoryOperations(before, [
    ...fixture.operations,
    { op: "setSceneNotes", id: "sc-no-such-scene", notes: "x" },
  ]);
  assert.equal(refused.ok, false);
  assert.equal(refused.index, fixture.operations.length);
  assert.equal(refused.reason, "unknown-scene");
  assert.equal(before, await readTestFixture(fixture.before));
});

test("the studio session replayed one operation at a time equals the batch and the fixture's after text", async () => {
  const session = JSON.parse(
    await read("tests/fixtures/story-sessions/studio-session.json"),
  );
  const before = await read(session.before);
  const after = await read(session.after);
  let text = before;
  for (const [index, operation] of session.operations.entries()) {
    const step = dispatchStoryOperation(text, operation);
    assert.equal(step.ok, true, `operation ${index} ${operation.op}`);
    text = step.text;
  }
  const batch = dispatchStoryOperations(before, session.operations);
  assert.equal(batch.ok, true);
  assert.equal(text, batch.text);
  assert.equal(text, after);
});
