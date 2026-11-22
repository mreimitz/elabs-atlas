// DG-368: setSceneBeats adds, renames, moves and removes the steps of a diagram or illustration
// scene (src/spec/story-ops/scene-beats-ops.ts). Its fixtures replay in
// story-rework-operations.test.mjs; this file covers what a fixture cannot: a scene without
// `beats:`, removing the last step, generated ids, CRLF and comments, flow style, and dispatch.
//
// Run: node --test scripts/tests/story-scene-beats-ops.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const ops = await server.ssrLoadModule(
  `${root}src/spec/story-ops/scene-beats-ops.ts`,
);
const dispatch = await server.ssrLoadModule(
  `${root}src/spec/story-ops/dispatch.ts`,
);
const base = await readFile(
  `${root}tests/fixtures/stories-rework/base.md`,
  "utf8",
);

/** The base story with an illustration scene that has no steps yet. */
const withIllustration = base.replace(
  "  connections:\n",
  [
    "    - type: illustration",
    "      id: sc-ill",
    '      title: "Layers"',
    "      ref: ws/fixture-til-layers",
    "  connections:",
    "",
  ].join("\n"),
);

test("dispatch runs setSceneBeats by name", () => {
  assert.ok(dispatch.DISPATCHED_OPERATIONS.includes("setSceneBeats"));
  const result = dispatch.dispatchStoryOperations(base, [
    {
      op: "setSceneBeats",
      sceneId: "sc-arch",
      action: "rename",
      beatId: "bt-src",
      label: "Data sources",
    },
  ]);
  assert.equal(result.ok, true);
  assert.match(result.text, /label: Data sources\n/);
  assert.deepEqual(result.previews, [
    'Scene sc-arch: step bt-src renamed to "Data sources".',
  ]);
});

test("a scene without steps gets a beats list; removing its last step removes the list", () => {
  assert.ok(withIllustration.includes("id: sc-ill"));
  const added = ops.setSceneBeats(withIllustration, {
    sceneId: "sc-ill",
    action: "add",
    beatId: "bt-one",
    label: "First layer",
  });
  assert.equal(added.ok, true, added.message);
  assert.match(
    added.text,
    /ref: ws\/fixture-til-layers\n {6}beats:\n {8}- id: bt-one\n {10}label: First layer\n {2}connections:/,
  );
  assert.equal(added.preview, "Scene sc-ill: step bt-one added, 1 step.");
  const removed = ops.setSceneBeats(added.text, {
    sceneId: "sc-ill",
    action: "remove",
    beatId: "bt-one",
  });
  assert.equal(removed.ok, true, removed.message);
  assert.equal(removed.text, withIllustration);
  assert.equal(
    removed.preview,
    "Scene sc-ill: step bt-one removed, no steps left.",
  );
});

test("an added step without an id gets one that is free, and the same one each time", () => {
  const args = { sceneId: "sc-arch", action: "add", label: "Apps" };
  const one = ops.setSceneBeats(base, args);
  const two = ops.setSceneBeats(base, args);
  assert.equal(one.ok, true, one.message);
  assert.equal(one.text, two.text);
  const id = /- id: (bt-[a-z0-9]+)\n {10}label: Apps/.exec(one.text)?.[1];
  assert.ok(id, one.text);
  assert.match(id, /^bt-[a-z0-9]{3,8}$/);
  assert.equal(base.includes(id), false);
});

test("a move keeps CRLF line ends and the comments on the steps it moves", () => {
  const crlf = base
    .replace(
      "        - id: bt-src\n",
      "        # where data comes from\n        - id: bt-src\n",
    )
    .replace(/\n/g, "\r\n");
  const moved = ops.setSceneBeats(crlf, {
    sceneId: "sc-arch",
    action: "move",
    beatId: "bt-eng",
    after: null,
  });
  assert.equal(moved.ok, true, moved.message);
  assert.equal(moved.text.replace(/\r\n/g, "").includes("\n"), false);
  assert.ok(moved.text.includes("# where data comes from"));
  assert.ok(
    moved.text.indexOf("id: bt-eng") < moved.text.indexOf("id: bt-src"),
  );
  assert.equal(moved.preview, "Scene sc-arch: step bt-eng moved to 1 of 2.");
});

test("flow-style steps are refused, not rewritten", () => {
  const flow = base.replace(
    / {6}beats:\n(?: {8}.*\n)+/,
    "      beats: [{ id: bt-src, label: Sources }]\n",
  );
  assert.ok(flow.includes("beats: [{"));
  const result = ops.setSceneBeats(flow, {
    sceneId: "sc-arch",
    action: "rename",
    beatId: "bt-src",
    label: "Data",
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "unsupported-style");
  assert.equal(result.text, undefined);
});

test("labels with YAML punctuation are quoted; plain ones are not", () => {
  assert.equal(ops.beatLabelValue("Sources"), "Sources");
  assert.equal(ops.beatLabelValue("Engine: one"), '"Engine: one"');
  assert.equal(ops.beatLabelValue("yes"), '"yes"');
  const long = ops.setSceneBeats(base, {
    sceneId: "sc-arch",
    action: "rename",
    beatId: "bt-src",
    label: "x".repeat(201),
  });
  assert.equal(long.reason, "invalid-value");
});
