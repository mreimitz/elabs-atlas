/**
 * Owner report 2026-11-02 (after DG-310): a tab shown again in the Pages view shows the pages it
 * had at once. The paged view (`paged-view.tsx`) under jsdom, with the export's layout replaced
 * by one that counts its runs: a remount with the same inputs adopts the kept pages (no
 * "Laying the pages out…", no layout run, the same page node); changed inputs show the kept
 * pages while the new ones are laid out quietly; the memory (`remembered-pages.ts`) takes a
 * layout down only when it is replaced, its tab closes, or the account changes; a kept layout
 * leaves no print surface in the document (an export's print meets its own alone); with the Web
 * view chosen no pages are kept, so Web holds neither their pages nor their styles. Paged.js itself
 * and the real tab strip are the hosted proof's (`instantTabSwitchWalk`).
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

/** Every layout the stand-in export made, in order. */
const layouts = [];
globalThis.__pagedTabSwitchLayouts = layouts;

// The export's layout, standing in for Paged.js: a surface with two pages, after a moment.
const FAKE_PRINT = `
export async function layoutPrintDocument(input) {
  await new Promise((done) => setTimeout(done, 20));
  if (input.signal?.aborted) throw new DOMException("aborted", "AbortError");
  const surface = document.createElement("div");
  surface.dataset.slot = "document-print-surface";
  const pagesArea = document.createElement("div");
  pagesArea.dataset.slot = "document-print-pages";
  pagesArea.setAttribute("inert", "");
  const pages = [1, 2].map((n) => {
    const page = document.createElement("div");
    page.className = "pagedjs_page";
    page.textContent = input.text + " page " + n;
    pagesArea.append(page);
    return page;
  });
  surface.append(pagesArea);
  document.body.append(surface);
  const record = { text: input.text, cleaned: false, styles: [] };
  globalThis.__pagedTabSwitchLayouts.push(record);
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
      record.cleaned = true;
      for (const page of pages) page.remove();
      surface.remove();
    },
    showStyles(shown) {
      record.styles.push(shown);
    },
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
  // A server that stays open: the view imports the export's layout when it lays out.
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:paged-tab-switch-test"
            ? "\0paged-tab-switch-test"
            : null,
        load: (id) =>
          id === "\0paged-tab-switch-test"
            ? [
                `export { PagedView } from "${root}src/managed/paged-view.tsx";`,
                `export * as pageMemory from "${root}src/managed/remembered-pages.ts";`,
                `export { setStorageAccount } from "${root}src/managed/account-storage.ts";`,
                `export { modeStore } from "${root}src/shell/mode-store.ts";`,
                `export { previewViewActions } from "${root}src/managed/preview-view-store.ts";`,
                `export { managedPath } from "${root}src/state/managed-path.ts";`,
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
  app = await server.ssrLoadModule("virtual:paged-tab-switch-test");
  // Alice reads in Pages (the default is Web); the choice is kept for her account.
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  app.previewViewActions.setView("paged");
});

after(async () => {
  await server?.close();
  window?.close();
});

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Longer than the view's relayout debounce (600 ms) and the stand-in's layout. */
const SETTLE_MS = 900;
/** How long a layout under way may take past that before the test reads what it shows. */
const SETTLE_LIMIT_MS = 10_000;

/** The inputs a page builds afresh on every mount: equal, never the same objects. */
const inputOf = (id, text) => ({
  text,
  name: `Doc ${id.slice(-1)}`,
  references: {
    view: "live",
    documentId: id,
    revisionId: "r1",
    publicationId: null,
    changedSinceApproval: 0,
    embeds: [],
    images: [],
  },
  images: { kind: "document" },
  ownerName: "Alice",
  reading: { documentId: id, revisionId: "r1" },
});

async function mount(path, input) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  await act(async () => {
    reactRoot.render(
      React.createElement(app.PagedView, {
        input,
        zoom: "fit-width",
        onZoom() {},
        remember: path,
      }),
    );
  });
  const view = () => host.querySelector('[data-slot="paged-view"]');
  return {
    view,
    status: () => view()?.getAttribute("data-status"),
    laying: () => host.textContent.includes("Laying the pages out"),
    pages: () =>
      Array.from(
        host.querySelectorAll('[data-slot="paged-view-sheets"] .pagedjs_page'),
      ),
    // The debounce's time, then until a layout under way has ended: a machine that stalls
    // fires the debounce late, and a fixed wait ended with the layout still running (the
    // kept pages missing, "Laying the pages out…" on the next mount).
    async settle() {
      await act(async () => {
        await wait(SETTLE_MS);
      });
      const deadline = Date.now() + SETTLE_LIMIT_MS;
      while (
        view()?.getAttribute("data-status") === "laying" &&
        Date.now() < deadline
      ) {
        await act(async () => {
          await wait(20);
        });
      }
    },
    async unmount() {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("a tab shown again in Pages shows its laid-out pages at once, without laying them out again", async () => {
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  const pathA = app.managedPath(A);
  const pathB = app.managedPath(B);
  app.modeStore.set({ openPaths: [pathA, pathB] });
  layouts.length = 0;

  const first = await mount(pathA, inputOf(A, "Alpha"));
  assert.ok(first.laying(), "the first time, the pages are laid out");
  await first.settle();
  assert.equal(first.status(), "ready");
  assert.equal(layouts.length, 1);
  const page = first.pages()[0];
  assert.ok(page, "the laid-out pages are on the desk");
  await first.unmount();
  assert.equal(layouts[0].cleaned, false, "leaving the tab keeps its pages");
  assert.equal(layouts[0].styles.at(-1), false, "their page styles go off");

  // Another tab in Pages comes between.
  const other = await mount(pathB, inputOf(B, "Beta"));
  await other.settle();
  assert.equal(layouts.length, 2);
  await other.unmount();

  const back = await mount(pathA, inputOf(A, "Alpha"));
  assert.equal(back.status(), "ready", "ready in the first frame");
  assert.equal(back.laying(), false, 'no "Laying the pages out…"');
  assert.equal(back.pages()[0], page, "the very same page node");
  assert.equal(layouts[0].styles.at(-1), true, "its page styles are on again");
  await back.settle();
  assert.equal(layouts.length, 2, "no layout ran for the tab shown again");
  assert.equal(back.status(), "ready");
  await back.unmount();
});

test("a kept layout leaves no print surface behind for an export's print to meet", async () => {
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  const pathC = app.managedPath(C);
  app.modeStore.set({ openPaths: [pathC] });
  layouts.length = 0;
  const surfaces = () =>
    document.querySelectorAll('[data-slot="document-print-surface"]').length;

  const shown = await mount(pathC, inputOf(C, "Gamma"));
  await shown.settle();
  assert.equal(shown.pages().length, 2, "the pages are on the desk");
  assert.equal(surfaces(), 0, "the emptied print surface left the document");
  await shown.unmount();
  assert.equal(layouts[0].cleaned, false, "the tab's pages are kept");
  assert.equal(surfaces(), 0, "leaving the tab leaves no print surface");

  const back = await mount(pathC, inputOf(C, "Gamma"));
  assert.equal(back.laying(), false, 'no "Laying the pages out…"');
  assert.equal(back.pages().length, 2, "the kept pages are shown again");
  await back.unmount();
});

test("with the Web view chosen, no pages are kept: back in Web, their pages and styles are gone", async () => {
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  const D = "00000000-0000-4000-8000-00000000000d";
  const pathD = app.managedPath(D);
  app.modeStore.set({ openPaths: [pathD] });
  layouts.length = 0;
  const shown = await mount(pathD, inputOf(D, "Delta"));
  await shown.settle();
  assert.equal(shown.pages().length, 2, "the pages are on the desk");
  app.previewViewActions.setView("web");
  await shown.unmount();
  assert.equal(layouts[0].cleaned, true, "the pages are taken down in Web");
  assert.equal(
    document.querySelectorAll(".pagedjs_page").length,
    0,
    "no laid-out page is left in the document",
  );
  app.previewViewActions.setView("paged");
  const back = await mount(pathD, inputOf(D, "Delta"));
  assert.equal(back.laying(), true, "Pages chosen again lays them out again");
  await back.settle();
  assert.equal(layouts.length, 2, "one new layout run");
  await back.unmount();
});

test("changed inputs show the kept pages while the new ones are laid out quietly", async () => {
  app.setStorageAccount({ tenantId: "t1", id: "alice" });
  const pathA = app.managedPath(A);
  app.modeStore.set({ openPaths: [pathA] });
  layouts.length = 0;
  const first = await mount(pathA, inputOf(A, "One"));
  await first.settle();
  const kept = first.pages()[0];
  await first.unmount();

  // A newer head arrived while the tab was away.
  const back = await mount(pathA, inputOf(A, "Two"));
  assert.equal(back.laying(), false, "no loading panel");
  assert.equal(back.pages()[0], kept, "the kept pages show at once");
  await back.settle();
  assert.equal(layouts.length, 2, "the new text is laid out");
  assert.equal(back.status(), "ready");
  assert.match(back.pages()[0].textContent, /Two/);
  assert.equal(layouts[0].cleaned, true, "the replaced layout is taken down");
  assert.equal(layouts[1].cleaned, false);

  // References read again on mount (not known yet) are not a change.
  await back.unmount();
  const reread = await mount(pathA, {
    ...inputOf(A, "Two"),
    references: null,
    images: null,
  });
  await reread.settle();
  assert.equal(
    layouts.length,
    2,
    "no layout while the references are read again",
  );
  await reread.unmount();

  // The tab closes: its pages go.
  app.modeStore.set({ openPaths: [] });
  assert.equal(layouts[1].cleaned, true, "a closed tab's pages are taken down");
});

test("the memory is per account, bounded and dropped when the document goes", async () => {
  const { createPageMemory, pagedInputsOf } = app.pageMemory;
  const open = { paths: ["a", "b", "c"] };
  let who = "alice";
  const memory = createPageMemory({
    openPaths: () => open.paths,
    account: () => who,
    limit: 2,
  });
  const fake = () => {
    const record = { cleaned: 0, styles: [] };
    return {
      record,
      layout: {
        pages: [],
        cleanup() {
          record.cleaned += 1;
        },
        showStyles(shown) {
          record.styles.push(shown);
        },
      },
    };
  };
  const inputs = pagedInputsOf(inputOf(A, "x"), 0);
  const a = fake();
  assert.equal(memory.keep("a", { layout: a.layout, inputs }), true);
  assert.equal(
    memory.hide(a.layout),
    true,
    "kept: the view does not clean it up",
  );
  assert.equal(memory.recall("a")?.layout, a.layout);
  who = "bob";
  assert.equal(memory.recall("a"), null, "another account finds nothing");
  const b = fake();
  memory.keep("b", { layout: b.layout, inputs });
  assert.equal(
    a.record.cleaned,
    1,
    "a new account takes the old one's pages down",
  );
  memory.hide(b.layout);
  const c = fake();
  const d = fake();
  memory.keep("c", { layout: c.layout, inputs });
  memory.hide(c.layout);
  open.paths = ["a", "b", "c", "d"];
  memory.keep("d", { layout: d.layout, inputs });
  assert.equal(b.record.cleaned, 1, "the oldest goes past the limit");
  assert.equal(memory.recall("b"), null);
  memory.forget("d");
  assert.equal(d.record.cleaned, 1, "a trashed document's pages go");
  assert.equal(
    memory.hide(d.layout),
    false,
    "then the view cleans up nothing kept",
  );
  who = null;
  assert.equal(memory.recall("c"), null, "signed out: nothing");
  assert.equal(memory.keep("c", { layout: fake().layout, inputs }), false);
  memory.clear();
  assert.equal(c.record.cleaned, 1, "clearing takes every kept layout down");
});

test("pages laid out before the references were known are laid out again once they arrive", () => {
  const { pagedInputsOf, samePagedInputs } = app.pageMemory;
  const withRefs = pagedInputsOf(inputOf(A, "x"), 0);
  const pending = pagedInputsOf(
    { ...inputOf(A, "x"), references: null, images: null },
    0,
  );
  assert.equal(
    samePagedInputs(withRefs, pagedInputsOf(inputOf(A, "x"), 0)),
    true,
  );
  assert.equal(
    samePagedInputs(withRefs, pending),
    true,
    "not known yet: no change",
  );
  assert.equal(samePagedInputs(pending, withRefs), false);
  assert.equal(
    samePagedInputs(withRefs, pagedInputsOf(inputOf(A, "x"), 1)),
    false,
    "a design change",
  );
  assert.equal(
    samePagedInputs(withRefs, pagedInputsOf(inputOf(A, "y"), 0)),
    false,
  );
  assert.equal(samePagedInputs(null, withRefs), false);
});
