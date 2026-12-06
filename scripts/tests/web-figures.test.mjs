// DG-251 (RS-20 contract §8): every figure of the Web presentation carries its id, a faint
// Expand control and opens in the lightbox; a figure that draws several (a story chapter) opens
// as a carousel of them, a lone figure alone; `&figure=<id>` opens it from the address and
// closing clears it. Outside the Web presentation a picture carries none of it.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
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
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
};
window.ResizeObserver = globalThis.ResizeObserver;
window.IntersectionObserver = globalThis.IntersectionObserver;
window.matchMedia = () => ({
  matches: false,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const ui = (
  await runnerImport("virtual:web-figures-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:web-figures-test" ? "\0web-figures-test" : null,
        load: (id) =>
          id === "\0web-figures-test"
            ? `export * from "${root}src/managed/figures/figure-lightbox.tsx";\n` +
              `export { FigureLightboxProvider } from "${root}src/managed/figures/figure-lightbox-dialog.tsx";\n` +
              `export { figurePlaces } from "${root}src/managed/figures/figure-ids.ts";\n` +
              `export * as zoom from "${root}src/managed/figures/figure-zoom.ts";\n` +
              `export { FramedPicture } from "${root}src/managed/figures/framed-picture.tsx";\n` +
              `export { GalleryBlock, GalleryItemView } from "${root}src/managed/blocks/gallery-block.tsx";\n` +
              `export { parseRoute, toHash, setManagedRoutes } from "${root}src/routes/use-hash.ts";\n` +
              `export { WebBlockContext } from "${root}src/managed/document-web/web-block-context.ts";\n` +
              `export { FigureDisplayContext } from "${root}src/managed/figures/figure-display.ts";\n` +
              `export { DiagramFigure } from "${root}src/managed/figures/diagram-figure.tsx";\n` +
              `export { StoryFigure } from "${root}src/managed/figures/story-figure.tsx";\n` +
              `export { replaceFigureRenderer, FigureUnsupportedError } from "${root}src/managed/figures/render-figure.tsx";\n` +
              `export { createFigureRenderer } from "${root}src/managed/figures/figure-renderer.ts";\n` +
              `export { ElementCard } from "${root}src/managed/figures/element-card.tsx";\n` +
              `export { replacePartReader } from "${root}src/managed/figures/part-content.ts";\n` +
              `export { partContentOf } from "${root}src/managed/figures/part-content-load.ts";\n` +
              `export { WEB_FIGURE_LABELS } from "${root}src/managed/figures/web-figure-frame.tsx";\n` +
              `export { DiagramFrameDefaultContext } from "${root}src/managed/figures/diagram-frame.ts";\n` +
              `export * as rules from "${root}src/managed/document-web/figure-rules.ts";\n` +
              `export * as reader from "${root}src/managed/document-web/reader-frame.ts";\n` +
              `export * as memory from "${root}src/managed/document-web/figure-size-memory.ts";\n` +
              `export { DocumentationMarkdown } from "${root}src/documentation/documentation-markdown.tsx";\n` +
              `export { bodyExtensionsOf } from "${root}src/managed/use-document-references.ts";\n` +
              `export { readerWebLayoutExtension, mastheadSizeKey } from "${root}src/managed/document-web/masthead-extension.tsx";\n` +
              `export { webLayoutExtension } from "${root}src/managed/document-web/web-layout-extension.tsx";\n` +
              `export { WebEndMatterContext, endPartSizeKey } from "${root}src/managed/document-web/web-end-matter-view.tsx";\n` +
              `export { figuresIn } from "${root}src/managed/document-web/web-outline.ts";`
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const DOC = "11111111-1111-4111-8111-111111111111";
const SRC = "data:image/png;base64,iVBORw0KGgo=";
const FIXTURE = `${root}scripts/tests/fixtures/web-document-contract/06-gallery-sequences`;

test("fixture 06: each figure takes the id and sequence the contract expects", () => {
  const text = readFileSync(`${FIXTURE}.md`, "utf8");
  const expected = JSON.parse(readFileSync(`${FIXTURE}.expected.json`, "utf8"));
  // Each figure directive where it starts, as the renderer registers it. The gallery a figure
  // stands in (DG-252) is given as its sequence; a story draws one figure per step.
  const directives = [];
  const counts = {};
  let gallery = null;
  let galleries = 0;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith(":::gallery")) gallery = `gallery#${galleries++}`;
    else if (line === ":::") gallery = null;
    const leaf = line.match(/^::(image|diagram|story)\{(?:ref=([^\s}]+))?/);
    if (leaf) {
      const kind = leaf[1];
      counts[kind] = (counts[kind] ?? 0) + 1;
      directives.push({
        directive: `${kind}#${counts[kind] - 1}`,
        registration: {
          order: [offset],
          count: kind === "story" ? expected.storySteps[leaf[2]] : 1,
          ...(gallery ? { sequence: gallery } : {}),
        },
      });
    }
    offset += line.length + 1;
  }
  const places = ui.figurePlaces(directives.map((d) => d.registration));
  for (const figure of expected.figures) {
    const at = directives.findIndex((d) => d.directive === figure.directive);
    assert.ok(at >= 0, figure.directive);
    assert.equal(places[at][0].id, figure.id, figure.directive);
    // The sequence a figure opens in: its gallery, its own chapter, or none.
    const sequence = places[at][0].sequence;
    if (figure.sequence === null) assert.equal(sequence, null);
    else if (figure.sequence.startsWith("gallery"))
      assert.equal(sequence, figure.sequence);
    else assert.ok(sequence?.startsWith("steps@"), figure.directive);
  }
  // A chapter's steps after the first take the following ids, in its sequence.
  const chapter =
    places[directives.findIndex((d) => d.directive === "story#0")];
  assert.deepEqual(
    chapter.map((place) => place.id),
    ["f-3", "f-4", "f-5", "f-6"],
  );
  assert.equal(new Set(chapter.map((place) => place.sequence)).size, 1);
  // An include's figures stand where the include does, before the host's later figures.
  const nested = ui.figurePlaces([
    { order: [50], count: 1 },
    { order: [10, 900], count: 1 },
    { order: [10], count: 1 },
  ]);
  assert.deepEqual(
    nested.map((list) => list[0].id),
    ["f-2", "f-1", "f-0"],
  );
});

test("the lightbox's zoom: fitted, toggled to the natural size, kept about a point and in view", () => {
  const { zoom } = ui;
  // A 580 × 480 diagram in a phone's 345 × 640 view: fitted to the width.
  const view = { width: 345, height: 640 };
  const natural = { width: 580, height: 480 };
  const fitted = zoom.fittedSize(view, natural);
  assert.equal(fitted.width, 345);
  assert.ok(Math.abs(fitted.height - 285.5) < 0.1);
  // At zoom 1 it sits in the middle of the view.
  const fit = zoom.clampPlacement(zoom.FIT, view, natural);
  assert.equal(fit.x, 0);
  assert.ok(Math.abs(fit.y - (640 - fitted.height) / 2) < 0.01);
  // A double tap goes to the natural size (labels drawn at their own size), and back.
  const full = zoom.toggledZoom(fit, view, natural);
  assert.ok(Math.abs(full * fitted.width - 580) < 0.01);
  assert.equal(zoom.toggledZoom({ ...fit, zoom: full }, view, natural), 1);
  // A picture already shown larger than its natural size doubles instead.
  assert.equal(
    zoom.toggledZoom(zoom.FIT, { width: 1300, height: 700 }, natural),
    2,
  );
  // Zooming about a point keeps that point of the picture under it.
  const at = zoom.zoomAbout(fit, 2, 100, 320, view, natural);
  const before = { x: (100 - fit.x) / 1, y: (320 - fit.y) / 1 };
  assert.ok(Math.abs((100 - at.x) / 2 - before.x) < 0.01);
  assert.ok(Math.abs((320 - at.y) / 2 - before.y) < 0.01);
  // A pan never leaves a gap at an edge, and never zooms below the fit.
  const deep = zoom.zoomAbout(fit, 4, 100, 320, view, natural);
  const panned = zoom.clampPlacement(
    { ...deep, x: 500, y: -5000 },
    view,
    natural,
  );
  assert.equal(panned.x, 0);
  assert.ok(Math.abs(panned.y - (640 - fitted.height * 4)) < 0.01);
  assert.equal(zoom.zoomAbout(at, 0.2, 0, 0, view, natural).zoom, 1);
  // Two fingers spread to twice their distance and moved: the spot under their first midpoint
  // follows them (the height still fits, so it stays centred).
  const pinch = zoom.pinched(
    fit,
    2,
    { x: 172, y: 320 },
    { x: 200, y: 300 },
    view,
    natural,
  );
  assert.equal(pinch.zoom, 2);
  assert.ok(Math.abs(pinch.x - (200 - (172 - fit.x) * 2)) < 0.01);
  assert.ok(Math.abs(pinch.y - (640 - fitted.height * 2) / 2) < 0.01);
  // The wheel reads as the canvas's: down zooms out, a pinch (Ctrl) ten times faster.
  assert.ok(
    zoom.wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false }) < 1,
  );
  assert.ok(
    Math.abs(
      zoom.wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true }) -
        zoom.wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false }),
    ) < 1e-9,
  );
});

test("the address keeps a figure id and drops one it cannot be", () => {
  ui.setManagedRoutes(true);
  const route = ui.parseRoute(`#m/doc/${DOC}&figure=f-3`);
  assert.equal(route.kind, "doc");
  assert.equal(route.figure, "f-3");
  assert.equal(ui.toHash(route), `#m/doc/${DOC}&figure=f-3`);
  assert.equal(ui.parseRoute(`#m/doc/${DOC}&figure=a%20b`).figure, undefined);
  assert.equal(ui.toHash({ ...route, figure: undefined }), `#m/doc/${DOC}`);
});

/** A figure that draws `count` pictures, as a story chapter does. */
function Steps({ at, count }) {
  const slides = Array.from({ length: count }, (_, k) => ({
    title: `Step ${k + 1}`,
    caption: `Caption ${k + 1}`,
    picture: { kind: "image", src: SRC, alt: `Step ${k + 1}` },
  }));
  const figures = ui.useWebFigures(at, slides);
  return h(
    "div",
    null,
    slides.map((slide, k) =>
      h(
        "figure",
        {
          key: k,
          ...ui.figureRootProps(figures?.[k] ?? null),
          className: ui.FIGURE_ROOT_CLASS,
        },
        h(ui.FigureExpandControl, { figure: figures?.[k] ?? null }),
        slide.title,
      ),
    ),
  );
}

function page(web) {
  const body = h(
    "div",
    null,
    h(ui.FramedPicture, {
      at: 10,
      src: SRC,
      alt: "Queue",
      title: "The queue",
      caption: "Work waiting",
      framing: {},
    }),
    h(Steps, { at: 40, count: 3 }),
    h(ui.ExpandablePicture, { at: 80, src: SRC, alt: "Plain" }),
  );
  return web ? h(ui.FigureLightboxProvider, null, body) : body;
}

/** Lets the address's `hashchange` (a task in jsdom) and the effects after it run. */
const settle = () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(element));
  await settle();
  return {
    host,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const dialog = () => document.querySelector('[role="dialog"]');
const expandOf = (host, id) =>
  host.querySelector(
    `[data-figure-id="${id}"] button[aria-label="${ui.FIGURE_LIGHTBOX_LABELS.expand}"]`,
  );

test("in the Web presentation every figure has its id and an Expand control", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const { host, unmount } = await mount(page(true));
  const ids = [...host.querySelectorAll("[data-figure-id]")].map((node) =>
    node.getAttribute("data-figure-id"),
  );
  assert.deepEqual(ids, ["f-0", "f-1", "f-2", "f-3", "f-4"]);
  for (const id of ids) assert.ok(expandOf(host, id), `${id} has Expand`);
  // Hidden until hover or focus on a fine pointer, always shown on a coarse one, never printed.
  const control = expandOf(host, "f-0").closest('[data-slot="figure-expand"]');
  assert.match(control.className, /opacity-0/);
  assert.match(control.className, /group-hover\/figure:opacity-100/);
  assert.match(control.className, /pointer-coarse:opacity-100/);
  assert.match(control.className, /print:hidden/);
  await unmount();
});

test("outside the Web presentation a picture has no id and no Expand control", async () => {
  const { host, unmount } = await mount(page(false));
  assert.equal(host.querySelectorAll("[data-figure-id]").length, 0);
  assert.equal(
    host.querySelectorAll(
      `button[aria-label="${ui.FIGURE_LIGHTBOX_LABELS.expand}"]`,
    ).length,
    0,
  );
  assert.ok(host.querySelector("img"), "the pictures are still drawn");
  await unmount();
});

test("Expand opens a lone figure alone and writes it to the address; closing clears it", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const { host, unmount } = await mount(page(true));
  await act(async () => expandOf(host, "f-0").click());
  await settle();
  assert.ok(dialog(), "the lightbox is open");
  assert.match(dialog().textContent, /The queue/);
  assert.match(dialog().textContent, /Work waiting/);
  assert.equal(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    null,
    "a lone figure has no sequence",
  );
  assert.match(window.location.hash, /&figure=f-0$/);
  await act(async () =>
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
  assert.equal(dialog(), null);
  assert.doesNotMatch(window.location.hash, /figure=/);
  await unmount();
});

test("Enter on a figure opens its chapter as a carousel at that step", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const { host, unmount } = await mount(page(true));
  const second = host.querySelector('[data-figure-id="f-2"]');
  await act(async () =>
    second.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  await settle();
  assert.ok(dialog(), "the lightbox is open");
  assert.ok(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    "a chapter opens as a sequence",
  );
  assert.equal(
    dialog().querySelectorAll('[aria-roledescription="slide"]').length,
    3,
  );
  assert.match(window.location.hash, /&figure=f-2$/);
  await unmount();
});

/** DG-252: a strip gallery of three pictures, then a lone picture after it. */
function galleryPage(style = "strip") {
  const items = ["North", "South", "East"].map((name, index) =>
    h(
      ui.GalleryItemView,
      { key: name, item: { index, label: name } },
      h(ui.FramedPicture, {
        at: 101 + index,
        src: SRC,
        alt: name,
        title: name,
        framing: {},
      }),
    ),
  );
  return h(
    ui.FigureLightboxProvider,
    null,
    h(
      "div",
      null,
      h(ui.GalleryBlock, { at: 100, attributes: { style } }, items),
      h(ui.FramedPicture, { at: 200, src: SRC, alt: "Alone", framing: {} }),
    ),
  );
}

test("DG-252: a gallery's items open in the lightbox as one carousel sequence, at the item chosen", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const { host, unmount } = await mount(galleryPage("grid"));
  const gallery = host.querySelector('[data-slot="document-gallery"]');
  assert.equal(gallery.getAttribute("data-style"), "grid");
  assert.equal(gallery.getAttribute("data-print-form"), "sheet");
  assert.deepEqual(
    [...gallery.querySelectorAll("[data-figure-id]")].map((node) =>
      node.getAttribute("data-figure-id"),
    ),
    ["f-0", "f-1", "f-2"],
  );
  await act(async () => expandOf(host, "f-1").click());
  await settle();
  assert.ok(dialog(), "the lightbox is open");
  assert.ok(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    "a gallery opens as a sequence",
  );
  assert.equal(
    dialog().querySelectorAll('[aria-roledescription="slide"]').length,
    3,
    "the sequence is the gallery's three items, not the lone picture after it",
  );
  assert.match(window.location.hash, /&figure=f-1$/);
  await act(async () =>
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
  // The lone picture after the gallery is in no sequence.
  await act(async () => expandOf(host, "f-3").click());
  await settle();
  assert.equal(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    null,
  );
  await act(async () =>
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
  await unmount();
  window.location.hash = "";
});

test("DG-252: a strip opens its first panel; a click opens another panel, a click on the open one its figure", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const { host, unmount } = await mount(galleryPage("strip"));
  const gallery = host.querySelector('[data-slot="document-gallery"]');
  assert.equal(gallery.getAttribute("data-print-form"), "adaptive");
  const tiles = () => [
    ...gallery.querySelectorAll('[data-slot="gallery-tile"]'),
  ];
  const open = () => tiles().map((tile) => tile.getAttribute("data-open"));
  assert.deepEqual(open(), ["true", null, null]);
  // Each panel shows its label on its spine.
  assert.deepEqual(
    tiles().map(
      (tile) => tile.querySelector(".atlas-gallery__spine")?.textContent,
    ),
    ["North", "South", "East"],
  );
  await act(async () => tiles()[2].querySelector("img").click());
  await settle();
  assert.deepEqual(open(), [null, null, "true"]);
  assert.equal(dialog(), null, "the first click only opens the panel");
  await act(async () => tiles()[2].querySelector("img").click());
  await settle();
  assert.ok(dialog(), "a click on the open panel opens its figure");
  assert.equal(
    dialog().querySelectorAll('[aria-roledescription="slide"]').length,
    3,
  );
  assert.match(window.location.hash, /&figure=f-2$/);
  await act(async () =>
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
  await unmount();
  window.location.hash = "";
});

test("an address naming a figure opens it when the page loads", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}&figure=f-4`;
  const { unmount } = await mount(page(true));
  assert.ok(dialog(), "the lightbox is open");
  assert.match(dialog().textContent, /Plain/);
  await unmount();
  window.location.hash = "";
});

/** A gallery picture that registers once its picture is read (`ready`), as a product page's do. */
function LatePicture({ at, name, ready }) {
  const figure = ui.usePictureFigure(ready ? at : undefined, {
    src: SRC,
    alt: name,
    title: name,
  });
  return h(
    "button",
    {
      type: "button",
      "data-late": name,
      "data-figure-id": figure?.id,
      onClick: () => figure?.open(),
    },
    name,
  );
}

function lateGallery(ready) {
  return h(
    ui.FigureLightboxProvider,
    null,
    h(
      ui.FigureGalleryScope,
      { at: 0 },
      ["North", "South", "East"].map((name, index) =>
        h(LatePicture, { key: name, at: index, name, ready: ready[index] }),
      ),
    ),
  );
}

test("DG-257: a gallery opens in page order even when its first picture is read last", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(lateGallery([false, true, true])));
  await settle();
  await act(async () => reactRoot.render(lateGallery([true, true, true])));
  await settle();
  await act(async () => host.querySelector('[data-late="North"]').click());
  await settle();
  assert.ok(dialog(), "the lightbox is open");
  const slides = [
    ...dialog().querySelectorAll('[aria-roledescription="slide"]'),
  ].map((slide) => slide.textContent + slide.querySelector("img")?.alt);
  assert.equal(slides.length, 3);
  assert.deepEqual(
    slides.map((text) =>
      ["North", "South", "East"].find((n) => text.includes(n)),
    ),
    ["North", "South", "East"],
  );
  await act(async () => reactRoot.unmount());
  host.remove();
  window.location.hash = "";
});

// DG-374 (RS-33 contract 2 sections 2, 3 and 5): a figure standing in a Web block.
const PANE = 1392;
const VIEWPORT = 900;

/** A figure in its Web block; `report` collects the size class it reports to the block. */
function inBlock(block, role, child, report) {
  return h(
    ui.WebBlockContext.Provider,
    {
      value: {
        block,
        role,
        size: (track) => report.set(block, track),
      },
    },
    h("div", { "data-web-block": block }, child),
  );
}

/** A Web pane `PANE` px wide (`atlas-web`), as the reader measures it. */
async function mountPane(children, wrap = (body) => body) {
  const pane = document.createElement("div");
  pane.setAttribute("data-slot", "markdown-preview");
  pane.setAttribute("data-presentation", "web");
  Object.defineProperty(pane, "clientWidth", { value: PANE });
  Object.defineProperty(window, "innerHeight", {
    value: VIEWPORT,
    configurable: true,
  });
  document.body.append(pane);
  const reactRoot = createRoot(pane);
  await act(async () =>
    reactRoot.render(wrap(h(ui.FigureLightboxProvider, null, children))),
  );
  await settle();
  return {
    pane,
    rerender: async (next) => {
      await act(async () =>
        reactRoot.render(wrap(h(ui.FigureLightboxProvider, null, next))),
      );
      await settle();
    },
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      pane.remove();
    },
  };
}

const DRAFT = {
  offset: 90,
  directive: "diagram",
  state: "draft",
  target: {
    title: "Order flow",
    kind: "diagram",
    changedSinceApproval: true,
    publicationNumber: 3,
  },
  part: null,
  attributes: { caption: "How orders move" },
};

function framedPage(report) {
  const picture = (at, props) =>
    h(ui.FramedPicture, { at, src: SRC, alt: "", framing: {}, ...props });
  return [
    inBlock(
      "image#0",
      "image",
      picture(10, { caption: "A wide one", width: 2000, height: 800 }),
      report,
    ),
    // Decorative: no caption, no title, no number.
    inBlock(
      "image#1",
      "image",
      picture(20, { width: 400, height: 300 }),
      report,
    ),
    h(
      "div",
      { "data-web-lane-stack": "" },
      inBlock(
        "image#2",
        "image",
        picture(30, { title: "A tall one", width: 261, height: 703 }),
        report,
      ),
    ),
    inBlock(
      "image#3",
      "image",
      picture(40, { title: "Tall, not beside text", width: 261, height: 703 }),
      report,
    ),
    inBlock(
      "diagram#0",
      "diagram",
      h(ui.DiagramFigure, { entry: DRAFT }),
      report,
    ),
  ].map((node, key) => h("div", { key }, node));
}

test("DG-374: in a Web block every figure has one frame, its size class, its number and its controls at rest", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const report = new Map();
  const { pane, unmount } = await mountPane(framedPage(report));
  const frames = pane.querySelectorAll('[data-slot="web-figure-frame"]');
  assert.equal(frames.length, 5);
  // Size classes on the pane's frame (`sizeFigure`): the lane only inside a lane group's stack.
  // DG-568 contract change: a wide image and a diagram take the text track (they were wide).
  assert.deepEqual(Object.fromEntries(report), {
    "image#0": "body",
    "image#1": "body",
    "image#2": "body",
    "image#3": "body",
    "diagram#0": "body",
  });
  const frame = ui.reader.resolveFrame(PANE);
  const wide = ui.rules.sizeFigure(
    { width: 2000, height: 800 },
    frame,
    VIEWPORT,
  );
  const window0 = frames[0].querySelector(
    '[data-slot="framed-picture-window"]',
  );
  assert.equal(window0.style.width, `${wide.drawnWidth}px`);
  assert.equal(window0.style.maxWidth, "100%");
  assert.equal(frames[2].getAttribute("data-track"), "body");
  assert.match(frames[2].className, /(^| )p-7( |$)/);
  assert.match(frames[0].className, /p-7/);
  // The theme's radius scale, never a hard-coded radius.
  assert.match(frames[0].className, /rounded-xl border border-border bg-muted/);
  // "Figure N · caption, else the title", in document order; a decorative image has none.
  const captions = [
    ...pane.querySelectorAll('[data-slot="web-figure-caption"]'),
  ].map((node) => node.textContent);
  assert.deepEqual(captions, [
    "Figure 1 · A wide one",
    "Figure 2 · A tall one",
    "Figure 3 · Tall, not beside text",
    "Figure 4 · How orders move",
  ]);
  // The expand control is visible at rest at reduced contrast, never printed.
  const control = frames[0].querySelector('[data-slot="figure-expand"]');
  assert.ok(
    control.querySelector(
      `button[aria-label="${ui.FIGURE_LIGHTBOX_LABELS.expand}"]`,
    ),
  );
  assert.doesNotMatch(control.className, /opacity-0/);
  assert.match(control.className, /opacity-70/);
  assert.match(control.className, /focus-within:opacity-100/);
  assert.match(control.className, /print:hidden/);
  assert.match(control.className, /motion-reduce:transition-none/);
  // A draft: the badge in the frame's top start corner; the reserved box with title and kind;
  // the provenance line from the embed as it is.
  const diagram = frames[4];
  const badge = diagram.querySelector('[data-slot="web-figure-status"]');
  assert.equal(badge.textContent, ui.WEB_FIGURE_LABELS.draft);
  assert.match(badge.className, /absolute start-2 top-2/);
  const placeholder = diagram.querySelector(
    '[data-slot="web-figure-placeholder"]',
  );
  assert.match(placeholder.textContent, /Order flow/);
  const reserved = ui.rules.reserveFigure(
    { directive: "diagram", known: null },
    frame,
    VIEWPORT,
  );
  assert.equal(placeholder.style.width, `${reserved.width}px`);
  assert.equal(
    placeholder.style.aspectRatio,
    `${reserved.width} / ${reserved.height}`,
  );
  const provenance = pane.querySelectorAll(
    '[data-slot="web-figure-provenance"]',
  );
  assert.equal(provenance.length, 1);
  assert.match(provenance[0].textContent, /Publication 3/);
  assert.match(provenance[0].textContent, /Changed since approval/);
  await unmount();
});

test("DG-374: a figure drawn before reserves its remembered box on the next visit", async () => {
  const key = ui.memory.figureSizeKey({ publicationId: "pub-7" });
  ui.memory.rememberFigureSize(key, { width: 600, height: 900 });
  const report = new Map();
  const entry = {
    ...DRAFT,
    state: "current",
    part: { documentId: DOC, revisionId: "rev-7", publicationId: "pub-7" },
  };
  const { pane, unmount } = await mountPane(
    inBlock("diagram#0", "diagram", h(ui.DiagramFigure, { entry }), report),
  );
  const frame = ui.reader.resolveFrame(PANE);
  const known = ui.rules.reserveFigure(
    { directive: "diagram", known: { width: 600, height: 900 } },
    frame,
    VIEWPORT,
  );
  assert.equal(known.source, "known");
  const placeholder = pane.querySelector(
    '[data-slot="web-figure-placeholder"]',
  );
  assert.equal(placeholder.style.width, `${known.width}px`);
  assert.equal(
    placeholder.style.aspectRatio,
    `${known.width} / ${known.height}`,
  );
  assert.equal(report.get("diagram#0"), known.track);
  // No badge on a current part.
  assert.equal(pane.querySelector('[data-slot="web-figure-status"]'), null);
  localStorage.clear();
  await unmount();
});

test("DG-374: on paper, and outside a Web block, a figure keeps today's drawing", async () => {
  const report = new Map();
  const paper = await mountPane(framedPage(report), (body) =>
    h(
      ui.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: false, paper: true } },
      body,
    ),
  );
  assert.equal(
    paper.pane.querySelectorAll('[data-slot="web-figure-frame"]').length,
    0,
  );
  assert.equal(
    paper.pane.querySelectorAll('[data-slot="web-figure-status"]').length,
    0,
  );
  assert.equal(
    paper.pane.textContent.includes(ui.WEB_FIGURE_LABELS.draft),
    false,
  );
  assert.equal(report.size, 0);
  await paper.unmount();
  const { host, unmount } = await mount(page(true));
  assert.equal(
    host.querySelectorAll('[data-slot="web-figure-frame"]').length,
    0,
  );
  // A product page's figures keep the faint corner control.
  assert.match(
    host.querySelector('[data-slot="figure-expand"]').className,
    /opacity-0/,
  );
  await unmount();
});

// DG-374 (RS-33 contract 2 section 5): a story with several steps takes one number per step.
const STORY_PART = {
  documentId: DOC,
  revisionId: "rev-story",
  publicationId: null,
};
const STORY = {
  title: "Checkout",
  steps: [
    { number: 1, id: "st-a", title: "Request", callouts: [] },
    { number: 2, title: "Query", callouts: [] },
    { number: 3, id: "st-c", title: "Assets", callouts: [] },
  ],
};

/** A renderer with `STORY` in memory and every step drawn (`known`: the story is read). */
function storyRenderer({ known = true, drawn = true } = {}) {
  return {
    render: () => new Promise(() => undefined),
    peek: (request) =>
      drawn && request.step !== undefined
        ? { url: `blob:step-${request.step}`, width: 640, height: 360 }
        : undefined,
    story: () => new Promise(() => undefined),
    peekStory: () => (known ? STORY : undefined),
    themeOf: () => "light",
    hold: () => () => undefined,
    clear: () => undefined,
    size: () => 0,
  };
}

const storyEntry = (attributes = {}, state = "published") => ({
  offset: 50,
  directive: "story",
  state,
  target: { title: "Checkout", kind: "diagram", changedSinceApproval: false },
  part: STORY_PART,
  attributes,
});

function storyPage(report, entry = storyEntry()) {
  return [
    inBlock(
      "diagram#0",
      "diagram",
      h(ui.DiagramFigure, { entry: DRAFT }),
      report,
    ),
    inBlock("story#0", "story", h(ui.StoryFigure, { entry }), report),
    inBlock(
      "image#0",
      "image",
      h(ui.FramedPicture, {
        at: 70,
        src: SRC,
        alt: "",
        framing: {},
        caption: "After the story",
        width: 400,
        height: 300,
      }),
      report,
    ),
  ].map((node, key) => h("div", { key }, node));
}

const captionsOf = (pane) =>
  [...pane.querySelectorAll('[data-slot="web-figure-caption"]')].map(
    (node) => node.textContent,
  );

test("DG-374: a story of three steps after Figure 1 reads Figures 2 to 4, each step in its own frame", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  ui.replaceFigureRenderer(storyRenderer());
  const report = new Map();
  const { pane, unmount } = await mountPane(storyPage(report));
  try {
    assert.deepEqual(captionsOf(pane), [
      "Figure 1 · How orders move",
      "Figure 2 · Request",
      "Figure 3 · Query",
      "Figure 4 · Assets",
      "Figure 5 · After the story",
    ]);
    const steps = pane.querySelectorAll('[data-slot="story-figure-step"]');
    assert.equal(steps.length, 3);
    for (const step of steps) {
      const frame = step.querySelector('[data-slot="web-figure-frame"]');
      assert.ok(frame, "each step is drawn in the Web frame");
      assert.match(frame.className, /rounded-xl border border-border bg-muted/);
      assert.ok(frame.querySelector('[data-slot="web-figure-picture"]'));
      // Its expand control at rest, never printed.
      const expand = frame.querySelector('[data-slot="figure-expand"]');
      assert.match(expand.className, /opacity-70/);
      assert.match(expand.className, /print:hidden/);
      // Its provenance line opens the diagram at that step.
      const provenance = step.querySelector(
        '[data-slot="web-figure-provenance"]',
      );
      const link = provenance.querySelector("a");
      assert.match(
        link.getAttribute("href"),
        new RegExp(`step=${step.getAttribute("data-step")}`),
      );
    }
    // The chapter's block takes the size class its first step earns.
    const frame = ui.reader.resolveFrame(PANE);
    const first = ui.rules.sizeFigure(
      { width: 640, height: 360 },
      { ...frame, lane: false },
      VIEWPORT,
    );
    assert.equal(report.get("story#0"), first.track);
    // A published part: no badge.
    assert.equal(
      pane.querySelector(
        '[data-slot="story-figure"] [data-slot="web-figure-status"]',
      ),
      null,
    );
  } finally {
    ui.replaceFigureRenderer(null);
    await unmount();
  }
});

test("DG-374: a story not read yet keeps the reserved box in its frame; a draft step carries the badge", async () => {
  ui.replaceFigureRenderer(storyRenderer({ known: false }));
  const report = new Map();
  const waiting = await mountPane(storyPage(report));
  try {
    const story = waiting.pane.querySelector('[data-slot="story-figure"]');
    assert.equal(story.style.minHeight, "", "no 240 px floor in the Web");
    const placeholder = story.querySelector(
      '[data-slot="web-figure-frame"] [data-slot="web-figure-placeholder"]',
    );
    const reserved = ui.rules.reserveFigure(
      { directive: "story", known: null },
      { ...ui.reader.resolveFrame(PANE), lane: false },
      VIEWPORT,
    );
    assert.equal(placeholder.style.width, `${reserved.width}px`);
    assert.equal(
      placeholder.style.aspectRatio,
      `${reserved.width} / ${reserved.height}`,
    );
    assert.equal(report.get("story#0"), reserved.track);
  } finally {
    ui.replaceFigureRenderer(null);
    await waiting.unmount();
  }
  ui.replaceFigureRenderer(storyRenderer());
  const draft = await mountPane(
    storyPage(new Map(), storyEntry({ step: "st-c" }, "draft")),
  );
  try {
    assert.deepEqual(captionsOf(draft.pane), [
      "Figure 1 · How orders move",
      "Figure 2 · Assets",
      "Figure 3 · After the story",
    ]);
    const badge = draft.pane.querySelector(
      '[data-slot="story-figure"] [data-slot="web-figure-status"]',
    );
    assert.equal(badge.textContent, ui.WEB_FIGURE_LABELS.draft);
    // Never in the caption's place.
    assert.equal(
      draft.pane
        .querySelector(
          '[data-slot="story-figure"] [data-slot="web-figure-caption"]',
        )
        .textContent.includes(ui.WEB_FIGURE_LABELS.draft),
      false,
    );
  } finally {
    ui.replaceFigureRenderer(null);
    await draft.unmount();
  }
});

test("DG-374: on paper a story keeps today's drawing: no frame, no number", async () => {
  ui.replaceFigureRenderer(storyRenderer());
  const paper = await mountPane(storyPage(new Map()), (body) =>
    h(
      ui.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: false, paper: true } },
      body,
    ),
  );
  try {
    assert.equal(
      paper.pane.querySelectorAll('[data-slot="web-figure-frame"]').length,
      0,
    );
    assert.equal(
      paper.pane.querySelectorAll('[data-slot="story-figure-step"]').length,
      3,
    );
    assert.equal(paper.pane.textContent.includes("Figure 2"), false);
  } finally {
    ui.replaceFigureRenderer(null);
    await paper.unmount();
  }
});

// DG-374: an element card is a figure too: one frame, a number, its lines, its badge.
const ELEMENT_YAML = `diagram: "1"
title: Shop
nodes:
  - id: api
    title: Orders API
    type: service
    description: Takes orders
  - id: db
    title: Orders DB
flows:
  - api -> db: writes
`;
const ELEMENT_PART = {
  documentId: DOC,
  revisionId: "rev-element",
  publicationId: null,
};
const elementEntry = (
  offset,
  attributes,
  state = "published",
  part = ELEMENT_PART,
) => ({
  offset,
  directive: "element",
  state,
  target: {
    title: "Shop",
    kind: "diagram",
    changedSinceApproval: false,
    publicationNumber: 2,
  },
  part,
  attributes: { node: "api", ...attributes },
});

test("DG-374: in a Web block an element card stands in the frame, numbered with the figures, its reserved box until read", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const content = ui.partContentOf({
    yaml: ELEMENT_YAML,
    files: new Map(),
    catalog: new Map(),
  });
  const previous = ui.replacePartReader({
    peek: (p) => (p.revisionId === "rev-element" ? content : undefined),
    read: () => new Promise(() => undefined),
  });
  const report = new Map();
  const unread = { ...ELEMENT_PART, revisionId: "rev-unread" };
  const { pane, unmount } = await mountPane(
    [
      inBlock(
        "diagram#0",
        "diagram",
        h(ui.DiagramFigure, { entry: DRAFT }),
        report,
      ),
      inBlock(
        "element#0",
        "element",
        h(ui.ElementCard, {
          entry: elementEntry(60, { caption: "The API" }, "draft"),
        }),
        report,
      ),
      inBlock(
        "element#1",
        "element",
        h(ui.ElementCard, { entry: elementEntry(70, {}, "published", unread) }),
        report,
      ),
    ].map((node, key) => h("div", { key }, node)),
  );
  try {
    assert.deepEqual(captionsOf(pane), [
      "Figure 1 · How orders move",
      "Figure 2 · The API",
      "Figure 3 · Shop",
    ]);
    const [card, waiting] = pane.querySelectorAll('[data-card="element"]');
    const frame = card.querySelector('[data-slot="web-figure-frame"]');
    assert.ok(frame, "the card stands in the Web frame");
    assert.match(frame.textContent, /Orders API/);
    assert.equal(
      frame.querySelector('[data-slot="web-figure-status"]').textContent,
      ui.WEB_FIGURE_LABELS.draft,
    );
    const provenance = card.querySelector(
      '[data-slot="web-figure-provenance"]',
    );
    assert.match(provenance.textContent, /Publication 2/);
    assert.ok(provenance.querySelector("a"), "Open in Atlas");
    // Not read yet: the frame at the element's reserved box (4:3), with the part's title.
    const placeholder = waiting.querySelector(
      '[data-slot="web-figure-frame"] [data-slot="web-figure-placeholder"]',
    );
    const reserved = ui.rules.reserveFigure(
      { directive: "element", known: null },
      { ...ui.reader.resolveFrame(PANE), lane: false },
      VIEWPORT,
    );
    assert.equal(
      placeholder.style.aspectRatio,
      `${reserved.width} / ${reserved.height}`,
    );
    assert.match(placeholder.textContent, /Shop/);
    assert.equal(report.get("element#1"), reserved.track);
  } finally {
    await unmount();
  }
  // On paper the card keeps today's drawing.
  const paper = await mountPane(
    inBlock(
      "element#0",
      "element",
      h(ui.ElementCard, {
        entry: elementEntry(60, { caption: "The API" }, "draft"),
      }),
      new Map(),
    ),
    (body) =>
      h(
        ui.FigureDisplayContext.Provider,
        { value: { audience: "internal", eager: false, paper: true } },
        body,
      ),
  );
  try {
    assert.equal(
      paper.pane.querySelectorAll('[data-slot="web-figure-frame"]').length,
      0,
    );
    assert.match(paper.pane.textContent, /Orders API/);
    assert.equal(paper.pane.textContent.includes("Figure 1"), false);
  } finally {
    ui.replacePartReader(previous);
    await paper.unmount();
  }
});

// DG-374 (RS-33 contract 2 section 5): the lens switch, where the part has a visual lens and the
// embed did not pin one; it changes the drawn lens in this reader only.
const LENS_PART = {
  documentId: DOC,
  revisionId: "rev-lens",
  publicationId: null,
};

/** A renderer that has drawn the part in either lens (`lensSwitch`: what the drawing knew). */
function lensRenderer({ lensSwitch = true, drawn = true } = {}) {
  const log = [];
  return {
    log,
    render: () => new Promise(() => undefined),
    peek: (request) => {
      log.push(request.lens);
      return drawn
        ? {
            url: `blob:${request.lens}`,
            width: 800,
            height: 450,
            lensSwitch,
          }
        : undefined;
    },
    story: () => new Promise(() => undefined),
    peekStory: () => undefined,
    themeOf: () => "light",
    hold: () => () => undefined,
    clear: () => undefined,
    size: () => 0,
  };
}

const lensEntry = (attributes = {}) => ({
  offset: 120,
  directive: "diagram",
  state: "published",
  target: { title: "Shop", kind: "diagram", changedSinceApproval: false },
  part: LENS_PART,
  attributes: { caption: "The shop", ...attributes },
});

async function mountLens(renderer, entry, wrap) {
  ui.replaceFigureRenderer(renderer);
  return mountPane(
    inBlock("diagram#0", "diagram", h(ui.DiagramFigure, { entry }), new Map()),
    wrap,
  );
}

test("DG-374: a drawn diagram with a visual lens shows the lens switch at rest; a choice redraws it in this reader only", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const renderer = lensRenderer();
  const entry = lensEntry();
  const before = JSON.stringify(entry);
  const { pane, unmount } = await mountLens(renderer, entry);
  try {
    const frame = pane.querySelector('[data-slot="web-figure-frame"]');
    const control = frame.querySelector('[data-slot="figure-lens"]');
    assert.ok(control, "the switch is in the frame");
    assert.match(control.className, /opacity-70/);
    assert.match(control.className, /focus-within:opacity-100/);
    assert.match(control.className, /print:hidden/);
    assert.doesNotMatch(control.className, /opacity-0/);
    const group = control.querySelector(
      `[role="radiogroup"][aria-label="${ui.WEB_FIGURE_LABELS.lens}"]`,
    );
    assert.ok(group, "a named group");
    const technical = control.querySelector('[data-lens="technical"]');
    const visual = control.querySelector('[data-lens="visual"]');
    assert.equal(
      technical.getAttribute("aria-label"),
      ui.WEB_FIGURE_LABELS.technical,
    );
    assert.equal(technical.getAttribute("aria-checked"), "true");
    // The expand control stays beside it.
    assert.ok(frame.querySelector('[data-slot="figure-expand"]'));
    assert.equal(
      frame
        .querySelector('[data-slot="web-figure-picture"]')
        .getAttribute("src"),
      "blob:technical",
    );
    await act(async () => visual.click());
    await settle();
    assert.equal(
      frame
        .querySelector('[data-slot="web-figure-picture"]')
        .getAttribute("src"),
      "blob:visual",
    );
    assert.ok(renderer.log.includes("visual"), "the visual lens was asked for");
    assert.equal(
      pane.querySelector('[data-lens="visual"]').getAttribute("aria-checked"),
      "true",
    );
    // The document's reference is untouched.
    assert.equal(JSON.stringify(entry), before);
  } finally {
    ui.replaceFigureRenderer(null);
    await unmount();
  }
});

// DG-467 and DG-468: the frame the document draws around a diagram embed (`frame`, else the
// document design's default, else card) and the one-frame rule: the diagram drops its ground panel
// whenever the document draws a frame around it.
function frameRenderer() {
  const renderer = lensRenderer();
  const requests = [];
  const peek = renderer.peek;
  renderer.peek = (request) => {
    requests.push(request);
    return peek(request);
  };
  return { renderer, requests };
}

const draftEntry = (attributes = {}) => ({
  ...lensEntry(attributes),
  state: "draft",
});

async function drawFrame(attributes, design = null, paper = false) {
  const { renderer, requests } = frameRenderer();
  const wrap = (body) =>
    h(
      ui.DiagramFrameDefaultContext.Provider,
      { value: design },
      paper
        ? h(
            ui.FigureDisplayContext.Provider,
            { value: { audience: "internal", eager: false, paper: true } },
            body,
          )
        : body,
    );
  const entry = draftEntry(attributes);
  ui.replaceFigureRenderer(renderer);
  const mounted = await mountPane(
    paper
      ? h(ui.DiagramFigure, { entry })
      : inBlock(
          "diagram#0",
          "diagram",
          h(ui.DiagramFigure, { entry }),
          new Map(),
        ),
    wrap,
  );
  return { ...mounted, requests };
}

// DG-568 contract change: an embed with no frame written (by it or the design) draws no card and
// drops the diagram's ground panel (it drew a card); a written none keeps the canvas as drawn.
test("DG-467, DG-568: frame none, plain and card draw three frames on the Web, no frame written draws none without the ground panel; badge and expand stay over the picture", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const cases = [
    [{}, "none", false],
    [{ frame: "card" }, "card", false],
    [{ frame: "plain" }, "plain", false],
    [{ frame: "none" }, "none", undefined],
  ];
  for (const [attributes, expected, ground] of cases) {
    const { pane, unmount, requests } = await drawFrame(attributes);
    try {
      const frame = pane.querySelector('[data-slot="web-figure-frame"]');
      const name = JSON.stringify(attributes);
      assert.ok(frame, name);
      assert.equal(frame.getAttribute("data-figure-frame"), expected, name);
      const classes = frame.className.split(/\s+/);
      if (expected === "card") {
        assert.match(
          frame.className,
          /rounded-xl border border-border bg-muted/,
        );
        assert.ok(classes.includes("p-7"), name);
      } else if (expected === "plain") {
        for (const one of ["rounded-xl", "border", "border-border", "p-7"])
          assert.ok(classes.includes(one), `${name}: ${one}`);
        assert.equal(classes.includes("bg-muted"), false, `${name}: no fill`);
      } else {
        for (const one of ["rounded-xl", "border", "bg-muted", "p-7", "p-4.5"])
          assert.equal(classes.includes(one), false, `${name}: no ${one}`);
      }
      // The badge and the expand control in every frame value.
      assert.ok(frame.querySelector('[data-slot="web-figure-status"]'), name);
      assert.ok(frame.querySelector('[data-slot="figure-expand"]'), name);
      assert.ok(frame.querySelector('[data-slot="web-figure-picture"]'), name);
      // One frame per embed: the document's frame (plain, card) drops the diagram's ground panel,
      // and so does no frame at all; a written none keeps it.
      assert.ok(requests.length > 0, name);
      for (const request of requests)
        assert.equal(request.ground, ground, name);
    } finally {
      ui.replaceFigureRenderer(null);
      await unmount();
    }
  }
});

test("DG-467: the document design's figures.diagram-frame is the default; the embed's own frame wins", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  for (const [attributes, design, expected] of [
    [{}, "none", "none"],
    [{}, "plain", "plain"],
    [{ frame: "card" }, "none", "card"],
    [{ frame: "none" }, "card", "none"],
  ]) {
    const { pane, unmount, requests } = await drawFrame(attributes, design);
    try {
      const frame = pane.querySelector('[data-slot="web-figure-frame"]');
      const name = `${JSON.stringify(attributes)} in ${design}`;
      assert.equal(frame.getAttribute("data-figure-frame"), expected, name);
      for (const request of requests)
        assert.equal(
          request.ground,
          expected === "none" ? undefined : false,
          name,
        );
    } finally {
      ui.replaceFigureRenderer(null);
      await unmount();
    }
  }
});

test("DG-467: on paper only a chosen card draws the white card; none, plain and no choice the unframed figure", async () => {
  for (const [attributes, design, card] of [
    [{}, null, false],
    [{ frame: "none" }, null, false],
    [{ frame: "plain" }, null, false],
    [{ frame: "card" }, null, true],
    [{}, "card", true],
    [{ frame: "none" }, "card", false],
  ]) {
    const { pane, unmount, requests } = await drawFrame(
      attributes,
      design,
      true,
    );
    try {
      const name = `${JSON.stringify(attributes)} in ${design}`;
      assert.equal(
        pane.querySelectorAll('[data-slot="web-figure-frame"]').length,
        0,
        name,
      );
      assert.equal(
        pane.querySelectorAll(".atlas-card-frame").length,
        card ? 1 : 0,
        name,
      );
      assert.equal(
        pane.querySelectorAll('[data-frame="card"]').length,
        card ? 1 : 0,
        name,
      );
      // On paper the diagram keeps its ground unless the white card is its frame.
      assert.ok(requests.length > 0, name);
      for (const request of requests)
        assert.equal(request.ground, card ? false : undefined, name);
    } finally {
      ui.replaceFigureRenderer(null);
      await unmount();
    }
  }
});

test("DG-374: no lens switch when the embed pins its lens, the kind has no visual lens, before it is drawn, or on paper", async () => {
  const cases = [
    ["pinned", lensRenderer(), lensEntry({ lens: "technical" })],
    ["no visual lens", lensRenderer({ lensSwitch: false }), lensEntry()],
    ["not drawn yet", lensRenderer({ drawn: false }), lensEntry()],
  ];
  for (const [name, renderer, entry] of cases) {
    const { pane, unmount } = await mountLens(renderer, entry);
    try {
      assert.ok(pane.querySelector('[data-slot="web-figure-frame"]'), name);
      assert.equal(pane.querySelector('[data-slot="figure-lens"]'), null, name);
    } finally {
      ui.replaceFigureRenderer(null);
      await unmount();
    }
  }
  const paper = await mountLens(lensRenderer(), lensEntry(), (body) =>
    h(
      ui.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: false, paper: true } },
      body,
    ),
  );
  try {
    assert.ok(paper.pane.querySelector("img"), "drawn on paper");
    assert.equal(paper.pane.querySelector('[data-slot="figure-lens"]'), null);
  } finally {
    ui.replaceFigureRenderer(null);
    await paper.unmount();
  }
});

/** A part of a kind with only one look: the visual lens is refused when drawn, the technical drawn. */
function singleLookRenderer() {
  const log = [];
  const figure = (lens) => ({
    url: `blob:${lens}`,
    width: 800,
    height: 450,
    lensSwitch: false,
  });
  return {
    log,
    render: (request) => {
      log.push(request.lens);
      return request.lens === "visual"
        ? Promise.reject(new ui.FigureUnsupportedError("lens"))
        : Promise.resolve(figure(request.lens));
    },
    peek: () => undefined,
    story: () => new Promise(() => undefined),
    peekStory: () => undefined,
    themeOf: () => "light",
    hold: () => () => undefined,
    clear: () => undefined,
    size: () => 0,
  };
}

test("DG-424: lens=visual on a kind with only one look draws its technical lens, on the Web and on the page; a visual step keeps its note", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const eager = (body) =>
    h(
      ui.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true } },
      body,
    );
  const entry = lensEntry({ lens: "visual" });
  const before = JSON.stringify(entry);
  const mounts = [
    [
      "web",
      (renderer) => {
        ui.replaceFigureRenderer(renderer);
        return mountPane(
          inBlock(
            "diagram#0",
            "diagram",
            h(ui.DiagramFigure, { entry }),
            new Map(),
          ),
          eager,
        );
      },
    ],
    [
      "page",
      (renderer) => {
        ui.replaceFigureRenderer(renderer);
        return mountPane(h(ui.DiagramFigure, { entry }), eager);
      },
    ],
  ];
  for (const [name, mount] of mounts) {
    const renderer = singleLookRenderer();
    const { pane, unmount } = await mount(renderer);
    try {
      await settle();
      const img = pane.querySelector("img");
      assert.ok(img, `${name}: drawn`);
      assert.equal(img.getAttribute("src"), "blob:technical", name);
      assert.deepEqual(renderer.log, ["visual", "technical"], name);
      assert.equal(pane.querySelector('[role="note"]'), null, name);
      assert.doesNotMatch(pane.textContent, /no visual lens/, name);
      assert.equal(
        JSON.stringify(entry),
        before,
        `${name}: the embed is unchanged`,
      );
    } finally {
      ui.replaceFigureRenderer(null);
      await unmount();
    }
  }
  // A story step asked for with the visual lens is refused for the step: its note stays.
  const renderer = singleLookRenderer();
  ui.replaceFigureRenderer(renderer);
  const { pane, unmount } = await mountPane(
    h(ui.DiagramFigure, { entry: lensEntry({ lens: "visual", step: "st-1" }) }),
    eager,
  );
  try {
    assert.equal(pane.querySelector("img"), null);
    assert.match(pane.textContent, /drawn in the technical lens only/);
    assert.deepEqual(renderer.log, []);
  } finally {
    ui.replaceFigureRenderer(null);
    await unmount();
  }
});

test("DG-374: the renderer keeps what the drawing knew of the part's lenses with the figure", async () => {
  for (const lensSwitch of [true, false]) {
    const renderer = ui.createFigureRenderer({
      load: async () => ({ yaml: "", files: new Map(), catalog: new Map() }),
      draw: async () => ({ svg: "<svg/>", width: 10, height: 5, lensSwitch }),
      theme: () => "light",
      createUrl: () => "blob:x",
      revokeUrl: () => undefined,
    });
    const request = { part: LENS_PART, lens: "technical" };
    const figure = await renderer.render(request);
    assert.equal(figure.lensSwitch, lensSwitch);
    assert.equal(renderer.peek(request).lensSwitch, lensSwitch);
  }
});

test("DG-374: a gallery after Figure 1 is Figure 2, its items lettered 2a, 2b, 2c; the picture after it is Figure 3, as the page draws it; the rail's figures tab lists the three", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const asset = (n) => `asset:${DOC.slice(0, -1)}${n}`;
  const image = (n, caption) =>
    `::image{src="${asset(n)}" alt="${caption}" caption="${caption}"}`;
  // The page's own drawing: the body's extensions and the Web layout with its masthead.
  const words = (lead) =>
    `${lead} the figure stands where the text needs it and the reader keeps the place.`;
  const text = [
    "# Gallery",
    "",
    words("Opening."),
    "",
    "## A picture",
    "",
    words("Before it,"),
    "",
    image(1, "Before"),
    "",
    "## A gallery",
    "",
    ':::gallery{style=grid columns=2 caption="The three"}',
    image(2, "North"),
    image(3, "South"),
    image(4, "East"),
    ":::",
    "",
    image(5, "After"),
    "",
    words("The end:"),
    "",
  ].join("\n");
  const draw = (references, meta) =>
    h(ui.DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [
        ...ui.bodyExtensionsOf(text, null, { images: references }),
        ui.readerWebLayoutExtension(text, meta, null),
      ],
    });
  // First drawn before the page knows its name and its references, then with both: the main
  // hero drawn from the name comes before every block.
  const { pane, rerender, unmount } = await mountPane(draw(null, null));
  await rerender(draw({ kind: "document" }, { name: "Gallery" }));
  const captions = [
    ...pane.querySelectorAll('[data-slot="web-figure-caption"]'),
  ].map((node) => node.textContent);
  assert.deepEqual(captions, [
    "Figure 1 · Before",
    "Figure 2a · North",
    "Figure 2b · South",
    "Figure 2c · East",
    "Figure 3 · After",
  ]);
  // The gallery is no figure of its own: its block takes no size class from its items.
  const gallery = pane.querySelector('[data-web-block][data-role="gallery"]');
  assert.ok(gallery);
  assert.equal(gallery.getAttribute("data-size"), null);
  // DG-375: the outline rail's figures tab lists what the frames number, the gallery as one.
  const listed = ui.figuresIn(pane);
  assert.deepEqual(
    listed.map((figure) => [figure.number, figure.caption]),
    [
      ["1", "Before"],
      ["2", "The three"],
      ["3", "After"],
    ],
  );
  assert.equal(listed[0].element.getAttribute("data-slot"), "framed-picture");
  assert.equal(
    listed[1].element,
    gallery.querySelector('[data-slot="document-gallery"]'),
  );
  await unmount();
  window.location.hash = "";
});

// DG-378, carried over from the DG-374 figures review: every numbered figure kind marks its element
// for the rail's figures tab (`figureMarks`), not only pictures and galleries.
const marksOf = (pane) =>
  ui
    .figuresIn(pane)
    .map((figure) => [
      figure.element.getAttribute("data-slot"),
      figure.number,
      figure.caption,
      figure.element.getAttribute("data-figure-caption"),
    ]);

test("DG-378: a drawn diagram and each step of a read story mark their number and caption for the figures tab", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  ui.replaceFigureRenderer(storyRenderer());
  const chapter = await mountPane(storyPage(new Map()));
  try {
    assert.deepEqual(marksOf(chapter.pane), [
      ["web-figure", "1", "How orders move", "How orders move"],
      ["story-figure-step", "2", "Request", "Request"],
      ["story-figure-step", "3", "Query", "Query"],
      ["story-figure-step", "4", "Assets", "Assets"],
      ["framed-picture", "5", "After the story", "After the story"],
    ]);
  } finally {
    await chapter.unmount();
  }
  // A lone step is marked with the reference's caption, as its caption line says it.
  const lone = await mountPane(
    storyPage(new Map(), storyEntry({ step: "st-c", caption: "One step" })),
  );
  try {
    assert.deepEqual(marksOf(lone.pane), [
      ["web-figure", "1", "How orders move", "How orders move"],
      ["story-figure-step", "2", "One step", "One step"],
      ["framed-picture", "3", "After the story", "After the story"],
    ]);
  } finally {
    ui.replaceFigureRenderer(null);
    await lone.unmount();
  }
});

test("DG-378: a story not read yet marks its placeholder with the number it will take", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  ui.replaceFigureRenderer(storyRenderer({ known: false }));
  const { pane, unmount } = await mountPane(storyPage(new Map()));
  try {
    assert.deepEqual(marksOf(pane), [
      ["web-figure", "1", "How orders move", "How orders move"],
      ["web-figure", "2", "Checkout", "Checkout"],
      ["framed-picture", "3", "After the story", "After the story"],
    ]);
    const [, placeholder] = ui.figuresIn(pane);
    assert.ok(
      placeholder.element.closest('[data-slot="story-figure"]'),
      "the story's own frame",
    );
  } finally {
    ui.replaceFigureRenderer(null);
    await unmount();
  }
});

test("DG-378: an element card, drawn or not read yet, marks its number and caption for the figures tab", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const content = ui.partContentOf({
    yaml: ELEMENT_YAML,
    files: new Map(),
    catalog: new Map(),
  });
  const previous = ui.replacePartReader({
    peek: (p) => (p.revisionId === "rev-element" ? content : undefined),
    read: () => new Promise(() => undefined),
  });
  const unread = { ...ELEMENT_PART, revisionId: "rev-unread" };
  const { pane, unmount } = await mountPane(
    [
      inBlock(
        "element#0",
        "element",
        h(ui.ElementCard, {
          entry: elementEntry(60, { caption: "The API" }, "draft"),
        }),
        new Map(),
      ),
      inBlock(
        "element#1",
        "element",
        h(ui.ElementCard, { entry: elementEntry(70, {}, "published", unread) }),
        new Map(),
      ),
    ].map((node, key) => h("div", { key }, node)),
  );
  try {
    assert.deepEqual(marksOf(pane), [
      ["web-figure", "1", "The API", "The API"],
      ["web-figure", "2", "Shop", "Shop"],
    ]);
    const [card, waiting] = pane.querySelectorAll('[data-card="element"]');
    const [first, second] = ui.figuresIn(pane);
    assert.ok(card.contains(first.element), "the drawn card");
    assert.ok(waiting.contains(second.element), "the card not read yet");
  } finally {
    ui.replacePartReader(previous);
    await unmount();
  }
});

// DG-374 fix round 3: a reload draws every figure's frame at once, before the references answer.
const RELOAD_STORY = "22222222-2222-4222-8222-222222222222";
const RELOAD_CARD = "33333333-3333-4333-8333-333333333333";
const reloadAsset = `asset:${DOC.slice(0, -1)}9`;
const reloadText = [
  "# Reload",
  "",
  `::image{src="${reloadAsset}" alt="Wide" caption="Wide"}`,
  "",
  `::diagram{ref="ws/${DOC}"}`,
  "",
  `::story{ref="ws/${RELOAD_STORY}"}`,
  "",
  `::element{ref="ws/${RELOAD_CARD}" node=api}`,
  "",
  "The end.",
  "",
].join("\n");
const unreadPage = () =>
  h(ui.DocumentationMarkdown, {
    text: reloadText,
    variant: "document",
    extensions: [
      ...ui.bodyExtensionsOf(reloadText, null, { images: null }),
      ui.readerWebLayoutExtension(reloadText, null, null),
    ],
  });

test("DG-374: before the references answer, every figure draws its frame at its reserved box, the remembered one when known", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const picture = ui.memory.figureSizeKey({ ref: reloadAsset });
  const card = ui.memory.figureSizeKey({
    ref: `ws/${RELOAD_CARD}`,
    step: "element:api",
  });
  ui.memory.rememberFigureSize(picture, { width: 1400, height: 500 });
  ui.memory.rememberFigureSize(card, { width: 448, height: 300 });
  const { pane, unmount } = await mountPane(unreadPage());
  const frames = pane.querySelectorAll('[data-slot="web-figure-frame"]');
  assert.equal(frames.length, 4);
  const placeholders = [
    ...pane.querySelectorAll('[data-slot="web-figure-placeholder"]'),
  ];
  assert.equal(placeholders.length, 4);
  // No alt text stands in for the picture.
  assert.equal(
    pane.querySelector(
      '[data-slot="framed-picture"] [data-slot="web-figure-placeholder"]',
    ) !== null,
    true,
  );
  const frame = ui.reader.resolveFrame(PANE);
  const wide = ui.rules.reserveFigure(
    { directive: "image", known: { width: 1400, height: 500 } },
    frame,
    VIEWPORT,
  );
  const element = ui.rules.reserveFigure(
    { directive: "element", known: { width: 448, height: 300 } },
    frame,
    VIEWPORT,
  );
  const ratios = placeholders.map((node) => node.style.aspectRatio);
  assert.ok(ratios.includes(`${wide.width} / ${wide.height}`), ratios.join());
  assert.ok(
    ratios.includes(`${element.width} / ${element.height}`),
    ratios.join(),
  );
  localStorage.clear();
  await unmount();
});

test("DG-374: a story read before keeps its whole chapter's height on the next visit until it is read", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const rect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      width: 800,
      height: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 0,
      x: 0,
      y: 0,
    };
  };
  try {
    const chapter = ui.memory.figureSizeKey({
      ref: `ws/${RELOAD_STORY}`,
      lens: "technical",
      step: "story",
    });
    // A chapter drawn on the text track, at its width (DG-568 contract change: every figure is
    // on the text track; it was remembered at the wide track's width).
    ui.memory.rememberFigureSize(chapter, {
      width: ui.reader.resolveFrame(PANE).text,
      height: 1234,
    });
    const { pane, unmount } = await mountPane(unreadPage());
    const held = [...pane.querySelectorAll("div")].filter(
      (node) => node.style.height === "1234px",
    );
    assert.equal(held.length, 1);
    await unmount();
  } finally {
    HTMLElement.prototype.getBoundingClientRect = rect;
    localStorage.clear();
  }
});

// DG-374 fix round 3, the walk's reload: a chapter whose first step earned the body track was
// remembered at the body's width, but before it was read it took the wide track of the default
// ratio, so its remembered height never applied and the page grew when the steps arrived.
test("DG-374: a story read before takes its chapter's track and exactly its height on the next visit until it is read", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const frame = ui.reader.resolveFrame(PANE);
  const chapter = ui.memory.figureSizeKey({
    ref: `ws/${RELOAD_STORY}`,
    lens: "technical",
    step: "story",
  });
  // Laid out as the grid does: a story's block is as wide as the track it was given.
  const trackWidth = (node) => {
    const block = node.closest("[data-web-block]");
    const size = block?.getAttribute("data-size");
    return size === "body" ? frame.text : frame.wide;
  };
  await withRects(
    (node) =>
      node.getAttribute("data-slot") === "story-figure"
        ? { width: trackWidth(node), height: 0 }
        : null,
    async () => {
      // The drawn chapter, measured a fraction wider than its track, taller than a placeholder.
      ui.memory.rememberFigureBox(chapter, {
        width: frame.text + 0.4,
        height: 778,
      });
      const { pane, unmount } = await mountPane(unreadPage());
      const story = pane.querySelector('[data-slot="story-figure"]');
      assert.ok(story);
      assert.equal(
        story.closest("[data-web-block]")?.getAttribute("data-size"),
        "body",
        "the chapter's track, not the default ratio's",
      );
      assert.equal(story.style.height, "778px");
      await unmount();
    },
  );
});

// DG-378, carried over from the DG-374 figures review: a story read before holds its chapter's
// remembered height on the next visit; the hold holds the figure, never its caption, and is
// lifted once the story is read.
async function heldStory(run) {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const frame = ui.reader.resolveFrame(PANE);
  let read;
  const arrives = new Promise((resolve) => (read = resolve));
  ui.replaceFigureRenderer({
    ...storyRenderer({ known: false }),
    story: () => arrives,
  });
  const key = ui.memory.figureSizeKey({
    revisionId: STORY_PART.revisionId,
    lens: "technical",
    step: "story",
    audience: "internal",
  });
  try {
    await withRects(
      (node) =>
        node.getAttribute("data-slot") === "story-figure"
          ? { width: frame.text, height: 0 }
          : null,
      async () => {
        // Below the reserve's cap, so the placeholder's own ratio claims the whole held height.
        ui.memory.rememberFigureBox(key, { width: frame.text, height: 500 });
        const { pane, unmount } = await mountPane(storyPage(new Map()));
        try {
          const story = () => pane.querySelector('[data-slot="story-figure"]');
          assert.equal(story().style.height, "500px", "held until it is read");
          await run({
            pane,
            story,
            read: async () => {
              await act(async () => {
                read(STORY);
                await arrives;
              });
              await settle();
            },
          });
        } finally {
          await unmount();
        }
      },
    );
  } finally {
    ui.replaceFigureRenderer(null);
  }
}

test("DG-378: a held story's hold is lifted once the story is read", async () => {
  await heldStory(async ({ pane, story, read }) => {
    await read();
    assert.equal(story().getAttribute("data-story"), "ready");
    assert.equal(
      pane.querySelectorAll('[data-slot="story-figure-step"]').length,
      3,
      "the chapter's steps are drawn",
    );
    assert.equal(story().style.height, "", "no height is held once read");
    assert.equal(story().style.overflow, "", "nothing is clipped once read");
  });
});

test("DG-378: a held story holds its figure, never its caption lines", async () => {
  await heldStory(async ({ story }) => {
    const held = story();
    const group = held.querySelector(':scope > [data-slot="document-embed"]');
    const figure = group?.querySelector(':scope > [data-slot="web-figure"]');
    const frame = figure?.querySelector(
      ':scope > [data-slot="web-figure-frame"]',
    );
    const placeholder = frame?.querySelector(
      '[data-slot="web-figure-placeholder"]',
    );
    const caption = figure?.querySelector(
      ':scope > [data-slot="web-figure-caption"]',
    );
    assert.ok(placeholder && caption, "the frame and its caption line");
    assert.match(caption.textContent, /Checkout/);
    // The remembered height is the whole chapter's: the placeholder does not claim it all (its
    // reserved ratio would push the caption past the held box, where it is clipped) but takes
    // what the caption leaves, through a column that fills the held box.
    assert.equal(placeholder.style.aspectRatio, "", "no ratio of its own");
    assert.equal(placeholder.style.alignSelf, "stretch");
    for (const [name, node] of [
      ["the embed", group],
      ["the figure", figure],
      ["the frame", frame],
    ])
      assert.match(node.className, /(^| )flex-1( |$)/, `${name} fills`);
    for (const [name, node] of [
      ["the embed", group],
      ["the figure", figure],
      ["the frame", frame],
    ])
      assert.match(node.className, /(^| )min-h-0( |$)/, `${name} may shrink`);
    assert.doesNotMatch(caption.className, /(^| )(min-h-0|flex-1)( |$)/);
  });
});

/** `getBoundingClientRect` answering `sizeOf(element)` (else nothing drawn) while `run` runs. */
async function withRects(sizeOf, run) {
  const rect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    const { width, height } = sizeOf(this) ?? { width: 0, height: 0 };
    return {
      width,
      height,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
    };
  };
  try {
    return await run();
  } finally {
    HTMLElement.prototype.getBoundingClientRect = rect;
    localStorage.clear();
  }
}

test("DG-378: the end matter drawn before holds its remembered height from the first render until the page's facts arrive", async () => {
  const place = "Personal/End";
  const text = "The body.[^one]\n\n[^one]: The note.\n";
  const pending = {
    place,
    assets: undefined,
    neighbours: undefined,
    colophon: undefined,
    sectionHref: null,
  };
  const known = {
    place,
    assets: [{ key: "a", title: "Checkout flow", facts: ["Diagram"] }],
    neighbours: {
      folder: "Guides",
      previous: { title: "Alpha", href: "#m/doc/alpha" },
      next: null,
    },
    colophon: "Updated 1 November 2026",
    sectionHref: null,
  };
  const page = (end) =>
    h(
      ui.WebEndMatterContext.Provider,
      { value: end },
      h(ui.DocumentationMarkdown, {
        text,
        variant: "document",
        extensions: [ui.webLayoutExtension(text)],
      }),
    );
  const HEIGHT = { assets: 120, neighbours: 90, colophon: 20 };
  const part = (pane, name) =>
    pane.querySelector(`[data-web-end="${name}"]`)?.firstElementChild ?? null;
  const key = ui.endPartSizeKey(place, "assets");
  assert.match(key, /^end-assets\|d:/);
  assert.equal(key.includes(place), false, "the path is kept as a digest");
  await withRects(
    (node) => {
      const name = node.parentElement?.getAttribute("data-web-end");
      return name
        ? {
            width: 600,
            height: node.matches("[data-web-end-box]") ? HEIGHT[name] + 1 : 0,
          }
        : { width: 600, height: 0 };
    },
    async () => {
      for (const name of Object.keys(HEIGHT))
        ui.memory.rememberFigureSize(ui.endPartSizeKey(place, name), {
          width: 600,
          height: HEIGHT[name],
        });
      const { pane, rerender, unmount } = await mountPane(page(pending));
      try {
        // Before the facts: each part a box at its remembered height, nothing drawn in it.
        for (const name of Object.keys(HEIGHT)) {
          const held = part(pane, name);
          assert.equal(held?.getAttribute("data-web-end-held"), "held", name);
          assert.equal(held.style.minHeight, `${HEIGHT[name]}px`, name);
          assert.equal(held.innerHTML, "", name);
        }
        // Whole: drawn, nothing held, the drawn box remembered for the next visit.
        await rerender(page(known));
        for (const name of Object.keys(HEIGHT)) {
          const box = part(pane, name);
          assert.ok(box?.matches("[data-web-end-box]"), name);
          assert.equal(box.style.minHeight, "", name);
          assert.deepEqual(
            {
              ...ui.memory.rememberedFigureSize(ui.endPartSizeKey(place, name)),
            },
            { width: 600, height: HEIGHT[name] + 1 },
            name,
          );
        }
      } finally {
        await unmount();
      }
      // Another page, never drawn: nothing held.
      const other = await mountPane(
        page({ ...pending, place: "Personal/Other" }),
      );
      try {
        for (const name of Object.keys(HEIGHT)) {
          const held = part(other.pane, name);
          assert.equal(held?.getAttribute("data-web-end-held"), "", name);
          assert.equal(held.style.minHeight, "", name);
        }
      } finally {
        await other.unmount();
      }
    },
  );
});

test("DG-374: the masthead is drawn from the first render and holds its remembered height until the page's facts arrive", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const place = "Personal/Reload";
  const text = [
    "---",
    "title: Reload",
    "kind: solution-design",
    "---",
    "",
    "The body.",
    "",
  ].join("\n");
  const page = (facts, at = place) =>
    h(ui.DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [ui.readerWebLayoutExtension(text, null, facts, at)],
    });
  const masthead = (pane) =>
    pane.querySelector('header[data-variant="masthead"]');
  const key = ui.mastheadSizeKey(place);
  assert.match(key, /^masthead\|d:/);
  assert.equal(key.includes(place), false, "the path is kept as a digest");
  await withRects(
    (node) =>
      node.matches('header[data-variant="masthead"]')
        ? { width: 800, height: 321 }
        : { width: 800, height: 0 },
    async () => {
      ui.memory.rememberFigureSize(key, { width: 800, height: 280 });
      const { pane, rerender, unmount } = await mountPane(page(null));
      try {
        // Before the page's document: the masthead's box, its title, at its remembered height.
        const first = masthead(pane);
        assert.ok(first, "the masthead is there before the page's facts");
        assert.equal(first.querySelector("h1")?.textContent, "Reload");
        assert.equal(first.style.minHeight, "280px");
        // The page's facts: whole (owner 2026-11-29: the strip waits for no references answer,
        // it has no references chip), so nothing is held and its drawn box is remembered for
        // the next visit.
        const facts = {
          owner: null,
          publicationNumber: null,
          includedWords: 0,
          updatedAt: null,
        };
        await rerender(page(facts));
        assert.equal(masthead(pane), first, "the same box, not a new one");
        assert.equal(masthead(pane).style.minHeight, "");
        assert.deepEqual(
          { ...ui.memory.rememberedFigureSize(key) },
          { width: 800, height: 321 },
        );
      } finally {
        await unmount();
      }
      // At another width, or without a page, nothing is held.
      ui.memory.rememberFigureSize(key, { width: 640, height: 280 });
      const other = await mountPane(page(null));
      assert.equal(masthead(other.pane).style.minHeight, "");
      await other.unmount();
      const loose = await mountPane(page(null, null));
      assert.equal(masthead(loose.pane).style.minHeight, "");
      await loose.unmount();
    },
  );
});

test("DG-374: a drawn element card reports the size class of its drawn card and remembers it", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const content = ui.partContentOf({
    yaml: ELEMENT_YAML,
    files: new Map(),
    catalog: new Map(),
  });
  const previous = ui.replacePartReader({
    peek: (p) => (p.revisionId === "rev-element" ? content : undefined),
    read: () => new Promise(() => undefined),
  });
  const sizeRef = `ws/${DOC}`;
  const drawn = { width: 448, height: 900 };
  try {
    await withRects(
      (node) => (node.matches('[data-slot="web-element-card"]') ? drawn : null),
      async () => {
        const report = new Map();
        const { unmount } = await mountPane(
          inBlock(
            "element#0",
            "element",
            h(ui.ElementCard, { entry: elementEntry(60, {}), sizeRef }),
            report,
          ),
        );
        try {
          const frame = ui.reader.resolveFrame(PANE);
          const sized = ui.rules.sizeFigure(drawn, frame, VIEWPORT);
          const reserved = ui.rules.reserveFigure(
            { directive: "element", known: null },
            frame,
            VIEWPORT,
          );
          // The drawn card's class and box, not the 4:3 default the element reserves before it is
          // read. DG-568 contract change: both are on the text track now (the default was wide),
          // so the drawn card differs from the default by its box, no longer by its class.
          assert.equal(sized.track, "body");
          assert.equal(reserved.track, "body");
          assert.notEqual(sized.drawnHeight, reserved.height);
          assert.equal(report.get("element#0"), sized.track);
          const key = ui.memory.figureSizeKey({
            ref: sizeRef,
            step: "element:api",
          });
          assert.deepEqual({ ...ui.memory.rememberedFigureSize(key) }, drawn);
        } finally {
          await unmount();
        }
      },
    );
  } finally {
    ui.replacePartReader(previous);
  }
});

test("DG-374: a drawn picture holds its remembered box while its image loads", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const sizeRef = `asset:${DOC.slice(0, -1)}8`;
  const known = { width: 1400, height: 500 };
  ui.memory.rememberFigureSize(
    ui.memory.figureSizeKey({ ref: sizeRef }),
    known,
  );
  const report = new Map();
  const { pane, unmount } = await mountPane(
    inBlock(
      "image#0",
      "image",
      h(ui.FramedPicture, {
        at: 10,
        src: SRC,
        alt: "Wide",
        caption: "Wide",
        framing: {},
        sizeRef,
      }),
      report,
    ),
  );
  try {
    // The picture is there, not loaded: its window keeps the remembered box.
    const img = pane.querySelector('[data-slot="framed-picture-window"] img');
    assert.ok(img, "the picture is drawn while it loads");
    const reserved = ui.rules.reserveFigure(
      { directive: "image", known },
      ui.reader.resolveFrame(PANE),
      VIEWPORT,
    );
    const window0 = pane.querySelector('[data-slot="framed-picture-window"]');
    assert.equal(
      window0.style.aspectRatio,
      `${reserved.width} / ${reserved.height}`,
    );
    assert.equal(window0.style.width, `${reserved.width}px`);
    assert.equal(report.get("image#0"), reserved.track);
  } finally {
    localStorage.clear();
    await unmount();
  }
});

// DG-374 fix round 3, the walk's reload: a gallery's item drawn at its own width had no width
// until its picture loaded (`w-auto` overrides the width attribute), so the gallery collapsed
// for a moment between the references answering and the pictures loading.
test("DG-374: a gallery's item keeps the box it is drawn at before the references answer and while its picture loads", async () => {
  ui.setManagedRoutes(true);
  window.location.hash = `#m/doc/${DOC}`;
  const sizeRef = `asset:${DOC.slice(0, -1)}7`;
  ui.memory.rememberFigureSize(ui.memory.figureSizeKey({ ref: sizeRef }), {
    width: 300,
    height: 200,
  });
  const item = (pending) =>
    h(
      ui.WebBlockContext.Provider,
      { value: { block: "gallery#0", role: "gallery" } },
      h(
        "div",
        { "data-web-block": "gallery#0" },
        h(ui.FramedPicture, {
          at: 10,
          src: SRC,
          alt: "North",
          caption: "North",
          framing: {},
          sizeRef,
          pending,
        }),
      ),
    );
  try {
    // Before the references answer: the placeholder at the picture's own width, at most its cell.
    const unread = await mountPane(item(true));
    const placeholder = unread.pane.querySelector(
      '[data-slot="web-figure-placeholder"]',
    );
    assert.ok(placeholder);
    assert.equal(placeholder.style.width, "300px");
    assert.equal(placeholder.style.maxWidth, "100%");
    assert.equal(placeholder.style.aspectRatio, "300 / 200");
    await unread.unmount();
    // Drawn, the picture not loaded: it keeps that width, its height following its ratio.
    const drawn = await mountPane(item(false));
    const img = drawn.pane.querySelector('[data-slot="framed-picture"] img');
    assert.ok(img);
    assert.equal(img.getAttribute("width"), "300");
    assert.equal(img.getAttribute("height"), "200");
    assert.equal(img.style.width, "300px");
    assert.ok(img.classList.contains("max-w-full"));
    assert.ok(img.classList.contains("h-auto"));
    await drawn.unmount();
  } finally {
    localStorage.clear();
  }
});
