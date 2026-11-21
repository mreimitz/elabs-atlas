// DG-363 and DG-366: the scene structure operations duplicateScene, addDetailScene and
// setSceneVisibility (RS-32 operations contract) replay their fixtures through the table
// directly, byte for byte, with previews, repeat behaviour and refusals. The new story
// diagnostics of each fixture are checked by the replay test that follows the merge, because the
// compiler changes in parallel.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readTestFixture } from "./helpers/dialect-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { SCENE_STRUCTURE_OPERATIONS } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/scene-structure-ops.ts`,
);

const DIR = "tests/fixtures/stories-rework/operations/";
const NAMES = [
  "duplicate-slide",
  "duplicate-asset-scene",
  "detail-scene",
  "visibility-off",
  "visibility-optional",
  "visibility-stop",
  "visibility-hidden-migrated",
];
const REFUSALS = [
  "duplicate-unknown",
  "duplicate-taken-id",
  "duplicate-auto-animate-asset",
  "detail-without-label",
  "visibility-last-stop",
];
const load = async (path) =>
  JSON.parse(await readFile(join(root, path), "utf8"));
const fixtures = await Promise.all(
  NAMES.map(async (n) => ({ name: n, ...(await load(`${DIR}${n}.json`)) })),
);
const refusals = await Promise.all(
  REFUSALS.map(async (n) => ({
    name: n,
    ...(await load(`${DIR}refusals/${n}.json`)),
  })),
);

function run(text, operation) {
  const { op, ...args } = operation;
  return SCENE_STRUCTURE_OPERATIONS[op](text, args);
}

test("the table holds the three operations and is frozen", () => {
  assert.deepEqual(Object.keys(SCENE_STRUCTURE_OPERATIONS).sort(), [
    "addDetailScene",
    "duplicateScene",
    "setSceneVisibility",
  ]);
  assert.ok(Object.isFrozen(SCENE_STRUCTURE_OPERATIONS));
});

test("every fixture replays to its after source, byte for byte, with its previews", async () => {
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const expected = await readTestFixture(fixture.after);
    let current = before;
    const previews = [];
    for (const operation of fixture.operations) {
      const result = run(current, operation);
      assert.equal(result.ok, true, `${fixture.name}: ${result.message}`);
      previews.push(result.preview);
      current = result.text;
    }
    assert.equal(current, expected, fixture.name);
    assert.deepEqual(previews, fixture.previews, fixture.name);
  }
});

test("applying the last operation again writes nothing or refuses, as the fixture says", async () => {
  for (const fixture of fixtures) {
    const expected = await readTestFixture(fixture.after);
    const again = run(expected, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.text, expected, fixture.name);
      assert.equal(again.changed, null, fixture.name);
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});

test("every refusal fixture is refused with its reason and message, and changes nothing", async () => {
  for (const fixture of refusals) {
    const before = await readTestFixture(fixture.before);
    assert.equal(fixture.index, 0, fixture.name);
    const result = run(before, fixture.operations[fixture.index]);
    assert.equal(result.ok, false, fixture.name);
    assert.equal(result.reason, fixture.reason, fixture.name);
    assert.equal(result.text, undefined, fixture.name);
    for (const part of fixture.messageIncludes)
      assert.ok(
        result.message.includes(part),
        `${fixture.name}: ${result.message}`,
      );
  }
});

test("duplicateScene generates free ids, copies the optional mark and refuses what it cannot copy", async () => {
  const base = await readTestFixture("tests/fixtures/stories-rework/base.md");
  // No ids given: the first free suffix, for the scene and its beats.
  const native = run(base, { op: "duplicateScene", id: "sc-arch" });
  assert.equal(native.ok, true, native.message);
  assert.match(native.text, /id: sc-arch-2\n/);
  assert.match(native.text, /id: bt-src-2\n/);
  assert.match(native.text, /id: bt-eng-2\n/);
  assert.match(native.text, /stops: \[s-open, s-overview, sc-arch, sc-arch-2,/);
  // The source's optional mark carries to the copy.
  const optional = run(base, { op: "duplicateScene", id: "s-security" });
  assert.equal(optional.ok, true, optional.message);
  assert.match(optional.text, /optional: \[s-security, s-security-2\]/);
  // Refusals not in the fixtures.
  assert.equal(
    run(base, {
      op: "duplicateScene",
      id: "sc-arch",
      ids: { "bt-nope": "bt-x" },
    }).reason,
    "invalid-value",
  );
  assert.equal(
    run(base, {
      op: "duplicateScene",
      id: "sc-arch",
      ids: { "bt-src": "bt-eng" },
    }).reason,
    "duplicate-id",
  );
  assert.equal(
    run(base, { op: "duplicateScene", id: "s-overview", newId: "Bad Id" })
      .reason,
    "invalid-id",
  );
});

test("setSceneVisibility refuses what it cannot place", async () => {
  const base = await readTestFixture("tests/fixtures/stories-rework/base.md");
  const op = (args) => run(base, { op: "setSceneVisibility", ...args });
  assert.equal(
    op({ id: "s-nope", route: "rt-exec", state: "off" }).reason,
    "unknown-scene",
  );
  assert.equal(
    op({ id: "s-value", route: "rt-nope", state: "off" }).reason,
    "unknown-route",
  );
  assert.equal(
    op({ id: "s-value", route: "*", state: "stop" }).reason,
    "invalid-value",
  );
  assert.equal(
    op({ id: "s-security", route: "rt-exec", state: "stop", at: 99 }).reason,
    "out-of-range",
  );
  const slidesOnly = await readTestFixture(
    "tests/fixtures/stories/slides-only.md",
  );
  assert.equal(
    run(slidesOnly, {
      op: "setSceneVisibility",
      id: parsePresentationFirstId(slidesOnly),
      route: "rt-default",
      state: "off",
    }).reason,
    "implicit-route",
  );
});

function parsePresentationFirstId(text) {
  return /\{#([a-z][a-z0-9-]*)/.exec(text)[1];
}

test("addDetailScene keeps a detail of a scene that is on no route after its own block", async () => {
  const base = await readTestFixture("tests/fixtures/stories-rework/base.md");
  const first = run(base, {
    op: "addDetailScene",
    from: "s-overview",
    scene: {
      kind: "slide",
      id: "s-detail",
      layout: "title-content",
      title: "D",
    },
    label: "More",
  });
  assert.equal(first.ok, true, first.message);
  // s-detail is on no route, so a detail of it has no route to ride on.
  const second = run(first.text, {
    op: "addDetailScene",
    from: "s-detail",
    scene: {
      kind: "slide",
      id: "s-deeper",
      layout: "title-content",
      title: "E",
    },
    label: "Deeper",
  });
  assert.equal(second.ok, true, second.message);
  const order = [...second.text.matchAll(/^--- \{#([a-z-]+)/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(order.slice(0, 4), [
    "s-open",
    "s-overview",
    "s-detail",
    "s-deeper",
  ]);
  assert.doesNotMatch(second.text, /stops:.*s-deeper/);
  assert.match(second.text, /from: s-detail\n\s+to: s-deeper/);
});
