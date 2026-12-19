// DG-229 (slice 3): which comment threads belong to a scene tile in a story's history and
// compare: by scene id, slide id, a slide's area, and an element through the slide that writes it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module } = await runnerImport(
  `${root}src/history/story-scene-comments.ts`,
  { root, configFile: false, logLevel: "error" },
);
const { elementSlides, tileKeyOf, threadsByTile, commentsName } = module;

const SOURCE = `---
title: T
---

--- {#s-a layout=section}
# Title {#h-t}

:::box{#b-one}
Hi
:::

--- {#s-b layout=section}
# Other {#h-o}

:::box{#b-two}
Yo
:::
`;

const thread = (id, anchor) => ({ id, anchor });

test("an element belongs to the slide that writes it, headings and boxes alike", () => {
  const map = elementSlides(SOURCE);
  assert.equal(map.get("b-one"), "s-a");
  assert.equal(map.get("h-t"), "s-a");
  assert.equal(map.get("b-two"), "s-b");
  assert.equal(map.get("h-o"), "s-b");
  assert.equal(map.has("s-a"), false, "a slide's own id is not an element");
});

test("a source that does not read has no elements", () => {
  assert.equal(elementSlides("").size, 0);
});

test("each anchor kind finds its tile, a connection and an unknown element find none", () => {
  const slides = elementSlides(SOURCE);
  const key = (anchor) => tileKeyOf(anchor, slides);
  assert.equal(key({ kind: "scene", sceneId: "sc-arch" }), "sc-arch");
  assert.equal(key({ kind: "slide", slideId: "s-a" }), "s-a");
  assert.equal(
    key({ kind: "rect", slide: "s-b", x: 0, y: 0, w: 0.2, h: 0.2 }),
    "s-b",
  );
  assert.equal(key({ kind: "element", elementId: "b-two" }), "s-b");
  assert.equal(key({ kind: "element", elementId: "gone" }), null);
  assert.equal(key({ kind: "connection", connectionId: "cn-next" }), null);
  assert.equal(
    key({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }),
    null,
    "an area without a slide is not a story's",
  );
  assert.equal(key({ kind: "story", stepIndex: 0 }), null);
});

test("threads group by tile in the order given; the count's name is plural-aware", () => {
  const grouped = threadsByTile(
    [
      thread("t1", { kind: "slide", slideId: "s-a" }),
      thread("t2", { kind: "scene", sceneId: "sc-arch" }),
      thread("t3", { kind: "element", elementId: "b-one" }),
      thread("t4", { kind: "connection", connectionId: "cn-next" }),
    ],
    elementSlides(SOURCE),
  );
  assert.deepEqual(
    grouped.get("s-a").map((t) => t.id),
    ["t1", "t3"],
  );
  assert.deepEqual(
    grouped.get("sc-arch").map((t) => t.id),
    ["t2"],
  );
  assert.equal(grouped.size, 2);
  assert.equal(commentsName(1), "1 comment");
  assert.equal(commentsName(2), "2 comments");
});
