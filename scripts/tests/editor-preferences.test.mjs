/**
 * DG-194 (owner decision 2026-10-24): the visual editor's toolbar choice, Top bar + bubble (the
 * default) or Top bar only, chosen in Settings › Personal, is remembered per signed-in person
 * across a reload; the retired floating-only choice reads as the default.
 *
 * DG-158: the editor (visual or Markdown source) and the layout of Edit (the editor alone, beside
 * the result, or the result alone) are remembered per person the same way, starting from the
 * visual editor beside the result.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

// The account storage reads and writes `localStorage`; the test owns it.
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
const { accountStorage, editorMode } = (
  await runnerImport(
    `${root}scripts/tests/helpers/editor-preferences-entry.ts`,
    {
      server: { fs: { strict: false } },
    },
  )
).module;
const { editorModeStore, editorModeActions } = editorMode;

const KEY = (id) => `atlas.managed.document-editor.v1:t1:${id}`;

test("the toolbar choice is remembered per person and starts as Top bar + bubble", () => {
  accountStorage.setStorageAccount({ tenantId: "t1", id: "alice" });
  assert.equal(editorModeStore.get().presentation, "both");
  editorModeActions.setPresentation("fixed");
  assert.equal(editorModeStore.get().presentation, "fixed");
  assert.equal(JSON.parse(storage.get(KEY("alice"))).presentation, "fixed");
  accountStorage.setStorageAccount({ tenantId: "t1", id: "bob" });
  assert.equal(
    editorModeStore.get().presentation,
    "both",
    "another person starts from the default",
  );
  // A reload reads the stored choice again.
  accountStorage.setStorageAccount(null);
  accountStorage.setStorageAccount({ tenantId: "t1", id: "alice" });
  assert.equal(editorModeStore.get().presentation, "fixed");
});

test("a stored floating-only choice reads as Top bar + bubble, keeping the rest", () => {
  storage.set(
    KEY("carol"),
    JSON.stringify({
      editor: "source",
      layout: "editor",
      presentation: "floating",
    }),
  );
  accountStorage.setStorageAccount({ tenantId: "t1", id: "carol" });
  assert.deepEqual(editorModeStore.get(), {
    editor: "source",
    layout: "editor",
    presentation: "both",
  });
  storage.set(
    KEY("dave"),
    JSON.stringify({ mode: "split", presentation: "floating" }),
  );
  accountStorage.setStorageAccount({ tenantId: "t1", id: "dave" });
  assert.deepEqual(editorModeStore.get(), {
    editor: "visual",
    layout: "split",
    presentation: "both",
  });
});

test("the editor and the layout are remembered per person and start as visual beside the result", () => {
  accountStorage.setStorageAccount({ tenantId: "t1", id: "erin" });
  assert.equal(editorModeStore.get().editor, "visual");
  assert.equal(editorModeStore.get().layout, "split");
  editorModeActions.setEditor("source");
  assert.equal(JSON.parse(storage.get(KEY("erin"))).editor, "source");
  editorModeActions.setLayout("result");
  assert.deepEqual(JSON.parse(storage.get(KEY("erin"))), {
    editor: "source",
    layout: "result",
    presentation: "both",
  });
  accountStorage.setStorageAccount({ tenantId: "t1", id: "frank" });
  assert.equal(
    editorModeStore.get().editor,
    "visual",
    "another person starts from the default",
  );
  assert.equal(editorModeStore.get().layout, "split");
  // A reload reads the stored choices again.
  accountStorage.setStorageAccount(null);
  accountStorage.setStorageAccount({ tenantId: "t1", id: "erin" });
  assert.equal(editorModeStore.get().editor, "source");
  assert.equal(editorModeStore.get().layout, "result");
});
