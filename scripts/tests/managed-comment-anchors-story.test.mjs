import assert from "node:assert/strict";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  COMMENT_ON_SOURCE,
  anchorExists,
  anchorFound,
  anchorKinds,
  readSource,
  validateAnchor,
} from "../../server/managed/comment-anchors.mjs";
import {
  STORY_ANCHOR_HOOK,
  STORY_ANCHOR_KINDS,
  reanchorStoryThread,
} from "../../server/managed/comment-anchors-story.mjs";
import {
  storyPath,
  storyTargetsOf,
} from "../../server/managed/comment-story-targets.mjs";
import {
  commentPart,
  labelVisible,
} from "../../server/managed/comment-search.mjs";
import { revisionHookNames } from "../../server/managed/revision-hooks.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { addStoryIds } from "../../server/managed/story-ids.mjs";

/**
 * DG-229: the story anchors (slide, scene, connection; element on a slide;
 * rect with a slide) without a database: their exact shapes, where their
 * targets are found in a story's text, the refusal of a part of a linked
 * section, and what a revision does to a thread on them. The database suite
 * (scripts/integration/managed-story-comments.test.mjs) proves the same
 * through real saves, publication and MCP.
 */

const SOURCE_STORY = "ws/00000000-0000-4000-8000-000000000002";

const STORY = `---
kind: customer-pitch
template: t
title: T
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: Architecture tour
      ref: ws/00000000-0000-4000-8000-000000000001
  sections:
    - id: in-shared
      link: ${SOURCE_STORY}#se-why
  connections:
    - id: cn-next
      from: s-a
      to: sc-arch
      meaning: continue
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, sc-arch, in-shared]
---

--- {#s-a layout=section}
# Title {#h-t}

:::box{#b-one}
Hi
:::
`;

/** The same story without its connection. */
const WITHOUT_CONNECTION = STORY.replace(
  [
    "  connections:",
    "    - id: cn-next",
    "      from: s-a",
    "      to: sc-arch",
    "      meaning: continue",
    "",
  ].join("\n"),
  "",
);

const story = (text = STORY) =>
  readSource("story", new TextEncoder().encode(text));

const refused = (fn) =>
  assert.throws(
    fn,
    (error) => error instanceof StoreError && error.code === "invalid-input",
  );

const onSource = (fn) =>
  assert.rejects(fn, (error) => {
    assert.ok(error instanceof StoreError);
    assert.equal(error.code, COMMENT_ON_SOURCE);
    assert.equal(error.source, SOURCE_STORY);
    assert.equal(error.sectionId, "se-why");
    return true;
  });

test("DG-229: the story anchors are registered after every earlier kind, with their re-anchor hook", () => {
  assert.deepEqual(STORY_ANCHOR_KINDS, ["slide", "scene", "connection"]);
  assert.deepEqual(anchorKinds().slice(-3), ["slide", "scene", "connection"]);
  assert.ok(revisionHookNames().includes(STORY_ANCHOR_HOOK));
  assert.equal(STORY_ANCHOR_HOOK, "comments.story-anchors");
});

test("DG-229: a story anchor takes a story id or a runtime address, nothing else", () => {
  assert.deepEqual(validateAnchor({ kind: "slide", slideId: "s-a" }), {
    kind: "slide",
    slideId: "s-a",
  });
  assert.deepEqual(validateAnchor({ kind: "scene", sceneId: "sc-arch" }), {
    kind: "scene",
    sceneId: "sc-arch",
  });
  assert.deepEqual(
    validateAnchor({ kind: "connection", connectionId: "cn-next" }),
    { kind: "connection", connectionId: "cn-next" },
  );
  // An authored id needs no prefix; an address is up to four parts.
  assert.deepEqual(validateAnchor({ kind: "scene", sceneId: "intro" }), {
    kind: "scene",
    sceneId: "intro",
  });
  assert.deepEqual(
    validateAnchor({ kind: "scene", sceneId: "in-a/in-b/in-c/sc-d" }),
    { kind: "scene", sceneId: "in-a/in-b/in-c/sc-d" },
  );
  for (const anchor of [
    { kind: "slide" },
    { kind: "slide", slideId: "s-a", extra: 1 },
    { kind: "slide", sceneId: "s-a" },
    { kind: "slide", slideId: "" },
    { kind: "slide", slideId: "S-A" },
    { kind: "slide", slideId: "1-a" },
    { kind: "slide", slideId: 7 },
    { kind: "scene", sceneId: "in-a/in-b/in-c/in-d/sc-e" },
    { kind: "scene", sceneId: "in-a//sc-b" },
    { kind: "scene", sceneId: "/sc-b" },
    { kind: "scene", sceneId: `s${"a".repeat(64)}` },
    { kind: "connection", connectionId: "cn next" },
    { kind: "connection", connectionId: null },
  ])
    refused(() => validateAnchor(anchor));
});

test("DG-229: rect takes an optional slide, checked as a story id", () => {
  const area = { kind: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  assert.deepEqual(validateAnchor(area), area);
  assert.deepEqual(validateAnchor({ ...area, slide: "s-a" }), {
    kind: "rect",
    slide: "s-a",
    x: 0.1,
    y: 0.1,
    w: 0.2,
    h: 0.2,
  });
  refused(() => validateAnchor({ ...area, slide: "S A" }));
  refused(() => validateAnchor({ ...area, slide: 3 }));
  refused(() => validateAnchor({ ...area, slide: "s-a", page: 1 }));
});

test("DG-229: a story revision reads as its slides, scenes, connections, slide elements and linked sections", async () => {
  const source = await story();
  assert.equal(source.kind, "story");
  assert.deepEqual([...source.story.slides], ["s-a"]);
  assert.deepEqual([...source.story.scenes].sort(), ["s-a", "sc-arch"]);
  assert.deepEqual([...source.story.connections], ["cn-next"]);
  assert.ok(source.story.elements.has("h-t"));
  assert.ok(source.story.elements.has("b-one"));
  assert.ok(!source.story.elements.has("s-a"));
  assert.deepEqual(Object.fromEntries(source.story.linked), {
    "in-shared": { source: SOURCE_STORY, sectionId: "se-why" },
  });
  // Text that does not read as a story has no known targets.
  assert.equal(storyTargetsOf("---\n: [\n---\n"), null);
  assert.equal((await story("---\n: [\n---\n")).story, null);
});

test("DG-229: a story anchor is found only on a story that has its target", async () => {
  const source = await story();
  const found = (anchor) => anchorExists(source, anchor);
  assert.equal(found({ kind: "slide", slideId: "s-a" }), true);
  assert.equal(found({ kind: "slide", slideId: "sc-arch" }), false);
  assert.equal(found({ kind: "scene", sceneId: "sc-arch" }), true);
  assert.equal(found({ kind: "scene", sceneId: "s-a" }), true);
  assert.equal(found({ kind: "scene", sceneId: "sc-gone" }), false);
  assert.equal(found({ kind: "connection", connectionId: "cn-next" }), true);
  assert.equal(found({ kind: "connection", connectionId: "cn-gone" }), false);
  assert.equal(found({ kind: "element", elementId: "h-t" }), true);
  assert.equal(found({ kind: "element", elementId: "b-one" }), true);
  assert.equal(found({ kind: "element", elementId: "b-gone" }), false);
  const area = { kind: "rect", x: 0, y: 0, w: 1, h: 1 };
  assert.equal(found(area), true);
  assert.equal(found({ ...area, slide: "s-a" }), true);
  assert.equal(found({ ...area, slide: "s-gone" }), false);
  assert.equal(found({ ...area, slide: "sc-arch" }), false);
  // An address that is not into a linked section is not found.
  assert.equal(found({ kind: "scene", sceneId: "in-other/sc-arch" }), false);
  // On any other kind of document nothing of a story is found.
  // A diagram's source as readSource gives it (its compiled element ids).
  const diagram = {
    kind: "diagram",
    value: null,
    elementIds: new Set(["s-a"]),
  };
  assert.equal(anchorExists(diagram, { kind: "slide", slideId: "s-a" }), false);
  assert.equal(
    anchorExists(diagram, { ...area, slide: "s-a" }),
    false,
    "a rect with a slide is a story's",
  );
  const doc = await readSource("doc", new TextEncoder().encode("# A {#a}\n"));
  assert.equal(anchorExists(doc, { kind: "scene", sceneId: "sc-arch" }), false);
});

test("DG-229: a part of a linked section is refused with comment-on-source, naming the source story", async () => {
  const source = await story();
  for (const anchor of [
    { kind: "slide", slideId: "in-shared/s-why" },
    { kind: "scene", sceneId: "in-shared/sc-x" },
    { kind: "connection", connectionId: "in-shared/cn-x" },
    { kind: "element", elementId: "in-shared/b-x" },
    { kind: "rect", slide: "in-shared/s-why", x: 0, y: 0, w: 1, h: 1 },
  ])
    await onSource(() => anchorFound(null, null, source, anchor));
  // The hooks ask anchorExists, which never throws: not found.
  assert.equal(
    anchorExists(source, { kind: "scene", sceneId: "in-shared/sc-x" }),
    false,
  );
  // The section instance itself is the consumer's own (not a scene).
  assert.equal(
    await anchorFound(null, null, source, {
      kind: "scene",
      sceneId: "in-shared",
    }),
    false,
  );
});

test("DG-229: the same part on the source story is accepted", async () => {
  const sourceStory = await story(
    STORY.replace(
      `  sections:\n    - id: in-shared\n      link: ${SOURCE_STORY}#se-why\n`,
      "  sections:\n    - id: se-why\n      title: Why\n      members: [sc-arch]\n",
    ).replace("stops: [s-a, sc-arch, in-shared]", "stops: [s-a, se-why]"),
  );
  assert.equal(sourceStory.story.linked.size, 0);
  assert.equal(
    await anchorFound(null, null, sourceStory, {
      kind: "scene",
      sceneId: "sc-arch",
    }),
    true,
  );
});

test("DG-229: the refusal keeps a source reference only in its own form", async () => {
  const odd = await story(
    STORY.replace(`${SOURCE_STORY}#se-why`, "ws/not-a-uuid#se-why"),
  );
  await assert.rejects(
    () =>
      anchorFound(null, null, odd, {
        kind: "scene",
        sceneId: "in-shared/sc-x",
      }),
    (error) =>
      error.code === COMMENT_ON_SOURCE &&
      error.source === null &&
      error.sectionId === "se-why",
  );
});

test("DG-229: a revision orphans a thread whose story part is gone and restores it when it is back", async () => {
  const before = await story();
  const after = await story(WITHOUT_CONNECTION);
  assert.equal(after.story.connections.size, 0, "the fixture drops it");
  const onConnection = {
    anchor: { kind: "connection", connectionId: "cn-next" },
    status: "open",
    orphaned: false,
  };
  assert.deepEqual(reanchorStoryThread(after, onConnection), {
    anchor: onConnection.anchor,
    orphaned: true,
  });
  assert.equal(reanchorStoryThread(before, onConnection), null);
  assert.deepEqual(
    reanchorStoryThread(before, { ...onConnection, orphaned: true }),
    { anchor: onConnection.anchor, orphaned: false },
  );
  // A resolved thread that is not orphaned is left alone.
  assert.equal(
    reanchorStoryThread(after, { ...onConnection, status: "resolved" }),
    null,
  );
  const gone = (anchor) =>
    reanchorStoryThread(after, { anchor, status: "open", orphaned: false })
      ?.orphaned;
  const removed = await story(
    STORY.replace(
      "    - type: diagram\n      id: sc-arch\n",
      "    - type: diagram\n      id: sc-other\n",
    ),
  );
  assert.equal(
    reanchorStoryThread(removed, {
      anchor: { kind: "scene", sceneId: "sc-arch" },
      status: "open",
      orphaned: false,
    })?.orphaned,
    true,
  );
  assert.equal(gone({ kind: "slide", slideId: "s-a" }), undefined);
  assert.equal(gone({ kind: "slide", slideId: "s-gone" }), true);
  assert.equal(gone({ kind: "element", elementId: "b-gone" }), true);
  assert.equal(
    gone({ kind: "rect", slide: "s-gone", x: 0, y: 0, w: 1, h: 1 }),
    true,
  );
  // A rect without a slide and the other kinds are not this hook's.
  assert.equal(gone({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }), undefined);
  assert.equal(gone({ kind: "story", stepIndex: 0 }), undefined);
});

test("DG-229: storyPath reads an id or an address of at most four parts", () => {
  assert.deepEqual(storyPath("sc-a"), ["sc-a"]);
  assert.deepEqual(storyPath("in-a/sc-b"), ["in-a", "sc-b"]);
  assert.equal(storyPath("a/b/c/d/e"), null);
  assert.equal(storyPath(""), null);
  assert.equal(storyPath("x".repeat(301)), null);
  assert.equal(storyPath(undefined), null);
});

test("DG-229: a story comment's part names its slide, scene or connection", () => {
  assert.deepEqual(commentPart({ kind: "scene", sceneId: "sc-arch" }, "Tour"), {
    type: "scene",
    id: "sc-arch",
    label: "Tour",
  });
  assert.equal(commentPart({ kind: "slide", slideId: "s-a" }, null).id, "s-a");
  assert.equal(
    commentPart({ kind: "connection", connectionId: "cn-next" }, null).id,
    "cn-next",
  );
  assert.equal(
    commentPart({ kind: "rect", slide: "s-a", x: 0, y: 0, w: 1, h: 1 }, null)
      .id,
    "s-a",
  );
});

test("DG-229: a label hit counts only by the label its caller sees", () => {
  const draft = { draft: true };
  const reader = { draft: false };
  const entry = {};
  assert.equal(labelVisible(draft, entry), true);
  assert.equal(labelVisible(reader, entry), true);
  const byDraftLabel = { draft_label: true, reader_label: false };
  const byReaderLabel = { draft_label: false, reader_label: true };
  assert.equal(labelVisible(draft, byDraftLabel), true);
  assert.equal(labelVisible(reader, byDraftLabel), false);
  assert.equal(labelVisible(draft, byReaderLabel), false);
  assert.equal(labelVisible(reader, byReaderLabel), true);
});

/**
 * Lead decision (DG-229): the anchors name a story's parts by the ids the
 * compiled envelope gives them. If the envelope stops giving generated scene
 * ids the `sc-` form, connections the `cn-` form, or a linked section the
 * `kind: "linked"` and `link: "<story>#<section>"` form, the story anchors and
 * their comment-on-source refusal must be revisited.
 */
test("DG-229 shape pin: the envelope's scene, connection and linked-section shapes the story anchors rely on", () => {
  const pin = (actual, expected, what) =>
    assert.deepEqual(
      actual,
      expected,
      `DG-229 story comment anchors rely on ${what}; revisit comment-story-targets.mjs`,
    );
  const text = `---
kind: customer-pitch
template: t
title: T
story:
  scenes:
    - type: diagram
      title: Generated
      ref: ws/00000000-0000-4000-8000-000000000001
  sections:
    - id: in-shared
      link: ${SOURCE_STORY}#se-why
  connections:
    - from: s-a
      to: s-b
      meaning: continue
---

--- {#s-a layout=section}
# A

--- {#s-b layout=section}
# B
`;
  // A save gives every envelope element without an id one (story-ids.mjs).
  const saved = addStoryIds(text).text;
  const parsed = parsePresentation(saved);
  const { story: envelope } = compileStory(saved, parsed.slides);
  const generated = envelope.scenes.find((s) => s.type === "diagram");
  pin(
    /^sc-[a-z0-9]+/.test(generated?.id ?? ""),
    true,
    "generated scene ids sc-…",
  );
  pin(
    envelope.connections.every((c) => /^cn-[a-z0-9]+/.test(c.id)),
    true,
    "generated connection ids cn-…",
  );
  pin(envelope.connections.length, 1, "connections in the envelope");
  pin(
    envelope.scenes.filter((s) => s.type === "slide").map((s) => s.id),
    ["s-a", "s-b"],
    "slides as scenes of type slide with their own ids",
  );
  const linked = envelope.sections.find((s) => s.id === "in-shared");
  pin(
    { kind: linked?.kind, link: linked?.link },
    { kind: "linked", link: `${SOURCE_STORY}#se-why` },
    'a linked section as kind "linked" with link "<story>#<section>"',
  );
});
