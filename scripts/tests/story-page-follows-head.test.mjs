/**
 * DG-432 (RS-37 contract R): an open story page that shows the story's head revision reads the
 * story again when a new head is saved (through MCP, say), as other documents do; a page
 * pinned to a revision (`&revision=`) or showing a publication stays as it is.
 *
 * The story page (`ManagedDocumentPage` with a story route, `src/managed/document-view.tsx`)
 * holds the story's text in the Markdown store, and a diagram scene on screen
 * (`src/story-player/adapters/canvas-scene.tsx`) holds the shared diagram store with its own
 * drawing. The page's follower once applied a new head only while the diagram store held the
 * page's own path, so a story page on a diagram scene never took a new head.
 *
 * The real page, story route, hosted scene sources and canvas adapter are mounted in jsdom over
 * a stubbed `fetch`, at phone width (the canvas alone, without the desktop split's measured
 * panels); `requestDocumentRefresh` stands in for the change stream's `document.changed`.
 *
 * The cases on switching between the story page and its document page open the change stream
 * itself: one mounted page serves both addresses, each switch stops its follower and starts
 * another, and a check asked for before the switch must be made after it.
 */
import assert from "node:assert/strict";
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
// Node's BroadcastChannel dispatches a Node `MessageEvent`, which jsdom's `Event` global
// rejects; Present's presenter session talks to no audience window here.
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
const { flushSync } = await import("react-dom");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "story-page-follows-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-page-follows-css" : null),
  load: (id) =>
    id === "\0story-page-follows-css" ? "export default '';" : null,
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const {
  ManagedDocumentPage,
  requestDocumentRefresh,
  GateSessionProvider,
  diagramStore,
  markdownTextStore,
  managedPath,
  tabChangeStream,
  STREAM_IDLE_CLOSE_MS,
  modeStore,
} = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-page-follows-entry.ts",
);
const { documentBody, managedSession, revision, YAML } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { publishedBody, renderSnapshot } =
  await import("./helpers/managed-ui-collab-fixtures.mjs");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const DIAGRAM = "55555555-5555-4555-8555-555555555555";
const DIAGRAM_HEAD = "66666666-6666-4666-8666-666666666666";
const STORY_TEXT = "---\ntitle: A story\n---\n\n# Market\n";
const SAVED_TEXT = "---\ntitle: A story\n---\n\n# Market\n\n# Later\n";

/** The story's manifest at one version: the diagram scene, then a scene the reader sees as text. */
function manifestOf(story, { revisionId, publicationId, title, extra }) {
  return {
    story,
    title: "A story",
    revisionId,
    ...(publicationId ? { publicationId } : {}),
    scenes: [
      {
        id: "sc-market",
        status: "ok",
        type: "diagram",
        title,
        capabilities: ["show"],
        documentId: DIAGRAM,
        revisionId: DIAGRAM_HEAD,
      },
      { id: "s-b", status: "restricted", fallback: "Second scene text" },
      ...(extra
        ? [{ id: "s-c", status: "restricted", fallback: "Third scene text" }]
        : []),
    ],
    routes: [
      {
        id: "rt-main",
        title: "Main",
        default: true,
        stops: ["sc-market", "s-b", ...(extra ? ["s-c"] : [])],
      },
    ],
    connections: [],
    sections: [],
  };
}

/**
 * One story on the stubbed server. `save()` moves its head to a new revision, as an MCP save
 * does; its publication (when it has one) does not move.
 */
function storyOnServer(n, { published = false } = {}) {
  const hex = String(n).repeat(8);
  const id = `${hex}-1111-4111-8111-111111111111`;
  const heads = [
    `${hex}-4444-4444-8444-444444444444`,
    `${hex}-7777-4777-8777-777777777777`,
  ];
  const publication = published
    ? publishedBody({ id, kind: "story", title: "A story", yaml: STORY_TEXT })
    : null;
  const story = {
    id,
    heads,
    version: 0,
    manifestReads: 0,
    /** Reads of the story's head (`GET /documents/<id>`), and a promise they wait for. */
    headReads: 0,
    /**
     * Those of them sent with an abort signal: the page's opening read and the follower's
     * checks. "Open in studio" asks for the same address without one.
     */
    signalledReads: 0,
    held: null,
    publication,
    save() {
      story.version = 1;
    },
    head: () => heads[story.version],
  };
  return story;
}

const stories = new Map();
/** The change stream: refused (403) until a test opens it. */
const changes = {
  open: false,
  controller: null,
  /** Sends `document.changed`; resolves once every listener on the page has heard it. */
  async changed(documentId) {
    const heard = new Promise((resolve) => {
      const release = tabChangeStream.on("document.changed", () => {
        release();
        resolve();
      });
    });
    const data = JSON.stringify({
      id: "event-1",
      type: "document.changed",
      resourceId: documentId,
      occurredAt: "2026-10-01T09:30:00.000Z",
      requestId: "req-1",
    });
    changes.controller.enqueue(
      new TextEncoder().encode(`event: document.changed\ndata: ${data}\n\n`),
    );
    await heard;
  },
};
/** Waits for `held`, or fails as `fetch` does when the page gives the read up. */
const heldOrAborted = (held, signal) =>
  new Promise((resolve, reject) => {
    signal?.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError")),
    );
    void held.then(resolve);
  });
globalThis.fetch = window.fetch = async (url, init) => {
  const address = String(url);
  if (changes.open && address === "/api/v1/events")
    return new Response(
      new ReadableStream({
        start(controller) {
          changes.controller = controller;
          controller.enqueue(new TextEncoder().encode(": open\n\n"));
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  const match = /^\/api\/v1\/(documents|stories)\/([0-9a-f-]{36})(.*)$/.exec(
    address,
  );
  if (
    match &&
    match[2] === DIAGRAM &&
    match[3] === `/revisions/${DIAGRAM_HEAD}`
  )
    return json(
      200,
      revision({ id: DIAGRAM_HEAD, documentId: DIAGRAM, yaml: YAML }),
    );
  const story = match ? stories.get(match[2]) : undefined;
  if (story) {
    const [, collection, id, rest] = match;
    if (collection === "documents" && rest === "") {
      story.headReads += 1;
      if (init?.signal) story.signalledReads += 1;
      if (story.held) await heldOrAborted(story.held, init?.signal);
    }
    const head = story.head();
    const saved = story.version === 1;
    if (collection === "stories" && rest.startsWith("/manifest")) {
      story.manifestReads += 1;
      // `view` is left out for the server's default, `publication-live`.
      const view =
        new URLSearchParams(rest.split("?")[1] ?? "").get("view") ??
        "publication-live";
      if (view.startsWith("publication-") && story.publication)
        return json(
          200,
          manifestOf(id, {
            revisionId: story.publication.publication.revisionId,
            publicationId: story.publication.publication.id,
            title: "Published market",
          }),
        );
      return json(
        200,
        manifestOf(id, {
          revisionId: head,
          title: saved ? "Saved market" : "First market",
          extra: saved,
        }),
      );
    }
    if (rest === "")
      return json(
        200,
        documentBody({
          id,
          kind: "story",
          title: "A story",
          headRevisionId: head,
          version: String(4 + story.version),
        }),
        { ETag: `"${4 + story.version}"` },
      );
    if (rest === "/published" && story.publication)
      return json(200, story.publication);
    for (const [index, revisionId] of story.heads.entries()) {
      if (index > story.version) break;
      if (rest === `/revisions/${revisionId}`)
        return json(
          200,
          revision({
            id: revisionId,
            documentId: id,
            yaml: index === 0 ? STORY_TEXT : SAVED_TEXT,
          }),
        );
      if (rest === `/revisions/${revisionId}/snapshot`)
        return json(
          200,
          renderSnapshot(index === 0 ? STORY_TEXT : SAVED_TEXT, {
            root: {
              ...renderSnapshot().root,
              revisionId,
              yaml: index === 0 ? STORY_TEXT : SAVED_TEXT,
            },
          }),
        );
    }
  }
  return json(403, {
    error: { code: "forbidden", message: "Not in this test." },
  });
};

/**
 * Real time, outside `act`: the story page reads and draws in steps `act` cannot drain at once.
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
const shows = (words) => document.body.textContent.includes(words);

/** Each test's page goes when the test ends, a failed one too (its follower stops with it). */
const mounted = [];
afterEach(async () => {
  // After the page's own work settles: an unmount during a render would race it.
  await wait(50);
  for (const unmount of mounted.splice(0)) unmount();
});

const EXPLORE_SCENE = '[data-slot="explore-scene"][data-scene="sc-market"]';
const PRESENT_SCENE = '[data-slot="presenter-view"][data-scene="sc-market"]';

/**
 * Mounts the story page at the diagram scene; resolves once that scene is on screen, with a
 * function that renders the same mounted page for another address, session or document.
 */
async function openStoryPage(story, storyRoute, scene = EXPLORE_SCENE) {
  stories.set(story.id, story);
  window.history.replaceState(
    null,
    "",
    `#story/${story.id}/sc-market${storyRoute.present ? "&present" : ""}`,
  );
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  mounted.push(() => {
    tree.unmount();
    host.remove();
  });
  /** `away`: the page is gone (its tab shows something else); the next render mounts it. */
  const page = ({ id = story.id, session, route, away }) =>
    h(
      GateSessionProvider,
      { value: session },
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        away
          ? null
          : h(ManagedDocumentPage, {
              id,
              ...(route ? { storyRoute: route } : {}),
            }),
      ),
    );
  const reading = {
    session: managedSession(),
    route: { kind: "story", id: story.id, at: "sc-market", ...storyRoute },
  };
  // Real time, not `act`: the page reads and draws in steps whose queue `act` would wait on.
  tree.render(page(reading));
  await until(
    () => diagramStore.get().path === managedPath(DIAGRAM) && Boolean($(scene)),
    "the story page on its diagram scene",
  );
  // The story's own text stays where the page keeps it; the scene holds the diagram store.
  assert.equal(markdownTextStore.get().path, managedPath(story.id));
  // At once, effects included: no timer or answer comes between the old follower and the new.
  return (change) =>
    flushSync(() => tree.render(page({ ...reading, ...change })));
}

test("an open story page shows a newly saved head and stays on the slide it shows", async () => {
  const story = storyOnServer(1);
  await openStoryPage(story, {});
  assert.equal(shows("First market"), true, "the story as first read");
  story.save();
  requestDocumentRefresh();
  await until(() => shows("Saved market"), "the newly saved story");
  assert.equal(shows("First market"), false, "the old slides went");
  await until(
    () => Boolean($('[data-slot="explore-scene"][data-scene="sc-market"]')),
    "the same slide after the new head",
  );
  assert.equal(
    $('[data-slot="story-route"][data-state="failed"]') === null,
    true,
    "the new head reads without an error",
  );
  // The page holds the new text; the scene on screen drew its diagram again.
  assert.equal(markdownTextStore.get().text, SAVED_TEXT);
  assert.equal(markdownTextStore.get().path, managedPath(story.id));
  await until(
    () => diagramStore.get().path === managedPath(DIAGRAM),
    "the diagram scene's drawing in the diagram store",
  );
});

test("a story page pinned to a revision stays on that revision", async () => {
  const story = storyOnServer(2);
  await openStoryPage(story, {
    view: "revision-live",
    revision: story.heads[0],
  });
  assert.equal(shows("First market"), true, "the pinned revision");
  const reads = story.manifestReads;
  story.save();
  requestDocumentRefresh();
  await wait(500);
  assert.equal(story.manifestReads, reads, "the story was not read again");
  assert.equal(shows("First market"), true, "the pinned revision stays");
  assert.equal(shows("Saved market"), false, "the new head is not shown");
  assert.equal(
    Boolean($('[data-slot="explore-scene"][data-scene="sc-market"]')),
    true,
    "the same slide",
  );
  // The scene's drawing was left alone.
  assert.equal(diagramStore.get().path, managedPath(DIAGRAM));
});

test("a published story page stays on its publication", async () => {
  const story = storyOnServer(3, { published: true });
  await openStoryPage(story, { view: "publication-live" });
  assert.equal(shows("Published market"), true, "the publication");
  const reads = story.manifestReads;
  story.save();
  requestDocumentRefresh();
  await wait(500);
  assert.equal(story.manifestReads, reads, "the story was not read again");
  assert.equal(shows("Published market"), true, "the publication stays");
  assert.equal(shows("Saved market"), false, "the new head is not shown");
  assert.equal(diagramStore.get().path, managedPath(DIAGRAM));
});

test("Present on the head revision shows a newly saved head on the same slide", async () => {
  const story = storyOnServer(4);
  await openStoryPage(story, { present: true }, PRESENT_SCENE);
  assert.equal(shows("First market"), true, "the story as first read");
  story.save();
  requestDocumentRefresh();
  await until(() => shows("Saved market"), "the newly saved story");
  assert.equal(shows("First market"), false, "the old slides went");
  await until(() => Boolean($(PRESENT_SCENE)), "the same slide in Present");
  assert.equal(
    $('[data-slot="story-route"][data-state="failed"]') === null,
    true,
    "the new head reads without an error",
  );
});

/** The story page with the change stream up and nothing left to read. */
async function openFollowedStory(n) {
  if (!changes.open) {
    // The refused stream of the cases above closes first; the next page opens a new one.
    await wait(STREAM_IDLE_CLOSE_MS + 200);
    changes.open = true;
  }
  const story = storyOnServer(n);
  // Its tab is open, as in the app: each switch then shows the page's remembered copy, and only
  // the follower can bring a newer head. Without the tab the switch would read the story anew.
  modeStore.set({ openPaths: [managedPath(story.id)] });
  // The address the page gives itself once the story shows names its view.
  const render = await openStoryPage(story, { view: "revision-live" });
  await until(() => tabChangeStream.up(), "the change stream");
  await wait(300);
  return {
    story,
    reads: story.headReads,
    /** The signalled reads so far: after the page opened, only the follower adds one. */
    checked: story.signalledReads,
    render,
    toDocument: () => render({ route: undefined }),
    toStory: () => render({}),
    leave: () => render({ away: true }),
    /** Holds every read of the head from now on; returns their release. */
    hold() {
      let release;
      story.held = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        story.held = null;
        release();
      };
    },
  };
}
const holdsSaved = () => markdownTextStore.get().text === SAVED_TEXT;

test("a change event just before the switch to the document page is checked once after it", async () => {
  const { story, reads, toDocument } = await openFollowedStory(5);
  story.save();
  await changes.changed(story.id);
  assert.equal(story.headReads, reads, "the event's check has not started");
  toDocument();
  await until(holdsSaved, "the new head on the document page");
  await wait(500);
  assert.equal(story.headReads, reads + 1, "checked exactly once");
});

test("a check the switch interrupts is made again, until one succeeds", async () => {
  const { story, reads, toDocument, toStory, hold } =
    await openFollowedStory(6);
  const release = hold();
  story.save();
  await changes.changed(story.id);
  await until(() => story.headReads === reads + 1, "the event's check");
  // Two quick switches: the check each new follower starts is cut off by the next.
  toDocument();
  await until(() => story.headReads === reads + 2, "the document page's check");
  toStory();
  await until(() => story.headReads === reads + 3, "the story page's check");
  release();
  await until(() => shows("Saved market"), "the newly saved story");
  await wait(500);
  assert.equal(
    story.headReads,
    reads + 3,
    "no check after the one that succeeded",
  );
  toDocument();
  await wait(500);
  assert.equal(story.headReads, reads + 3, "the debt is paid");
});

test("switching with nothing owed reads nothing", async () => {
  const { story, reads, toDocument, toStory } = await openFollowedStory(7);
  toDocument();
  await wait(300);
  toStory();
  await wait(300);
  assert.equal(story.headReads, reads);
});

test("an owed check is not carried to another session", async () => {
  const { story, reads, checked, render, hold } = await openFollowedStory(8);
  const release = hold();
  story.save();
  await changes.changed(story.id);
  await until(() => story.headReads === reads + 1, "the event's check");
  const other = managedSession();
  other.subject = { ...other.subject, id: DIAGRAM, displayName: "Another" };
  render({ session: other });
  release();
  await wait(500);
  assert.equal(
    story.signalledReads,
    checked + 1,
    "the new session's follower read nothing",
  );
  assert.equal(holdsSaved(), false);
});

test("a page shown again from memory checks the head exactly once", async () => {
  const { story, reads, checked, leave, toStory } =
    await openFollowedStory("b");
  leave();
  await wait(100);
  // Saved while the page was away: it heard no event.
  story.save();
  toStory();
  await until(() => shows("Saved market"), "the newly saved story");
  // Longer than the first retry of a check the page could not take.
  await wait(2500);
  assert.equal(story.signalledReads, checked + 1, "checked exactly once");
  assert.equal(story.headReads, reads + 1, "and the head read by nothing else");
});

test("an owed check is not carried to another document", async () => {
  const { story, reads, render, hold } = await openFollowedStory(9);
  const next = storyOnServer("a");
  stories.set(next.id, next);
  const release = hold();
  story.save();
  await changes.changed(story.id);
  await until(() => story.headReads === reads + 1, "the event's check");
  render({ id: next.id, route: undefined });
  await until(
    () => markdownTextStore.get().path === managedPath(next.id),
    "the other document",
  );
  release();
  await wait(500);
  assert.equal(next.headReads, 1, "read by its own opening only");
  assert.equal(story.headReads, reads + 1);
});
