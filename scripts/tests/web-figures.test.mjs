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
              `export { parseRoute, toHash, setManagedRoutes } from "${root}src/routes/use-hash.ts";`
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
