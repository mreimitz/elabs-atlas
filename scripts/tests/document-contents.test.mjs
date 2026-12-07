/**
 * DG-184: the reading view's contents panel. Which headings it lists (the two highest levels a
 * page uses, never a cover's, contents page's, card's, figure's or screen-reader-only title),
 * which entry it marks as the reader scrolls, and the panel itself under jsdom: it appears
 * once the page draws headings (the pages view lays them out late), a click brings the heading
 * to the top and focuses it without touching the address, hiding it is remembered for the
 * account, and a page without headings shows no panel. Where the document page shows it (while
 * reading; never while editing, presenting, for an Image asset or a research bundle) is
 * `bundle-parts.test.mjs`'s; the panel on the live page is the hosted browser walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let M;
const storage = new Map();

before(async () => {
  window = installEditorDom();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (index) => [...storage.keys()][index] ?? null,
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  };
  // jsdom has no CSS namespace; the contents list escapes its entry ids with it.
  globalThis.CSS ??= { escape: (value) => String(value) };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  client = await import("react-dom/client");
  M = (
    await runnerImport("virtual:document-contents-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:document-contents-test"
              ? "\0document-contents-test"
              : null,
          load: (id) =>
            id === "\0document-contents-test"
              ? `export * from "${root}src/managed/document-contents.ts";\n` +
                `export { DocumentContents } from "${root}src/managed/document-contents-panel.tsx";\n` +
                `export { previewViewStore, previewViewActions } from "${root}src/managed/preview-view-store.ts";\n` +
                `export { setStorageAccount } from "${root}src/managed/account-storage.ts";\n` +
                `export { commentsDock } from "${root}src/comments/comments-panel.tsx";\n` +
                `export { comments } from "${root}src/comments/store.ts";`
              : null,
        },
      ],
    })
  ).module;
});
after(() => window.close());

function dom(html) {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
}

const listed = (headings) =>
  headings.map(({ level, text }) => `${level} ${text}`);

// ── Which headings ──────────────────────────────────────────────────────────

test("contents: the two highest levels the page uses, in reading order", () => {
  // The continuous preview draws `#` as h3 and `##` as h4 (under the page's own h2).
  const page = dom(`
    <h2 class="sr-only">Preview</h2>
    <h3>Introduction</h3>
    <h4>Why  this
      matters</h4>
    <h5>A detail</h5>
    <h3>Design</h3>
    <h4>Storage</h4>`);
  assert.deepEqual(listed(M.contentsHeadings(page)), [
    "1 Introduction",
    "2 Why this matters",
    "1 Design",
    "2 Storage",
  ]);
  // A document that starts one level lower lists that level and the next.
  assert.deepEqual(
    listed(M.contentsHeadings(dom("<h4>A</h4><h5>B</h5><h6>C</h6>"))),
    ["1 A", "2 B"],
  );
  assert.deepEqual(M.contentsHeadings(dom("<p>No headings</p>")), []);
});

test("contents: the Web view's title h1 is not a chapter; its h2 chapters and h3 sections are listed (DG-372)", () => {
  // RS-33 contract 3: in the Web presentation the title is an h1 in the main hero, chapters h2.
  const page = dom(`
    <header data-slot="atlas-web-hero" class="atlas-web-hero" data-position="main">
      <div data-part="text"><h1 data-part="title">The whitepaper</h1></div>
    </header>
    <h2>Introduction</h2>
    <h3>Why</h3>
    <h2>Design</h2>`);
  assert.deepEqual(listed(M.contentsHeadings(page)), [
    "1 Introduction",
    "2 Why",
    "1 Design",
  ]);
});

test("contents: the pages view's cover, contents page, cards, figures, embed notices and empty headings stay out", () => {
  const pages = dom(`
    <section data-slot="document-print-cover"><h1 data-slot="document-print-title">Whitepaper</h1></section>
    <nav data-slot="document-print-contents"><h2>Contents</h2></nav>
    <div data-slot="document-print-body">
      <h1>Overview</h1>
      <div data-card><h2>Card title</h2></div>
      <figure><h2>Figure title</h2></figure>
      <div role="status"><h2>Loading section…</h2></div>
      <div role="alert"><h2>Section unavailable</h2></div>
      <h2>   </h2>
      <h2>Scope</h2>
    </div>`);
  const found = M.contentsHeadings(pages);
  assert.deepEqual(listed(found), ["1 Overview", "2 Scope"]);
  assert.equal(found[0].element.tagName, "H1");
  // Reading the page changes nothing on it (unlike the PDF's contents).
  assert.equal(pages.querySelector("[data-print-heading], [tabindex]"), null);
});

// ── Which entry is marked ───────────────────────────────────────────────────

test("contents: the marked entry is the last heading past the reading line", () => {
  assert.equal(M.currentHeading([], 100, false), -1);
  // Before any heading reaches the line: the first.
  assert.equal(M.currentHeading([300, 600, 900], 100, false), 0);
  assert.equal(M.currentHeading([50, 600, 900], 100, false), 0);
  assert.equal(M.currentHeading([-400, 101, 900], 100, false), 1);
  assert.equal(M.currentHeading([-400, -100, 50], 100, false), 2);
  // At the end of the page the last, even when it never reaches the line.
  assert.equal(M.currentHeading([-400, 300, 700], 100, true), 2);
  const at = (scrollTop, clientHeight, scrollHeight) =>
    M.scrolledToEnd({ scrollTop, clientHeight, scrollHeight });
  assert.equal(at(500, 500, 1000), true);
  assert.equal(at(400, 500, 1000), false);
  // A page that does not scroll is not "at the end": the line decides.
  assert.equal(at(0, 500, 500), false);
});

// ── The panel ───────────────────────────────────────────────────────────────

/** The page as the continuous preview draws it; each heading reports `data-top` as its top. */
function preview(headings) {
  const children = headings.map(([tag, text, top]) =>
    React.createElement(tag, { key: text, "data-top": top }, text),
  );
  return React.createElement(
    "section",
    { "data-slot": "markdown-preview" },
    ...children,
  );
}

async function settle() {
  for (let i = 0; i < 3; i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

async function mount(content, props = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  const render = (next) =>
    React.act(async () => {
      reactRoot.render(React.createElement(M.DocumentContents, props, next));
    });
  await render(content);
  await settle();
  return {
    host,
    render: async (next) => {
      await render(next);
      await settle();
    },
    unmount: async () => {
      await React.act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const entries = (host) =>
  [...host.querySelectorAll('[data-slot="table-of-contents-item"] a')].map(
    (link) => link.textContent,
  );

/**
 * Layout under jsdom: a heading's top is its `data-top` less its scroller's scroll offset, and
 * the scroller scrolls by `scrollTo`.
 */
function fakeLayout() {
  const scroll = new WeakMap();
  Object.defineProperty(window.HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get() {
      return scroll.get(this) ?? 0;
    },
    set(value) {
      scroll.set(this, value);
    },
  });
  const scrolls = [];
  window.HTMLElement.prototype.scrollTo = function ({ top }) {
    scrolls.push([this.dataset.slot, top]);
    this.scrollTop = top;
  };
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const scroller = this.parentElement?.closest(
      '[data-slot="markdown-preview"], [data-slot="document-contents-list"]',
    );
    const top =
      Number(this.getAttribute?.("data-top") ?? 0) -
      (scroller ? scroller.scrollTop : 0);
    const height = Number(this.getAttribute?.("data-height") ?? 0);
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: 0,
      bottom: top + height,
      width: 0,
      height,
    };
  };
  return scrolls;
}

const link = (host, text) =>
  [...host.querySelectorAll('[data-slot="table-of-contents-item"] a')].find(
    (entry) => entry.textContent === text,
  );
const marked = (host) =>
  host.querySelector('[aria-current="location"]')?.textContent;
const closeButton = (panel) =>
  panel.querySelector('button[aria-label="Close document panel"]');
const press = (element) =>
  React.act(async () => {
    element.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });

test("contents panel: lists the page's chapters and sections right of the page and goes to one on a click", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  const scrolls = fakeLayout();
  const address = window.location.href;
  const view = await mount(
    preview([
      ["h3", "Introduction", 0],
      ["h4", "Background", 400],
      ["h5", "Detail", 500],
      ["h3", "Design", 900],
    ]),
  );
  const panel = view.host.querySelector('[data-slot="document-contents"]');
  assert.ok(panel, "the panel is shown");
  assert.equal(panel.dataset.state, "open");
  assert.equal(panel.hasAttribute("inert"), false);
  // Right of the page: the panel comes after the page in the layout.
  const layout = view.host.querySelector(
    '[data-slot="document-contents-layout"]',
  );
  assert.equal(layout.lastElementChild, panel);
  // DG-272: the diagram panels' chrome; its title and X sit above the list, which scrolls on
  // its own. Where the page offers no comments there is no tab list.
  assert.ok(panel.querySelector('[data-slot="document-reader-panel"]'));
  const list = panel.querySelector('[data-slot="document-contents-list"]');
  assert.ok(list.querySelector('nav[data-slot="table-of-contents"]'));
  assert.ok(closeButton(panel));
  assert.equal(list.contains(closeButton(panel)), false);
  assert.equal(panel.querySelector('[role="tablist"]'), null);
  assert.deepEqual(entries(view.host), [
    "Introduction",
    "Background",
    "Design",
  ]);
  assert.equal(
    view.host
      .querySelector('nav[data-slot="table-of-contents"]')
      .getAttribute("aria-label"),
    "Contents",
  );
  // The first heading is at the reading line: its entry is marked.
  assert.equal(marked(view.host), "Introduction");

  await press(link(view.host, "Design"));
  // Only the page's own scroller moves: the heading comes to rest just below its top.
  assert.deepEqual(scrolls, [["markdown-preview", 884]]);
  const heading = [...view.host.querySelectorAll("h3")].find(
    (h) => h.textContent === "Design",
  );
  assert.equal(document.activeElement, heading);
  assert.equal(marked(view.host), "Design");
  // The document's address stays as it is.
  assert.equal(window.location.href, address);
  await view.unmount();
});

test("contents panel: a clicked heading stays in place while the content above it grows, until the reader scrolls", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  fakeLayout();
  const view = await mount(
    preview([
      ["h3", "Introduction", 0],
      ["h3", "Design", 900],
      ["h3", "Operations", 1300],
    ]),
  );
  const scroller = view.host.querySelector('[data-slot="markdown-preview"]');
  await press(link(view.host, "Design"));
  assert.equal(scroller.scrollTop, 884);
  // A picture above it draws late and pushes it 300 px down: it is brought back.
  const design = [...view.host.querySelectorAll("h3")].find(
    (h) => h.textContent === "Design",
  );
  design.setAttribute("data-top", "1200");
  scroller.dispatchEvent(new window.Event("scroll"));
  await settle();
  assert.equal(scroller.scrollTop, 1184);
  assert.equal(marked(view.host), "Design");
  // The reader's own scrolling ends the hold: the page stays where the reader puts it.
  scroller.dispatchEvent(new window.Event("wheel", { bubbles: true }));
  scroller.scrollTop = 1290;
  scroller.dispatchEvent(new window.Event("scroll"));
  await settle();
  assert.equal(scroller.scrollTop, 1290);
  assert.equal(marked(view.host), "Operations");
  await view.unmount();
});

test("contents panel: a view that shows the heading itself (the pages view) answers the click, and the entry stays marked until the reader scrolls", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  const scrolls = fakeLayout();
  const view = await mount(
    preview([
      ["h3", "Introduction", 0],
      ["h3", "Design", 900],
    ]),
  );
  const asked = [];
  view.host.addEventListener(M.CONTENTS_GO_EVENT, (event) => {
    asked.push(event.target.textContent);
    event.preventDefault();
  });
  await press(link(view.host, "Design"));
  assert.deepEqual(asked, ["Design"]);
  assert.deepEqual(scrolls, [], "the panel leaves the scrolling to the view");
  assert.equal(document.activeElement?.textContent, "Design");
  assert.equal(marked(view.host), "Design");
  // The view places the heading itself, so it may sit below the reading line, under
  // the previous chapter's end: the clicked entry stays marked until the reader scrolls.
  const scroller = view.host.querySelector('[data-slot="markdown-preview"]');
  scroller.dispatchEvent(new window.Event("scroll"));
  await settle();
  assert.equal(marked(view.host), "Design");
  scroller.dispatchEvent(new window.Event("wheel", { bubbles: true }));
  scroller.dispatchEvent(new window.Event("scroll"));
  await settle();
  assert.equal(marked(view.host), "Introduction");
  await view.unmount();
});

test("contents panel: chapters read bolder than sections, and the list keeps the marked entry in sight", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  const scrolls = fakeLayout();
  const view = await mount(
    preview(
      Array.from({ length: 8 }, (_, index) => [
        index % 2 ? "h4" : "h3",
        `Heading ${index + 1}`,
        index * 400,
      ]),
    ),
  );
  assert.deepEqual(
    [
      ...view.host.querySelectorAll('[data-slot="document-contents-chapter"]'),
    ].map((chapter) => chapter.textContent),
    ["Heading 1", "Heading 3", "Heading 5", "Heading 7"],
  );
  // The list shows 120 px: the first three entries, 40 px apart.
  const list = view.host.querySelector('[data-slot="document-contents-list"]');
  list.setAttribute("data-height", "120");
  Object.defineProperty(list, "clientHeight", { value: 120 });
  list.querySelectorAll("[data-toc-id]").forEach((entry, index) => {
    entry.setAttribute("data-top", String(index * 40));
    entry.setAttribute("data-height", "30");
  });
  const scroller = view.host.querySelector('[data-slot="markdown-preview"]');
  const readTo = async (top) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new window.Event("scroll"));
    await settle();
  };
  // An entry in sight is marked without moving the list.
  await readTo(800);
  assert.equal(marked(view.host), "Heading 3");
  assert.deepEqual(scrolls, []);
  // Read on past what the list shows: the list alone brings the marked entry back into sight.
  await readTo(2000);
  assert.equal(marked(view.host), "Heading 6");
  assert.equal(scrolls.length, 1);
  const [box, listTop] = scrolls[0];
  assert.equal(box, "document-contents-list");
  assert.ok(
    200 - listTop >= 0 && 200 + 30 - listTop <= 120,
    `entry in sight at list scroll ${listTop}`,
  );
  await view.unmount();
});

test("contents panel: on a phone it opens over the page from the corner button and shuts after a pick", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  fakeLayout();
  const width = window.innerWidth;
  window.innerWidth = 500;
  try {
    const view = await mount(
      preview([
        ["h3", "Introduction", 0],
        ["h3", "Design", 900],
      ]),
    );
    const panel = () =>
      view.host.querySelector('[data-slot="document-contents"]');
    // Shut on arrival, whatever the wide screen remembers: the page is not covered.
    assert.equal(panel().dataset.state, "closed");
    assert.equal(panel().hasAttribute("data-overlay"), true);
    const show = view.host.querySelector(
      '[data-slot="document-contents-show"]',
    );
    assert.ok(show, "the corner button is there");
    await React.act(async () => show.click());
    assert.equal(panel().dataset.state, "open");
    // Opening focuses the first entry on the next frame, before a reader can see the list and
    // pick: wait for that frame, or it takes the focus back from the picked heading.
    await settle();
    await press(link(view.host, "Design"));
    await settle();
    assert.equal(document.activeElement?.textContent, "Design");
    assert.equal(panel().dataset.state, "closed");
    // Escape shuts it too; neither touches the remembered choice.
    await React.act(async () =>
      view.host.querySelector('[data-slot="document-contents-show"]').click(),
    );
    await React.act(async () => {
      panel().dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    assert.equal(panel().dataset.state, "closed");
    assert.equal(M.previewViewStore.get().contents, true);
    await view.unmount();
  } finally {
    window.innerWidth = width;
  }
});

test("contents panel: hiding it is remembered for the account; a page without headings has none", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  const view = await mount(preview([["h3", "Only chapter", 0]]));
  const panel = () =>
    view.host.querySelector('[data-slot="document-contents"]');
  // DG-272: the panel's X hides it.
  const hide = closeButton(panel());
  assert.ok(hide);
  await React.act(async () => hide.click());
  // It slides shut: still there, closed and out of reach.
  assert.equal(panel().dataset.state, "closed");
  assert.equal(panel().hasAttribute("inert"), true);
  // The show button floats in the page's top right corner.
  const show = view.host.querySelector('[data-slot="document-contents-show"]');
  assert.ok(show);
  assert.ok(
    show.closest('[data-slot="document-contents-collapsed"]').parentElement !==
      panel(),
  );
  assert.equal(M.previewViewStore.get().contents, false);
  const stored = [...storage.entries()].find(([key]) =>
    key.startsWith("atlas.managed.document-preview.v1:t:reader"),
  );
  assert.equal(JSON.parse(stored[1]).contents, false);
  await React.act(async () => show.click());
  assert.equal(panel().dataset.state, "open");
  assert.equal(
    view.host.querySelector('[data-slot="document-contents-show"]'),
    null,
  );
  assert.equal(M.previewViewStore.get().contents, true);
  // Without headings: neither the panel nor its show button.
  await view.render(React.createElement("p", null, "Just text"));
  assert.equal(
    view.host.querySelector(
      '[data-slot="document-contents"], [data-slot="document-contents-show"]',
    ),
    null,
  );
  await view.unmount();
});

test("DG-272: where the page offers comments, Contents and Comments are tabs of one panel", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  M.previewViewActions.setContents(true);
  fakeLayout();
  // The page's Comments panel is mounted (it offers the dock) and comments are bound.
  M.commentsDock.set({ offered: true, claims: 0 });
  M.comments.store.set({
    host: {
      documentId: "d1",
      subjectId: null,
      moderate: false,
      shownPublication: null,
      assetHash: "#m/doc/d1",
    },
    visible: false,
    panelOpen: false,
  });
  const view = await mount(
    preview([
      ["h3", "Introduction", 0],
      ["h3", "Design", 900],
    ]),
  );
  try {
    const panel = () =>
      view.host.querySelector('[data-slot="document-contents"]');
    const title = () =>
      panel().querySelector(
        '[data-slot="document-panel-header"] [aria-selected="true"]',
      )?.textContent;
    // The panel claims the dock: the page's own Comments panel stays out.
    assert.equal(M.commentsDock.get().claims, 1);
    assert.equal(panel().dataset.state, "open");
    assert.equal(panel().dataset.tab, "contents");
    const tabs = panel().querySelector('[role="tablist"]');
    assert.ok(tabs, "a tab list");
    assert.equal(
      tabs.closest('[data-slot="document-panel-header"]') !== null,
      true,
      "the tabs are the header",
    );
    assert.equal(
      panel().querySelector('[data-slot="inspector-panel"]'),
      null,
      "no duplicated inspector title band",
    );
    assert.deepEqual(
      [...tabs.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
      ["Contents", "Comments"],
    );
    assert.equal(title(), "Contents");
    // The Comments button (or Add comment) opens it on Comments.
    await React.act(async () => M.comments.openPanel());
    await settle();
    assert.equal(panel().dataset.state, "open");
    assert.equal(panel().dataset.tab, "comments");
    assert.equal(title(), "Comments");
    const region = panel().querySelector('[data-slot="comments-panel"]');
    assert.ok(region, "the comments list is in the panel");
    assert.equal(region.dataset.state, "open");
    assert.ok(region.querySelector('[data-slot="comments-body"]'));
    // One panel: the contents list is kept but hidden.
    assert.equal(
      view.host.querySelectorAll('[data-slot="document-contents"]').length,
      1,
    );
    // The Contents tab shows the list again and closes the comments.
    const contentsTab = panel().querySelector(
      '[data-slot="document-contents-tab"]',
    );
    await React.act(async () => {
      contentsTab.dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await settle();
    assert.equal(panel().dataset.tab, "contents");
    assert.equal(M.comments.store.get().panelOpen, false);
    // The Comments tab opens the comments.
    const commentsTab = panel().querySelector(
      '[data-slot="document-comments-tab"]',
    );
    await React.act(async () => {
      commentsTab.dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await settle();
    assert.equal(M.comments.store.get().panelOpen, true);
    assert.equal(panel().dataset.tab, "comments");
    // X closes the whole panel; the corner button opens it on Contents.
    await React.act(async () => closeButton(panel()).click());
    await settle();
    assert.equal(panel().dataset.state, "closed");
    assert.equal(M.comments.store.get().panelOpen, false);
    assert.equal(M.previewViewStore.get().contents, false);
    await React.act(async () =>
      view.host.querySelector('[data-slot="document-contents-show"]').click(),
    );
    await settle();
    assert.equal(panel().dataset.state, "open");
    assert.equal(panel().dataset.tab, "contents");
    // Without headings there is no panel: the claim is let go.
    await view.render(React.createElement("p", null, "Just text"));
    assert.equal(M.commentsDock.get().claims, 0);
  } finally {
    await view.unmount();
    // Unbinding also stops the list's polling.
    M.comments.unbind("d1");
    M.commentsDock.set({ offered: false, claims: 0 });
  }
});

test("reading progress stays below the panel body and follows real scroll position through closing and reopening", async () => {
  M.setStorageAccount({ tenantId: "t", id: "progress-reader" });
  M.previewViewActions.setContents(true);
  fakeLayout();
  const view = await mount(
    preview([
      ["h3", "Introduction", 0],
      ["h3", "Scope", 900],
    ]),
    { words: 1000 },
  );
  try {
    const scroller = view.host.querySelector('[data-slot="markdown-preview"]');
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1400 },
    });
    const footer = view.host.querySelector(
      '[data-slot="document-reading-progress"]',
    );
    assert.ok(footer, "a shared reading footer exists");
    assert.equal(
      footer.previousElementSibling.dataset.slot,
      "document-panel-body",
      "the footer is outside the scrolling tab content",
    );
    const progress = footer.querySelector('[role="progressbar"]');
    assert.equal(progress.getAttribute("aria-label"), "Reading progress");
    await React.act(async () => {
      scroller.scrollTop = 500;
      scroller.dispatchEvent(new window.Event("scroll"));
    });
    await settle();
    assert.equal(progress.getAttribute("aria-valuenow"), "50");
    assert.equal(progress.getAttribute("aria-valuetext"), "50% read");
    assert.equal(
      footer.querySelector('[data-slot="document-reading-status"]').textContent,
      "50% read 2 min left",
    );
    await press(closeButton(view.host));
    await settle();
    assert.equal(footer.hidden, true, "closing the panel hides progress too");
    scroller.scrollTop = 1000;
    await press(
      view.host.querySelector('[data-slot="document-contents-show"]'),
    );
    await settle();
    assert.equal(footer.hidden, false);
    assert.equal(
      progress.getAttribute("aria-valuenow"),
      "100",
      "reopening measures the latest position",
    );
    assert.equal(
      footer.querySelector('[data-slot="document-reading-status"]').textContent,
      "100% read done",
    );
  } finally {
    await view.unmount();
  }
});

test("contents panel: follows headings the page draws later (the pages view lays out late)", async () => {
  M.setStorageAccount({ tenantId: "t", id: "reader" });
  const view = await mount(React.createElement("div", { id: "late-pages" }));
  assert.equal(
    view.host.querySelector('[data-slot="document-contents"]'),
    null,
  );
  // As the pages view does: the laid-out pages are put in by hand, outside React.
  const pages = view.host.querySelector("#late-pages");
  await React.act(async () => {
    pages.innerHTML =
      '<section data-slot="document-print-cover"><h1>Cover</h1></section><h1>Chapter one</h1><h2>Section</h2>';
  });
  await settle();
  assert.deepEqual(entries(view.host), ["Chapter one", "Section"]);
  await view.unmount();
});

test("preview preferences: a value stored before the contents flag still reads", () => {
  storage.set(
    "atlas.managed.document-preview.v1:t:older",
    JSON.stringify({ view: "paged", zoom: "fit-page" }),
  );
  // Another account hid the panel first: its choice does not carry over.
  M.setStorageAccount({ tenantId: "t", id: "hider" });
  M.previewViewActions.setContents(false);
  M.setStorageAccount({ tenantId: "t", id: "older" });
  assert.deepEqual(M.previewViewStore.get(), {
    view: "paged",
    zoom: "fit-page",
    contents: true,
    web: true,
  });
  M.setStorageAccount({ tenantId: "t", id: "hider" });
  assert.equal(M.previewViewStore.get().contents, false);
  storage.set(
    "atlas.managed.document-preview.v1:t:broken",
    JSON.stringify({ view: "paged", zoom: "fit-page", contents: "yes" }),
  );
  M.setStorageAccount({ tenantId: "t", id: "broken" });
  assert.equal(M.previewViewStore.get().view, "web");
});

test("DG-247: continuous stored before the Web view existed reads as Web", () => {
  storage.set(
    "atlas.managed.document-preview.v1:t:before-web",
    JSON.stringify({ view: "continuous", zoom: "fit-width" }),
  );
  M.setStorageAccount({ tenantId: "t", id: "before-web" });
  assert.equal(M.previewViewStore.get().view, "web");
});

test("DG-252: the Continuous view is retired; a choice of it stored since the Web view existed reads as Web too", () => {
  storage.set(
    "atlas.managed.document-preview.v1:t:chose-continuous",
    JSON.stringify({
      view: "continuous",
      zoom: 1.2,
      web: true,
      contents: false,
    }),
  );
  M.setStorageAccount({ tenantId: "t", id: "chose-continuous" });
  const read = M.previewViewStore.get();
  assert.equal(read.view, "web");
  assert.equal(read.zoom, 1.2, "the rest of the stored choice is kept");
  assert.equal(read.contents, false);
  // The paged view is still remembered as before.
  M.previewViewActions.setView("paged");
  M.setStorageAccount({ tenantId: "t", id: "hider" });
  M.setStorageAccount({ tenantId: "t", id: "chose-continuous" });
  assert.equal(M.previewViewStore.get().view, "paged");
});
