import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map([
  ["atlas.shell.tabs", JSON.stringify(["atlas:home", "a.yaml", "atlas:home"])],
]);
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
globalThis.window = {
  location: {
    hash: "#home",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const {
  module: { HOME_TAB, modeActions, modeStore, openDoc, routeTabPath },
} = await runnerImport(`${root}/src/shell/mode-store.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

test("persisted shell tabs are unique, including Home", () => {
  assert.deepEqual(modeStore.get().openPaths, [HOME_TAB, "a.yaml"]);
  modeActions.addTab(HOME_TAB);
  assert.deepEqual(modeStore.get().openPaths, [HOME_TAB, "a.yaml"]);
});

test("landing, collections, catalog and settings select one Home tab", () => {
  for (const route of [
    { kind: "home" },
    { kind: "catalog", vendor: "aws" },
    { kind: "settings" },
  ])
    assert.equal(routeTabPath(route), HOME_TAB);
  assert.equal(routeTabPath({ kind: "doc", path: "a.yaml" }), "a.yaml");
  assert.equal(routeTabPath({ kind: "empty" }), null);
});

test("selecting and cycling Home restores its collection without constructing a document route", () => {
  modeStore.set({
    openPaths: ["a.yaml", HOME_TAB, "b.yaml"],
    homeHash: "#home&collection=components",
  });
  window.location.hash = "#d/a.yaml";
  modeActions.cycleTab(1);
  assert.equal(window.location.hash, "#home&collection=components");
  modeActions.cycleTab(1);
  assert.equal(window.location.hash, "#d/b.yaml");
  modeActions.cycleTab(-1);
  assert.equal(window.location.hash, "#home&collection=components");
  openDoc(HOME_TAB);
  assert.equal(window.location.hash, "#home&collection=components");
});

test("closing Home chooses its neighbour and never leaves a hidden selected tab", () => {
  modeStore.set({
    openPaths: ["a.yaml", HOME_TAB, "b.yaml"],
    pendingClose: null,
  });
  window.location.hash = "#catalog/aws";
  modeActions.requestClose(HOME_TAB);
  assert.deepEqual(modeStore.get().openPaths, ["a.yaml", "b.yaml"]);
  assert.equal(window.location.hash, "#d/b.yaml");
  assert.equal(modeStore.get().pendingClose, null);
});

test("closing the final Home tab persists an empty workspace; visiting Home reopens it once", () => {
  modeStore.set({ openPaths: [HOME_TAB], pendingClose: null });
  window.location.hash = "#home";
  modeActions.closeTab(HOME_TAB);
  assert.equal(window.location.hash, "#workspace");
  assert.deepEqual(modeStore.get().openPaths, []);
  assert.deepEqual(JSON.parse(storage.get("atlas.shell.tabs")), []);
  window.location.hash = "#home";
  modeActions.rememberHomeRoute({ kind: "home" });
  modeActions.rememberHomeRoute({ kind: "home" });
  assert.deepEqual(modeStore.get().openPaths, [HOME_TAB]);
});

test("DG-310: a document tab selected again shows its own lens and place", () => {
  modeStore.set({ openPaths: ["a.yaml", "b.yaml"], tabPlaces: {} });
  modeActions.rememberTabPlace({
    kind: "doc",
    path: "a.yaml",
    lens: "visual",
    into: ["store"],
    focus: "orders",
    step: 2,
  });
  // Presenting and the canvas-only preview are not the tab's own address.
  modeActions.rememberTabPlace({ kind: "doc", path: "b.yaml", present: true });
  window.location.hash = "#d/b.yaml";
  modeActions.selectTab("a.yaml");
  assert.equal(window.location.hash, "#d/a.yaml&into=store&lens=visual");
  modeActions.selectTab("b.yaml");
  assert.equal(window.location.hash, "#d/b.yaml");
  // Opening it from elsewhere (tree, link, palette) keeps its plain address.
  openDoc("a.yaml");
  assert.equal(window.location.hash, "#d/a.yaml");
  // A closed tab's place goes with it.
  modeActions.closeTab("a.yaml", { discard: true });
  assert.deepEqual(Object.keys(modeStore.get().tabPlaces), []);
});
