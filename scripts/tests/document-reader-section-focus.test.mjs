/**
 * DG-407: in the Web view keyboard focus follows every in-page section link to its target.
 * `document.activeElement` is the heading after: the outline rail, the Contents sheet (below
 * 1040 px), a heading's section link, a section address (the masthead's first-change link) and,
 * for the footnote back link, the reference it returns to. The Pages view keeps its behaviour.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = `${root}tests/fixtures/document-reader/outline/`;
const TEXT = readFileSync(`${fixtures}outline.md`, "utf8");

// A DOM for the mounted tests (the server-rendered ones need none).
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of [
  "HTMLElement",
  "Element",
  "Node",
  "MutationObserver",
  "KeyboardEvent",
  "MouseEvent",
  "CustomEvent",
  "Event",
  "getComputedStyle",
])
  globalThis[name] = window[name];
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { bodyExtensionsOf } = await load(
  "src/managed/use-document-references.ts",
);
const { readerWebLayoutExtension } = await load(
  "src/managed/document-web/masthead-extension.tsx",
);

const { WebSectionMenu } = await load(
  "src/managed/document-web/web-section-menu.tsx",
);
const { WebHeadingAnchor, WebEndMatterContext } = await load(
  "src/managed/document-web/web-end-matter-view.tsx",
);
const { revealSection } = await load(
  "src/managed/document-web/focus-heading.ts",
);
const { footnotesExtension } = await load(
  "src/managed/document-footnotes-extension.tsx",
);

const idOf = (heading) =>
  [...WORDS].find(([, words]) => words === heading.textContent.trim())?.[0] ??
  null;
const WORDS = new Map(
  [...TEXT.matchAll(/^#+ (.+?) \{#([^}]+)\}$/gm)].map(([, words, id]) => [
    id,
    words,
  ]),
);
const PROSE_HEADINGS =
  '[data-slot="documentation-prose"] :is(h2, h3, h4, h5, h6)';
const prose = (text) =>
  h(DocumentationMarkdown, {
    text,
    variant: "document",
    extensions: [
      ...bodyExtensionsOf(text, null, { images: null }),
      readerWebLayoutExtension(text, { name: "" }, null),
    ],
  });
const frames = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
window.HTMLElement.prototype.scrollIntoView ??= () => {};
// Radix menus: jsdom has no pointer capture, PointerEvent or DOMRect.
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.HTMLElement.prototype.setPointerCapture ??= () => {};
window.HTMLElement.prototype.releasePointerCapture ??= () => {};
globalThis.PointerEvent ??= class PointerEvent extends window.MouseEvent {};
globalThis.DOMRect ??= window.DOMRect;

async function mounted(text) {
  const pane = document.createElement("section");
  pane.setAttribute("data-slot", "markdown-preview");
  pane.setAttribute("data-presentation", "web");
  document.body.replaceChildren(pane);
  let y = 0;
  Object.defineProperties(pane, {
    scrollTop: {
      get: () => y,
      set: (v) => {
        y = v;
      },
      configurable: true,
    },
    scrollHeight: { get: () => 4000, configurable: true },
    clientHeight: { get: () => 900, configurable: true },
  });
  pane.getBoundingClientRect = () => ({ top: 0, bottom: 900, height: 900 });
  pane.scrollTo = ({ top }) => {
    y = top;
    pane.dispatchEvent(new window.Event("scroll"));
  };
  const app = createRoot(pane);
  await act(async () => {
    app.render([
      h(WebSectionMenu, { key: "nav", text, references: null, name: "" }),
      h("div", { key: "prose" }, prose(text)),
    ]);
  });
  [...pane.querySelectorAll(PROSE_HEADINGS)].forEach((heading, index) => {
    heading.getBoundingClientRect = () => {
      const top = 600 + index * 400 - y;
      return { top, bottom: top + 30 };
    };
  });
  pane.dispatchEvent(new window.Event("scroll"));
  await frames();
  return { pane, app };
}

test("an outline rail entry moves focus to its heading", async () => {
  const { pane, app } = await mounted(TEXT);
  const entry = [
    ...pane.querySelectorAll('[data-slot="web-outline-entry"]'),
  ].find((it) => it.textContent.includes("Introducing data products"));
  assert.ok(entry, "the entry");
  await act(async () => entry.click());
  assert.equal(document.activeElement.tagName, "H2");
  assert.equal(idOf(document.activeElement), "introducing");
  assert.equal(document.activeElement.getAttribute("tabindex"), "-1");
  await act(async () => app.unmount());
});

test("a Contents sheet pick (below 1040 px) moves focus to its heading", async () => {
  const { pane, app } = await mounted(TEXT);
  const open = pane.querySelector('[data-slot="web-section-menu-open"]');
  open.focus();
  await act(async () => {
    open.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await frames();
  const items = [
    ...document.querySelectorAll('[data-slot="web-section-menu-tree-chapter"]'),
  ];
  assert.ok(items.length > 1, "the sheet lists the chapters");
  const item = items.find((it) => it.textContent.includes("Introducing"));
  await act(async () => {
    item.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await frames();
  assert.equal(idOf(document.activeElement), "introducing");
  await act(async () => app.unmount());
});

test("a heading's section link copies the address and moves focus to its heading", async () => {
  document.body.innerHTML = `<div data-presentation="web"><div data-web-block><h2>Heading words</h2><span id="slot"></span></div></div>`;
  const slot = document.getElementById("slot");
  const app = createRoot(slot);
  await act(async () => {
    app.render(
      h(WebEndMatterContext.Provider, {
        value: { sectionHref: (id) => `#section-${id}` },
        children: h(WebHeadingAnchor, { id: "words", title: "Heading words" }),
      }),
    );
  });
  const link = document.querySelector("[data-web-heading-anchor]");
  assert.ok(link, "the section link");
  const status = document.querySelector('[role="status"]');
  assert.ok(status, "a polite status region beside the link");
  assert.equal(status.textContent, "", "silent until copied");
  Object.defineProperty(globalThis.navigator, "clipboard", {
    value: { writeText: async () => {} },
    configurable: true,
  });
  link.focus();
  await act(async () => link.click());
  await frames();
  assert.equal(document.activeElement.tagName, "H2");
  assert.equal(document.activeElement.getAttribute("tabindex"), "-1");
  assert.equal(
    status.textContent,
    "Link to section Heading words copied",
    "the confirmation is said while focus is on the heading",
  );
  await act(async () => app.unmount());
});

// Limit: this calls `revealSection` itself. That `SectionPreview` (markdown-document-workspace)
// calls it when an address names a section is covered by the walk step readerChangedSinceVisitWalk
// (focus after the first-change link at 1392 and 390 px), not here: SectionPreview is not exported
// and needs the whole preview's contexts.
test("a section address (the first-change link) scrolls to its heading and focuses it, in the Web view only", () => {
  for (const [presentation, focused] of [
    ["web", true],
    ["pages", false],
  ]) {
    document.body.innerHTML = `<section data-presentation="${presentation}"><h2>Introducing</h2></section>`;
    const heading = document.querySelector("h2");
    let scrolled = 0;
    heading.scrollIntoView = () => scrolled++;
    revealSection(heading);
    assert.equal(scrolled, 1, `${presentation} scrolls`);
    assert.equal(document.activeElement === heading, focused, presentation);
  }
});

test("a footnote back link returns focus to its reference", async () => {
  document.body.innerHTML = "";
  const app = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const text = "Claim.[^1]\n\n[^1]: The note.\n";
  await act(async () => {
    app.render(
      h(DocumentationMarkdown, {
        text,
        variant: "document",
        extensions: [footnotesExtension],
      }),
    );
  });
  const back = document.querySelector('[data-slot="document-footnote-back"]');
  assert.ok(back, "the back link");
  await act(async () => back.click());
  const ref = document.activeElement;
  assert.equal(ref.getAttribute("data-slot"), null);
  assert.ok(ref.closest('[data-slot="document-footnote-ref"]'));
  await act(async () => app.unmount());
});
