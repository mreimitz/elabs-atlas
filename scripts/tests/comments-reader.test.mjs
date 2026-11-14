// DG-218: presentation mode reads comments and writes none. Its reader shows the open thread
// with the shared panel body in read-only form: the entries, but no composer (even one left
// open on the page), no reply field, Resolve, Mute, Edit or Delete. The page's own panel body,
// for the same state, offers them, so the check is not vacuous.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#doc/Team/flow.yaml",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.MutationObserver = window.MutationObserver;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.localStorage = window.localStorage;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS = { escape: (value) => value };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const { CommentsReader, CommentsPanelBody, comments } = (
  await runnerImport("virtual:comments-reader-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:comments-reader-test"
            ? "\0comments-reader-test"
            : null,
        load: (id) =>
          id === "\0comments-reader-test"
            ? `export { CommentsReader } from "${root}src/comments/comments-reader.tsx";\n` +
              `export { CommentsPanelBody } from "${root}src/comments/comments-panel.tsx";\n` +
              `export { comments } from "${root}src/comments/store.ts";`
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const DOC = "11111111-1111-4111-8111-111111111111";
const ADA = "33333333-3333-4333-8333-333333333333";
const ADA_PERSON = { id: ADA, displayName: "Ada", markerColor: 0 };
// Now: an entry is editable only within its edit window after it was written.
const NOW = new Date().toISOString();
const entry = {
  id: "e1",
  threadId: "t1",
  authorId: ADA,
  author: ADA_PERSON,
  body: "Is this the primary?",
  mentions: [],
  mentionGroups: [],
  pictureId: null,
  createdAt: NOW,
  editedAt: null,
  deletedAt: null,
};
const thread = {
  id: "t1",
  documentId: DOC,
  anchor: { kind: "element", elementId: "api" },
  anchorLabel: "API",
  revisionId: DOC,
  publicationId: null,
  publicationNumber: null,
  proposalId: null,
  mode: "comment",
  status: "open",
  createdBy: ADA,
  author: ADA_PERSON,
  createdAt: NOW,
  resolvedBy: null,
  resolvedAt: null,
  resolvedNote: null,
  resolvedRevisionId: null,
  orphaned: false,
  orphanedRevisionId: null,
};

function seed(extra = {}) {
  comments.store.set({
    ...comments.store.get(),
    // Ada moderates: every write would be offered to her.
    host: {
      documentId: DOC,
      subjectId: ADA,
      moderate: true,
      shownPublication: null,
      assetHash: "#doc/Team/flow.yaml",
    },
    threads: [
      {
        ...thread,
        firstEntry: entry,
        entryCount: 1,
        lastReadAt: null,
        muted: false,
      },
    ],
    load: "ready",
    visible: true,
    panelOpen: true,
    openThreadId: "t1",
    view: {
      status: "ready",
      error: null,
      data: {
        thread,
        entries: [entry],
        truncated: false,
        lastReadAt: null,
        muted: false,
        people: [ADA_PERSON],
      },
    },
    ...extra,
  });
}

async function render(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  return { host, unmount: () => act(() => reactRoot.unmount()) };
}

// Leaves the controller unbound, so its poll does not hold the process open.
test.after(() => comments.unbind(DOC));

const buttons = (host) =>
  [...host.querySelectorAll("button")].map((b) => b.textContent.trim());

// DG-273: Edit, Copy link and Mute sit in the card's more menu (opened from the keyboard, as
// a person would; it portals to the page's body), not among the card's buttons.
async function moreMenu(host) {
  const more = host.querySelector("[data-slot=comment-more]");
  assert.ok(more, "the card has a more menu");
  const key = (target, value) =>
    act(async () => {
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: value, bubbles: true }),
      );
    });
  await key(more, "Enter");
  const items = [...document.querySelectorAll("[role=menuitem]")].map((item) =>
    item.textContent.trim(),
  );
  await key(document.activeElement ?? document.body, "Escape");
  return items;
}

test("the page's panel body offers reply, resolve, mute and edit (the contrast)", async () => {
  seed();
  const view = await render(h(CommentsPanelBody));
  assert.ok(view.host.querySelector("textarea"), "a reply field");
  assert.ok(view.host.querySelector("[data-slot=comment-resolve]"));
  const items = await moreMenu(view.host);
  for (const label of ["Edit", "Copy link", "Mute"])
    assert.ok(items.includes(label), label);
  await view.unmount();
});

test("the presentation reader shows the thread and offers no change", async () => {
  seed();
  const view = await render(h(CommentsReader));
  const reader = view.host.querySelector("[data-slot=comments-reader]");
  assert.ok(reader, "the reader is open");
  assert.equal(reader.getAttribute("aria-label"), "Comments");
  assert.equal(reader.getAttribute("data-diagram-export"), "exclude");
  assert.ok(reader.textContent.includes("Is this the primary?"));
  assert.equal(view.host.querySelector("textarea"), null, "no reply field");
  assert.equal(view.host.querySelector("[data-slot=comment-resolve]"), null);
  for (const label of ["Mute", "Edit", "Delete"])
    assert.ok(!buttons(view.host).includes(label), label);
  const items = await moreMenu(view.host);
  assert.ok(items.includes("Copy link"), "the link may still be copied");
  for (const label of ["Mute", "Edit"])
    assert.ok(!items.includes(label), label);
  await view.unmount();
});

test("a composer left open on the page is not offered in the reader", async () => {
  seed({
    openThreadId: null,
    view: null,
    composer: { anchor: { kind: "element", elementId: "api" }, label: "API" },
  });
  const view = await render(h(CommentsReader));
  assert.equal(view.host.querySelector("[data-slot=comments-new]"), null);
  assert.equal(view.host.querySelector("textarea"), null);
  assert.ok(
    view.host.querySelector("[data-slot=comments-list] [data-thread=t1]"),
    "the list instead",
  );
  await view.unmount();
});

// A button the reader focused would show its tooltip, and the tooltip would take the first
// Escape (DG-273 put the filter button first): the reader takes focus itself.
test("opened, the reader takes focus itself, not a button with a tooltip", async () => {
  seed();
  const view = await render(h(CommentsReader));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const reader = view.host.querySelector("[data-slot=comments-reader]");
  assert.equal(document.activeElement, reader);
  await view.unmount();
});

test("closed, the reader draws nothing; its close button closes it", async () => {
  seed();
  const view = await render(h(CommentsReader));
  const close = view.host.querySelector('button[aria-label="Close comments"]');
  await act(async () => close.click());
  assert.equal(comments.store.get().panelOpen, false);
  assert.equal(view.host.querySelector("[data-slot=comments-reader]"), null);
  await view.unmount();
});
