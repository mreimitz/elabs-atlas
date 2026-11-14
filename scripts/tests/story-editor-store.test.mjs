// DG-225 D1: the story editor's view state (src/story-editor/store.ts). The presented slide and
// the selection survive every view switch; the source cursor and the slides' selection follow
// each other through the engine's `locate` and `locateOffset`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// The editor preferences read and write `localStorage`; the test owns it.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};

const root = fileURLToPath(new URL("../../", import.meta.url));
const { store, editorMode } = (
  await runnerImport(
    `${root}scripts/tests/helpers/story-editor-store-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { editorModeStore } = editorMode;
const {
  bindSourceCursor,
  offsetOfSelection,
  selectionAtOffset,
  storyEditorActions: actions,
  storyEditorStore,
} = store;

const STORY = [
  "---",
  "title: Probe",
  "template: corporate",
  "---",
  "",
  "--- {#s-one layout=title-content}",
  "# One",
  "",
  "Body of one.",
  "",
  "--- {#s-two layout=title-content}",
  "# Two",
  "",
  ":::box{#b-card x=10 y=20 w=30 h=40}",
  "Card text",
  ":::",
  "",
  "After the box.",
  "",
].join("\n");
const PATH = "/p/story";
const at = (needle) => {
  const offset = STORY.indexOf(needle);
  assert.ok(offset >= 0, needle);
  return offset;
};
const state = () => storyEditorStore.get().stories[PATH];

/** A source editor that holds `text` and records what the store asks of it. */
function fakeCursor(text) {
  const listeners = new Set();
  const cursor = {
    position: 0,
    reveals: [],
    text: () => text,
    offset: () => cursor.position,
    onAuthorMove(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reveal(offset) {
      cursor.reveals.push(offset);
      cursor.position = offset;
    },
    /** The author puts the cursor at `offset`. */
    move(offset) {
      cursor.position = offset;
      for (const listener of listeners) listener();
    },
  };
  return cursor;
}

test("the view is the editor-mode layout, so a story and a document share one choice", () => {
  actions.reset();
  actions.setView("source");
  assert.equal(editorModeStore.get().layout, "editor");
  actions.setView("split");
  assert.equal(editorModeStore.get().layout, "split");
  actions.setView("slides");
  assert.equal(editorModeStore.get().layout, "result");
});

test("switching views keeps the presented slide and the selection", () => {
  actions.reset();
  actions.select(PATH, { slideId: "s-two", kind: "box", nodeId: "b-card" });
  actions.setPanelTab(PATH, "notes");
  const before = state();
  for (const view of ["source", "split", "slides", "source", "slides"]) {
    actions.setView(view);
    assert.deepEqual(state(), before, view);
  }
  assert.deepEqual(before.presented, { slideId: "s-two", index: 0 });
  assert.deepEqual(before.selection, {
    slideId: "s-two",
    kind: "box",
    nodeId: "b-card",
  });
  assert.equal(before.panelTab, "notes");
});

test("clearing the selection keeps its slide presented and selected as a whole", () => {
  actions.reset();
  actions.present(PATH, { slideId: "s-two", index: 1 });
  actions.select(PATH, { slideId: "s-two", kind: "box", nodeId: "b-card" });
  actions.select(PATH, null);
  assert.deepEqual(state().presented, { slideId: "s-two", index: 1 });
  assert.deepEqual(state().selection, {
    slideId: "s-two",
    kind: null,
    nodeId: null,
  });
});

test("presenting another slide selects it and drops the focused slot", () => {
  actions.reset();
  actions.present(PATH, { slideId: "s-one", index: 0 });
  actions.setFocusedSlot(PATH, "h-title");
  actions.present(PATH, { slideId: "s-two", index: 1 });
  assert.equal(state().focusedSlot, null);
  assert.deepEqual(state().selection, {
    slideId: "s-two",
    kind: null,
    nodeId: null,
  });
});

test("a source offset selects its slide, or the box it is in", () => {
  assert.equal(selectionAtOffset(STORY, at("title: Probe")), null);
  assert.deepEqual(selectionAtOffset(STORY, at("Body of one.")), {
    slideId: "s-one",
    kind: null,
    nodeId: null,
  });
  assert.deepEqual(selectionAtOffset(STORY, at("Card text")), {
    slideId: "s-two",
    kind: "box",
    nodeId: "b-card",
  });
  assert.deepEqual(selectionAtOffset(STORY, at("After the box.")), {
    slideId: "s-two",
    kind: null,
    nodeId: null,
  });
});

test("a selection's source offset is its box line, or its slide's header", () => {
  assert.equal(
    offsetOfSelection(STORY, {
      slideId: "s-two",
      kind: "box",
      nodeId: "b-card",
    }),
    at(":::box{#b-card"),
  );
  assert.equal(
    offsetOfSelection(STORY, { slideId: "s-one", kind: null, nodeId: null }),
    at("--- {#s-one"),
  );
  // A region or slot the source cannot place goes to its slide.
  assert.equal(
    offsetOfSelection(STORY, {
      slideId: "s-two",
      kind: "region",
      nodeId: "body",
    }),
    at("--- {#s-two"),
  );
  assert.equal(
    offsetOfSelection(STORY, { slideId: "s-gone", kind: null, nodeId: null }),
    null,
  );
});

test("the source cursor and the slides' selection follow each other", () => {
  actions.reset();
  actions.select(PATH, { slideId: "s-two", kind: "box", nodeId: "b-card" });
  const cursor = fakeCursor(STORY);
  const unbind = bindSourceCursor(PATH, cursor);
  // Mounted (a switch back to Source): the cursor goes to the selection.
  assert.deepEqual(cursor.reveals, [at(":::box{#b-card")]);

  // The author moves the cursor into slide one: the slides select it, the cursor stays.
  cursor.move(at("Body of one."));
  assert.deepEqual(state().selection, {
    slideId: "s-one",
    kind: null,
    nodeId: null,
  });
  assert.equal(state().presented.slideId, "s-one");
  assert.equal(cursor.reveals.length, 1);

  // A selection made on the slides puts the cursor on its span.
  actions.select(PATH, { slideId: "s-two", kind: "box", nodeId: "b-card" });
  assert.deepEqual(cursor.reveals, [
    at(":::box{#b-card"),
    at(":::box{#b-card"),
  ]);

  // The slides' navigation does too.
  actions.present(PATH, { slideId: "s-one", index: 0 });
  assert.equal(cursor.reveals.at(-1), at("--- {#s-one"));

  // Unbound (the source pane unmounted): neither follows the other any more.
  unbind();
  const reveals = cursor.reveals.length;
  actions.present(PATH, { slideId: "s-two", index: 1 });
  cursor.move(at("Body of one."));
  assert.equal(cursor.reveals.length, reveals);
  assert.equal(state().selection.slideId, "s-two");
});

test("a cursor already inside the selected element is left where the author put it", () => {
  actions.reset();
  const cursor = fakeCursor(STORY);
  const unbind = bindSourceCursor(PATH, cursor);
  cursor.move(at("Card text") + 2);
  assert.deepEqual(state().selection, {
    slideId: "s-two",
    kind: "box",
    nodeId: "b-card",
  });
  // A second binding (a view switch away and back) does not move the author's cursor.
  unbind();
  const again = bindSourceCursor(PATH, cursor);
  assert.deepEqual(cursor.reveals, []);
  again();
});
