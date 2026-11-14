/**
 * DG-163: the paged view's zoom arithmetic (`paged-view.tsx`) and the preview's remembered
 * view (`preview-view-store.ts`). The layout itself runs in a browser: the paged-view checks
 * of `document-print-probe.mjs` and the hosted proof (`managed-e2e-browser.mjs`, step 21o).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

installEditorDom();
// The account storage reads and writes `localStorage`; jsdom's is replaced by one the test owns.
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

const { accountStorage, previewView, pagedView } = await load(
  "scripts/tests/helpers/preview-view-entry.ts",
);
const { zoomFactor, clampZoom, PAGE_WIDTH_PX, PAGE_HEIGHT_PX } = pagedView;

test("a number zooms as it is, held between 25% and 200%", () => {
  assert.equal(zoomFactor(0.5, 1000, 800), 0.5);
  assert.equal(zoomFactor(0.1, 1000, 800), 0.25);
  assert.equal(zoomFactor(9, 1000, 800), 2);
  assert.equal(clampZoom(0.3333), 0.333);
});

test("fit width fills the desk's width with one page, fit page shows a whole page", () => {
  const padding = 48;
  const width = 1000;
  const height = 600;
  const fitWidth = zoomFactor("fit-width", width, height);
  assert.equal(fitWidth, clampZoom((width - 2 * padding) / PAGE_WIDTH_PX));
  const fitPage = zoomFactor("fit-page", width, height);
  assert.equal(fitPage, clampZoom((height - 2 * padding) / PAGE_HEIGHT_PX));
  assert.ok(fitPage < fitWidth, "a short desk fits the page by its height");
  assert.equal(zoomFactor("fit-width", 0, 0), 1, "an unmeasured desk: 100%");
});

test("the preview's view and zoom are remembered per account", async () => {
  const { previewViewStore, previewViewActions } = previewView;
  const a = { tenantId: "t1", id: "alice" };
  const b = { tenantId: "t1", id: "bob" };
  accountStorage.setStorageAccount(a);
  assert.deepEqual(previewViewStore.get(), {
    view: "web",
    zoom: "fit-width",
    contents: true,
    web: true,
  });
  previewViewActions.setView("paged");
  previewViewActions.setZoom(0.5);
  assert.deepEqual(previewViewStore.get(), {
    view: "paged",
    zoom: 0.5,
    contents: true,
    web: true,
  });
  accountStorage.setStorageAccount(b);
  assert.deepEqual(
    previewViewStore.get(),
    { view: "web", zoom: "fit-width", contents: true, web: true },
    "another account starts from the defaults (DG-247: the Web view)",
  );
  accountStorage.setStorageAccount(a);
  assert.deepEqual(
    previewViewStore.get(),
    { view: "paged", zoom: 0.5, contents: true, web: true },
    "the first account's choice is back",
  );
});

test("a wheel zooms as the canvas does: d3-zoom's curve, ten times with Ctrl (a pinch)", () => {
  const { wheelZoom } = pagedView;
  // One pixel-mode notch of 100 without Ctrl: ×2^(−100·0.002) ≈ 0.87.
  assert.equal(
    wheelZoom(1, { deltaY: 100, deltaMode: 0, ctrlKey: false }),
    0.871,
  );
  // A pinch step of 10 with Ctrl: ×2^(−10·0.002·10) ≈ 0.87, the same gentle curve.
  assert.equal(
    wheelZoom(1, { deltaY: 10, deltaMode: 0, ctrlKey: true }),
    0.871,
  );
  assert.equal(
    wheelZoom(1, { deltaY: -10, deltaMode: 0, ctrlKey: true }),
    1.149,
  );
  // Held between the limits.
  assert.equal(
    wheelZoom(0.26, { deltaY: 500, deltaMode: 0, ctrlKey: true }),
    0.25,
  );
  assert.equal(
    wheelZoom(1.9, { deltaY: -500, deltaMode: 0, ctrlKey: true }),
    2,
  );
});

test("owner report 2026-10-21: a contents entry names the page of its heading, never the app's address", () => {
  const { inDocumentLink } = pagedView;
  const sheets = document.createElement("div");
  sheets.setAttribute("data-slot", "paged-view-sheets");
  sheets.innerHTML = `
    <div class="pagedjs_page" id="page-1">
      <nav><a href="#list-assistants" id="entry">2.1 List assistants</a>
      <a href="#gone" id="stale">Gone</a>
      <a href="#%zz" id="broken">Broken</a></nav>
    </div>
    <div class="pagedjs_page" id="page-7"><h3 id="list-assistants">2.1 List assistants</h3></div>`;
  document.body.append(sheets);
  // An id outside the pages is never the place.
  const outside = document.createElement("div");
  outside.id = "gone";
  document.body.append(outside);
  try {
    const entry = sheets.querySelector("#entry");
    assert.equal(
      inDocumentLink(entry.firstChild)?.page?.id,
      "page-7",
      "the click on the entry's words goes to its heading's page",
    );
    assert.equal(
      inDocumentLink(entry)?.place,
      sheets.querySelector("#list-assistants"),
      "and names the heading itself, the place the desk scrolls to (GitHub #15)",
    );
    assert.deepEqual(inDocumentLink(sheets.querySelector("#stale")), {
      page: null,
      place: null,
    });
    assert.deepEqual(inDocumentLink(sheets.querySelector("#broken")), {
      page: null,
      place: null,
    });
    assert.equal(
      inDocumentLink(sheets.querySelector("h3")),
      null,
      "a click outside a link is not one",
    );
  } finally {
    sheets.remove();
    outside.remove();
  }
});
