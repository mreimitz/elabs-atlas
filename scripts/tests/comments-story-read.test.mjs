// DG-229 slice 3: a story's comments where it is read or presented, read-only. The presenter
// view and the reader show the open threads of the scene on screen, whatever its type (a slide,
// a diagram, a demo, a video); a read-only binding draws no pin and offers no new comment; a
// thread opened in the editor's panel names the slide and the map place to go to; the
// re-attach hint names a story's places; and the audience window never touches comments.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const anchors = await load("src/comments/story-anchors.ts");
// One module graph: comment mode reads the same store the test sets.
const store = await load("scripts/tests/fixtures/comments-story-read-entry.ts");
const mode = store;
const read = (file) => readFileSync(`${root}${file}`, "utf8");

const thread = (id, anchor, { status = "open", orphaned = false } = {}) => ({
  id,
  anchor,
  status,
  orphaned,
});

const THREADS = [
  thread("t-diagram", { kind: "scene", sceneId: "sc-arch" }),
  thread("t-demo", { kind: "scene", sceneId: "sc-demo" }),
  thread("t-video", { kind: "scene", sceneId: "sc-video" }),
  thread("t-slide", { kind: "slide", slideId: "s-open" }),
  thread("t-area", {
    kind: "rect",
    slide: "s-open",
    x: 0.1,
    y: 0.1,
    w: 0.2,
    h: 0.2,
  }),
  thread("t-element", { kind: "element", elementId: "h-end" }),
  thread("t-connection", { kind: "connection", connectionId: "cn-arch" }),
  thread(
    "t-resolved",
    { kind: "scene", sceneId: "sc-arch" },
    { status: "resolved" },
  ),
  thread(
    "t-orphaned",
    { kind: "scene", sceneId: "sc-arch" },
    { orphaned: true },
  ),
];
const ids = (list) => list.map((t) => t.id);

test("each scene type lists its own open threads; resolved and orphaned ones never", () => {
  assert.deepEqual(ids(anchors.sceneThreadsOf(THREADS, "sc-arch")), [
    "t-diagram",
  ]);
  assert.deepEqual(ids(anchors.sceneThreadsOf(THREADS, "sc-demo")), ["t-demo"]);
  assert.deepEqual(ids(anchors.sceneThreadsOf(THREADS, "sc-video")), [
    "t-video",
  ]);
  // A slide is a scene: its own comments and an area of it.
  assert.deepEqual(ids(anchors.sceneThreadsOf(THREADS, "s-open")), [
    "t-slide",
    "t-area",
  ]);
  // A connection belongs to no scene; no scene, no threads.
  assert.deepEqual(ids(anchors.sceneThreadsOf(THREADS, "cn-arch")), []);
  assert.deepEqual(anchors.sceneThreadsOf(THREADS, null), []);
});

test("a story's places are its scenes, connections, slides and slide areas", () => {
  const place = (id) =>
    anchors.isStoryPlace(THREADS.find((t) => t.id === id).anchor);
  assert.equal(place("t-diagram"), true);
  assert.equal(place("t-connection"), true);
  assert.equal(place("t-slide"), true);
  assert.equal(place("t-area"), true);
  assert.equal(place("t-element"), false);
  assert.equal(
    anchors.isStoryPlace({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }),
    false,
  );
});

test("an opened thread names the slide to present and the map place to select", () => {
  const text = read("tests/fixtures/stories/minimal-mixed.md").replace(
    "# Thank you",
    "# Thank you {#h-end}",
  );
  const at = (anchor) => anchors.threadPlace(anchor, text);
  assert.deepEqual(at({ kind: "slide", slideId: "s-open" }), {
    slideId: "s-open",
    mapId: "s-open",
  });
  assert.deepEqual(at(THREADS.find((t) => t.id === "t-area").anchor), {
    slideId: "s-open",
    mapId: "s-open",
  });
  // A scene that is a slide presents it; another scene only selects its card.
  assert.deepEqual(at({ kind: "scene", sceneId: "s-end" }), {
    slideId: "s-end",
    mapId: "s-end",
  });
  assert.deepEqual(at({ kind: "scene", sceneId: "sc-arch" }), {
    slideId: null,
    mapId: "sc-arch",
  });
  assert.deepEqual(at({ kind: "connection", connectionId: "cn-arch" }), {
    slideId: null,
    mapId: "cn-arch",
  });
  // An element: the slide that writes it.
  assert.deepEqual(at({ kind: "element", elementId: "h-end" }), {
    slideId: "s-end",
    mapId: "s-end",
  });
  assert.deepEqual(at({ kind: "element", elementId: "nowhere" }), {
    slideId: null,
    mapId: null,
  });
  // A part of a linked section has no place of its own in this story.
  assert.deepEqual(at({ kind: "scene", sceneId: "sec-a/sc-x" }), {
    slideId: null,
    mapId: null,
  });
});

const HOST = {
  documentId: "doc-story",
  subjectId: "ben",
  moderate: false,
  shownPublication: null,
  assetHash: "#m/doc/doc-story",
};

test("a read-only binding draws no pin and offers no new comment; the editor's does", () => {
  const listed = THREADS.map((t, i) => ({
    ...t,
    documentId: HOST.documentId,
    anchorLabel: t.id,
    mode: "comment",
    createdBy: "ada",
    author: { id: "ada", displayName: "Ada", markerColor: 0 },
    createdAt: `2026-12-19T10:00:0${i}.000Z`,
    firstEntry: null,
    entryCount: 1,
  }));
  const editing = {
    ...store.comments.store.get(),
    host: HOST,
    visible: true,
    threads: listed,
  };
  assert.ok(store.storyThreads(editing).length > 0);
  const reading = { ...editing, host: { ...HOST, readOnly: true } };
  assert.deepEqual(store.storyThreads(reading), []);

  const before = store.comments.store.get();
  try {
    store.comments.store.set({ host: HOST, reattaching: null });
    assert.equal(mode.canComment(), true);
    store.comments.store.set({ host: { ...HOST, readOnly: true } });
    assert.equal(mode.canComment(), false);
  } finally {
    store.comments.store.set(before);
  }
});

test("the presenter's and the reader's lists read only a read-only binding", async () => {
  const { readSceneThreads } = await load(
    "src/comments/story-read-comments.tsx",
  );
  assert.deepEqual(
    ids(
      readSceneThreads(
        { host: { ...HOST, readOnly: true }, threads: THREADS },
        "sc-demo",
      ),
    ),
    ["t-demo"],
  );
  // The editor's binding (or none) gives these surfaces nothing to show.
  assert.deepEqual(
    readSceneThreads({ host: HOST, threads: THREADS }, "sc-demo"),
    [],
  );
  assert.deepEqual(readSceneThreads({ host: null, threads: THREADS }), []);
});

test("the re-attach hint names a story's places for a story's thread", () => {
  const source = read("src/comments/comments-panel.tsx");
  assert.match(
    source,
    /reattachingStory:\s*\n?\s*"Right-click the scene, connection or slide/,
  );
  assert.match(source, /isStoryPlace\(thread\.anchor\)/);
  // The hint of a diagram, document or board is unchanged.
  assert.match(
    source,
    /"Right-click the element this comment belongs to, then choose Attach comment here\."/,
  );
});

test("the audience never touches comments; the presenter view gets them through its slot", () => {
  for (const file of [
    "src/story-player/present/channel.ts",
    "src/story-player/present/audience-window.tsx",
    "src/story-player/present/presenter-view.tsx",
  ])
    assert.doesNotMatch(
      read(file),
      /from "[./]*\/comments\//,
      `${file} imports nothing from the comments`,
    );
  const modes = read("src/story-player/page/story-modes.tsx");
  const audience = modes.slice(
    modes.indexOf("function HostedAudience("),
    modes.indexOf("function HostedAutoplay("),
  );
  assert.ok(audience.length > 0);
  assert.doesNotMatch(audience, /[Cc]omment/);
  const present = modes.slice(
    modes.indexOf("function HostedPresent("),
    modes.indexOf("function bylineInfo("),
  );
  assert.match(present, /useStoryReadComments\(opened\.storyId\)/);
  assert.match(present, /sceneComments=\{presenterSceneComments\}/);
});
