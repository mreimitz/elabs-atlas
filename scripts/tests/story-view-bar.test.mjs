// DG-365 (RS-32 D3): the story's views are Story, Slides and Source. The page and its map are
// Story (the map a toggle inside it, until the page's grid has parity, DG-363); Split is a toggle
// inside Source, offered only where two panes fit.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { barView, viewOfBar, innerToggle, STORY_VIEW_SHORT_LABELS } =
  await server.ssrLoadModule(`${root}src/story-editor/view-controls.tsx`);

test("three views in the bar; a remembered map or split shows as Story or Source", () => {
  assert.deepEqual(["page", "map", "slides", "source", "split"].map(barView), [
    "page",
    "page",
    "slides",
    "source",
    "source",
  ]);
  assert.equal(STORY_VIEW_SHORT_LABELS.page, "Story");
});

test("choosing a bar view keeps its inner toggle; another view opens plainly", () => {
  assert.equal(viewOfBar("source", "split"), "split");
  assert.equal(viewOfBar("page", "map"), "map");
  assert.equal(viewOfBar("source", "map"), "source");
  assert.equal(viewOfBar("slides", "split"), "slides");
});

test("Split is a toggle inside Source only where two panes fit; Map inside Story", () => {
  assert.deepEqual(innerToggle("source", false), {
    id: "split",
    on: false,
    off: "source",
  });
  assert.deepEqual(innerToggle("split", false), {
    id: "split",
    on: true,
    off: "source",
  });
  assert.equal(innerToggle("source", true), null);
  assert.deepEqual(innerToggle("map", true), {
    id: "map",
    on: true,
    off: "page",
  });
  assert.equal(innerToggle("slides", false), null);
});
