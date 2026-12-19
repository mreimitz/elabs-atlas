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

// DG-475 milestone 4: a step of an illustration scene may name where the live figure stands
// (its `figure:`), read by the envelope's own rule (server/managed/story-figure.mjs).
const { compileStory } = await server.ssrLoadModule(
  `${root}server/managed/story-envelope.mjs`,
);
/** The compiled figure of each step of a scene, as the envelope reads the text. */
const figuresOf = (text, sceneId) => {
  const { story, diagnostics } = compileStory(text);
  assert.deepEqual(
    diagnostics.filter((d) => d.code === "L-001"),
    [],
    "the envelope reads every figure",
  );
  return story.scenes
    .find((scene) => scene.id === sceneId)
    .beats.map((beat) => beat.figure ?? null);
};
const oneStep = ops.setSceneBeats(withIllustration, {
  sceneId: "sc-ill",
  action: "add",
  beatId: "bt-one",
  label: "First layer",
}).text;

test("add writes a step's figure on one line, and the envelope reads it back", () => {
  const added = ops.setSceneBeats(withIllustration, {
    sceneId: "sc-ill",
    action: "add",
    beatId: "bt-lid",
    label: "Lid off",
    figure: { progress: 0.4, state: { part: "lid", name: "off" } },
  });
  assert.equal(added.ok, true, added.message);
  assert.match(
    added.text,
    / {8}- id: bt-lid\n {10}label: Lid off\n {10}figure: \{ progress: 0\.4, state: \{ part: lid, name: "off" \} \}\n {2}connections:/,
  );
  assert.deepEqual(figuresOf(added.text, "sc-ill"), [
    { progress: 0.4, state: { part: "lid", name: "off" } },
  ]);
  // A state alone is the settled figure; a rest pose is written null; a name a YAML reader
  // could take for something else (off, true) is quoted.
  const settled = ops.setSceneBeats(oneStep, {
    sceneId: "sc-ill",
    action: "add",
    beatId: "bt-two",
    label: "At rest",
    figure: { state: { part: "true", name: null } },
  });
  assert.equal(settled.ok, true, settled.message);
  assert.match(
    settled.text,
    /figure: \{ state: \{ part: "true", name: null \} \}\n/,
  );
  assert.deepEqual(figuresOf(settled.text, "sc-ill"), [
    null,
    { progress: 1, state: { part: "true", name: null } },
  ]);
});

test("action figure sets, replaces and clears a step's figure, and writing what is there writes nothing", () => {
  const set = ops.setSceneBeats(oneStep, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
    figure: { progress: 0.25 },
  });
  assert.equal(set.ok, true, set.message);
  assert.match(
    set.text,
    / {8}- id: bt-one\n {10}label: First layer\n {10}figure: \{ progress: 0\.25 \}\n/,
  );
  assert.equal(
    set.preview,
    "Scene sc-ill: step bt-one figure set to progress 0.25.",
  );
  assert.deepEqual(figuresOf(set.text, "sc-ill"), [{ progress: 0.25 }]);
  const again = ops.setSceneBeats(set.text, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
    figure: { progress: 0.25 },
  });
  assert.equal(again.text, set.text);
  assert.equal(again.changed, null);
  // A block map written by hand is replaced in place by one line.
  const block = set.text.replace(
    "figure: { progress: 0.25 }\n",
    "figure:\n            progress: 0.25\n",
  );
  const replaced = ops.setSceneBeats(block, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
    figure: { state: { part: "lid", name: "open" } },
  });
  assert.equal(replaced.ok, true, replaced.message);
  assert.equal(
    replaced.text,
    set.text.replace(
      "figure: { progress: 0.25 }",
      "figure: { state: { part: lid, name: open } }",
    ),
  );
  assert.equal(
    replaced.preview,
    "Scene sc-ill: step bt-one figure set to progress 1, part lid in state open.",
  );
  const cleared = ops.setSceneBeats(replaced.text, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
    figure: null,
  });
  assert.equal(cleared.ok, true, cleared.message);
  assert.equal(cleared.text, oneStep);
  assert.equal(cleared.preview, "Scene sc-ill: step bt-one figure cleared.");
  const none = ops.setSceneBeats(oneStep, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
    figure: null,
  });
  assert.equal(none.text, oneStep);
  // Through the dispatch, as verb write runs it.
  const dispatched = dispatch.dispatchStoryOperations(oneStep, [
    {
      op: "setSceneBeats",
      sceneId: "sc-ill",
      action: "figure",
      beatId: "bt-one",
      figure: { progress: 0.25 },
    },
  ]);
  assert.equal(dispatched.ok, true, dispatched.message);
  assert.equal(dispatched.text, set.text);
});

test("a figure the envelope cannot read, or one on a diagram scene, is refused with the reader's words and changes nothing", () => {
  const cases = [
    [
      { progress: 2 },
      "The step's figure does not read: figure: progress must be a number from 0 to 1, not 2.",
    ],
    [
      { state: { part: "lid", name: "rest" } },
      "The step's figure does not read: figure: state: name rest is written null: rest is the pose every part returns to, not a state.",
    ],
    [
      {},
      "The step's figure does not read: figure needs progress (0 to 1), state ({ part, name }) or both.",
    ],
    [
      { progress: 0.5, speed: 2 },
      "The step's figure does not read: figure: unknown key speed.",
    ],
    [
      "half",
      "The step's figure does not read: figure must be a map with progress (0 to 1), state ({ part, name }) or both, not half.",
    ],
  ];
  for (const [figure, message] of cases) {
    for (const args of [
      { action: "figure", beatId: "bt-one", figure },
      { action: "add", beatId: "bt-new", label: "New", figure },
    ]) {
      const result = ops.setSceneBeats(oneStep, { sceneId: "sc-ill", ...args });
      assert.equal(result.ok, false, JSON.stringify(args));
      assert.equal(result.reason, "invalid-value");
      assert.equal(result.message, message);
      assert.equal(result.text, undefined);
    }
  }
  const missing = ops.setSceneBeats(oneStep, {
    sceneId: "sc-ill",
    action: "figure",
    beatId: "bt-one",
  });
  assert.equal(missing.reason, "invalid-value");
  assert.match(missing.message, /or null to clear it/);
  for (const args of [
    { action: "figure", beatId: "bt-src", figure: { progress: 1 } },
    { action: "add", label: "New", figure: { progress: 1 } },
  ]) {
    const diagram = ops.setSceneBeats(base, { sceneId: "sc-arch", ...args });
    assert.equal(diagram.ok, false);
    assert.equal(diagram.reason, "invalid-value");
    assert.equal(
      diagram.message,
      "Scene sc-arch is a diagram scene; only a step of an illustration scene takes figure, where the scene's live figure stands at that step.",
    );
  }
});
