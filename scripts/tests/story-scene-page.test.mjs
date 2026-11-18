/**
 * DG-359: a hosted story opened at a diagram scene (`#story/<id>/<scene>`) shows that scene.
 *
 * The story page (`ManagedDocumentPage` with a story route, `src/managed/document-view.tsx`)
 * holds the story's text in the Markdown store; the diagram scene adapter
 * (`src/story-player/adapters/canvas-scene.tsx`) loads its drawing into the shared diagram
 * store. The page once decided whether its document was shown from the diagram store's path,
 * so the scene's own drawing covered the story with "Opening the story…" for good.
 *
 * The real page, story route, hosted scene sources and canvas adapter are mounted in jsdom over
 * a stubbed `fetch`, at phone width (the canvas alone, without the desktop split's measured
 * panels).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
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
// A phone: the page draws its canvas alone, without the desktop split's measured panels.
Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
window.matchMedia = (query) => ({
  matches: /max-width/.test(query),
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
// Monaco (the source editor, imported by the page) probes this when it loads.
window.document.queryCommandSupported ??= () => false;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "story-scene-page-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-scene-page-css" : null),
  load: (id) => (id === "\0story-scene-page-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const {
  ManagedDocumentPage,
  GateSessionProvider,
  diagramStore,
  markdownTextStore,
  managedPath,
} = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-scene-page-entry.ts",
);
const { documentBody, managedSession, revision, YAML } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const ID = "11111111-1111-4111-8111-111111111111";
const HEAD = "44444444-4444-4444-8444-444444444444";
const DIAGRAM = "55555555-5555-4555-8555-555555555555";
const DIAGRAM_HEAD = "66666666-6666-4666-8666-666666666666";
const STORY_TEXT = "---\ntitle: A story\n---\n\n# Market\n";
const MANIFEST = {
  story: ID,
  title: "A story",
  revisionId: HEAD,
  scenes: [
    {
      id: "sc-market",
      status: "ok",
      type: "diagram",
      title: "The market",
      capabilities: ["show"],
      documentId: DIAGRAM,
      revisionId: DIAGRAM_HEAD,
    },
    { id: "s-b", status: "restricted", fallback: "Second scene text" },
  ],
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      stops: ["sc-market", "s-b"],
    },
  ],
  connections: [],
  sections: [],
};

/** The story, its head revision, its manifest and the diagram scene's revision; else refused. */
const diagramReads = [];
globalThis.fetch = window.fetch = async (url) => {
  const address = String(url);
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  if (address.startsWith(`/api/v1/stories/${ID}/manifest`))
    return json(200, MANIFEST);
  if (address === `/api/v1/documents/${ID}`)
    return json(
      200,
      documentBody({
        id: ID,
        kind: "story",
        title: "A story",
        headRevisionId: HEAD,
      }),
      { ETag: '"4"' },
    );
  if (address === `/api/v1/documents/${ID}/revisions/${HEAD}`)
    return json(200, revision({ id: HEAD, documentId: ID, yaml: STORY_TEXT }));
  if (address === `/api/v1/documents/${DIAGRAM}/revisions/${DIAGRAM_HEAD}`) {
    diagramReads.push(address);
    return json(
      200,
      revision({ id: DIAGRAM_HEAD, documentId: DIAGRAM, yaml: YAML }),
    );
  }
  return json(403, {
    error: { code: "forbidden", message: "Not in this test." },
  });
};

/**
 * Real time, outside `act`: a page that keeps remounting its story never lets `act`'s queue
 * drain, and the test must see that rather than hang on it.
 */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(ready, what) {
  for (let turn = 0; turn < 500; turn++) {
    if (ready()) return;
    await wait(10);
  }
  assert.fail(`never reached: ${what}`);
}
const $ = (selector) => document.querySelector(selector);

test("a story opened at a diagram scene shows the scene, not the opening cover", async () => {
  window.history.replaceState(null, "", `#story/${ID}/sc-market`);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  // How often the opening cover came back after the story had been on screen.
  let storyShown = false;
  let coveredAgain = 0;
  const has = (node, slot) =>
    node.nodeType === 1 &&
    (node.matches(`[data-slot="${slot}"]`) ||
      Boolean(node.querySelector(`[data-slot="${slot}"]`)));
  const observer = new window.MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        if (has(node, "story-page")) storyShown = true;
        else if (storyShown && has(node, "managed-document-cover"))
          coveredAgain += 1;
      }
  });
  observer.observe(host, { childList: true, subtree: true });
  try {
    await act(async () =>
      tree.render(
        h(
          GateSessionProvider,
          { value: managedSession() },
          h(
            ThemeProvider,
            { storageKey: null, motionStorageKey: null },
            h(ManagedDocumentPage, {
              id: ID,
              storyRoute: { kind: "story", id: ID, at: "sc-market" },
            }),
          ),
        ),
      ),
    );
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    // The scene adapter read the drawing and put it in the shared diagram store.
    await until(
      () =>
        diagramReads.length > 0 &&
        diagramStore.get().path === managedPath(DIAGRAM),
      "the diagram scene's drawing in the diagram store",
    );
    // The story's own text stays where the page keeps it.
    assert.equal(markdownTextStore.get().path, managedPath(ID));
    // A while longer: once on screen, the story is never covered again by its scene's drawing.
    await wait(500);
    // Booleans: a failed comparison of DOM nodes would make `assert` diff two jsdom trees.
    assert.equal(
      $('[data-slot="managed-document-cover"]') === null,
      true,
      "the opening cover hides the story",
    );
    assert.equal(
      Boolean($('[data-slot="story-page"]')),
      true,
      "the story page",
    );
    assert.equal(
      Boolean($('[data-slot="explore-scene"][data-scene="sc-market"]')),
      true,
      "the diagram scene",
    );
    assert.equal(coveredAgain, 0, "the cover came back over the story");
    assert.equal(diagramStore.get().path, managedPath(DIAGRAM));
  } finally {
    observer.disconnect();
    tree.unmount();
    host.remove();
  }
});
