import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const { module: api } = await runnerImport(
  `${root}/scripts/tests/helpers/save-pending-entry.ts`,
  {
    root,
    configFile: false,
    logLevel: "error",
  },
);
globalThis.Element = class Element {};
globalThis.document = { querySelector: () => null };
const ID = "00000000-0000-4000-8000-000000000001";
const clean = () => ({
  path: api.managedPath(ID),
  text: "saved",
  loadedText: "saved",
  external: { dirty: false, failed: false, conflict: false },
});

test("a document without a hosted path never has a save pending (DG-113 slice 7)", () => {
  for (const path of ["diagrams/a.yaml", null]) {
    const input = { ...clean(), path, text: "new" };
    input.external = { dirty: true, failed: false, conflict: false };
    assert.equal(api.isSavePending(input), false);
  }
});

test("managed debounce and in-flight writes use mirrored status plus the acknowledged source text", () => {
  const input = clean();
  input.external.dirty = true;
  assert.equal(api.isSavePending(input), true);
  input.external.dirty = false;
  input.text = "newer than the acknowledged write";
  assert.equal(
    api.isSavePending(input),
    true,
    "temporary saved status cannot conceal newer typing",
  );
  input.loadedText = input.text;
  assert.equal(api.isSavePending(input), false);
  input.external.failed = true;
  input.external.dirty = true;
  assert.equal(
    api.isSavePending(input),
    false,
    "invalid/failed/read-only retain failure handling",
  );
  input.external.failed = false;
  input.external.conflict = true;
  assert.equal(
    api.isSavePending(input),
    false,
    "conflict mode lock and banner own resolution",
  );
});

function openManaged() {
  const path = api.managedPath(ID);
  api.setManagedRoutes(true);
  window.location.hash = `#m/doc/${ID}`;
  api.diagramActions.load('diagram: "1"\nnodes: []\n', path);
  api.updateExternalDocument(path, {
    dirty: false,
    failed: false,
    conflict: false,
  });
  api.modeStore.set({
    locks: {},
    modes: { [path]: "edit" },
    pendingLeave: null,
  });
  return path;
}
function key(key) {
  api.onShellKeyDown({
    key,
    target: null,
    preventDefault() {},
    defaultPrevented: false,
  });
}

test("Done, E and Escape cannot leave during autosave, and all work after acknowledgement", () => {
  const path = openManaged();
  api.diagramStore.set({ text: "new text" });
  for (const leave of [
    () => api.modeActions.setMode("view"),
    () => key("e"),
    () => key("Escape"),
  ]) {
    leave();
    assert.equal(api.modeStore.get().modes[path], "edit");
  }
  api.diagramStore.set({ loadedText: "new text" });
  key("e");
  assert.equal(api.modeStore.get().modes[path], "view");
  api.modeActions.setMode("edit");
  key("Escape");
  assert.equal(api.modeStore.get().modes[path], "view");
});

test("exit waits for a deferred editor change flushed by Done itself", () => {
  const path = openManaged();
  const unregister = api.registerAuthoringFlush(() => {
    api.diagramStore.set({ text: "deferred change" });
    return true;
  });
  try {
    assert.equal(api.currentSavePending(), false);
    api.modeActions.setMode("view");
    assert.equal(api.modeStore.get().modes[path], "edit");
    assert.equal(api.currentSavePending(), true);
  } finally {
    unregister();
  }
});

test("managed keyboard exits wait through debounce and newer typing without importing the managed editor", () => {
  const id = "00000000-0000-4000-8000-000000000002";
  const path = api.managedPath(id);
  api.setManagedRoutes(true);
  window.location.hash = `#m/doc/${id}`;
  api.diagramActions.load('diagram: "1"\nnodes: []\n', path);
  api.modeStore.set({
    locks: {},
    modes: { [path]: "edit" },
    pendingLeave: null,
  });
  api.updateExternalDocument(path, {
    dirty: true,
    failed: false,
    conflict: false,
  });
  key("e");
  assert.equal(api.modeStore.get().modes[path], "edit");
  api.diagramStore.set({ text: "newer typing" });
  api.updateExternalDocument(path, { dirty: false });
  key("Escape");
  assert.equal(api.modeStore.get().modes[path], "edit");
  api.diagramStore.set({ loadedText: "newer typing" });
  key("e");
  assert.equal(api.modeStore.get().modes[path], "view");
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});
