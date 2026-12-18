/**
 * DG-208 (owner decision 2026-10-27, 1): a document's comments in its read view (View mode, a
 * reader's only view), on the real rendered Markdown under jsdom. A section is found in the
 * rendered text as the server counts it (the text before the first heading is the opening
 * section; a heading without an id starts none); a selection's anchor carries the words the
 * server finds in that section, cut at the section's end, and a repeated passage is found again
 * by the words around it; each thread is marked over the text (an underline on a short passage,
 * a bracket on a section or a chart), Cmd/Ctrl+Alt+M on a selection opens the composer; only the
 * reading view's preview draws the marks. Decision 12: a right-click there offers the visual
 * editor's Comment actions, and each embedded figure's own threads are marked beside it.
 * Owner report 2026-10-27: a selected passage shows a floating Add comment; under a heading
 * written without its id, a person who may edit gets the section its next save gives it (only
 * those ids written into the draft first), a reader none; the paged view's pages are one text.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { readFileSync, readdirSync } from "node:fs";
import {
  documentAnchorsOf,
  quoteInWords,
} from "../../server/managed/document-sections.mjs";
import {
  headingIdsOf,
  prepareMarkdownForSave,
} from "../../server/managed/document-heading-ids.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:preview-comments-test";

let window;
let React;
let client;
let m;
let server;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  globalThis.NodeFilter ??= window.NodeFilter;
  // jsdom's own storage throws on its opaque origin.
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  window.matchMedia ??= globalThis.matchMedia;
  // The contents panel's list asks for it.
  globalThis.CSS ??= {
    escape: (value) => String(value),
    supports: () => false,
  };
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { DocumentationMarkdown } from "${root}src/documentation/documentation-markdown.tsx";`,
                `export { bodyExtensionsOf } from "${root}src/managed/use-document-references.ts";`,
                `export { DocumentPreview, MarkdownPreview, PreviewReferencesContext, SplitArea } from "${root}src/managed/markdown-document-workspace.tsx";`,
                `export { markdownTextActions } from "${root}src/managed/editing/use-managed-editing.ts";`,
                `export * from "${root}src/comments/preview-anchors.ts";`,
                `export { measurePreview, commentOnPreviewSelection, PreviewCommentOverlay, pagedChipEdge, previewBlockAt } from "${root}src/comments/preview-comments.tsx";`,
                `export { comments } from "${root}src/comments/store.ts";`,
                `export { FloatingComposer } from "${root}src/comments/floating-composer.tsx";`,
                `export { CommentsPanelBody } from "${root}src/comments/comments-panel.tsx";`,
                `export * from "${root}src/comments/section-ids.ts";`,
                `export { registerDocumentCommentActions } from "${root}src/comments/document-comments.tsx";`,
                `export { contextActionsFor } from "${root}src/interaction/context-actions.ts";`,
              ].join("\n")
            : null,
      },
      {
        // brand-ui's chart packages do not load in Node as published: the frame is drawn only.
        name: "no-chart-renderer",
        enforce: "pre",
        resolveId: (id) =>
          /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
        load: (id) =>
          id === "\0no-renderer"
            ? "export default function ChartSpecView() { return null; }"
            : null,
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  m = await server.ssrLoadModule(ENTRY).catch((error) => {
    console.error(error);
    throw error;
  });
});

after(async () => {
  m?.comments.unbind(DOC_ID);
  await server?.close();
  window?.close();
});

const DOC_ID = "0b9a6e1c-1d2e-4f00-9a00-000000000208";

const TEXT = [
  "Before any heading, the opening words.",
  "",
  "# Title {#title}",
  "",
  "Pay the bill. Then pay the bill again, later, when the second invoice arrives in the post.",
  "",
  "## Numbers {#data}",
  "",
  ':::chart{type=bar title="Regions"}',
  "Region,Alpha,Beta",
  "North,2,7",
  "South,4,9",
  ":::",
  "",
  "# Plain heading",
  "",
  "In no section.",
  "",
].join("\n");

// ── Layout: jsdom has none, so each top-level block of the text is a 400 × 30 box, 40 px apart,
// and a run of text inside it is 7 px a character on its block's line.
const LINE = 40;
const CHAR = 7;
const zero = () => new window.DOMRect(0, 0, 0, 0);
let layoutProse = null;
function topBlock(node) {
  let at = node.nodeType === 1 ? node : node.parentElement;
  while (at && at.parentElement !== layoutProse) at = at.parentElement;
  return at;
}
function blockRect(element) {
  if (!layoutProse || !layoutProse.contains(element) || element === layoutProse)
    return zero();
  const block = topBlock(element);
  if (!block) return zero();
  const index = Array.from(layoutProse.children).indexOf(block);
  return new window.DOMRect(0, index * LINE, 400, 30);
}

function installLayout(prose) {
  layoutProse = prose;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return blockRect(this);
  };
  window.Range.prototype.getClientRects = function () {
    if (this.startContainer !== this.endContainer) return [];
    const node = this.startContainer;
    if (node.nodeType !== 3 || this.collapsed) return [];
    const line = blockRect(node.parentElement);
    return [
      new window.DOMRect(
        this.startOffset * CHAR,
        line.y,
        (this.endOffset - this.startOffset) * CHAR,
        16,
      ),
    ];
  };
  // The caret at a point: the first text of the block on that line, a character per CHAR.
  document.caretRangeFromPoint = (x, y) => {
    const block = layoutProse.children[Math.floor(y / LINE)];
    if (!block) return null;
    const walker = document.createTreeWalker(block, 4);
    let node = walker.nextNode();
    while (node && !node.data.trim()) node = walker.nextNode();
    if (!node) return null;
    const range = document.createRange();
    range.setStart(node, Math.min(Math.round(x / CHAR), node.data.length));
    return range;
  };
}

function removeLayout() {
  layoutProse = null;
  window.HTMLElement.prototype.getBoundingClientRect = zero;
  window.Range.prototype.getClientRects = () => [];
  delete document.caretRangeFromPoint;
}

/** The rendered text in a read view's scroller, with `overlay` drawn first, as the page does. */
async function mount(text = TEXT, overlay) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(m.MarkdownPreview, {
        text,
        extensions: m.bodyExtensionsOf(text, null, { images: null }),
        overlay,
      }),
    );
  });
  const scroller = host.querySelector('[data-slot="markdown-preview"]');
  const prose = scroller.querySelector('[data-slot="documentation-prose"]');
  Object.defineProperty(scroller, "clientWidth", {
    value: 900,
    configurable: true,
  });
  Object.defineProperty(scroller, "scrollHeight", {
    value: 1000,
    configurable: true,
  });
  return {
    scroller,
    prose,
    unmount: () => React.act(() => reactRoot.unmount()),
  };
}

/** A range over the first `quote` in the rendered text (inside one text node). */
function rangeOf(prose, quote, from = 0) {
  const walker = document.createTreeWalker(prose, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(quote, from);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + quote.length);
    return range;
  }
  throw new Error(`"${quote}" is not in the rendered text`);
}

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/**
 * Reads `read` until `done` holds of what it returns, at most `ms` (about every 10 ms), and
 * returns the last reading. A fixed sleep before reading drawn marks was too short under the
 * whole suite's load; the caller still asserts the reading, so nothing is loosened.
 */
async function settled(read, done, ms = 2000) {
  const deadline = Date.now() + ms;
  let reading = read();
  while (!done(reading) && Date.now() < deadline) {
    await wait(10);
    reading = read();
  }
  return reading;
}

function bind() {
  m.comments.store.set({
    ...m.comments.store.get(),
    host: {
      documentId: DOC_ID,
      subjectId: "reader",
      moderate: false,
      shownPublication: null,
      assetHash: `#doc/${DOC_ID}`,
    },
    load: "ready",
    visible: true,
    composer: null,
    reattaching: null,
  });
}

// Relative to now: no fixture date may age past a time window.
const summary = (id, anchor) => ({
  id,
  documentId: DOC_ID,
  anchor,
  anchorLabel: id,
  revisionId: null,
  publicationId: null,
  publicationNumber: null,
  proposalId: null,
  mode: "comment",
  status: "open",
  createdBy: "writer",
  author: { id: "writer", displayName: "Writer", markerColor: null },
  createdAt: new Date(Date.now() - 60_000).toISOString(),
  resolvedBy: null,
  resolvedAt: null,
  resolvedNote: null,
  resolvedRevisionId: null,
  orphaned: false,
  orphanedRevisionId: null,
  firstEntry: null,
  entryCount: 1,
  lastReadAt: null,
  muted: false,
});

test("the read view's sections are the server's: the opening text, each {#id} heading, none for a heading without an id", async () => {
  const { prose, unmount } = await mount();
  const sections = m.previewSections(prose, TEXT);
  assert.deepEqual(
    sections.map((s) => s.id),
    ["_opening", "title", "data"],
  );
  assert.deepEqual(
    [...documentAnchorsOf(TEXT).keys()].sort(),
    ["_opening", "data", "title"],
    "the same sections the server counts",
  );
  // "Plain heading" ends the data section, so its words are in no section.
  const data = sections.find((s) => s.id === "data");
  assert.equal(data.next?.textContent, "Plain heading");
  assert.equal(
    m.previewSectionAt(
      prose,
      sections,
      rangeOf(prose, "In no section").startContainer,
    ),
    null,
  );
  assert.equal(m.previewSectionLabel(sections[0]), "Opening text");
  assert.match(m.previewSectionLabel(sections[1]), /^Section.+Title$/);
  await unmount();
  // A text with nothing before its first heading has no opening section.
  const later = TEXT.slice(TEXT.indexOf("# Title"));
  const again = await mount(later);
  assert.deepEqual(
    m.previewSections(again.prose, later).map((s) => s.id),
    ["title", "data"],
  );
  await again.unmount();
});

test("a selection in the opening text anchors to the opening section, with words the server finds there", async () => {
  const { prose, unmount } = await mount();
  const found = m.previewAnchorOfSelection(
    prose,
    TEXT,
    rangeOf(prose, "the opening words"),
  );
  assert.equal(found.anchor.kind, "text");
  assert.equal(found.anchor.blockId, "_opening");
  assert.equal(found.anchor.quote, "the opening words");
  assert.match(found.anchor.prefix, /Before any heading, $/);
  const words = documentAnchorsOf(TEXT).get("_opening").words;
  assert.equal(quoteInWords(words, found.anchor.quote), true);
  await unmount();
});

test("a selection across a heading is cut at its section's end; a repeated passage is found again by the words around it", async () => {
  const { prose, unmount } = await mount();
  const across = document.createRange();
  const start = rangeOf(prose, "second invoice");
  across.setStart(start.startContainer, start.startOffset);
  across.setEnd(rangeOf(prose, "In no section").endContainer, 5);
  const found = m.previewAnchorOfSelection(prose, TEXT, across);
  assert.equal(found.anchor.blockId, "title");
  assert.equal(found.anchor.quote, "second invoice arrives in the post.");
  assert.equal(
    found.anchor.suffix,
    undefined,
    "nothing after the section's end",
  );
  const words = documentAnchorsOf(TEXT).get("title").words;
  assert.equal(quoteInWords(words, found.anchor.quote), true);

  // The second "pay the bill" of the section, told apart by its prefix.
  const sections = m.previewSections(prose, TEXT);
  const title = sections.find((s) => s.id === "title");
  const second = m.previewAnchorOfSelection(
    prose,
    TEXT,
    rangeOf(prose, "pay the bill", 5),
  );
  assert.match(second.anchor.prefix, /Then $/);
  const located = m.locatePreviewQuote(prose, title, second.anchor);
  const text = located.startContainer.data;
  assert.equal(
    text.slice(located.startOffset, located.endOffset),
    "pay the bill",
  );
  assert.equal(text.slice(0, located.startOffset).endsWith("Then "), true);
  await unmount();
});

test("each thread is marked over the rendered text: an underline on a short passage, a highlight on a long one, a bracket on a section and on a chart", async () => {
  const { scroller, prose, unmount } = await mount();
  installLayout(prose);
  try {
    const thread = (id, anchor) => ({
      id,
      number: 1,
      anchor,
      authorId: "w",
      authorName: "W",
      firstLine: id,
      status: "open",
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const long =
      "Then pay the bill again, later, when the second invoice arrives";
    const measured = m.measurePreview(prose, TEXT, scroller, [
      thread("short", {
        kind: "text",
        blockId: "_opening",
        quote: "opening words",
      }),
      thread("long", { kind: "text", blockId: "title", quote: long }),
      thread("gone", {
        kind: "text",
        blockId: "title",
        quote: "words no longer there",
      }),
      thread("block", { kind: "block", blockId: "data" }),
      thread("chart", { kind: "chart", blockId: "data", series: "Beta" }),
      thread("lost", { kind: "block", blockId: "nowhere" }),
    ]);
    const byId = Object.fromEntries(
      measured.targets.map((t) => [t.thread.id, t]),
    );
    assert.deepEqual(Object.keys(byId).sort(), [
      "block",
      "chart",
      "gone",
      "long",
      "short",
    ]);
    assert.equal(byId.short.kind, "underline");
    assert.equal(byId.short.box.y, 0, "on the opening paragraph's line");
    assert.equal(byId.short.box.width, "opening words".length * CHAR);
    assert.equal(byId.long.kind, "highlight");
    assert.equal(
      byId.gone.kind,
      "bracket",
      "a passage no longer there marks its section",
    );
    assert.equal(byId.block.kind, "bracket");
    assert.equal(
      byId.chart.kind,
      "bracket",
      "a chart whose bars are not drawn: the chart",
    );
    assert.ok(
      prose.querySelector('[data-slot="atlas-chart"]'),
      "the chart is drawn",
    );
    assert.equal(
      measured.edge,
      400,
      "the leaders start at the text's right edge",
    );
    assert.equal(measured.width, 900);
  } finally {
    removeLayout();
    await unmount();
  }
});

test("in the read view the marks draw over the text and Cmd/Ctrl+Alt+M on a selection opens the composer on it", async () => {
  bind();
  m.comments.store.set({
    ...m.comments.store.get(),
    threads: [
      summary("t-short", {
        kind: "text",
        blockId: "_opening",
        quote: "opening words",
      }),
      summary("t-block", { kind: "block", blockId: "data" }),
    ],
  });
  const overlay = React.createElement(m.PreviewCommentOverlay, { text: TEXT });
  const { scroller, prose, unmount } = await mount(TEXT, overlay);
  installLayout(prose);
  try {
    // A resize or a late chart remeasures the marks.
    await React.act(async () => {
      prose.append(document.createElement("p"));
    });
    await wait(40);
    const marks = scroller.querySelector('[data-slot="comment-marks"]');
    assert.ok(
      marks,
      "the marks layer is drawn inside the read view's scroller",
    );
    assert.deepEqual(
      [...marks.querySelectorAll("[data-mark-kind]")]
        .map(
          (el) =>
            `${el.getAttribute("data-thread")}:${el.getAttribute("data-mark-kind")}`,
        )
        .sort(),
      ["t-block:bracket", "t-short:underline"],
    );
    const press = (init) => {
      const event = new window.KeyboardEvent("keydown", {
        ...init,
        cancelable: true,
        bubbles: true,
      });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const mac = { code: "KeyM", key: "µ", metaKey: true, altKey: true };
    const windows = { code: "KeyM", key: "m", ctrlKey: true, altKey: true };
    const selection = document.getSelection();
    selection.removeAllRanges();
    assert.equal(press(mac), false, "no selection: the key is left alone");
    selection.addRange(rangeOf(prose, "Before any heading"));
    assert.equal(press({ key: "C", code: "KeyC", shiftKey: true }), false);
    assert.equal(m.comments.store.get().composer, null);
    await React.act(async () => {
      assert.equal(press(mac), true);
    });
    const composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.blockId, "_opening");
    assert.equal(composer.anchor.quote, "Before any heading");
    await assertFloats();
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    selection.removeAllRanges();
    selection.addRange(rangeOf(prose, "Pay the bill"));
    await React.act(async () => {
      assert.equal(press(windows), true);
    });
    assert.equal(m.comments.store.get().composer.anchor.blockId, "title");
    // Outside the text: not this view's selection.
    selection.removeAllRanges();
    const outside = document.createElement("p");
    outside.textContent = "Elsewhere";
    document.body.append(outside);
    const range = document.createRange();
    range.selectNodeContents(outside);
    selection.addRange(range);
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    assert.equal(press(mac), false);
    assert.equal(m.comments.store.get().composer, null);
    outside.remove();
    selection.removeAllRanges();
  } finally {
    removeLayout();
    await unmount();
  }
});

test("without a comments host the read view draws no marks and the shortcut does nothing", async () => {
  // Unbinding also stops the controller's poll (a composer opened above started it).
  m.comments.unbind(DOC_ID);
  const overlay = React.createElement(m.PreviewCommentOverlay, { text: TEXT });
  const { scroller, prose, unmount } = await mount(TEXT, overlay);
  await wait(20);
  assert.equal(scroller.querySelector('[data-slot="comment-marks"]'), null);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(rangeOf(prose, "Before any heading"));
  const event = new window.KeyboardEvent("keydown", {
    code: "KeyM",
    key: "µ",
    metaKey: true,
    altKey: true,
    cancelable: true,
  });
  assert.equal(m.commentOnPreviewSelection(event, prose, TEXT), false);
  assert.equal(event.defaultPrevented, false);
  selection.removeAllRanges();
  await unmount();
});

test("the reading view's preview draws the page's reading overlay over the text it renders; a preview asked for none draws none", async () => {
  m.markdownTextActions.load(TEXT, `managed:${DOC_ID}`);
  const drawn = [];
  const reading = (text) => {
    drawn.push(text);
    return React.createElement("i", { "data-slot": "reading-probe" });
  };
  const render = async (contents) => {
    const host = document.getElementById("root");
    host.innerHTML = "";
    const reactRoot = client.createRoot(host);
    await React.act(async () => {
      reactRoot.render(
        React.createElement(
          m.PreviewReferencesContext.Provider,
          { value: { references: null, header: null, scope: null, reading } },
          React.createElement(m.DocumentPreview, { contents }),
        ),
      );
    });
    const probe = host.querySelector(
      '[data-slot="markdown-preview"] > [data-slot="reading-probe"]',
    );
    await React.act(() => reactRoot.unmount());
    return probe !== null;
  };
  assert.equal(
    await render(true),
    true,
    "the reading view draws it in its scroller",
  );
  assert.equal(drawn.at(-1), TEXT, "over the text it renders");
  assert.equal(
    await render(false),
    false,
    "a preview asked for no comments does not",
  );
});

test("every layout's result draws the comments; beside an editor in a right margin of its own, alone and while reading at its own width", async (t) => {
  m.markdownTextActions.load(TEXT, `managed:${DOC_ID}`);
  const reading = () =>
    React.createElement("i", { "data-slot": "reading-probe" });
  // The resize handle listens with jsdom's signal (Node's own is refused by jsdom's targets).
  const nodeAbort = globalThis.AbortController;
  globalThis.AbortController = window.AbortController;
  t.after(() => {
    globalThis.AbortController = nodeAbort;
  });
  const render = async (props) => {
    const host = document.getElementById("root");
    host.innerHTML = "";
    const reactRoot = client.createRoot(host);
    await React.act(async () => {
      reactRoot.render(
        React.createElement(
          m.PreviewReferencesContext.Provider,
          { value: { references: null, header: null, scope: null, reading } },
          React.createElement(m.SplitArea, {
            source: React.createElement("div", { "data-slot": "source-probe" }),
            ...props,
          }),
        ),
      );
    });
    const pane = host.querySelector('[data-slot="markdown-preview"]');
    const shown = {
      source: host.querySelector('[data-slot="source-probe"]') !== null,
      overlay:
        pane?.querySelector(':scope > [data-slot="reading-probe"]') != null,
      margin: pane?.classList.contains("pr-24") ?? false,
      className: pane?.className ?? null,
    };
    await React.act(() => reactRoot.unmount());
    return shown;
  };
  const split = await render({ editing: true, layout: "split" });
  assert.deepEqual(
    [split.source, split.overlay, split.margin],
    [true, true, true],
    "the split view's result draws the comments, with room on its right for the chips, beside either editor (DG-271: the source editor's too)",
  );
  const reading_ = await render({ editing: false, layout: "split" });
  assert.deepEqual(
    [reading_.overlay, reading_.margin],
    [true, false],
    "the read view draws them without the margin",
  );
  const alone = await render({ editing: true, layout: "result" });
  assert.deepEqual(
    [alone.source, alone.overlay, alone.margin],
    [false, true, false],
    "the result alone draws them as the read view does, without the margin (DG-271)",
  );
  const editor = await render({ editing: true, layout: "editor" });
  assert.deepEqual(
    [editor.source, editor.className],
    [true, null],
    "the editor alone shows no result",
  );
  assert.equal(
    split.className.replace(/ ?pr-24/g, ""),
    alone.className,
    "the split view's result differs from the result alone only by its margin",
  );
});

// ── Decision 12: the read view's right-click menu, and each embedded figure's own threads ──

const FIGURE_ID = "0b9a6e1c-1d2e-4f00-9a00-0000000f1601";

const FIGURE_TEXT = [
  "# Title {#title}",
  "",
  "Pay the bill.",
  "",
  "## Figures {#figs}",
  "",
  `::diagram{ref="ws/${FIGURE_ID}" caption="Flow"}`,
  "",
  "## Numbers {#data}",
  "",
  ':::chart{type=bar title="Regions"}',
  "Region,Alpha,Beta",
  "North,2,7",
  "South,4,9",
  ":::",
  "",
].join("\n");

const contextMenu = () =>
  document.querySelector('[data-slot="document-context-menu"]');
const contextEntries = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="document-context-menu"] [data-menu-entry]',
    ),
  ].map((el) => el.getAttribute("data-menu-entry"));
const contextHeader = () =>
  document.querySelector('[data-slot="document-context-header"]')?.textContent;

/** A right press and the browser's `contextmenu` at a point on `element`; whether it was cancelled. */
async function rightClickAt(element, at = { clientX: 0, clientY: 0 }) {
  let cancelled = false;
  await React.act(async () => {
    for (const type of ["pointerdown", "mousedown"])
      element.dispatchEvent(
        new window.MouseEvent(type, { bubbles: true, button: 2, ...at }),
      );
    const event = new window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      ...at,
    });
    element.dispatchEvent(event);
    cancelled = event.defaultPrevented;
  });
  await wait(30);
  return cancelled;
}

async function closeMenu() {
  await React.act(async () => {
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await wait(20);
}

async function chooseEntry(id) {
  await React.act(async () => {
    contextMenu().querySelector(`[data-menu-entry="${id}"]`).click();
  });
  await wait(20);
}

/** brand-ui's bars, as the chart draws them (its renderer does not load in Node). */
function drawBars(chart) {
  chart.insertAdjacentHTML(
    "beforeend",
    '<svg><g data-series="1"><rect></rect><rect></rect></g></svg>',
  );
  return chart.querySelectorAll("rect");
}

test("in the read view a right-click offers Comment on a figure, a chart and a selection, as the visual editor does", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: FIGURE_TEXT,
  });
  const { prose, unmount } = await mount(FIGURE_TEXT, overlay);
  installLayout(prose);
  try {
    await wait(20);
    const figure = prose.querySelector('[data-slot="document-embed"]');
    assert.ok(figure, "the embedded figure is drawn");
    assert.equal(
      await rightClickAt(figure),
      true,
      "the read view's menu takes the right-click",
    );
    assert.ok(contextMenu(), "the menu opens");
    assert.deepEqual(contextEntries(), [
      "comment-on-figure",
      "comment-on-placement",
    ]);
    assert.equal(contextHeader(), "Diagram · Flow");
    await chooseEntry("comment-on-figure");
    let composer = m.comments.store.get().composer;
    assert.equal(composer.documentId, FIGURE_ID, "on the figure's own diagram");
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    await rightClickAt(figure);
    await chooseEntry("comment-on-placement");
    composer = m.comments.store.get().composer;
    assert.deepEqual(composer.anchor, {
      kind: "embed",
      blockId: "figs",
      ref: `ws/${FIGURE_ID}`,
    });
    assert.equal(composer.documentId, undefined);
    m.comments.store.set({ ...m.comments.store.get(), composer: null });

    // A chart's bar: the chart's part, on its section. DG-268: a chart without a hidden name
    // is named by its place among the section's charts.
    const chart = prose.querySelector('[data-slot="atlas-chart"]');
    const bars = drawBars(chart);
    assert.equal(await rightClickAt(bars[1]), true);
    assert.deepEqual(contextEntries(), ["add-document-comment"]);
    await chooseEntry("add-document-comment");
    composer = m.comments.store.get().composer;
    assert.deepEqual(composer.anchor, {
      kind: "chart",
      blockId: "data",
      chartIndex: 1,
      series: "Beta",
      category: "South",
    });
    m.comments.store.set({ ...m.comments.store.get(), composer: null });

    // Inside a selection: the passage, as the shortcut finds it.
    const range = rangeOf(prose, "the bill");
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const [line] = range.getClientRects();
    const at = { clientX: line.left + 2, clientY: line.top + 2 };
    assert.equal(
      await rightClickAt(range.startContainer.parentElement, at),
      true,
    );
    assert.deepEqual(contextEntries(), ["add-document-comment"]);
    await chooseEntry("add-document-comment");
    composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.kind, "text");
    assert.equal(composer.anchor.blockId, "title");
    assert.equal(composer.anchor.quote, "the bill");
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    await closeMenu();
    // Plain text without a selection: the word under the pointer, selected as the menu opens
    // (owner decision 2026-10-27, DG-272: "when nothing is selected the word").
    selection.removeAllRanges();
    // The selection as the menu opens (jsdom, unlike a browser, collapses it when the menu
    // takes the focus).
    let shown = null;
    const opening = (event) => {
      if (event.target.closest?.('[data-slot="preview-context-trigger"]'))
        shown = document.getSelection().toString();
    };
    document.addEventListener("contextmenu", opening, true);
    try {
      assert.equal(
        await rightClickAt(range.startContainer.parentElement, at),
        true,
      );
    } finally {
      document.removeEventListener("contextmenu", opening, true);
    }
    assert.equal(contextHeader(), "Selection · “the”");
    assert.equal(shown, "the", "the word is selected as the menu opens");
    await chooseEntry("add-document-comment");
    composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.kind, "text");
    assert.equal(composer.anchor.blockId, "title");
    assert.equal(composer.anchor.quote, "the");
    await assertFloats();
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    // Outside a selection, the word there, not the selection.
    selection.removeAllRanges();
    selection.addRange(rangeOf(prose, "Pay"));
    assert.equal(
      await rightClickAt(range.startContainer.parentElement, {
        clientX: 9 * CHAR + 2,
        clientY: line.top + 2,
      }),
      true,
    );
    assert.equal(contextHeader(), "Selection · “bill”");
    await closeMenu();
    // Off the words (past the line's end): the browser's own menu.
    selection.removeAllRanges();
    assert.equal(
      await rightClickAt(range.startContainer.parentElement, {
        clientX: 300,
        clientY: line.top + 2,
      }),
      false,
    );
    await closeMenu();
  } finally {
    document.getSelection().removeAllRanges();
    removeLayout();
    await unmount();
  }
  // No comments host (a reader without the right to comment): the browser's menu.
  m.comments.unbind(DOC_ID);
  const again = await mount(
    FIGURE_TEXT,
    React.createElement(m.PreviewCommentOverlay, { text: FIGURE_TEXT }),
  );
  try {
    await wait(20);
    const figure = again.prose.querySelector('[data-slot="document-embed"]');
    assert.equal(await rightClickAt(figure), false);
    assert.deepEqual(contextEntries(), []);
  } finally {
    await again.unmount();
  }
});

test("the menu's comment actions stay while either view uses them: the editor and the read view side by side", () => {
  bind();
  // A figure in the visual editor: offered "Comment on the diagram" while the actions are there.
  const figure = {
    kind: "figure",
    label: "Diagram · Flow",
    ref: `ws/${FIGURE_ID}`,
    surface: { editable: true, copyAnchor: null, select() {}, clip() {} },
  };
  const offered = () =>
    m
      .contextActionsFor(figure)
      .flatMap((group) => group.actions.map((action) => action.id))
      .includes("comment-on-figure");
  const editor = m.registerDocumentCommentActions();
  const reading = m.registerDocumentCommentActions();
  assert.equal(offered(), true);
  reading();
  assert.equal(
    offered(),
    true,
    "the read view going leaves the editor's actions in its menu",
  );
  reading();
  assert.equal(offered(), true, "ending one use twice changes nothing");
  editor();
  assert.equal(offered(), false, "the last view going takes them away");
});

test("the read view draws each embedded figure's own threads beside the figure, as the visual editor does", async (t) => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const client_ = m.comments.client();
  const list = client_.list;
  const asked = [];
  client_.list = async (documentId) => {
    asked.push(documentId);
    return {
      threads:
        documentId === FIGURE_ID
          ? [
              {
                ...summary("t-figure", {
                  kind: "rect",
                  x: 0,
                  y: 0,
                  w: 1,
                  h: 1,
                }),
                documentId: FIGURE_ID,
              },
            ]
          : [],
    };
  };
  t.after(() => {
    client_.list = list;
  });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: FIGURE_TEXT,
  });
  const { scroller, prose, unmount } = await mount(FIGURE_TEXT, overlay);
  installLayout(prose);
  try {
    await React.act(async () => {
      prose.append(document.createElement("p"));
    });
    await wait(60);
    assert.ok(asked.includes(FIGURE_ID), "the figure's threads are read");
    const mark = scroller.querySelector(
      '[data-slot="comment-marks"] [data-thread="t-figure"]',
    );
    assert.ok(mark, "the figure's thread is marked");
    assert.equal(mark.getAttribute("data-mark-kind"), "bracket");
  } finally {
    removeLayout();
    await unmount();
  }
});

// ── DG-557: a chart placed in the text is a chart of the text, with its bars ──

const PLACED_TEXT = [
  "# Numbers {#data}",
  "",
  `::chart-asset{ref="ws/${FIGURE_ID}"}`,
  "",
  "The words under the chart.",
  "",
  "## Other {#other}",
  "",
  `::chart-asset{ref="ws/${FIGURE_ID}"}`,
  "",
].join("\n");

/** The placed chart's drawing: its headline, and two bars that say what they stand for. */
function drawPlacedBars(group) {
  group.insertAdjacentHTML(
    "beforeend",
    '<h2 data-part="chart-headline">Beta leads</h2><svg><g></g><g class="bar-series-u0"><rect></rect><rect></rect></g></svg>',
  );
  group.querySelector("g").setAttribute(
    "data-chart-parts",
    JSON.stringify({
      categories: ["North", "South"],
      series: [{ name: "Beta", gaps: [] }],
    }),
  );
  return group.querySelectorAll("rect");
}

test("DG-557: a right-click on a placed chart comments on the chart, on its bar where it hits one", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: PLACED_TEXT,
  });
  const { prose, unmount } = await mount(PLACED_TEXT, overlay);
  installLayout(prose);
  const commentOn = async (element) => {
    assert.equal(await rightClickAt(element), true);
    // A chart of the text, not a figure with comments of its own.
    assert.deepEqual(contextEntries(), ["add-document-comment"]);
    const header = contextHeader();
    await chooseEntry("add-document-comment");
    const { composer } = m.comments.store.get();
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    return { header, anchor: composer.anchor };
  };
  try {
    await wait(20);
    const group = prose.querySelector(
      '[data-slot="document-embed"][data-embed-directive="chart-asset"]',
    );
    assert.ok(group, "the placed chart is drawn");
    const bars = drawPlacedBars(group);
    const ref = `ws/${FIGURE_ID}`;
    assert.deepEqual(await commentOn(bars[1]), {
      header: "Chart · South",
      anchor: {
        kind: "embed",
        blockId: "data",
        ref,
        series: "Beta",
        category: "South",
      },
    });
    assert.deepEqual(await commentOn(group.querySelector("h2")), {
      header: "Chart · Beta leads",
      anchor: { kind: "embed", blockId: "data", ref },
    });
  } finally {
    removeLayout();
    await unmount();
  }
});

test("DG-557: a placed chart's threads are marked on its bar, or on the chart where the bar is gone, in their own section", async () => {
  const { scroller, prose, unmount } = await mount(PLACED_TEXT);
  installLayout(prose);
  const base = window.HTMLElement.prototype.getBoundingClientRect;
  try {
    const groups = prose.querySelectorAll(
      '[data-slot="document-embed"][data-embed-directive="chart-asset"]',
    );
    assert.equal(groups.length, 2);
    const bars = drawPlacedBars(groups[0]);
    bars.forEach((bar, i) => {
      bar.getBoundingClientRect = () =>
        new window.DOMRect(100 + i * 50, 45, 30, 20);
    });
    const ref = `ws/${FIGURE_ID}`;
    const embed = (id, blockId, part = {}) =>
      summary(id, { kind: "embed", blockId, ref, ...part });
    const { targets } = m.measurePreview(prose, PLACED_TEXT, scroller, [
      embed("bar", "data", { series: "Beta", category: "South" }),
      embed("gone", "data", { series: "Beta", category: "West" }),
      embed("whole", "data"),
      embed("other", "other", { series: "Beta", category: "South" }),
    ]);
    const chart = (group) => {
      const { x, y, width, height } = group.getBoundingClientRect();
      return { x, y, width, height };
    };
    assert.deepEqual(
      targets.map(({ thread, kind, box }) => [thread.id, kind, box]),
      [
        ["bar", "arrow", { x: 150, y: 45, width: 30, height: 20 }],
        ["gone", "bracket", chart(groups[0])],
        ["whole", "bracket", chart(groups[0])],
        ["other", "bracket", chart(groups[1])],
      ],
    );
    assert.notDeepEqual(chart(groups[0]), chart(groups[1]));
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = base;
    removeLayout();
    await unmount();
  }
});

// ── DG-268: two charts in one section, each comment on its own chart ──

const TWO_CHARTS_TEXT = [
  "# Numbers {#data}",
  "",
  ':::chart{id="chart-aa" type=bar title="First"}',
  "Region,Alpha,Beta",
  "North,2,7",
  ":::",
  "",
  ':::chart{type=bar title="Second"}',
  "Region,Alpha,Beta",
  "North,3,8",
  ":::",
  "",
  "## Other {#other}",
  "",
  ':::chart{id="chart-zz" type=bar title="Third"}',
  "Region,Alpha,Beta",
  "North,1,1",
  ":::",
  "",
].join("\n");

test("DG-268: with two charts in a section each mark is on its own chart, by its hidden name or its place, and never on another section's chart", async () => {
  const { scroller, prose, unmount } = await mount(TWO_CHARTS_TEXT);
  installLayout(prose);
  try {
    const figures = [...prose.querySelectorAll('[data-slot="atlas-chart"]')];
    assert.equal(figures.length, 3, "the three charts are drawn");
    const top = figures.map((figure) => figure.getBoundingClientRect().y);
    assert.equal(new Set(top).size, 3, "each chart on its own line");
    const thread = (id, anchor) => ({
      id,
      number: 1,
      anchor,
      authorId: "w",
      authorName: "W",
      firstLine: id,
      status: "open",
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const chart = (rest) => ({ kind: "chart", blockId: "data", ...rest });
    const measured = m.measurePreview(prose, TWO_CHARTS_TEXT, scroller, [
      thread("named", chart({ chartId: "chart-aa", series: "Beta" })),
      thread("second", chart({ chartIndex: 2, series: "Beta" })),
      thread("whole", chart({ chartIndex: 2 })),
      thread("older", chart({ series: "Beta" })),
      thread("other-section", chart({ chartId: "chart-zz" })),
      thread("past-end", chart({ chartIndex: 3 })),
      thread("there", { kind: "chart", blockId: "other", chartId: "chart-zz" }),
    ]);
    const byId = Object.fromEntries(
      measured.targets.map((t) => [t.thread.id, t.box.y]),
    );
    assert.deepEqual(byId, {
      named: top[0],
      second: top[1],
      whole: top[1],
      older: top[0],
      there: top[2],
    });
  } finally {
    removeLayout();
    await unmount();
  }
});

test("DG-268: a right-click on a chart's bar names that chart, by its hidden name or else its place in the section", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: TWO_CHARTS_TEXT,
  });
  const { prose, unmount } = await mount(TWO_CHARTS_TEXT, overlay);
  installLayout(prose);
  try {
    await wait(20);
    const figures = [...prose.querySelectorAll('[data-slot="atlas-chart"]')];
    const anchorOn = async (figure) => {
      const bars = drawBars(figure);
      assert.equal(await rightClickAt(bars[0]), true);
      await chooseEntry("add-document-comment");
      const { anchor } = m.comments.store.get().composer;
      m.comments.store.set({ ...m.comments.store.get(), composer: null });
      return anchor;
    };
    assert.deepEqual(await anchorOn(figures[0]), {
      kind: "chart",
      blockId: "data",
      chartId: "chart-aa",
      series: "Beta",
    });
    assert.deepEqual(await anchorOn(figures[1]), {
      kind: "chart",
      blockId: "data",
      chartIndex: 2,
      series: "Beta",
    });
    assert.deepEqual(await anchorOn(figures[2]), {
      kind: "chart",
      blockId: "other",
      chartId: "chart-zz",
      series: "Beta",
    });
  } finally {
    removeLayout();
    await unmount();
  }
});

// ── DG-209: the right-click Suggest a change, on the page's own plain words ──

const SUGGEST_TEXT = [
  "# Title {#title}",
  "",
  "Pay the bill. The *main* office stays.",
  "",
  "## Numbers {#data}",
  "",
  ':::chart{type=bar title="Regions"}',
  "Region,Alpha,Beta",
  "North,2,7",
  "South,4,9",
  ":::",
  "",
].join("\n");

/** Right-click inside a selection of `quote`; the menu's entries. */
async function entriesOnSelection(prose, quote) {
  const range = rangeOf(prose, quote);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const [line] = range.getClientRects();
  await rightClickAt(range.startContainer.parentElement, {
    clientX: line.left + 2,
    clientY: line.top + 2,
  });
  return contextEntries();
}

test("DG-209: a right-click on a selection of plain words offers Suggest a change, which opens the composer on Suggest", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const releaseSource = m.comments.suggestSource(() => SUGGEST_TEXT);
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: SUGGEST_TEXT,
  });
  const { prose, unmount } = await mount(SUGGEST_TEXT, overlay);
  installLayout(prose);
  try {
    await wait(20);
    assert.deepEqual(await entriesOnSelection(prose, "Pay the bill"), [
      "add-document-comment",
      "suggest-document-change",
    ]);
    await chooseEntry("suggest-document-change");
    const composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.kind, "text");
    assert.equal(composer.anchor.quote, "Pay the bill");
    assert.equal(composer.mode, "suggestion", "the composer opens on Suggest");
    assert.equal(composer.suggestable, true);
    m.comments.store.set({ ...m.comments.store.get(), composer: null });

    // Words across markup (the source has `*main*`): only a comment.
    const em = prose.querySelector("em");
    const crossing = document.createRange();
    crossing.setStart(
      em.previousSibling,
      em.previousSibling.data.indexOf("The"),
    );
    crossing.setEnd(em.nextSibling, " office".length);
    assert.equal(crossing.toString(), "The main office");
    const oneLine = window.Range.prototype.getClientRects;
    window.Range.prototype.getClientRects = function () {
      return this.startContainer === this.endContainer
        ? oneLine.call(this)
        : [new window.DOMRect(0, 0, 400, 16)];
    };
    try {
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(crossing);
      await rightClickAt(em, { clientX: 2, clientY: 2 });
      assert.deepEqual(contextEntries(), ["add-document-comment"]);
      await closeMenu();
    } finally {
      window.Range.prototype.getClientRects = oneLine;
    }

    // A chart's part is not words.
    const chart = prose.querySelector('[data-slot="atlas-chart"]');
    const bars = drawBars(chart);
    document.getSelection().removeAllRanges();
    await rightClickAt(bars[1]);
    assert.deepEqual(contextEntries(), ["add-document-comment"]);
    await closeMenu();

    // Without the page's Markdown (a figure's own view), Suggest is not offered.
    releaseSource();
    assert.deepEqual(await entriesOnSelection(prose, "Pay the bill"), [
      "add-document-comment",
    ]);
    await closeMenu();
  } finally {
    releaseSource();
    document.getSelection().removeAllRanges();
    m.comments.store.set({ ...m.comments.store.get(), composer: null });
    removeLayout();
    await unmount();
  }
});

// ── Owner report 2026-10-27: comments on a text written without heading ids ─────────────────

/** Headings with no ids (the starter content as first seeded), an HTML comment, odd spacing. */
const BARE_TEXT = [
  "# Intro",
  "",
  "First words of the intro.",
  "",
  "<!-- a note the writer keeps -->",
  "",
  "##   Detail  ",
  "",
  "The detail text, with  two spaces.",
  "",
].join("\n");

/** `next` with every ` {#id}` a save added taken out again. */
const withoutAddedIds = (next) => next.replace(/ \{#s-[a-z0-9]{3,8}\}/g, "");

/** The page's draft for a person who may edit it: the save's own rule, writes recorded. */
function editorDraft(text) {
  const draft = { text, writes: [] };
  draft.release = m.provideSectionIds({
    text: () => draft.text,
    prepare: (typed) => prepareMarkdownForSave(typed, text),
    write: (next) => {
      draft.writes.push(next);
      draft.text = next;
    },
  });
  return draft;
}

const COMMENT_KEY = { code: "KeyM", key: "µ", metaKey: true, altKey: true };

function pressCommentKey() {
  const event = new window.KeyboardEvent("keydown", {
    ...COMMENT_KEY,
    cancelable: true,
    bubbles: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function select(prose, quote) {
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(rangeOf(prose, quote));
  await React.act(async () => {
    document.dispatchEvent(new window.Event("selectionchange"));
  });
}

const selectionToolbar = () =>
  document.querySelector(
    '[data-slot="atlas-floating-toolbar"][data-anchor="text"]',
  );

function closeComposer() {
  m.comments.store.set({ ...m.comments.store.get(), composer: null });
}

/**
 * DG-273 (owner example 8.png): the composer just opened is written in a card floating beside the
 * passage, with the writer's avatar, and the panel beside the page draws none of its own.
 */
async function assertFloats() {
  const composer = m.comments.store.get().composer;
  assert.equal(composer?.floating, true, "the composer floats by the passage");
  // Each drawn alone, as the page draws them apart.
  const drawn = async (element, look) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = client.createRoot(host);
    try {
      await React.act(async () => root.render(element));
      return look(host);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  };
  assert.ok(
    await drawn(React.createElement(m.FloatingComposer), (host) =>
      host.querySelector(
        '[data-slot="comment-floating-composer"] [data-slot="comment-composer"][data-floating] textarea',
      ),
    ),
    "the floating card is drawn, with its field",
  );
  assert.equal(
    await drawn(React.createElement(m.CommentsPanelBody), (host) =>
      host.querySelector('[data-slot="comment-composer"]'),
    ),
    null,
    "the panel draws no composer while the floating one is open",
  );
}

test("owner report 2026-10-27: a selected passage shows a floating Add comment, which opens the composer on it", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const overlay = React.createElement(m.PreviewCommentOverlay, { text: TEXT });
  const { prose, unmount } = await mount(TEXT, overlay);
  installLayout(prose);
  try {
    await wait(20);
    assert.equal(selectionToolbar(), null, "nothing selected: no toolbar");
    await select(prose, "Pay the bill");
    const toolbar = selectionToolbar();
    assert.ok(toolbar, "the selection's toolbar is drawn");
    const add = toolbar.querySelector('button[aria-label="Add comment"]');
    assert.ok(add, "with Add comment");
    await React.act(async () => add.click());
    const composer = m.comments.store.get().composer;
    assert.equal(composer.anchor.kind, "text");
    assert.equal(composer.anchor.blockId, "title");
    assert.equal(composer.anchor.quote, "Pay the bill");
    await assertFloats();
    closeComposer();
    // A heading without an id starts no section: no toolbar for a passage there.
    await select(prose, "In no section");
    assert.equal(selectionToolbar(), null);
    document.getSelection().removeAllRanges();
    await React.act(async () => {
      document.dispatchEvent(new window.Event("selectionchange"));
    });
    assert.equal(
      selectionToolbar(),
      null,
      "the selection gone: the toolbar too",
    );
  } finally {
    document.getSelection().removeAllRanges();
    closeComposer();
    removeLayout();
    await unmount();
  }
});

test("owner report 2026-10-27: under headings without ids a reader gets no way to comment; an editor gets each one, after only the ids are written into the draft", async () => {
  bind();
  m.comments.store.set({ ...m.comments.store.get(), threads: [] });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: BARE_TEXT,
  });
  const { scroller, prose, unmount } = await mount(BARE_TEXT, overlay);
  installLayout(prose);
  let draft = null;
  try {
    await wait(40);
    // A reader (no draft): nothing anchors under an id-less heading, as before.
    await select(prose, "First words");
    assert.equal(pressCommentKey(), false, "the shortcut is left alone");
    assert.equal(selectionToolbar(), null, "no toolbar");
    assert.equal(m.comments.store.get().composer, null);
    assert.equal(m.withSectionIds(BARE_TEXT), BARE_TEXT);
    assert.equal(m.writeSectionIds(BARE_TEXT, "s-abc"), false);

    draft = editorDraft(BARE_TEXT);
    const next = m.withSectionIds(BARE_TEXT);
    const [intro, detail] = headingIdsOf(next);
    assert.ok(intro && detail, "the save gives both headings an id");
    assert.equal(
      m.withSectionIds(BARE_TEXT),
      next,
      "the same text keeps the same ids",
    );
    assert.equal(
      withoutAddedIds(next),
      BARE_TEXT,
      "only the ids differ: the comment, spacing and every other byte stay",
    );
    const opened = (blockId, quote) => {
      const composer = m.comments.store.get().composer;
      assert.ok(composer, "the composer opened");
      assert.equal(composer.anchor.blockId, blockId);
      if (quote) assert.equal(composer.anchor.quote, quote);
      // DG-273 (owner example 8.png): written in the card beside the passage, not the panel.
      assert.equal(composer.floating, true, "the composer floats by it");
      assert.deepEqual(
        draft.writes,
        [next],
        "the ids were written once, first",
      );
      assert.ok(documentAnchorsOf(draft.writes[0]).has(blockId));
      closeComposer();
      draft.writes = [];
      draft.text = BARE_TEXT;
    };

    // Cmd/Ctrl+Alt+M.
    await select(prose, "First words");
    await React.act(async () => {
      assert.equal(pressCommentKey(), true);
    });
    opened(intro, "First words");

    // The selection's floating Add comment.
    await select(prose, "The detail text");
    const add = selectionToolbar()?.querySelector(
      'button[aria-label="Add comment"]',
    );
    assert.ok(add, "the toolbar offers Add comment");
    await React.act(async () => add.click());
    opened(detail, "The detail text");

    // The right-click menu on the selection.
    assert.deepEqual(await entriesOnSelection(prose, "First words"), [
      "add-document-comment",
    ]);
    await chooseEntry("add-document-comment");
    opened(intro, "First words");

    // The margin "+" beside a block.
    document.getSelection().removeAllRanges();
    const paragraph = rangeOf(prose, "The detail text").startContainer
      .parentElement;
    const { y } = paragraph.getBoundingClientRect();
    await React.act(async () => {
      paragraph.dispatchEvent(
        new window.MouseEvent("pointermove", { bubbles: true, clientY: y + 5 }),
      );
    });
    const plus = scroller.querySelector(
      '[data-slot="comment-margin-add"] button',
    );
    assert.ok(plus, "the + is drawn beside the hovered block");
    await React.act(async () => plus.click());
    const block = m.comments.store.get().composer;
    assert.deepEqual(block?.anchor, { kind: "block", blockId: detail });
    opened(detail);

    // The draft moved on since (another edit): nothing is written, no composer opens.
    draft.text = `${BARE_TEXT}More.\n`;
    await select(prose, "First words");
    await React.act(async () => {
      pressCommentKey();
    });
    assert.equal(m.comments.store.get().composer, null);
    assert.deepEqual(draft.writes, []);
  } finally {
    draft?.release();
    document.getSelection().removeAllRanges();
    closeComposer();
    removeLayout();
    await unmount();
  }
  assert.equal(m.hasSectionIds(), false, "the page's release ends the draft");
});

test("owner report 2026-10-27: a save that gives the starter documents their heading ids changes nothing else", () => {
  // The templates the starter content is made from are written without ids: every document
  // template of the active pack's starter content, the base's two among them.
  const templates = `${layeredWorkspace()}/templates`;
  const names = readdirSync(templates)
    .filter((file) => file.endsWith(".md") && !file.endsWith(".story.md"))
    .sort();
  for (const base of ["solution-design.md", "customer-story.md"])
    assert.ok(names.includes(base), base);
  for (const name of names) {
    const bare = readFileSync(`${templates}/${name}`, "utf8");
    const headings = bare.match(/^#{1,6} /gm)?.length ?? 0;
    assert.ok(headings > 0, `${name} has headings`);
    assert.equal(
      headingIdsOf(bare).length,
      0,
      `${name} is written without ids`,
    );
    const next = prepareMarkdownForSave(bare, bare);
    assert.equal(
      headingIdsOf(next).length,
      headings,
      `${name}: every heading has an id`,
    );
    assert.equal(
      withoutAddedIds(next),
      bare,
      `${name}: only the ids are added`,
    );
    assert.equal(
      prepareMarkdownForSave(next, next),
      next,
      `${name}: once it has its ids, it is saved as it is`,
    );
  }
});

test("owner report 2026-10-27: the paged view's pages are one text: its sections and anchors run across every page", () => {
  const text = [
    "# Title {#title}",
    "",
    "Pay the bill.",
    "",
    "## Numbers {#data}",
    "",
    "Count them twice.",
    "",
  ].join("\n");
  const host = document.getElementById("root");
  host.innerHTML = [
    '<div data-slot="paged-view-sheets">',
    '<section><div data-slot="documentation-prose"><h1>Title</h1><p>Pay the bill.</p></div></section>',
    '<section><div data-slot="documentation-prose"><h2>Numbers</h2><p>Count them twice.</p></div></section>',
    "</div>",
  ].join("");
  const sheets = host.firstElementChild;
  try {
    const sections = m.previewSections(sheets, text);
    assert.deepEqual(
      sections.map((s) => s.id),
      ["title", "data"],
    );
    assert.equal(m.proseParts(sheets).length, 2, "one text part per page");
    const found = m.previewAnchorOfSelection(
      sheets,
      text,
      rangeOf(sheets, "Count them"),
    );
    assert.equal(found?.anchor.blockId, "data", "a passage on the second page");
    assert.equal(found.anchor.quote, "Count them");
    const range = m.sectionRange(sheets, sections[1]);
    assert.match(String(range), /Count them twice\./);
  } finally {
    host.innerHTML = "";
  }
});

// ── DG-271: comment marks in every view of a document ──

test("DG-271: a presentation's overlay draws the marks and their chips, and no way to start a comment", async () => {
  bind();
  m.comments.store.set({
    ...m.comments.store.get(),
    // The reader closed (an open one takes the chips' place, the next test).
    panelOpen: false,
    threads: [
      summary("t-short", {
        kind: "text",
        blockId: "_opening",
        quote: "opening words",
      }),
    ],
  });
  const ways = async (props) => {
    const overlay = React.createElement(m.PreviewCommentOverlay, {
      text: TEXT,
      ...props,
    });
    const { scroller, prose, unmount } = await mount(TEXT, overlay);
    installLayout(prose);
    try {
      // Drawn: the mark, and in a presentation its chip's avatar.
      const marks = await settled(
        () => scroller.querySelector('[data-slot="comment-marks"]'),
        (drawn) =>
          (drawn?.querySelectorAll("[data-mark-kind]").length ?? 0) > 0 &&
          (!props.readOnly ||
            drawn.querySelectorAll('[data-slot="comment-chip-avatar"]').length >
              0),
      );
      await select(prose, "Pay the bill");
      const event = new window.KeyboardEvent("keydown", {
        code: "KeyM",
        key: "µ",
        metaKey: true,
        altKey: true,
        cancelable: true,
        bubbles: true,
      });
      await React.act(async () => {
        window.dispatchEvent(event);
      });
      return {
        marks: marks?.querySelectorAll("[data-mark-kind]").length ?? 0,
        avatars: marks?.querySelectorAll('[data-slot="comment-chip-avatar"]')
          .length,
        menu:
          scroller.querySelector('[data-slot="preview-context-trigger"]') !==
          null,
        toolbar: selectionToolbar() !== null,
        shortcut: event.defaultPrevented,
      };
    } finally {
      document.getSelection().removeAllRanges();
      closeComposer();
      removeLayout();
      await unmount();
    }
  };
  const presented = await ways({ readOnly: true });
  assert.deepEqual(
    presented,
    { marks: 1, avatars: 1, menu: false, toolbar: false, shortcut: false },
    "the mark and its chip with the author's avatar; no menu, toolbar or shortcut",
  );
  assert.equal(m.comments.store.get().composer, null, "no composer opened");
  const read = await ways({});
  assert.deepEqual(
    [read.marks, read.menu, read.toolbar, read.shortcut],
    [1, true, true, true],
    "the read view's overlay keeps every way to start a comment",
  );
});

test("DG-271: while a presentation's reader is open its chips give way and the marks stay; closed, the chips return", async () => {
  bind();
  m.comments.store.set({
    ...m.comments.store.get(),
    panelOpen: false,
    threads: [
      summary("t-short", {
        kind: "text",
        blockId: "_opening",
        quote: "opening words",
      }),
    ],
  });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: TEXT,
    readOnly: true,
  });
  const { scroller, prose, unmount } = await mount(TEXT, overlay);
  installLayout(prose);
  const read = () => {
    const marks = scroller.querySelector('[data-slot="comment-marks"]');
    return {
      marks: marks?.querySelectorAll("[data-mark-kind]").length ?? 0,
      chips:
        marks?.querySelectorAll('[data-slot="comment-chip-avatar"]').length ??
        0,
    };
  };
  // What the overlay draws once it has caught up with `panelOpen` (or 2 s have passed).
  const drawn = async (panelOpen, expected) => {
    await React.act(async () => {
      m.comments.store.set({ ...m.comments.store.get(), panelOpen });
    });
    return settled(read, (reading) => isDeepStrictEqual(reading, expected));
  };
  try {
    const closed = { marks: 1, chips: 1 };
    const open = { marks: 1, chips: 0 };
    assert.deepEqual(await drawn(false, closed), closed, "closed");
    assert.deepEqual(
      await drawn(true, open),
      open,
      "the reader open: the mark alone",
    );
    assert.deepEqual(
      await drawn(false, closed),
      closed,
      "closed again: the chip is back",
    );
  } finally {
    m.comments.store.set({ ...m.comments.store.get(), panelOpen: false });
    removeLayout();
    await unmount();
  }
});

test("DG-271: the paged view draws its marks, their chips right of its pages; pages side by side keep the marks only", async () => {
  bind();
  m.comments.store.set({
    ...m.comments.store.get(),
    threads: [
      summary("t-short", {
        kind: "text",
        blockId: "_opening",
        quote: "opening words",
      }),
      summary("t-block", { kind: "block", blockId: "data" }),
    ],
  });
  const overlay = React.createElement(m.PreviewCommentOverlay, {
    text: TEXT,
    paged: true,
  });
  const { scroller, prose, unmount } = await mount(TEXT, overlay);
  installLayout(prose);
  try {
    // Two pages, one under the other (the test layout stacks each top-level block).
    const pages = [0, 1].map(() => {
      const page = document.createElement("div");
      page.className = "pagedjs_page";
      return page;
    });
    await React.act(async () => {
      prose.append(...pages);
    });
    const marks = () => scroller.querySelector('[data-slot="comment-marks"]');
    const count = (selector) => marks()?.querySelectorAll(selector).length ?? 0;
    await settled(
      () => [
        count("[data-mark-kind]"),
        count('[data-slot="comment-chip-avatar"]'),
      ],
      ([drawn, avatars]) => drawn === 2 && avatars === 2,
    );
    assert.deepEqual(
      [...marks().querySelectorAll("[data-mark-kind]")]
        .map((el) => el.getAttribute("data-thread"))
        .sort(),
      ["t-block", "t-short"],
      "the paged view draws every thread's mark",
    );
    const chips = () => [
      ...marks().querySelectorAll('[data-slot="comment-chip-avatar"]'),
    ];
    assert.equal(chips().length, 2, "each chip with its author's avatar");
    assert.equal(
      m.pagedChipEdge(prose, scroller),
      400,
      "the pages' right edge",
    );
    // A small zoom lays the pages side by side: one row.
    for (const [index, page] of pages.entries())
      page.getBoundingClientRect = () =>
        new window.DOMRect(index * 420, 600, 400, 560);
    assert.equal(m.pagedChipEdge(prose, scroller), null);
    await React.act(async () => {
      prose.append(document.createElement("p"));
    });
    await settled(
      () => [
        count("[data-mark-kind]"),
        count('[data-slot="comment-chip-avatar"]'),
      ],
      ([drawn, avatars]) => drawn === 2 && avatars === 0,
    );
    assert.equal(
      marks().querySelectorAll("[data-mark-kind]").length,
      2,
      "the marks stay",
    );
    assert.equal(chips().length, 0, "and no chip covers a page");
  } finally {
    removeLayout();
    await unmount();
  }
});

test("DG-374: the margin + beside a block inside an active lane group addresses that block, never the group", () => {
  const text = [
    "## Intro {#intro}",
    "",
    "The body text the note stands beside.",
    "",
    "The note in the lane.",
    "",
    "## Later {#later}",
    "",
    "After the group.",
    "",
  ].join("\n");
  const host = document.createElement("div");
  host.innerHTML = [
    '<div data-slot="documentation-prose">',
    '<div data-web-block="heading#0"><h2>Intro</h2></div>',
    '<div data-web-lane-group="paragraph#0">',
    '<div data-web-block="paragraph#0" id="body"><p>The body text the note stands beside.</p></div>',
    '<div data-web-lane-stack=""><div data-web-block="paragraph#1" id="note"><p>The note in the lane.</p></div></div>',
    "</div>",
    '<div data-web-block="heading#1"><h2>Later</h2></div>',
    '<div data-web-block="paragraph#2" id="after"><p>After the group.</p></div>',
    "</div>",
  ].join("");
  document.body.append(host);
  const prose = host.firstElementChild;
  // The group spans text and lane (100 to 300); the body block and the note stand side by side.
  const rects = new Map([
    ['[data-web-block="heading#0"]', [0, 40, 400, 40]],
    ["[data-web-lane-group]", [0, 100, 720, 200]],
    ["#body", [0, 100, 400, 60]],
    ["[data-web-lane-stack]", [440, 100, 280, 200]],
    ["#note", [440, 100, 260, 120]],
    ['[data-web-block="heading#1"]', [0, 320, 400, 40]],
    ["#after", [0, 380, 400, 40]],
  ]);
  const saved = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    for (const [selector, [x, y, w, h]] of rects)
      if (this.matches(selector)) return new window.DOMRect(x, y, w, h);
    return zero();
  };
  try {
    const sections = m.previewSections(prose, text);
    const at = (y) => m.previewBlockAt(prose, sections, y);
    assert.equal(at(130)?.block, prose.querySelector("#body"));
    assert.equal(at(130)?.section.id, "intro");
    assert.equal(
      at(200)?.block,
      prose.querySelector("#note"),
      "the note in the lane",
    );
    assert.equal(at(200)?.section.id, "intro");
    // Below the note, in the space the lane keeps after the group: no block, no +.
    assert.equal(at(280), null);
    assert.equal(at(395)?.block, prose.querySelector("#after"));
    assert.equal(at(395)?.section.id, "later");
    // A section's bracket is drawn by the blocks inside the group: its end edge is the note's
    // (700), not the group's (720).
    const scroller = host;
    const measured = m.measurePreview(prose, text, scroller, [
      {
        id: "section",
        number: 1,
        anchor: { kind: "block", blockId: "intro" },
        authorId: "w",
        authorName: "W",
        firstLine: "section",
        status: "open",
        createdAt: new Date(Date.now() - 60_000).toISOString(),
      },
    ]);
    const [bracket] = measured.targets;
    assert.equal(bracket?.kind, "bracket");
    assert.equal(bracket.box.x, 0);
    assert.equal(bracket.box.x + bracket.box.width, 700);
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = saved;
    host.remove();
  }
});

test("DG-317: the margin + beside a Web heading's own line is that heading's section, never the one before it", () => {
  // The Web reader wraps every top-level block (`atlasWebBlock`), so the heading is its
  // wrapper's first child: the wrapper's start is both the earlier section's end and the
  // heading's section's start.
  const text = [
    "## Intro {#intro}",
    "",
    "The intro text.",
    "",
    "## Later {#later}",
    "",
    "After the heading.",
    "",
  ].join("\n");
  const host = document.createElement("div");
  host.innerHTML = [
    '<div data-slot="documentation-prose">',
    '<div data-web-block="heading#0" id="first"><h2>Intro</h2></div>',
    '<div data-web-block="paragraph#0" id="intro-text"><p>The intro text.</p></div>',
    '<div data-web-block="heading#1" id="second"><h2>Later</h2></div>',
    '<div data-web-block="paragraph#1" id="after"><p>After the heading.</p></div>',
    "</div>",
  ].join("");
  document.body.append(host);
  const prose = host.firstElementChild;
  const rects = new Map([
    ["#first", [0, 40, 400, 40]],
    ["#intro-text", [0, 100, 400, 40]],
    ["#second", [0, 160, 400, 40]],
    ["#after", [0, 220, 400, 40]],
  ]);
  const saved = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    for (const [selector, [x, y, w, h]] of rects)
      if (this.matches(selector)) return new window.DOMRect(x, y, w, h);
    return zero();
  };
  try {
    const sections = m.previewSections(prose, text);
    const at = (y) => m.previewBlockAt(prose, sections, y);
    assert.equal(at(60)?.section.id, "intro");
    assert.equal(at(120)?.section.id, "intro");
    assert.equal(at(180)?.block, prose.querySelector("#second"));
    assert.equal(at(180)?.section.id, "later", "the heading's own line");
    assert.equal(at(240)?.section.id, "later");
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = saved;
    host.remove();
  }
});

test("DG-317: a top-level block holding a heading in its middle is the section it stands in; its end and its start agree", () => {
  // Why `previewBlockAt` may use a block's end: only top-level headings open sections, so a
  // heading inside a block (here a quote) is no section and the block's end lies in the same
  // section as its start. Were it one, the block would take that later section.
  const text = [
    "## Intro {#intro}",
    "",
    "The intro text.",
    "",
    "> The quote's lead.",
    ">",
    "> ## Quoted {#quoted}",
    ">",
    "> The quote's rest.",
    "",
  ].join("\n");
  const host = document.createElement("div");
  host.innerHTML = [
    '<div data-slot="documentation-prose">',
    '<div data-web-block="heading#0" id="first"><h2>Intro</h2></div>',
    '<div data-web-block="paragraph#0" id="intro-text"><p>The intro text.</p></div>',
    '<div data-web-block="blockquote#0" id="quote"><blockquote><p>The quote\'s lead.</p><h2>Quoted</h2><p>The quote\'s rest.</p></blockquote></div>',
    "</div>",
  ].join("");
  document.body.append(host);
  const prose = host.firstElementChild;
  const rects = new Map([
    ["#first", [0, 40, 400, 40]],
    ["#intro-text", [0, 100, 400, 40]],
    ["#quote", [0, 160, 400, 120]],
  ]);
  const saved = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    for (const [selector, [x, y, w, h]] of rects)
      if (this.matches(selector)) return new window.DOMRect(x, y, w, h);
    return zero();
  };
  try {
    const sections = m.previewSections(prose, text);
    assert.deepEqual(
      sections.map((s) => s.id),
      ["intro"],
      "a quoted heading opens no section",
    );
    const at = (y) => m.previewBlockAt(prose, sections, y);
    assert.equal(at(120)?.section.id, "intro");
    assert.equal(at(170)?.block, prose.querySelector("#quote"));
    assert.equal(at(170)?.section.id, "intro", "beside the quote's lead text");
    assert.equal(at(260)?.section.id, "intro", "beside its heading");
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = saved;
    host.remove();
  }
});

test("comment chips follow the body edge when a title reserves space for its section link", () => {
  const host = document.createElement("div");
  host.innerHTML =
    '<div data-slot="documentation-prose"><header data-slot="atlas-web-hero"><div data-slot="web-title-heading"><h1>Delivery plan</h1></div></header><p>The first delivery is ready.</p></div>';
  document.body.append(host);
  const prose = host.firstElementChild;
  prose.querySelector("h1").getBoundingClientRect = () =>
    new window.DOMRect(0, 0, 368, 42);
  prose.querySelector("p").getBoundingClientRect = () =>
    new window.DOMRect(0, 80, 400, 58);
  try {
    assert.equal(
      m.measurePreview(
        prose,
        "# Delivery plan {#delivery}\n\nThe first delivery is ready.",
        host,
        [],
      ).edge,
      400,
    );
  } finally {
    host.remove();
  }
});

test("a promoted document title keeps comment context in authored text, without masthead metadata", () => {
  const text = "# Delivery plan {#delivery}\n\nThe first delivery is ready.\n";
  const host = document.createElement("div");
  host.innerHTML = [
    '<div data-slot="documentation-prose">',
    '<header data-slot="atlas-web-hero" data-variant="masthead">',
    '<div data-slot="web-title-heading"><h1>Delivery plan</h1><button data-web-heading-anchor="">Copy link</button><span data-web-heading-status="">Link copied</span></div>',
    '<p data-part="subtitle">Programme overview</p>',
    '<div data-part="strip">Alex Admin Draft Updated today 1 min read</div>',
    '<p data-part="since">Two sections changed since your last visit</p>',
    "</header><p>The first delivery is ready.</p></div>",
  ].join("");
  document.body.append(host);
  const prose = host.firstElementChild;
  try {
    const found = m.previewAnchorOfSelection(
      prose,
      text,
      rangeOf(prose, "The first delivery"),
    );
    assert.equal(found.anchor.blockId, "delivery");
    assert.equal(found.anchor.prefix, "Delivery plan ");
    assert.equal(found.anchor.suffix, " is ready.");
    const section = m.previewSections(prose, text)[0];
    const read = m.readRange(prose, m.sectionRange(prose, section));
    assert.equal(read, "Delivery plan The first delivery is ready.");
    assert.equal(
      m.locatePreviewQuote(prose, section, found.anchor)?.toString(),
      "The first delivery",
    );
    assert.equal(
      m.previewAnchorOfSelection(prose, text, rangeOf(prose, "Alex Admin")),
      null,
    );
  } finally {
    host.remove();
  }
});

test("DG-378: no comment anchor attaches to a footnote's lane copy or to the end matter; the note is found in the end list", () => {
  const text = [
    "## Claims {#claims}",
    "",
    "A claim with a source.[^n]",
    "",
    "[^n]: The note of the claim.",
    "",
  ].join("\n");
  const host = document.createElement("div");
  // The Web reader's tree (`web-layout-extension.tsx`, `web-end-matter.ts`): the lane copy of the
  // note right after its paragraph, then the end list, the assets, the neighbours, the colophon.
  host.innerHTML = [
    '<div data-slot="documentation-prose">',
    '<div data-web-block="heading#0"><h2>Claims</h2></div>',
    '<div data-web-block="paragraph#0"><p>A claim with a source.<sup>1</sup></p></div>',
    '<div data-web-footnote-copy="" data-role="footnotes"><ol data-slot="atlas-web-footnote-copy"><li id="copy">The note of the claim.</li></ol></div>',
    '<div data-web-block="footnotes#0"><section data-slot="document-footnotes"><ol><li id="listed"><p>The note of the claim.</p></li></ol></section></div>',
    '<div data-web-end="assets"><section data-slot="atlas-web-assets"><p data-slot="atlas-web-end-label">Built from live assets</p><ul><li id="asset">The claim chart, a chart, ready</li></ul></section></div>',
    '<div data-web-end="neighbours"><nav data-slot="atlas-web-neighbours"><a href="#next">Next, The claim register</a></nav></div>',
    '<div data-web-end="colophon"><p data-slot="atlas-web-colophon" id="colophon">Published by the claim desk</p></div>',
    "</div>",
  ].join("");
  document.body.append(host);
  const prose = host.firstElementChild;
  try {
    const sections = m.previewSections(prose, text);
    assert.deepEqual(
      sections.map((s) => s.id),
      ["claims"],
    );
    const found = m.locatePreviewQuote(prose, sections[0], {
      quote: "The note of the claim",
    });
    assert.ok(found, "the note's words are found");
    assert.equal(
      found.startContainer.parentElement?.closest("li")?.id,
      "listed",
      "on the end list, never on its lane copy",
    );
    for (const [where, quote] of [
      ["the lane copy", "The note of the claim"],
      ["the assets", "The claim chart"],
      ["the neighbours", "The claim register"],
      ["the colophon", "Published by the claim desk"],
    ]) {
      const element =
        where === "the lane copy" ? prose.querySelector("#copy") : prose;
      assert.equal(
        m.previewAnchorOfSelection(prose, text, rangeOf(element, quote)),
        null,
        `a selection in ${where} anchors no comment`,
      );
    }
    const read = m.readRange(prose, m.sectionRange(prose, sections[0]));
    assert.equal(
      read.split("The note of the claim").length - 1,
      1,
      `the note's words are read once: ${read}`,
    );
    assert.doesNotMatch(read, /claim chart|claim register|claim desk/);
  } finally {
    host.remove();
  }
});
