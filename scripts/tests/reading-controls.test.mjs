/**
 * DG-284 (RS-24 §4): the arithmetic behind two reading controls. "Page 3 of 18": the page the
 * paged view's desk shows (`shownPage`, `paged-view.tsx`). Tables: which sides of a table's
 * scroll region have more columns, the sides that fade (`moreSides`, `table-scroll.tsx`). The
 * drawn controls are checked in a browser (`managed-e2e-browser.mjs`, `workspaceReadingWalk`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

installEditorDom();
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
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const { pagedView } = await load("scripts/tests/helpers/preview-view-entry.ts");
const { shownPage, PAGED_VIEW_LABELS } = pagedView;
const { moreSides, TABLE_SCROLL_LABELS } = await load(
  "src/documentation/table-scroll.tsx",
);

const sheet = (top) => ({ top, height: 1000 });

test("the page shown is the one covering most of the desk", () => {
  const pages = [sheet(48), sheet(1080), sheet(2112)];
  assert.equal(shownPage(pages, 0, 800), 1);
  // Scrolled so the second sheet fills most of the desk.
  const scrolled = pages.map(({ top }) => sheet(top - 900));
  assert.equal(shownPage(scrolled, 0, 800), 2);
  // At a small zoom two sheets sit in view; the one seen more wins, the first of equals.
  assert.equal(shownPage([sheet(0), sheet(400)], 0, 800), 1);
  assert.equal(shownPage([sheet(-700), sheet(320)], 0, 800), 2);
  assert.equal(shownPage([], 0, 800), 0);
  assert.equal(PAGED_VIEW_LABELS.page(3, 18), "Page 3 of 18");
  assert.equal(PAGED_VIEW_LABELS.fitWidth, "Fit width");
  assert.equal(PAGED_VIEW_LABELS.fit, "Fit page");
});

test("a table's region fades only on the sides with more columns", () => {
  assert.deepEqual(moreSides(0, 300, 300), { start: false, end: false });
  assert.deepEqual(moreSides(0, 300, 900), { start: false, end: true });
  assert.deepEqual(moreSides(200, 300, 900), { start: true, end: true });
  assert.deepEqual(moreSides(600, 300, 900), { start: true, end: false });
  // A fractional scroll position at either end still reads as the end.
  assert.deepEqual(moreSides(599.5, 300, 900), { start: true, end: false });
  assert.deepEqual(moreSides(0.5, 300, 900), { start: false, end: true });
  // Right to left, the browser reports the scroll as negative.
  assert.deepEqual(moreSides(-200, 300, 900), { start: true, end: true });
  assert.equal(TABLE_SCROLL_LABELS.hint, "Scroll to see all columns");
});
