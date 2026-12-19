// DG-285 (RS-24 "Signature interaction: document figure to diagram", A18): a diagram opened
// from a document's figure offers "Back to <document> · Figure <n>"; going back uses the Back
// step the link made (browser Back and the control agree, repeated opens stack no history),
// restores the reading place (DG-284's anchor, unchanged) and gives the figure's link the focus;
// without that Back step it opens the document's address. The opening link and the shell's tab
// handling are unchanged. Drawn in JSDOM; the landing on screen is measured by the hosted walk.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  { pretendToBeVisual: true, url: `http://localhost/#m/doc/${SOURCE}` },
);
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget", "MouseEvent"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
window.matchMedia = (query) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

const m = (
  await runnerImport(`${root}scripts/tests/helpers/figure-return-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;
m.setManagedRoutes(true);
m.updateExternalDocument(m.managedPath(SOURCE), { title: "API reference" });

/** Waits for the browser's own hash change (JSDOM fires it in a later task). */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

/** The reader's drawn text: a paragraph and two figures, the second inside an include. */
function readerHtml({ second = true } = {}) {
  return `
    <p>Intro</p>
    <div data-slot="document-figure"><div data-slot="document-embed" data-embed-offset="10">
      <figure><a href="#m/doc/${OTHER}">Open in Atlas</a></figure></div></div>
    <div data-embed-offset="40"><p>Included</p>
      ${
        second
          ? `<div data-slot="document-figure"><div data-slot="document-embed" data-embed-offset="7">
      <figure><a href="#m/doc/${TARGET}">Open in Atlas</a><a href="#m/doc/${OTHER}">Other</a></figure></div></div>`
          : ""
      }
    </div>
    <p><a href="#m/doc/${TARGET}">A plain link to the same diagram</a></p>`;
}

/** Mounts the reader (its scroller and the reader's hook) and the canvas control. */
async function mount(html = readerHtml()) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  function Reader() {
    const scroller = m.useRef(null);
    m.useFigureReturnSource(scroller, { active: true, ready: true });
    return h("section", {
      ref: scroller,
      "data-slot": "markdown-preview",
      dangerouslySetInnerHTML: { __html: html },
    });
  }
  function Canvas() {
    return h(m.ReactFlowProvider, null, h(m.FigureReturnControl));
  }
  const render = (showReader) =>
    act(async () =>
      view.render(
        h(m.StrictMode, null, showReader ? h(Reader) : null, h(Canvas)),
      ),
    );
  await render(true);
  return {
    host,
    showReader: () => render(true),
    hideReader: () => render(false),
    control: () => host.querySelector('[data-slot="figure-return"] button'),
    async unmount() {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

async function reset() {
  m.forgetFigureReturns();
  window.location.hash = `#m/doc/${SOURCE}`;
  await settle();
  m.forgetFigureReturns();
}

test("a followed figure link is noted with its document, number and identity", async () => {
  const reader = document.createElement("section");
  reader.innerHTML = readerHtml();
  document.body.append(reader);
  const links = reader.querySelectorAll("a");
  const click = (target, extra = {}) =>
    m.figureSourceOf(
      {
        target,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: false,
        preventDefault() {},
        ...extra,
      },
      reader,
      `#m/doc/${SOURCE}&section=intro`,
    );
  assert.equal(m.figuresOf(reader).length, 2);
  assert.deepEqual(click(links[1]), {
    sourceHash: `#m/doc/${SOURCE}&section=intro`,
    sourcePath: m.managedPath(SOURCE),
    title: "API reference",
    figure: 2,
    figureKey: "40/7",
    targetPath: m.managedPath(TARGET),
  });
  assert.equal(click(links[1], { metaKey: true }), null, "a new browser tab");
  assert.equal(click(links[3]), null, "a link outside any figure");
  // The expanded figure's link sits outside the text: it is matched by the diagram it opens.
  const lightbox = document.createElement("div");
  lightbox.dataset.slot = "figure-lightbox";
  lightbox.innerHTML = `<a href="#m/doc/${TARGET}">Open in Atlas</a>`;
  document.body.append(lightbox);
  assert.equal(click(lightbox.firstElementChild)?.figure, 2);
  lightbox.remove();
  reader.remove();
  assert.equal(
    m.FIGURE_RETURN_LABELS.back(null, null),
    "Back to the document",
    "an untitled document without a figure number",
  );
});

test("Back returns through the link's own Back step and focuses the figure", async () => {
  await reset();
  const view = await mount();
  const startLength = window.history.length;
  const link = view.host.querySelectorAll("a")[1];
  link.click();
  await settle();
  assert.equal(window.location.hash, `#m/doc/${TARGET}`, "the link opened");
  // The shell swaps the document's reader for the diagram's canvas.
  await view.hideReader();
  const active = m.currentFigureReturn().active;
  assert.equal(active?.figure, 2);
  assert.equal(window.history.state?.[m.FIGURE_RETURN_STATE], active.id);
  assert.equal(view.control()?.textContent, "Back to API reference · Figure 2");
  // DG-164 S5: a labelled control that is not the accent is the gray plate, never an outline.
  assert.match(view.control().className, /(?<![-:\w])bg-secondary(?![-/\w])/);
  assert.doesNotMatch(view.control().className, /(^| )border( |$)/);
  // A lens switch rewrites the address in place (`lens-store.ts`) and keeps the state.
  window.history.replaceState(
    window.history.state,
    "",
    `/#m/doc/${TARGET}&lens=visual`,
  );
  await act(async () => view.control().click());
  await settle();
  assert.equal(window.location.hash, `#m/doc/${SOURCE}`, "back at the source");
  assert.equal(window.history.length, startLength + 1, "no step added");
  assert.equal(m.currentFigureReturn().active, null);
  await view.showReader();
  await settle();
  const again = view.host.querySelectorAll("a")[1];
  assert.equal(document.activeElement, again, "the figure's link has focus");
  assert.equal(view.control(), null, "no return offered at the document");

  // Opening it again replaces the forward step: still one step, no stack of copies.
  again.click();
  await settle();
  await view.hideReader();
  assert.ok(view.control());
  window.history.back();
  await settle();
  assert.equal(window.location.hash, `#m/doc/${SOURCE}`);
  assert.equal(window.history.length, startLength + 1, "browser Back agrees");
  assert.equal(m.currentFigureReturn().active, null);
  await view.unmount();
});

test("without its Back step the return opens the document's address", async () => {
  await reset();
  const view = await mount();
  view.host.querySelectorAll("a")[1].click();
  await settle();
  await view.hideReader();
  // Another route (a redirect) replaced the step the link made.
  window.history.replaceState(null, "", `/#m/doc/${TARGET}`);
  const length = window.history.length;
  await act(async () => view.control().click());
  await settle();
  assert.equal(window.location.hash, `#m/doc/${SOURCE}`);
  assert.equal(window.history.length, length + 1, "a new step to the source");
  // The figure is gone from the document now: nothing takes the focus.
  await view.unmount();
  const changed = await mount(readerHtml({ second: false }));
  await settle();
  assert.equal(document.activeElement, document.body);
  await changed.unmount();
});

test("the return is offered on its own diagram only, and not while presenting", async () => {
  await reset();
  const view = await mount();
  view.host.querySelectorAll("a")[1].click();
  await settle();
  await view.hideReader();
  assert.ok(view.control());
  window.location.hash = `#m/doc/${TARGET}&present`;
  await settle();
  assert.equal(view.control(), null, "presenting has its own controls");
  window.location.hash = `#m/doc/${OTHER}`;
  await settle();
  assert.equal(view.control(), null, "another diagram");
  window.location.hash = `#m/doc/${TARGET}`;
  await settle();
  assert.ok(view.control(), "its tab shown again");
  // A link that is not a figure's opens the diagram with no return.
  await reset();
  await view.showReader();
  view.host.querySelectorAll("a")[3].click();
  await settle();
  await view.hideReader();
  assert.equal(view.control(), null);
  await view.unmount();
});
