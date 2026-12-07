/**
 * DG-534 (Whiteboards product call 2026-12-06): opening another document while the one before
 * holds edits that could not be saved behaves the same for every kind. The new page says the
 * earlier document's changes are not saved, with "Back to …" and "Discard changes and open"
 * (the `UnsavedEditsError` rule in `src/managed/document-view.tsx`), and the bar above it belongs
 * to the new route: it never shows the earlier document's Edit state (its Done).
 *
 * The real page (`ManagedDocumentPage`, keyed by its document as `app.tsx` mounts it) and the
 * real top bar are mounted in jsdom at desktop width over a stubbed `fetch`; every save answers
 * 500, so the first document's edits stay unsaved.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  globalThis[key] = window[key].bind(window);
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.FocusEvent = window.FocusEvent;
globalThis.AbortController = window.AbortController;
globalThis.AbortSignal = window.AbortSignal;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS ??= {
  escape: (value) => value.replace(/["\\]/g, "\\$&"),
  supports: () => false,
};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// Desktop width: a whiteboard is edited on a larger screen. A test may ask for a phone (a
// diagram's page then draws its canvas alone, without the desktop split's measured panels,
// which jsdom cannot measure).
let phone = false;
Object.defineProperty(window, "innerWidth", {
  get: () => (phone ? 390 : 1280),
  configurable: true,
});
window.matchMedia = (query) => ({
  matches: phone && /max-width/.test(query),
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 1200,
  bottom: 800,
  width: 1200,
  height: 800,
});
// No canvas in jsdom. The page's source editor (Monaco, for the diagram case) draws its rulers
// on a 2D context on animation frames, also after the page unmounts, and probes a context's
// pixel ratio without a null check, so every canvas gets an inert context: drawing calls do
// nothing, an image buffer is plain bytes, and the dot paper's halo mask is an empty image.
const inertContext = new Proxy(
  {},
  {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === "symbol" || /PixelRatio$/.test(key)) return undefined;
      if (key === "createImageData")
        return (width, height) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        });
      if (key === "measureText") return () => ({ width: 0 });
      return () => {};
    },
  },
);
window.HTMLCanvasElement.prototype.getContext = () => inertContext;
window.HTMLCanvasElement.prototype.toDataURL = () => "data:,";
// Monaco (the source editor, imported by the page) probes this when it loads.
window.document.queryCommandSupported ??= () => false;
globalThis.BroadcastChannel = window.BroadcastChannel = class {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
  }
  postMessage() {}
  close() {}
};
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "open-another-document-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0open-another-css" : null),
  load: (id) => (id === "\0open-another-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
// The tab's one change stream reconnects on its own; it stops with the tests.
after(() => ui.tabChangeStream.stop());
// The source editor's own interval runs on the window's timers: they end with the window, once
// its last drawing work has run.
after(async () => {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  window.close();
});
const ui = await server.ssrLoadModule(
  "/scripts/tests/helpers/open-another-document-entry.ts",
);
ui.setManagedRoutes(true);
const { documentBody, managedSession, revision, YAML } =
  await import("./helpers/managed-ui-fixtures.mjs");

const BOARD = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/** The stubbed server's documents, by ID; a save to any of them answers 500. */
const documents = new Map();
const saves = [];
function onServer(kind, title, yaml) {
  const head = revision({ yaml });
  const body = documentBody({ kind, title, headRevisionId: head.id });
  head.documentId = body.id;
  documents.set(body.id, { body, head });
  // The library lists it, so the page knows its kind before the document reads.
  const listed = [...documents.values()].map(({ body: d }) => ({
    id: d.id,
    kind: d.kind,
    title: d.title,
    folderId: d.folderId,
  }));
  ui.managedNavStore.set({
    documents: { listed: { status: "ready", items: listed, cursor: null } },
  });
  return body;
}
globalThis.fetch = window.fetch = async (url, init = {}) => {
  const address = String(url);
  const method = init.method ?? "GET";
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  if (address === "/api/auth/csrf") return json(200, { token: "c".repeat(43) });
  const match = /^\/api\/v1\/documents\/([0-9a-f-]{36})(.*)$/.exec(address);
  const stored = match ? documents.get(match[1]) : undefined;
  if (stored) {
    const rest = match[2];
    if (method === "POST" && rest === "/revisions") {
      saves.push(match[1]);
      return json(500, {
        error: { code: "internal", message: "Not stored." },
      });
    }
    if (method === "GET" && rest === "")
      return json(200, stored.body, { ETag: `"${stored.body.version}"` });
    if (method === "GET" && rest === `/revisions/${stored.head.id}`)
      return json(200, stored.head);
  }
  return json(403, {
    error: { code: "forbidden", message: "Not in this test." },
  });
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(ready, what) {
  for (let turn = 0; turn < 500; turn++) {
    if (ready()) return;
    await wait(10);
  }
  assert.fail(`never reached: ${what}`);
}
const $ = (selector) => document.querySelector(selector);

const mounted = [];
afterEach(async () => {
  await wait(50);
  for (const unmount of mounted.splice(0)) unmount();
  // The refused edits go with the test: no save loop keeps retrying them.
  ui.managedEditing().discard();
  ui.modeStore.set({ modes: {}, locks: {} });
  phone = false;
  saves.length = 0;
});

/** The app's shell for one document route: the bar, and the page keyed by its document. */
function mountShell() {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  mounted.push(() => {
    tree.unmount();
    host.remove();
  });
  return (id) => {
    window.history.replaceState(
      null,
      "",
      ui.toHash({ kind: "doc", path: ui.managedPath(id) }),
    );
    window.dispatchEvent(
      new window.HashChangeEvent("hashchange", {
        oldURL: window.location.href,
        newURL: window.location.href,
      }),
    );
    tree.render(
      h(
        ui.GateSessionProvider,
        { value: managedSession() },
        h(
          ui.ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(
            ui.SidebarProvider,
            null,
            h(ui.TopBar),
            h(ui.ManagedDocumentPage, { key: id, id }),
          ),
        ),
      ),
    );
  };
}

/** Presses a key on the focused editor (or the target), as the keyboard would. */
function press(target, key, { mod = false } = {}) {
  target.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key,
      metaKey: mod,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/** The bar's Edit control: its words (Done in Edit), or null when the bar draws none. */
function barToggle() {
  const toggle = $('[data-slot="managed-document-edit"]');
  if (!toggle) return null;
  return toggle.textContent.trim() || toggle.getAttribute("aria-label");
}

/** The cover a page draws in place of its body (the unsaved-elsewhere page), as text. */
const cover = () => $('[data-slot="managed-document-cover"]');

/** Waits for the next page's verdict: held by the earlier document's unsaved edits. */
async function heldBy(title) {
  await until(
    () =>
      cover()?.textContent.includes(`Your changes to “${title}” are not saved`),
    `the page held by ${title}'s unsaved edits`,
  );
}

/** The page's own buttons in its cover, by their words. */
const coverButton = (name) =>
  [...(cover()?.querySelectorAll("button") ?? [])].find(
    (b) => b.textContent.trim() === name,
  );

test("a whiteboard left with a failed save: the next whiteboard's page says so, and the bar is the next board's, not the earlier Done", async () => {
  const a = onServer("whiteboard", "Ingest review", BOARD);
  const b = onServer("whiteboard", "Release board", BOARD);
  const show = mountShell();
  show(a.id);
  await until(
    () => ui.diagramStore.get().path === ui.managedPath(a.id),
    "board A open",
  );
  ui.modeActions.setMode("edit");
  const editor = () => $('[data-slot="whiteboard-editor"]');
  await until(() => Boolean(editor()), "board A's editor");
  assert.equal(barToggle(), "Done", "A in Edit: the bar's Done");
  const before = ui.markdownTextStore.get().text;
  press(editor(), "a", { mod: true });
  press(editor(), "ArrowRight");
  assert.notEqual(ui.markdownTextStore.get().text, before, "A was edited");
  await until(() => saves.length > 0, "A's autosave, refused");

  show(b.id);
  await heldBy("Ingest review");
  // B's area: the page that says A's changes are not saved, with its two ways on.
  const page = $('[data-slot="whiteboard-page"]');
  assert.ok(page?.contains(cover()), "the notice draws in B's whiteboard area");
  assert.ok(coverButton("Back to Ingest review"), "Back to Ingest review");
  assert.ok(
    coverButton("Discard changes and open"),
    "Discard changes and open",
  );
  assert.equal(editor(), null, "B draws no editor on A's edits");
  // The bar is B's: never A's Done on B's route.
  assert.notEqual(barToggle(), "Done", "B's bar shows no Done of A's");
  assert.equal(barToggle(), "Edit", "B's bar offers Edit");

  // Discarding A's edits opens B as itself: its board in view mode, the bar still B's.
  coverButton("Discard changes and open").click();
  await until(
    () => ui.diagramStore.get().path === ui.managedPath(b.id) && !cover(),
    "board B open",
  );
  assert.ok($('[data-slot="whiteboard-view"]'), "B's board shows");
  assert.equal(barToggle(), "Edit", "B in view mode: the bar's Edit");
});

test("a diagram left with a failed save does the same: the next diagram's page says so, and the bar is not the earlier Done", async () => {
  phone = true;
  const a = onServer("diagram", "Payments platform", YAML);
  const b = onServer("diagram", "Ledger", YAML);
  const show = mountShell();
  show(a.id);
  await until(
    () => ui.diagramStore.get().path === ui.managedPath(a.id),
    "diagram A open",
  );
  ui.modeActions.setMode("edit");
  await until(() => barToggle() === "Done", "diagram A in Edit");
  ui.diagramActions.setText(`${YAML}\n# An edit that cannot be saved.\n`);
  await until(() => saves.length > 0, "A's autosave, refused");

  show(b.id);
  await heldBy("Payments platform");
  assert.ok(
    coverButton("Back to Payments platform"),
    "Back to Payments platform",
  );
  assert.ok(
    coverButton("Discard changes and open"),
    "Discard changes and open",
  );
  assert.notEqual(barToggle(), "Done", "B's bar shows no Done of A's");
  assert.equal(barToggle(), "Edit", "B's bar offers Edit");
});
