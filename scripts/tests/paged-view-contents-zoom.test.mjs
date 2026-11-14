/**
 * GitHub #15: in the Pages view a contents entry (the contents panel's, or a link on the
 * contents page) took the reader's zoom away: it fitted the heading's page to the screen. The
 * paged view (`paged-view.tsx`) under jsdom, with the export's layout replaced by two pages
 * whose second holds a heading: a contents entry brings that heading to the top of the desk and
 * leaves the zoom as the reader set it; a double-click on a page still fits it. Paged.js itself
 * and the panel on the live page are the hosted proof's.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let act;
let app;
let server;

// The export's layout, standing in for Paged.js: a cover page with a contents link, and a page
// with the chapter it names.
const FAKE_PRINT = `
export async function layoutPrintDocument(input) {
  await new Promise((done) => setTimeout(done, 20));
  if (input.signal?.aborted) throw new DOMException("aborted", "AbortError");
  const surface = document.createElement("div");
  surface.dataset.slot = "document-print-surface";
  const pagesArea = document.createElement("div");
  pagesArea.dataset.slot = "document-print-pages";
  const first = document.createElement("div");
  first.className = "pagedjs_page";
  first.innerHTML = '<nav><a href="#design" data-test="entry">Design</a></nav>';
  const second = document.createElement("div");
  second.className = "pagedjs_page";
  second.innerHTML = '<h2 id="design">Design</h2><p>Text</p>';
  const pages = [first, second];
  pagesArea.append(...pages);
  surface.append(pagesArea);
  document.body.append(surface);
  return {
    surface,
    pages,
    audience: "internal",
    cover: {},
    design: { id: "plain", placements: [], variables: {}, running: [], css: "" },
    contents: [],
    settled: true,
    print: async () => {},
    cleanup() {
      for (const page of pages) page.remove();
      surface.remove();
    },
    showStyles() {},
  };
}
`;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom draws no canvas (the desk's dot paper): the view skips it.
  window.HTMLCanvasElement.prototype.getContext = () => null;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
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
  React = await import("react");
  client = await import("react-dom/client");
  ({ act } = React);
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:paged-contents-zoom-test"
            ? "\0paged-contents-zoom-test"
            : null,
        load: (id) =>
          id === "\0paged-contents-zoom-test"
            ? [
                `export { PagedView } from "${root}src/managed/paged-view.tsx";`,
                `export { CONTENTS_GO_EVENT, HEADING_GAP } from "${root}src/managed/document-contents.ts";`,
                `export { setStorageAccount } from "${root}src/managed/account-storage.ts";`,
                `export { previewViewActions } from "${root}src/managed/preview-view-store.ts";`,
              ].join("\n")
            : null,
      },
      {
        name: "fake-print",
        enforce: "pre",
        resolveId: (id) =>
          id.endsWith("document-export/print-document") ? "\0fake-print" : null,
        load: (id) => (id === "\0fake-print" ? FAKE_PRINT : null),
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  app = await server.ssrLoadModule("virtual:paged-contents-zoom-test");
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  app.previewViewActions.setView("paged");
});

after(async () => {
  await server?.close();
  window?.close();
});

const DOC = "00000000-0000-4000-8000-00000000000a";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Longer than the view's relayout debounce (600 ms) and the stand-in's layout. */
const SETTLE_MS = 900;

const input = {
  text: "# Design\n\nText",
  name: "Doc",
  references: {
    view: "live",
    documentId: DOC,
    revisionId: "r1",
    publicationId: null,
    changedSinceApproval: 0,
    embeds: [],
    images: [],
  },
  images: { kind: "document" },
  ownerName: "Alice",
  reading: { documentId: DOC, revisionId: "r1" },
};

const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON() {},
});

/**
 * The view at the reader's own 68 % zoom, laid out, its desk 900 × 600 at (0, 100) and scrolled
 * down 50; the heading 700 below the desk's top on a page wholly in view. Every zoom the view
 * asks for and every scroll it makes is recorded.
 */
async function mountAtZoom() {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  const zooms = [];
  await act(async () => {
    reactRoot.render(
      React.createElement(app.PagedView, {
        input,
        zoom: 0.68,
        onZoom: (mode) => zooms.push(mode),
      }),
    );
  });
  await act(async () => {
    await wait(SETTLE_MS);
  });
  const desk = host.querySelector('[data-slot="paged-view-desk"]');
  assert.ok(desk, "the desk is drawn");
  assert.equal(
    host.querySelector('[data-slot="paged-view"]')?.getAttribute("data-status"),
    "ready",
  );
  const heading = host.querySelector(".pagedjs_page h2");
  const entry = host.querySelector('[data-test="entry"]');
  assert.ok(heading && entry, "the stand-in pages are on the desk");
  const scrolls = [];
  desk.scrollTop = 0;
  Object.defineProperty(desk, "scrollTop", { value: 50, configurable: true });
  Object.defineProperty(desk, "scrollLeft", { value: 0, configurable: true });
  desk.scrollTo = (options) => scrolls.push(options);
  desk.getBoundingClientRect = () => rect(0, 100, 900, 600);
  heading.getBoundingClientRect = () => rect(150, 800, 400, 30);
  heading.closest(".pagedjs_page").getBoundingClientRect = () =>
    rect(100, 650, 500, 700);
  return {
    desk,
    heading,
    entry,
    zooms,
    scrolls,
    async unmount() {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("GitHub #15: a contents panel entry brings its heading to the top of the desk and keeps the reader's zoom", async () => {
  const view = await mountAtZoom();
  try {
    const event = new window.CustomEvent(app.CONTENTS_GO_EVENT, {
      bubbles: true,
      cancelable: true,
    });
    view.heading.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, "the pages view answers it");
    assert.deepEqual(view.zooms, [], "the zoom stays as the reader set it");
    assert.deepEqual(view.scrolls, [
      // 50 scrolled + (800 − (100 + gap)): the heading comes to rest `HEADING_GAP` below the top;
      // its page is wholly in view, so nothing scrolls sideways.
      { left: 0, top: 50 + 800 - (100 + app.HEADING_GAP) },
    ]);
  } finally {
    await view.unmount();
  }
});

test("GitHub #15: a contents link on the pages goes to its heading at the same zoom", async () => {
  const view = await mountAtZoom();
  try {
    const click = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    view.entry.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true, "the app's address is kept");
    assert.deepEqual(view.zooms, [], "the zoom stays as the reader set it");
    assert.deepEqual(view.scrolls, [
      { left: 0, top: 50 + 800 - (100 + app.HEADING_GAP) },
    ]);
  } finally {
    await view.unmount();
  }
});

test("a double-click on a page still fits that page to the screen", async () => {
  const view = await mountAtZoom();
  try {
    view.heading.dispatchEvent(
      new window.MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    assert.deepEqual(view.zooms, ["fit-page"]);
  } finally {
    await view.unmount();
  }
});
