// DG-482: assertions moved here from the old palette's tests, for the code the search modal
// keeps: opening a comment thread from a row (DG-216), the comment row's author words, the
// folder trail of a row's path, and the short date of a row. The failed search and its Try again
// (DG-284) are the search window's own test (`search-modal-find.test.mjs`).
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.localStorage = window.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-kept-entry.ts`,
    {
      server: { fs: { strict: false } },
    },
  )
).module;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const commentHit = (extra = {}) => ({
  threadId: id(201),
  entryId: id(301),
  documentId: id(7),
  documentTitle: "Lakehouse",
  documentKind: "diagram",
  anchorLabel: "Orders",
  status: "open",
  author: { id: id(400), displayName: "Eve", markerColor: 0 },
  snippet: "The prod endpoint is slow.",
  createdAt: "2026-10-26T10:00:00.000Z",
  ...extra,
});

test("a comment row: author on asset, and 'Someone' when the thread has no author", () => {
  assert.equal(ui.commentTitle(commentHit()), "Eve on Lakehouse");
  assert.equal(ui.commentAuthorName(commentHit()), "Eve");
  assert.equal(
    ui.commentTitle(commentHit({ author: null })),
    "Someone on Lakehouse",
  );
  assert.equal(ui.commentAuthorName(commentHit({ author: null })), "Someone");
});

test("opening a comment thread from another asset sets the thread's link (DG-207)", () => {
  window.location.hash = "#home";
  ui.openCommentThread(id(7), id(201));
  assert.equal(window.location.hash, `#m/doc/${id(7)}&comment=${id(201)}`);
});

test("folders read top-down; no folder or an unknown one has no trail", () => {
  const folders = [
    { id: "a", parentId: null, name: "Personal" },
    { id: "b", parentId: "a", name: "Diagrams" },
    { id: "c", parentId: "b", name: "Payments" },
  ];
  assert.deepEqual(ui.folderTrail("c", folders), [
    "Personal",
    "Diagrams",
    "Payments",
  ]);
  assert.deepEqual(ui.folderTrail(null, folders), []);
  assert.deepEqual(ui.folderTrail("zzz", folders), []);
});

test("a row's date is short, with the year only when it is not this year", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  assert.equal(ui.shortDate("2026-11-20T10:00:00Z", now), "20 Nov");
  assert.equal(ui.shortDate("2025-11-20T10:00:00Z", now), "20 Nov 2025");
  assert.equal(ui.shortDate("not a date", now), "not a date");
});
