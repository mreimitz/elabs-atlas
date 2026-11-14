/**
 * DG-157 task 8 — the sidebar's Media branch under a Markdown document: which rows a document's
 * Media expands to (order, nesting levels), the Media states, the explorer arguments of a row,
 * and expansion that is kept per tab session and dropped when the account changes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: sidebar } = await runnerImport(
  `${root}scripts/tests/fixtures/sidebar-media-entry.ts`,
  { root, configFile: false },
);
const account = sidebar;

const folder = (id, name, parentId = null) => ({ id, name, parentId });
const item = (id, name, folderId = null) => ({ id, name, folderId });
const listing = {
  folders: [
    folder("f2", "b-sub", "f1"),
    folder("f1", "Zeta"),
    folder("f0", "alpha"),
  ],
  items: [
    item("p1", "top.png"),
    item("p2", "deep.png", "f2"),
    item("p3", "in-zeta.png", "f1"),
  ],
};
const DOC = "doc-1";
const names = (rows) => rows.map((r) => `${r.kind}:${r.name}@${r.level}`);

test("collapsed Media shows only its own row, one level below the document", () => {
  const row = sidebar.mediaRow(DOC, listing, new Set());
  assert.equal(row.kind, "media");
  assert.equal(row.name, "Media");
  assert.equal(row.level, 2);
  assert.equal(row.open, false);
  assert.deepEqual(row.children, []);
});

test("open Media lists sub-folders first, then pictures, sorted, nested by level", () => {
  const open = new Set([sidebar.mediaKey(DOC), sidebar.mediaFolderKey("f1")]);
  const row = sidebar.mediaRow(DOC, listing, open);
  assert.deepEqual(names(row.children), [
    "folder:alpha@3",
    "folder:Zeta@3",
    "picture:top.png@3",
  ]);
  const zeta = row.children[1];
  assert.equal(zeta.open, true);
  assert.deepEqual(names(zeta.children), [
    "folder:b-sub@4",
    "picture:in-zeta.png@4",
  ]);
  assert.equal(zeta.children[0].open, false);
  assert.deepEqual(zeta.children[0].children, []);
  assert.equal(row.children[2].open, undefined);
});

test("a document id and a folder id cannot share an expansion key", () => {
  assert.notEqual(sidebar.mediaKey("x"), sidebar.mediaFolderKey("x"));
  assert.notEqual(sidebar.mediaDocKey("x"), sidebar.mediaKey("x"));
});

test("the states of an open Media: loading, error, empty, none", () => {
  const state = (status, list = null, error = null) => ({
    status,
    listing: list,
    error,
    stale: false,
  });
  assert.equal(sidebar.mediaPlaceholder(state("idle")), "loading");
  assert.equal(sidebar.mediaPlaceholder(state("loading")), "loading");
  assert.equal(
    sidebar.mediaPlaceholder(state("error", null, "Offline")),
    "error",
  );
  assert.equal(
    sidebar.mediaPlaceholder(state("ready", { folders: [], items: [] })),
    "empty",
  );
  assert.equal(sidebar.mediaPlaceholder(state("ready", listing)), null);
  // a reload keeps the list shown
  assert.equal(sidebar.mediaPlaceholder(state("loading", listing)), null);
});

test("the explorer arguments of each row", () => {
  const open = new Set([sidebar.mediaKey(DOC), sidebar.mediaFolderKey("f1")]);
  const row = sidebar.mediaRow(DOC, listing, open);
  assert.deepEqual(sidebar.mediaOpenArgs(row), [DOC, null, undefined]);
  assert.deepEqual(sidebar.mediaOpenArgs(row.children[1]), [
    DOC,
    "f1",
    undefined,
  ]);
  assert.deepEqual(sidebar.mediaOpenArgs(row.children[2]), [DOC, null, "p1"]);
  assert.deepEqual(sidebar.mediaOpenArgs(row.children[1].children[1]), [
    DOC,
    "f1",
    "p3",
  ]);
});

test("expansion toggles and is dropped when the account changes", () => {
  const key = sidebar.mediaKey(DOC);
  sidebar.sidebarMediaActions.toggle(key, true);
  assert.equal(sidebar.sidebarMediaStore.get().expanded.has(key), true);
  sidebar.sidebarMediaActions.toggle(key);
  assert.equal(sidebar.sidebarMediaStore.get().expanded.has(key), false);
  sidebar.sidebarMediaActions.toggle(key, true);
  account.setStorageAccount({ tenantId: "t", id: "someone-else" });
  assert.equal(sidebar.sidebarMediaStore.get().expanded.size, 0);
});
