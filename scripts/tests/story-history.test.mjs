// DG-365: one undo and redo history per story (src/story-editor/story-history.ts). It observes the
// story's source text whoever wrote it (Slides, Story, Source), coalesces a burst of typing into one
// step, keeps an operation run a step of its own, and undo writes back through the caller.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const history = await server.ssrLoadModule(
  `${root}src/story-editor/story-history.ts`,
);
const {
  observeStorySource,
  markStoryStep,
  resetStoryHistory,
  storyHistoryActions,
  undoKeyOf,
} = history;

const P = "ws/stories/deck.story.md";
let text;
const write = (next) => {
  text = next;
  observeStorySource(P, next);
};
beforeEach(() => {
  resetStoryHistory();
  text = "a";
  observeStorySource(P, text, 0);
});

test("a layout change is undone and redone; the restored text is not a new step", () => {
  text = "b";
  observeStorySource(P, text, 1000);
  assert.deepEqual(storyHistoryActions.counts(P), { undo: 1, redo: 0 });
  assert.equal(storyHistoryActions.undo(P, text, write), true);
  assert.equal(text, "a");
  assert.deepEqual(storyHistoryActions.counts(P), { undo: 0, redo: 1 });
  assert.equal(storyHistoryActions.undo(P, text, write), false);
  assert.equal(storyHistoryActions.redo(P, text, write), true);
  assert.equal(text, "b");
  assert.deepEqual(storyHistoryActions.counts(P), { undo: 1, redo: 0 });
});

test("typing in a burst is one step; a pause starts a new one", () => {
  observeStorySource(P, "ab", 1000);
  observeStorySource(P, "abc", 1200);
  observeStorySource(P, "abcd", 1400);
  observeStorySource(P, "abcd e", 3000);
  text = "abcd e";
  storyHistoryActions.undo(P, text, write);
  assert.equal(text, "abcd");
  storyHistoryActions.undo(P, text, write);
  assert.equal(text, "a");
});

test("two operation runs in quick succession are two steps", () => {
  observeStorySource(P, "a1", 1000);
  markStoryStep(P);
  observeStorySource(P, "a12", 1050);
  text = "a12";
  storyHistoryActions.undo(P, text, write);
  assert.equal(text, "a1");
});

test("a change another view wrote but this one did not observe is undone first", () => {
  observeStorySource(P, "b", 1000);
  text = "b-from-source";
  storyHistoryActions.undo(P, text, write);
  assert.equal(text, "b");
  storyHistoryActions.undo(P, text, write);
  assert.equal(text, "a");
});

test("a new change after an undo drops the redo", () => {
  observeStorySource(P, "b", 1000);
  text = "b";
  storyHistoryActions.undo(P, text, write);
  observeStorySource(P, "c", 5000);
  assert.deepEqual(storyHistoryActions.counts(P), { undo: 1, redo: 0 });
});

test("the keys: Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z and Ctrl+Y redo, nothing else", () => {
  const k = (key, mods = {}) =>
    undoKeyOf({
      key,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...mods,
    });
  assert.equal(k("z", { metaKey: true }), "undo");
  assert.equal(k("z", { ctrlKey: true }), "undo");
  assert.equal(k("Z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(k("y", { ctrlKey: true }), "redo");
  assert.equal(k("z"), null);
  assert.equal(k("z", { metaKey: true, altKey: true }), null);
  assert.equal(k("x", { metaKey: true }), null);
});
