import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k),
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
const entry = "/@story-workflow-navigation";
const { module: ui } = await runnerImport(entry, {
  root,
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "story-workflow-navigation-fixture",
      resolveId(id) {
        if (id === entry) return "\0" + entry;
      },
      load(id) {
        if (id !== "\0" + entry) return;
        return `
    export * from "${root}src/shell/mode-store.ts";
    export * from "${root}src/routes/use-hash.ts";
    export * from "${root}src/state/external-documents.ts";
    export * from "${root}src/state/managed-path.ts";
    export * from "${root}src/managed/document-open.ts";
    export { ManagedApiError } from "${root}src/managed/client.ts";
  `;
      },
    },
  ],
});
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};
const id = "11111111-1111-4111-8111-111111111111";
const path = ui.managedPath(id);
ui.setManagedRoutes(true);
ui.updateExternalDocument(path, { kind: "story", title: "A complete story" });

test("story reading, scenes and presentation share the managed asset tab", () => {
  for (const hash of [
    `#story/${id}`,
    `#story/${id}/scene-five`,
    `#story/${id}&present`,
  ]) {
    assert.equal(ui.routeTabPath(ui.parseRoute(hash)), path);
  }
});

test("a fresh ordinary story open resets prior editing to viewing", () => {
  ui.modeStore.set({
    openPaths: [path],
    modes: { [path]: "edit" },
    tabPlaces: {},
  });
  ui.openDoc(path);
  assert.equal(ui.modeStore.get().modes[path], "view");
  assert.equal(window.location.hash, `#m/doc/${id}`);
});

test("explicit editing and existing authoring-tab activation retain editing", () => {
  ui.openDoc(path, { mode: "edit" });
  assert.equal(ui.modeStore.get().modes[path], "edit");
  ui.modeActions.selectTab(path);
  assert.equal(ui.modeStore.get().modes[path], "edit");
});

test("a story tab returns to its exact reading scene and version", () => {
  const hash = `#story/${id}/scene-five&view=revision-live`;
  window.location.hash = hash;
  ui.modeActions.rememberTabPlace(ui.parseRoute(hash));
  window.location.hash = "#home";
  ui.modeActions.selectTab(path);
  assert.equal(window.location.hash, hash);
  assert.deepEqual(ui.modeStore.get().openPaths, [path]);
});

test("story authoring intent and version selection survive route round trips", () => {
  const edit = `#m/doc/${id}&edit-story`;
  assert.equal(ui.parseRoute(edit).editStory, true);
  assert.equal(ui.toHash(ui.parseRoute(edit)), edit);
  const read = `#story/${id}/scene-five&view=revision-live`;
  assert.equal(ui.toHash(ui.parseRoute(read)), read);
  assert.equal(ui.parseRoute(`#story/${id}&view=unexpected`).view, undefined);
});

test("closing the active story reader selects its neighbor", () => {
  ui.modeStore.set({
    openPaths: [ui.HOME_TAB, path],
    homeHash: "#home",
    modes: { [path]: "view" },
  });
  window.location.hash = `#story/${id}`;
  ui.modeActions.closeTab(path);
  assert.equal(window.location.hash, "#home");
  assert.deepEqual(ui.modeStore.get().openPaths, [ui.HOME_TAB]);
});

test("an explicit publication read never asks for the author's newer draft", async () => {
  const calls = [];
  const failure = new ui.ManagedApiError(
    404,
    "not-found",
    "Publication unavailable",
  );
  const client = {
    getDocument: async () => {
      calls.push("head");
      throw new Error("must not read head");
    },
    getPublishedDocument: async () => {
      calls.push("published");
      throw failure;
    },
  };
  await assert.rejects(
    ui.openManagedDocument(client, id, new AbortController().signal, {
      markdown: () => true,
      source: "published",
    }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, ["published"]);
});

test("an explicit draft read cannot fall back to a publication", async () => {
  const calls = [];
  const failure = new ui.ManagedApiError(404, "not-found", "Draft unavailable");
  const client = {
    getDocument: async () => {
      calls.push("head");
      throw failure;
    },
    getPublishedDocument: async () => {
      calls.push("published");
      throw new Error("must not change version");
    },
  };
  await assert.rejects(
    ui.openManagedDocument(client, id, new AbortController().signal, {
      markdown: () => true,
      source: "head",
    }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, ["head"]);
});

test("an explicit root revision survives a story tab's route round trip", () => {
  const revision = "22222222-2222-4222-8222-222222222222";
  const hash = `#story/${id}/scene-five&view=revision-live&revision=${revision}`;
  assert.equal(ui.toHash(ui.parseRoute(hash)), hash);
  assert.equal(ui.parseRoute(`#story/${id}&revision=bad`).revision, undefined);
});

test("fresh links cannot inherit a consumed authoring intent", () => {
  ui.openDoc(path, { mode: "edit" });
  assert.deepEqual(ui.documentOpenIntent(path), {
    mode: "edit",
    restorePlace: false,
  });
  assert.deepEqual(
    ui.documentOpenIntent(path),
    { mode: "edit", restorePlace: false },
    "initialization is repeatable",
  );
  ui.takeDocumentOpenIntent(path);
  assert.equal(
    ui.documentOpenIntent(path),
    null,
    "a later bare URL has no editing intent",
  );
  ui.modeActions.closeTab(path);
  ui.openDoc(path);
  assert.equal(ui.modeStore.get().modes[path], "view");
});

test("the embedded story validates the publication identity and preserves explicit revision precedence (source wiring)", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(`${root}src/managed/document-view.tsx`, "utf8");
  const mount = source.match(/<StoryRoute\b[^>]*\/>/)?.[0];
  assert.ok(mount, "the managed asset shell hosts the story reader");
  assert.match(
    mount,
    /expectedRevisionId=\{storyRoute\.revision \?\? head\?\.id\}/,
  );
  assert.match(mount, /expectedPublicationId=\{published\?\.id\}/);
});
