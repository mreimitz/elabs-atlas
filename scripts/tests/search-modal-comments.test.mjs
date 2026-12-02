// DG-486 (RS-38 contract 4 sections 5, 6 and 6a; state image 24): comment threads in the search
// window. The shipped `SearchModal` draws an answer with asset, catalog and comment hits from a
// synthetic client: the "Comments" section comes after the assets and the catalog and holds the
// comment rows only; a comment row names the anchored part (or a fallback when it has no label),
// the thread's state, its asset's folder path and its date, and marks the answer's ranges in
// its snippet as document evidence is marked; the selected thread shows in the preview with the
// same marks and the preview's Open tab; the preview reads the whole thread through the Comments panel's route
// (a synthetic `fetch`), marks the matched entry and scrolls it into view, and keeps the matched
// entry alone when the read is refused; a newer selection aborts an older read. Open lands on
// the thread's link, and Open tab adds the asset's tab behind the window, which lands on the
// thread the first time it is shown (`FindLayer`).
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { managedSession } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
for (const key of ["window", "document"]) globalThis[key] = window[key];
for (const key of [
  "HTMLElement",
  "HTMLInputElement",
  "Element",
  "Node",
  "KeyboardEvent",
  "MouseEvent",
  "PointerEvent",
  "FocusEvent",
  "Event",
  "CustomEvent",
  "UIEvent",
  "SVGElement",
  "getComputedStyle",
  "localStorage",
  "sessionStorage",
  "customElements",
  "MutationObserver",
  "DOMRect",
])
  if (window[key]) globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= function () {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-comments-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      server: { fs: { strict: false } },
    },
  )
).module;
const { act, createElement: h, createRoot } = ui;
// The hosted app's routes: `#m/doc/<id>` names the asset's tab.
ui.setManagedRoutes(true);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DOC = id(7);
const SNIPPET = "Is fifteen minutes the tested value or the target?";
const at = (word) => {
  const start = SNIPPET.indexOf(word);
  return { start, end: start + word.length };
};

const hit = (n, kind, title) => ({
  id: id(n),
  title,
  kind,
  folderId: null,
  source: "publication",
  titleMatch: true,
  titleRanges: [],
  matches: [],
  tier: 0,
  parts: [],
});
const comment = (n, extra) => ({
  threadId: id(200 + n),
  entryId: id(300 + n),
  documentId: DOC,
  documentTitle: "Hybrid architecture",
  documentKind: "doc",
  anchorLabel: null,
  status: "open",
  author: { id: id(400), displayName: "Bea Author", markerColor: 0 },
  snippet: SNIPPET,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-24T10:00:00.000Z",
  snippetRanges: [at("tested"), at("value")],
  part: null,
  link: `#m/doc/${DOC}&comment=${id(200 + n)}`,
  stage: "all",
  ...extra,
});
const ANSWER = {
  items: [
    hit(1, "doc", "Hybrid architecture"),
    hit(2, "catalog-entry", "Tested value register"),
  ],
  nextCursor: null,
  stage: "all",
  counts: { all: 2, byKind: { doc: 1, "catalog-entry": 1 } },
  comments: [
    comment(1, {
      folderId: id(801),
      anchorLabel: "Disaster recovery",
      part: {
        type: "block",
        id: "disaster-recovery",
        label: "Disaster recovery",
      },
    }),
    // No stored label: the element's id names the part.
    comment(2, {
      folderId: null,
      part: { type: "element", id: "api", label: null },
    }),
    // No label and no id (an area of a drawing): the type word names it. Found at stage
    // `any`: the entry lacks one of the words.
    comment(3, {
      status: "resolved",
      author: null,
      part: { type: "rect", id: null, label: null },
      stage: "any",
      missing: ["quarterly"],
    }),
  ],
};
let answer = ANSWER;

/** Every other client call stays pending: the window draws without it. */
const client = new Proxy(
  {
    async searchDocuments() {
      return structuredClone(answer);
    },
  },
  {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "then") return undefined;
      return () => new Promise(() => {});
    },
  },
);

// ── The Comments panel's thread route (`GET /api/v1/comments/<id>`), as `fetch` sees it ────
const person = (n, displayName) => ({ id: id(n), displayName, markerColor: 1 });
const BEA = { id: id(400), displayName: "Bea Author", markerColor: 0 };
const CY = person(401, "Cy Writer");
const entry = (n, threadId, author, body, extra = {}) => ({
  id: id(n),
  threadId,
  authorId: author.id,
  author,
  body,
  mentions: [],
  mentionGroups: [],
  pictureId: null,
  createdAt: "2026-11-24T10:00:00.000Z",
  editedAt: null,
  deletedAt: null,
  ...extra,
});
const threadView = (threadId, entries) => ({
  thread: {
    id: threadId,
    documentId: DOC,
    anchor: { kind: "element", elementId: "disaster-recovery" },
    anchorLabel: "Disaster recovery",
    revisionId: id(600),
    publicationId: null,
    publicationNumber: null,
    proposalId: null,
    mode: "comment",
    status: "open",
    createdBy: CY.id,
    author: CY,
    createdAt: "2026-11-20T10:00:00.000Z",
    resolvedBy: null,
    resolvedAt: null,
    resolvedNote: null,
    resolvedRevisionId: null,
    orphaned: false,
    orphanedRevisionId: null,
    patch: null,
  },
  entries,
  truncated: false,
  lastReadAt: null,
  muted: false,
  people: [],
});
const OPENER = "Recovery runs in fifteen minutes; the value was tested in May.";
/** Thread 201: Cy's question, Bea's matched reply (`entryId` 301), a deleted reply. */
const THREAD_201 = threadView(id(201), [
  entry(501, id(201), CY, OPENER, { createdAt: "2026-11-20T10:00:00.000Z" }),
  entry(301, id(201), BEA, SNIPPET),
  entry(502, id(201), CY, "", { deletedAt: "2026-11-25T10:00:00.000Z" }),
]);
/** Thread 203 as it reads now: the matched entry (303) is gone from it. */
const THREAD_203 = threadView(id(203), [
  entry(503, id(203), CY, "An opening note without the matched entry."),
]);
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
/** Every thread read the preview made: its address and its abort signal. */
const reads = [];
globalThis.fetch = async (url, init = {}) => {
  const path = String(url);
  const thread = /^\/api\/v1\/comments\/([^/?]+)$/.exec(path)?.[1];
  if (thread === undefined) return json(404, { code: "not-found" });
  reads.push({ thread: decodeURIComponent(thread), signal: init.signal });
  if (thread === id(201)) return json(200, THREAD_201);
  // Thread 202: the reader may not read it.
  if (thread === id(202)) return json(403, { code: "forbidden", error: "No." });
  // Thread 203: an answer that comes late (500 ms), unless the read is aborted first; the
  // thread it brings no longer holds the matched entry (303).
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => resolve(json(200, THREAD_203)), 500);
    init.signal?.addEventListener("abort", () => {
      clearTimeout(late);
      reject(new window.DOMException("Aborted", "AbortError"));
    });
  });
};

const host = document.createElement("div");
document.body.append(host);
const view = createRoot(host);
after(() => act(async () => view.unmount()));

const field = () => document.querySelector('[role="dialog"] input');

async function typeInto(text) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(field(), text);
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
    await wait(200);
  });
}

/** The window, open and answered for `text`, with the find layer mounted beside it. */
async function openWindow(text = "tested value") {
  ui.configureManaged({ client });
  await act(async () =>
    view.render(
      h(
        ui.GateSessionProvider,
        { value: managedSession() },
        h(
          ui.TooltipProvider,
          null,
          h(ui.SearchModal, { onOpenSettings() {} }),
          h(ui.FindLayer),
        ),
      ),
    ),
  );
  await act(async () => {
    ui.modeStore.set({ paletteOpen: true });
    await wait(50);
  });
  assert.ok(field(), "the search window is open");
  await typeInto(text);
}

const press = (key, extra = {}) =>
  act(async () => {
    field().dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...extra,
      }),
    );
    await wait(20);
  });
const selected = () =>
  document.querySelector(
    "[data-search-list] [role=option][aria-selected=true]",
  );
/**
 * The thread's row: found by its place in the Comments section (the answer's order), not by an
 * attribute this phase added, so a run without the phase fails on what the row shows.
 */
const commentRow = (threadId) =>
  document.querySelectorAll('[data-search-section="comments"] [role=option]')[
    ANSWER.comments.findIndex((c) => c.threadId === threadId)
  ] ?? null;
/** ArrowDown until the selected row is the thread `threadId`. */
async function selectThread(threadId) {
  for (let i = 0; i < 8; i++) {
    const row = commentRow(threadId);
    if (row && selected() === row) return;
    await press("ArrowDown");
  }
  assert.fail(`the thread ${threadId} was never selected by the arrows`);
}
/** The text of `selector` in `node`; null when the row does not show it. */
const text = (node, selector) =>
  node.querySelector(selector)?.textContent ?? null;
const marks = (node) =>
  [...(node?.querySelectorAll("mark[data-search-mark]") ?? [])].map(
    (m) => m.textContent,
  );

test("the Comments section follows the assets and the catalog and holds only the comment rows, each naming its thread", async () => {
  // The section's place and contents come from DG-216 and DG-482; phase B adds the thread and
  // document each row names (what Open, Open tab and the walk find it by).
  await openWindow();
  const sections = [
    ...document.querySelectorAll("[data-search-list] [data-search-section]"),
  ].map((group) => group.getAttribute("data-search-section"));
  assert.deepEqual(sections, ["titles", "catalog", "comments"]);
  const group = document.querySelector('[data-search-section="comments"]');
  const rows = [...group.querySelectorAll("[role=option]")];
  assert.equal(rows.length, 3);
  assert.ok(
    rows.every((row) => row.getAttribute("data-search-row") === "comment"),
  );
  assert.equal(
    document.querySelectorAll('[data-search-row="comment"]').length,
    3,
    "no comment row outside its section",
  );
  assert.match(group.textContent, /Comments\s*3/);
  assert.deepEqual(
    rows.map((row) => [
      row.getAttribute("data-search-thread-id"),
      row.getAttribute("data-search-document-id"),
    ]),
    ANSWER.comments.map((c) => [c.threadId, c.documentId]),
    "each row names the answer's thread and its document",
  );

  answer = { ...ANSWER, comments: [] };
  await typeInto("tested values");
  assert.equal(
    document.querySelector('[data-search-section="comments"]'),
    null,
    "an answer without comments has no Comments section",
  );
  answer = ANSWER;
  await typeInto("tested value");
});

test("a comment row: the marked snippet, the author, the thread state, the part and the date", async () => {
  const first = commentRow(id(201));
  assert.ok(first, "the first thread's row");
  assert.deepEqual(
    marks(first),
    ["tested value"],
    "the answer's ranges are marked, neighbours joined into one mark",
  );
  assert.equal(text(first, "[data-search-snippet]"), SNIPPET);
  assert.equal(
    text(first, "[data-search-title]"),
    "Bea Author on Hybrid architecture",
  );
  assert.equal(text(first, "[data-search-thread-state]"), "Open");
  assert.equal(text(first, "[data-search-comment-part]"), "Disaster recovery");
  assert.match(
    text(first, "[data-search-side]") ?? "",
    /24 Nov/,
    "the date is the entry's last update",
  );
});

test("a comment row whose part has no label names it by its id, else by its type word", () => {
  const element = commentRow(id(202));
  assert.equal(
    text(element, "[data-search-comment-part]"),
    "api",
    "a part without a label is named by its id",
  );
  const area = commentRow(id(203));
  assert.equal(
    text(area, "[data-search-comment-part]"),
    "Area",
    "a part without a label or an id is named by its type word",
  );
  assert.equal(text(area, "[data-search-thread-state]"), "Resolved");
  assert.equal(
    text(area, "[data-search-title]"),
    "Someone on Hybrid architecture",
  );
});

test("a comment row draws its asset's folder path as an asset row does; no folder draws none", async () => {
  const folder = (n, parentId, name) => ({
    id: id(n),
    parentId,
    name,
    accessMode: "inherited",
    ownerIds: [],
    policyRevision: "1",
  });
  await act(async () => {
    ui.managedNavStore.set((state) => ({
      ...state,
      index: {
        ...state.index,
        folders: [
          folder(800, null, "Team"),
          folder(801, id(800), "Architecture"),
        ],
      },
    }));
    await wait(20);
  });
  assert.equal(
    text(commentRow(id(201)), "[data-search-path]"),
    "Team / Architecture",
    "the thread's asset sits in Team / Architecture",
  );
  assert.equal(
    commentRow(id(202))?.querySelector("[data-search-path]") ?? null,
    null,
    "a thread whose answer gives no folder draws no path",
  );
});

test("a comment found at stage any draws the words its entry lacks", () => {
  const area = commentRow(id(203));
  assert.ok(area, "the third thread's row");
  const missing = area.querySelector("[data-search-missing]");
  assert.ok(missing, "the row draws the Missing line");
  assert.deepEqual(
    [...missing.querySelectorAll("s")].map((word) => word.textContent),
    ["quarterly"],
  );
  assert.equal(
    commentRow(id(201)).querySelector("[data-search-missing]"),
    null,
    "a thread found at stage all draws none",
  );
});

test("selecting a comment row with the arrows shows the thread in the preview, marked, with Open and Open tab", async () => {
  await selectThread(id(201));
  await act(() => wait(200));
  const preview = document.querySelector('[data-slot="search-preview"]');
  assert.equal(
    preview.querySelector("[data-search-preview-path]").textContent,
    "Hybrid architecture · Disaster recovery",
  );
  const thread = preview.querySelector("[data-search-thread]");
  assert.ok(thread, "the thread is the preview's figure");
  assert.deepEqual(
    marks(thread.querySelector("[data-search-thread-text]")),
    ["tested value"],
    "the thread's text marks the answer's ranges",
  );
  assert.ok(preview.querySelector("[data-search-open]"), "Open");
  assert.ok(preview.querySelector("[data-search-open-tab]"), "Open tab");
  const hints = [...document.querySelectorAll("[data-search-hint]")].map(
    (hint) => hint.textContent,
  );
  assert.ok(
    hints.some((hint) => hint.endsWith("open tab")),
    `the key row names Open tab: ${hints.join(" | ")}`,
  );
  assert.match(thread.textContent, /Bea Author/);
  assert.match(thread.textContent, /24 Nov/, "the entry's last update");
});

test("a comment's preview actions are Open and Open tab only: no Copy link, no Show in folder", () => {
  const actions = document.querySelector(
    '[data-slot="search-preview"] [data-search-preview-actions]',
  );
  assert.ok(actions, "the preview's action row");
  const buttons = [...actions.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map((button) =>
      button.hasAttribute("data-search-open")
        ? "open"
        : button.hasAttribute("data-search-open-tab")
          ? "open-tab"
          : (button.getAttribute("aria-label") ?? button.textContent),
    ),
    ["open", "open-tab"],
  );
});

test("the preview reads the whole thread: every entry in order, the matched one marked and scrolled into view", async () => {
  const scrolled = [];
  const scroll = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  try {
    await selectThread(id(202));
    await selectThread(id(201));
    await act(() => wait(250));
  } finally {
    window.HTMLElement.prototype.scrollIntoView = scroll;
  }
  assert.ok(
    reads.some((read) => read.thread === id(201) && read.signal),
    "the thread was read through its route, with an abort signal",
  );
  const preview = document.querySelector('[data-slot="search-preview"]');
  const thread = preview.querySelector("[data-search-thread]");
  assert.ok(
    thread?.hasAttribute("data-search-thread-loaded"),
    "the preview shows the loaded thread",
  );
  const entries = [...thread.querySelectorAll("[data-search-thread-entry]")];
  assert.deepEqual(
    entries.map((node) => node.getAttribute("data-search-thread-entry")),
    [id(501), id(301)],
    "every entry in order; the deleted reply is left out",
  );
  assert.match(entries[0].textContent, /Cy Writer/);
  assert.match(entries[0].textContent, /tested in May/);
  assert.deepEqual(
    marks(entries[0]),
    [],
    "another entry is not marked, though it holds the words",
  );
  const match = thread.querySelector("[data-search-thread-match]");
  assert.equal(match, entries[1], "the matched entry is the reply");
  assert.deepEqual(marks(match), ["tested value"], "the answer's marks");
  assert.equal(
    thread.querySelector("[data-search-thread-text]"),
    match.querySelector("[data-search-thread-text]"),
  );
  assert.ok(
    scrolled.includes(match),
    "the matched entry is scrolled into view",
  );
});

test("a refused thread read keeps the matched entry alone in the preview", async () => {
  await selectThread(id(202));
  await act(() => wait(250));
  assert.ok(
    reads.some((read) => read.thread === id(202)),
    "the preview asked for the thread",
  );
  const thread = document.querySelector(
    '[data-slot="search-preview"] [data-search-thread]',
  );
  assert.ok(thread, "the preview still shows the matched entry");
  assert.equal(thread.hasAttribute("data-search-thread-loaded"), false);
  assert.deepEqual(marks(thread.querySelector("[data-search-thread-text]")), [
    "tested value",
  ]);
  assert.match(thread.textContent, /Bea Author/);
});

test("a newer selection aborts the older thread read", async () => {
  await selectThread(id(203));
  await act(() => wait(250));
  const read = reads.findLast((r) => r.thread === id(203));
  assert.ok(read, "the late thread was asked for");
  assert.equal(read.signal.aborted, false, "still loading");
  await selectThread(id(201));
  await act(() => wait(50));
  assert.equal(read.signal.aborted, true, "the newer selection aborted it");
});

test("a loaded thread without the matched entry keeps the matched entry alone in the preview", async () => {
  await selectThread(id(203));
  await act(() => wait(800));
  const read = reads.findLast((r) => r.thread === id(203));
  assert.ok(read && !read.signal.aborted, "the thread was read to the end");
  const thread = document.querySelector(
    '[data-slot="search-preview"] [data-search-thread]',
  );
  assert.ok(thread, "the preview shows the matched entry");
  assert.equal(
    thread.hasAttribute("data-search-thread-loaded"),
    false,
    "not the loaded thread, which lacks the entry",
  );
  assert.equal(thread.querySelectorAll("[data-search-thread-entry]").length, 0);
  assert.deepEqual(marks(thread.querySelector("[data-search-thread-text]")), [
    "tested value",
  ]);
  assert.doesNotMatch(thread.textContent, /opening note/);
});

test("the thread's marks move from the snippet onto the whole entry", () => {
  // Pure check of the helper the preview draws with.
  const body = `${"Context words. ".repeat(4)}${SNIPPET} More after it.`;
  // The server's cut: an ellipsis, then the text from "Context" onward.
  const cutAt = body.indexOf("words. Is");
  const snippet = `\u2026${body.slice(cutAt, cutAt + 50)}\u2026`;
  const inSnippet = (word) => {
    const start = snippet.indexOf(word);
    return { start, end: start + word.length };
  };
  const marked = ui.entryMarks(body, snippet, [
    inSnippet("tested"),
    inSnippet("value"),
  ]);
  assert.deepEqual(
    marked.map((r) => body.slice(r.start, r.end)),
    ["tested value"],
  );
  assert.equal(marked[0].start, body.indexOf("tested"));
  // The entry was edited since the answer: the marked words are looked up instead.
  const edited = `Tested? The VALUE is fine. ${SNIPPET.slice(0, 5)}`;
  assert.deepEqual(
    ui
      .entryMarks(edited, SNIPPET, [at("tested"), at("value")])
      .map((r) => edited.slice(r.start, r.end)),
    ["Tested", "VALUE"],
  );
});

test("Open tab on a comment row adds the asset's tab behind the window; showing it lands on the thread", async () => {
  const path = ui.managedPath(DOC);
  assert.ok(!ui.modeStore.get().openPaths.includes(path), "no tab yet");
  await selectThread(id(201));
  await press("Enter", { shiftKey: true });
  assert.ok(ui.modeStore.get().paletteOpen, "the window stays open");
  assert.ok(ui.modeStore.get().openPaths.includes(path), "the asset's tab");
  assert.equal(
    ui.externalDocument(path).folderId,
    id(801),
    "the tab knows the asset's folder, as an asset row's Open tab records it",
  );
  assert.equal(field().value, "tested value", "the question stays");
  assert.ok(selected() === commentRow(id(201)), "the selection stays");
  assert.match(
    document.querySelector("[data-search-status]").textContent,
    /Opened in a tab · 1 open/,
  );
  assert.ok(
    commentRow(id(201)).querySelector("[data-search-tab-mark]"),
    "the row carries the tab mark",
  );
  assert.equal(window.location.hash, "#home", "the address did not move");

  // Showing the tab applies its pending finding: the thread's link, as Open goes.
  await act(async () => {
    window.location.hash = `#m/doc/${DOC}`;
    await wait(50);
  });
  assert.equal(
    window.location.hash,
    `#m/doc/${DOC}&comment=${id(201)}`,
    "the tab lands on the thread",
  );
  assert.equal(ui.pendingFindings.peek(path), null, "applied once");
  await act(async () => {
    window.location.hash = "#home";
    ui.modeActions.closeTab?.(path);
    await wait(50);
  });
});

test("Enter on a comment row goes to the thread's link and drops the asset's pending Open tab finding", async () => {
  // The asset has a tab added by Open tab on thread 201 and not shown yet: its pending finding
  // would land the tab on thread 201. Enter on thread 202 goes there instead and drops it.
  const path = ui.managedPath(DOC);
  await act(async () => {
    ui.modeStore.set({ paletteOpen: true });
    await wait(50);
  });
  await typeInto("tested value");
  await act(async () => {
    ui.modeActions.addTab(path);
    ui.pendingFindings.set(path, {
      link: `#m/doc/${DOC}&comment=${id(201)}`,
      words: [],
      thread: { documentId: DOC, threadId: id(201) },
    });
    await wait(20);
  });
  assert.ok(ui.pendingFindings.peek(path), "the tab's finding waits");
  await selectThread(id(202));
  await press("Enter");
  assert.equal(ui.modeStore.get().paletteOpen, false, "the window closed");
  assert.equal(ui.pendingFindings.peek(path), null, "the finding is dropped");
  await act(() => wait(100));
  assert.equal(
    window.location.hash,
    `#m/doc/${DOC}&comment=${id(202)}`,
    "the asset shows on thread 202, not on the dropped finding's 201",
  );
});
