// DG-365 (RS-32 D3): the story's views are Story, Slides and Source. A remembered map shows as
// Story; Split is a toggle inside Source, offered only where two panes fit. DG-413 milestone 8:
// Story has no Map toggle any more (the map is the story page's Flow tab).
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

test("Split is a toggle inside Source only where two panes fit; Story has no Map toggle (DG-413)", () => {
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
  // DG-413 milestone 8: the compact bar's menu drew its map checkbox from this; it is gone.
  for (const view of ["page", "map"])
    for (const onePane of [true, false])
      assert.equal(innerToggle(view, onePane), null, `${view} ${onePane}`);
  assert.equal(innerToggle("slides", false), null);
});
