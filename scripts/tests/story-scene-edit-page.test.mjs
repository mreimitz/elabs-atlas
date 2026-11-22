/**
 * DG-364: Edit from a scene opens that scene in the slide editor; Done returns to the same scene.
 *
 * The reader (`#story/<id>/<scene>`) and the story's document page (`#m/doc/<id>&edit-story`)
 * are one mounted page: `app.tsx` renders `ManagedDocumentPage` with the same key inside the same
 * shell for both routes, so "Edit this slide" (E) arrives as a route change on a page that is
 * already open, never as a fresh mount. The page once decided whether to open the editor only
 * from the route it mounted with, so the request was dropped and the story stayed in reading.
 *
 * The real page is mounted in jsdom over a stubbed `fetch`, behind a route switch that keeps it
 * mounted across both routes exactly as `app.tsx` does.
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
// A phone: the page draws one pane at a time, without the desktop split's measured panels.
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

const { act, createElement: h, useEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "story-scene-edit-page-no-css",
  enforce: "pre",
  resolveId: (id) =>
    id.endsWith(".css") ? "\0story-scene-edit-page-css" : null,
  load: (id) =>
    id === "\0story-scene-edit-page-css" ? "export default '';" : null,
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => {
  server.close();
  // The editor's timers would keep the test process alive.
  window.close();
});
const { ManagedDocumentPage, GateSessionProvider, managedPath } =
  await server.ssrLoadModule(
    "/scripts/tests/helpers/story-scene-page-entry.ts",
  );
const { parseRoute, setManagedRoutes } = await server.ssrLoadModule(
  "/src/routes/use-hash.ts",
);
const { modeStore, modeActions } = await server.ssrLoadModule(
  "/src/shell/mode-store.ts",
);
const { storyEditorStore } = await server.ssrLoadModule(
  "/src/story-editor/store.ts",
);
const { editSceneFromPlayer } = await server.ssrLoadModule(
  "/src/story-player/page/story-scene-edit.ts",
);
const { documentBody, managedSession, revision } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const ID = "11111111-1111-4111-8111-111111111111";
const HEAD = "44444444-4444-4444-8444-444444444444";
const PATH = managedPath(ID);
const STORY_TEXT = [
  "---",
  "title: A story",
  "---",
  "",
  "# Two parts",
  "",
  "---",
  "",
  "# Second slide",
  "",
].join("\n");
const MANIFEST = {
  story: ID,
  title: "A story",
  revisionId: HEAD,
  scenes: [
    { id: "s-boxes", status: "restricted", fallback: "Two parts" },
    { id: "s-two", status: "restricted", fallback: "Second slide" },
  ],
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      stops: ["s-boxes", "s-two"],
    },
  ],
  connections: [],
  sections: [],
};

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
  return json(403, {
    error: { code: "forbidden", message: "Not in this test." },
  });
};

/** Real time, outside `act`: the page settles through effects and hash changes. */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(ready, what) {
  for (let turn = 0; turn < 500; turn++) {
    if (ready()) return;
    await wait(10);
  }
  assert.fail(`never reached: ${what}`);
}

/**
 * The two routes as `app.tsx` renders them: the same page, with the same key, in the same
 * place, so React keeps it mounted when the address changes between them.
 *
 * As in the app, the shell's route listens to the address before the page mounts (the shell is
 * up before the page has loaded). A browser runs a microtask checkpoint after each `hashchange`
 * listener, and React renders a discrete event's update in a microtask, so the shell draws the
 * new route while the page's own copy of the hash still holds the old one. jsdom runs every
 * listener before any microtask; `flushSync` in the shell's listener draws at the browser's
 * moment instead.
 */
function Routes() {
  const [hash, setHash] = useState(() => window.location.hash);
  const [shellUp, setShellUp] = useState(false);
  useEffect(() => {
    const onHashChange = () => flushSync(() => setHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    setShellUp(true);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  if (!shellUp) return null;
  const route = parseRoute(hash);
  if (route.kind === "story")
    return h(ManagedDocumentPage, {
      key: route.id,
      id: route.id,
      storyRoute: route,
    });
  if (route.kind === "doc" && route.path === PATH)
    return h(ManagedDocumentPage, { key: ID, id: ID });
  return null;
}

async function mount(hash) {
  setManagedRoutes(true);
  window.history.replaceState(null, "", hash);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () =>
    tree.render(
      h(
        GateSessionProvider,
        { value: managedSession() },
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(Routes),
        ),
      ),
    ),
  );
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  return () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    tree.unmount();
    host.remove();
  };
}

const modeOf = () => modeStore.get().modes[PATH] ?? "view";
/** Each test starts reading, on no slide. */
function reset() {
  modeStore.set({ modes: {} });
  storyEditorStore.set({ stories: {}, surface: "slides" });
}
const presented = () => storyEditorStore.get().stories[PATH]?.presented.slideId;

test("Edit this slide on a reader that is already open opens that slide in the slide editor", async () => {
  reset();
  const unmount = await mount(`#story/${ID}/s-two`);
  try {
    await until(
      () => Boolean(document.querySelector('[data-slot="story-page"]')),
      "the reader at the second slide",
    );
    // What the player's "Edit this slide" (E) does: record the scene, go to the authoring address.
    editSceneFromPlayer(
      ID,
      { sceneId: "s-two", editor: "slide", at: "s-two" },
      `#m/doc/${ID}&edit-story`,
    );
    await until(() => modeOf() === "edit", "the story in edit mode");
    assert.equal(storyEditorStore.get().surface, "slides");
    assert.equal(presented(), "s-two");
    assert.match(window.location.hash, /^#m\/doc\/.*&edit-story/);
    // Done reads the story at the slide it came from, not the storyline page.
    modeActions.setMode("view");
    await until(
      () => window.location.hash.startsWith(`#story/${ID}/s-two`),
      `the reader back at the second slide (at ${window.location.hash})`,
    );
    assert.equal(modeOf(), "view");
  } finally {
    unmount();
  }
});
