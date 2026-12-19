// DG-229: what a comment on a story hangs on (a slide, an element on it, an area of its canvas, a
// scene card or a connection of its map), where its pin stands on a slide, the source story a
// `comment-on-source` refusal names, and the story anchors the client reads from the server.
import assert from "node:assert/strict";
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
const story = await load("src/comments/story-anchors.ts");
const model = await load("src/comments/model.ts");

test("a drag on a slide marks its area in canvas fractions, clamped, either direction", () => {
  assert.deepEqual(
    story.slideArea("s-why", { x: 0.6, y: 0.5 }, { x: 0.2, y: 0.1 }),
    { kind: "rect", slide: "s-why", x: 0.2, y: 0.1, w: 0.4, h: 0.4 },
  );
  const clamped = story.slideArea(
    "s-why",
    { x: 0.9, y: -0.2 },
    { x: 1.4, y: 0.3 },
  );
  assert.deepEqual(clamped, {
    kind: "rect",
    slide: "s-why",
    x: 0.9,
    y: 0,
    w: 0.1,
    h: 0.3,
  });
  assert.ok(clamped.x + clamped.w <= 1);
});

test("a press without a drag, or one outside the canvas, marks no area", () => {
  assert.equal(
    story.slideArea("s-why", { x: 0.5, y: 0.5 }, { x: 0.502, y: 0.7 }),
    null,
  );
  assert.equal(
    story.slideArea("s-why", { x: 1.2, y: 0.1 }, { x: 1.6, y: 0.5 }),
    null,
  );
  assert.equal(
    story.slideArea("Not an id", { x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }),
    null,
  );
});

test("a press on a slide takes the innermost known element, else the slide", () => {
  const known = new Set(["b-chart", "h-title"]);
  assert.deepEqual(story.slidePick("s-why", ["b-chart", "h-title"], known), {
    kind: "element",
    elementId: "b-chart",
  });
  assert.deepEqual(story.slidePick("s-why", ["x-unknown", "h-title"], known), {
    kind: "element",
    elementId: "h-title",
  });
  assert.deepEqual(story.slidePick("s-why", [null, "s-why"], known), {
    kind: "slide",
    slideId: "s-why",
  });
  // Before the story's targets are read, any id written on the slide counts.
  assert.deepEqual(story.slidePick("s-why", ["b-new"], null), {
    kind: "element",
    elementId: "b-new",
  });
  assert.equal(story.slidePick("", [], known), null);
});

test("a slide's pins stand at the top right of the slide, the element and the area", () => {
  const boxes = { "b-chart": { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } };
  const boxOf = (id) => boxes[id] ?? null;
  assert.deepEqual(
    story.slidePinAt({ kind: "slide", slideId: "s-why" }, "s-why", boxOf),
    { x: 1, y: 0 },
  );
  assert.deepEqual(
    story.slidePinAt({ kind: "element", elementId: "b-chart" }, "s-why", boxOf),
    { x: 0.4, y: 0.2 },
  );
  assert.deepEqual(
    story.slidePinAt(
      { kind: "rect", slide: "s-why", x: 0.5, y: 0.25, w: 0.25, h: 0.5 },
      "s-why",
      boxOf,
    ),
    { x: 0.75, y: 0.25 },
  );
});

test("a thread for another slide, a map part or an element not drawn here has no pin on this slide", () => {
  const boxOf = () => null;
  for (const anchor of [
    { kind: "slide", slideId: "s-other" },
    { kind: "rect", slide: "s-other", x: 0, y: 0, w: 0.5, h: 0.5 },
    { kind: "rect", x: 0, y: 0, w: 0.5, h: 0.5 },
    { kind: "element", elementId: "b-gone" },
    { kind: "scene", sceneId: "s-why" },
    { kind: "connection", connectionId: "cn-a" },
  ])
    assert.equal(story.slidePinAt(anchor, "s-why", boxOf), null, anchor.kind);
  assert.equal(
    story.isSlideAnchor({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }),
    false,
  );
  assert.equal(story.isSlideAnchor({ kind: "slide", slideId: "s-why" }), true);
});

test("a map card's comment hangs on its scene; a linked section's on the address into its source", () => {
  assert.deepEqual(story.sceneAnchorOf({ id: "sc-demo", kind: "scene" }), {
    kind: "scene",
    sceneId: "sc-demo",
  });
  assert.deepEqual(
    story.sceneAnchorOf({
      id: "in-shared",
      kind: "section",
      section: {
        id: "in-shared",
        kind: "linked",
        link: "ws/0f8fad5b-d9cb-469f-a165-70867728950e#sec-intro",
      },
    }),
    { kind: "scene", sceneId: "in-shared/sec-intro" },
  );
  assert.equal(
    story.sceneAnchorOf({
      id: "sec-own",
      kind: "section",
      section: { id: "sec-own", kind: "inline" },
    }),
    null,
  );
});

test("a map edge's comment hangs on its connection id, and a route-only edge has none", () => {
  assert.deepEqual(
    story.connectionAnchorOf({ connection: { id: "cn-demo" } }),
    {
      kind: "connection",
      connectionId: "cn-demo",
    },
  );
  assert.equal(story.connectionAnchorOf({ connection: null }), null);
  assert.equal(story.connectionAnchorOf({ connection: {} }), null);
});

test("ids are story ids or runtime addresses of at most four parts", () => {
  assert.equal(story.isStoryId("in-a/in-b/in-c/sc-d"), true);
  assert.equal(story.isStoryId("in-a/in-b/in-c/in-d/sc-e"), false);
  assert.equal(story.isStoryId("Sc-demo"), false);
  assert.equal(story.isStoryId(""), false);
});

test("a comment-on-source refusal names its source story for a link", () => {
  const message =
    "This part belongs to a section this story links from another story. Comment on the source story, ws/0F8FAD5B-d9cb-469f-a165-70867728950e#sec-intro.";
  assert.deepEqual(story.sourceStoryOf(message), {
    documentId: "0f8fad5b-d9cb-469f-a165-70867728950e",
    sectionId: "sec-intro",
  });
  assert.equal(
    story.sourceStoryOf(
      "This part belongs to a section this story links from another story. Comment on the source story.",
    ),
    null,
  );
  assert.equal(story.sourceStoryOf(null), null);
});

test("the client reads the story anchors and a slide's area from the server", () => {
  assert.deepEqual(model.parseAnchor({ kind: "scene", sceneId: "sc-demo" }), {
    kind: "scene",
    sceneId: "sc-demo",
  });
  assert.deepEqual(
    model.parseAnchor({ kind: "connection", connectionId: "cn-demo" }),
    { kind: "connection", connectionId: "cn-demo" },
  );
  assert.deepEqual(model.parseAnchor({ kind: "slide", slideId: "s-why" }), {
    kind: "slide",
    slideId: "s-why",
  });
  assert.deepEqual(
    model.parseAnchor({
      kind: "rect",
      slide: "s-why",
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    }),
    { kind: "rect", slide: "s-why", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  );
  assert.deepEqual(
    model.parseAnchor({ kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  );
  assert.throws(() => model.parseAnchor({ kind: "scene" }));
  assert.equal(
    model.isStoryAnchor({ kind: "scene", sceneId: "sc-demo" }),
    true,
  );
  assert.equal(
    model.isStoryAnchor({ kind: "element", elementId: "b-x" }),
    false,
  );
  assert.equal(
    model.anchorWords({
      anchor: { kind: "connection", connectionId: "cn-demo" },
      anchorLabel: "",
    }),
    "cn-demo",
  );
});

test("the slide element ids the client offers are the ones the server accepts", async () => {
  const { readFile } = await import("node:fs/promises");
  const { storyTargetsOf } =
    await import("../../server/managed/comment-story-targets.mjs");
  const fixture = await readFile(
    `${root}tests/fixtures/story-player/box-slide.md`,
    "utf8",
  );
  const text = fixture;
  const ids = story.slideElementIds(text);
  assert.ok(ids.size > 0);
  assert.ok(ids.has("b-left"));
  for (const slide of storyTargetsOf(text).slides)
    assert.equal(ids.has(slide), false, slide);
  assert.deepEqual([...ids].sort(), [...storyTargetsOf(text).elements].sort());
});
