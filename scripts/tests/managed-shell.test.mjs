/**
 * Managed documents in the shell (owner decision of 2026-10-06): they open in the same tabs
 * and document page as workspace files. Their tabs are kept per account (never in the
 * browser-wide tab list) and removed at sign-out; a document the person may not edit is held
 * in view mode; closing a tab saves or drops its edits through the managed editor. No server,
 * no DOM: a scripted fetch and in-memory storage.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentBody,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const shell = (
  await runnerImport(`${root}/scripts/tests/helpers/managed-shell-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
// After the import: a UI dependency injects its styles when a document exists at load.
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

const ALICE = { tenantId: "tenant-a", id: "alice" };
const BOB = { tenantId: "tenant-a", id: "bob" };
const settle = async () => {
  for (let i = 0; i < 10; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A server that knows `documents` (id → body) and answers 404 for anything else. */
function serve(documents) {
  shell.configureManaged({
    client: shell.createManagedClient(async (input) => {
      const id = String(input).split("/").pop();
      const document = documents.get(id);
      return document
        ? respond(200, document, { ETag: '"1"' })
        : respond(404, errorBody("not-found"));
    }),
  });
}

test("a managed document route selects its own tab; its path never reaches the browser-wide tab list", () => {
  shell.setManagedRoutes(true);
  const path = shell.managedPath(uuid(1));
  const route = shell.parseRoute(`#m/doc/${uuid(1)}`);
  assert.equal(shell.routeTabPath(route), path);
  shell.modeStore.set({ openPaths: [shell.HOME_TAB] });
  shell.modeActions.addTab(path);
  assert.deepEqual(shell.modeStore.get().openPaths, [shell.HOME_TAB, path]);
  assert.deepEqual(JSON.parse(storage.get("atlas.shell.tabs")), [
    shell.HOME_TAB,
  ]);
  shell.modeActions.dropTab(path);
  shell.setManagedRoutes(false);
});

test("a managed tab's name is its server title, else a plain word, never the reserved path", () => {
  const path = shell.managedPath(uuid(2));
  assert.equal(shell.fileTitle(path), "Diagram");
  shell.updateExternalDocument(path, { title: "Payments landscape" });
  assert.equal(shell.fileTitle(path), "Payments landscape");
  assert.equal(shell.fileTitle("examples/lakehouse-aws.yaml"), "lakehouse-aws");
});

test("a mode lock holds the document in its mode until released; local files never have one", () => {
  const path = shell.managedPath(uuid(3));
  shell.diagramActions.load('diagram: "1"\ntitle: T\nnodes: []\n', path);
  window.location.hash = `#m/doc/${uuid(3)}`;
  shell.setManagedRoutes(true);
  shell.modeActions.lockMode(path, { mode: "view", reason: "Not here." });
  assert.equal(shell.modeStore.get().modes[path], "view");
  shell.modeActions.setMode("edit");
  assert.equal(shell.modeStore.get().modes[path], "view");
  shell.modeActions.toggleMode();
  assert.equal(shell.modeStore.get().modes[path], "view");
  shell.modeActions.lockMode(path, null);
  shell.modeActions.setMode("edit");
  assert.equal(shell.modeStore.get().modes[path], "edit");
  // A conflict holds edit mode: Done is refused until it is answered.
  shell.modeActions.lockMode(path, { mode: "edit", reason: "Conflict." });
  shell.modeActions.setMode("view");
  assert.equal(shell.modeStore.get().modes[path], "edit");
  shell.modeActions.lockMode(path, null);
  assert.deepEqual(shell.modeStore.get().locks, {});
  shell.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("Done on a managed diagram whose edits cannot be saved asks first and keeps the text until discarded", () => {
  const calls = [];
  shell.registerExternalDocuments({
    saveNow: () => calls.push("save"),
    discard: (path) => calls.push(`discard ${path}`),
  });
  const path = shell.managedPath(uuid(6));
  shell.diagramActions.load('diagram: "1"\ntitle: T\nnodes: []\n', path);
  window.location.hash = `#m/doc/${uuid(6)}`;
  shell.setManagedRoutes(true);
  shell.modeActions.setMode("edit");
  shell.updateExternalDocument(path, { failed: true, dirty: true });
  shell.modeActions.setMode("view");
  // Refused: still editing, the question is pending, nothing was dropped.
  assert.equal(shell.modeStore.get().modes[path], "edit");
  assert.equal(shell.modeStore.get().pendingLeave, path);
  assert.deepEqual(calls, []);
  shell.modeActions.cancelLeave();
  assert.equal(shell.modeStore.get().pendingLeave, null);
  assert.equal(shell.modeStore.get().modes[path], "edit");
  // Confirmed: edits dropped, edit mode left.
  shell.modeActions.setMode("view");
  shell.modeActions.confirmLeave();
  assert.deepEqual(calls, [`discard ${path}`]);
  assert.equal(shell.modeStore.get().modes[path], "view");
  // Saved text leaves edit mode without asking.
  shell.updateExternalDocument(path, { failed: false, dirty: false });
  shell.modeActions.setMode("edit");
  shell.modeActions.setMode("view");
  assert.equal(shell.modeStore.get().modes[path], "view");
  assert.equal(shell.modeStore.get().pendingLeave, null);
  shell.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("closing a managed tab saves through the managed editor, or drops its edits when asked", () => {
  const calls = [];
  shell.registerExternalDocuments({
    saveNow: () => calls.push("save"),
    discard: (path) => calls.push(`discard ${path}`),
  });
  const a = shell.managedPath(uuid(4));
  const b = shell.managedPath(uuid(5));
  shell.setManagedRoutes(true);
  shell.modeStore.set({ openPaths: [a, b], pendingClose: null });
  shell.diagramActions.load('diagram: "1"\ntitle: A\nnodes: []\n', a);
  window.location.hash = `#m/doc/${uuid(4)}`;
  shell.modeActions.requestClose(a);
  assert.deepEqual(calls, ["save"]);
  assert.deepEqual(shell.modeStore.get().openPaths, [b]);
  assert.equal(window.location.hash, `#m/doc/${uuid(5)}`);

  // A failed save asks first; "Close without saving" drops the edits, never saves them.
  calls.length = 0;
  shell.diagramActions.load('diagram: "1"\ntitle: B\nnodes: []\n', b);
  shell.updateExternalDocument(b, { failed: true, dirty: true });
  shell.modeActions.requestClose(b);
  assert.equal(shell.modeStore.get().pendingClose, b);
  assert.deepEqual(calls, []);
  shell.modeActions.closeTab(b, { discard: true });
  assert.deepEqual(calls, [`discard ${b}`]);
  assert.deepEqual(shell.modeStore.get().openPaths, []);
  shell.updateExternalDocument(b, { failed: false, dirty: false });
  shell.registerExternalDocuments(null);
  shell.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("managed tabs are kept per account, restored with their server titles, and removed at sign-out", async () => {
  const kept = documentBody({ title: "Kept diagram" });
  const gone = uuid(0x99);
  serve(new Map([[kept.id, kept]]));
  shell.modeStore.set({ openPaths: [shell.HOME_TAB] });
  shell.setStorageAccount(ALICE);
  const stop = shell.startManagedTabs();
  const keptPath = shell.managedPath(kept.id);
  shell.modeActions.addTab(keptPath);
  shell.modeActions.addTab(shell.managedPath(gone));
  const aliceKey = "atlas.managed.tabs.v1:tenant-a:alice";
  assert.deepEqual(JSON.parse(storage.get(aliceKey)), [kept.id, gone]);
  // Only IDs are stored: no title, no text.
  assert.doesNotMatch(storage.get(aliceKey), /Kept diagram/);
  stop();

  // A reload: the strip starts with the browser-wide list, then this account's tabs return.
  shell.modeStore.set({ openPaths: [shell.HOME_TAB] });
  const again = shell.startManagedTabs();
  assert.deepEqual(shell.modeStore.get().openPaths, [
    shell.HOME_TAB,
    keptPath,
    shell.managedPath(gone),
  ]);
  await settle();
  // The deleted one leaves; the kept one learns its title from the server.
  assert.deepEqual(shell.modeStore.get().openPaths, [shell.HOME_TAB, keptPath]);
  assert.equal(shell.externalDocument(keptPath).title, "Kept diagram");
  again();

  // Another account on this browser never sees Alice's tabs.
  shell.setStorageAccount(BOB);
  shell.modeStore.set({ openPaths: [shell.HOME_TAB] });
  const bob = shell.startManagedTabs();
  assert.deepEqual(shell.modeStore.get().openPaths, [shell.HOME_TAB]);
  bob();

  shell.clearAccountStorage();
  assert.equal(
    [...storage.keys()].some((key) => key.startsWith("atlas.managed.")),
    false,
  );
  assert.ok(storage.has("atlas.shell.tabs"));
  shell.setStorageAccount(null);
});

test("a reader's tab on a published document survives a reload with its published title", async () => {
  // A reader's author read is always 404; the published read answers (a Public diagram).
  const published = publishedBody({ title: "Public landscape" });
  const { id } = published.document;
  const unreadable = uuid(0x98);
  const refused = () => respond(404, errorBody("not-found"));
  shell.configureManaged({
    client: shell.createManagedClient(
      scriptedFetch({
        [`GET /api/v1/documents/${id}`]: refused,
        [`GET /api/v1/documents/${id}/published`]: () =>
          respond(200, published),
        [`GET /api/v1/documents/${unreadable}`]: refused,
        [`GET /api/v1/documents/${unreadable}/published`]: refused,
      }).fetcher,
    ),
  });
  shell.setStorageAccount({ tenantId: "tenant-a", id: "chris" });
  storage.set(
    "atlas.managed.tabs.v1:tenant-a:chris",
    JSON.stringify([id, unreadable]),
  );
  shell.modeStore.set({ openPaths: [shell.HOME_TAB] });
  const stop = shell.startManagedTabs();
  await settle();
  // The published one stays and learns its title; one neither read allows still leaves.
  const path = shell.managedPath(id);
  assert.deepEqual(shell.modeStore.get().openPaths, [shell.HOME_TAB, path]);
  assert.equal(shell.externalDocument(path).title, "Public landscape");
  stop();
  shell.clearAccountStorage();
  shell.setStorageAccount(null);
});

test("a document moved to Trash drops its unsaved edits and its tab, so nothing waits on it", () => {
  const calls = [];
  shell.registerExternalDocuments({
    saveNow: () => calls.push("save"),
    discard: (path) => calls.push(`discard ${path}`),
  });
  const path = shell.managedPath(uuid(7));
  const other = shell.managedPath(uuid(8));
  shell.modeStore.set({ openPaths: [path, other] });
  shell.updateExternalDocument(path, { dirty: true, failed: true });
  shell.forgetExternalDocument(path);
  assert.deepEqual(calls, [`discard ${path}`]);
  assert.deepEqual(shell.modeStore.get().openPaths, [other]);
  assert.equal(shell.externalDocument(path).dirty, false);
  assert.equal(shell.externalDocument(path).failed, false);
  shell.registerExternalDocuments(null);
});
