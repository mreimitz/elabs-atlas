/**
 * Owner report 2026-11-03: "when i click an image, it shouldnt open in a new tab but as a modal
 * popup in general, everywhere". A click on a picture of a page to read opens it in the shared
 * lightbox, never a new tab, drawn in jsdom at `https://atlas.test/`:
 *
 * - A project's gallery tile is a button that opens the gallery as one sequence at the tile
 *   chosen; "Open in Atlas" there goes to the picture's own page. Esc closes it and the focus is
 *   back on the tile. The organizer's tile (the page's Form) and a tile outside any lightbox
 *   open nothing.
 * - A document picture (`FramedPicture`, `ExpandablePicture`) opens on a plain click, also where
 *   the lightbox holds pictures only (a profile page, a preview); a picture inside a link
 *   follows the link, and a modified click is left to the browser.
 * - Where the lightbox holds pictures only, a diagram figure stays as it is; a product page's own
 *   lightbox inside a profile page keeps its diagrams.
 * - The Pages view's static pages: which pictures open and how they are shown (`paged-view.tsx`).
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { links, server, window } from "./helpers/links-dom.mjs";

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
window.IntersectionObserver ??= IntersectionObserverStub;
globalThis.IntersectionObserver ??= IntersectionObserverStub;
// The lightbox asks whether a picture's address is an SVG; none is here.
globalThis.fetch = async () => new Response("", { status: 404 });

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/picture-lightbox-entry.ts`,
);

const NORTH = "00000000-0000-4000-8000-0000000000a1";
const SOUTH = "00000000-0000-4000-8000-0000000000a2";
const SRC = "data:image/png;base64,iVBORw0KGgo=";

// Each picture document is an Image asset whose head revision links one image.
links.configureManaged({
  client: {
    getDocument: async (id) => ({
      value: {
        id,
        kind: "image",
        headRevisionId: `rev-${id}`,
        publicationId: null,
      },
    }),
    getPublishedDocument: () => new Promise(() => {}),
    revisionImages: async (id) => [{ id: `asset-${id}` }],
  },
});

const opened = [];
window.open = (...args) => {
  opened.push(args);
  return null;
};

let mounted = [];
/** Lets reads and the effects after them run. */
const settle = () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function mount(element) {
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const reactRoot = createRoot(container);
  await act(async () => reactRoot.render(element));
  for (let i = 0; i < 4; i += 1) await settle();
  mounted.push({ container, reactRoot });
  return container;
}
afterEach(async () => {
  for (const { container, reactRoot } of mounted) {
    await act(async () => reactRoot.unmount());
    container.remove();
  }
  mounted = [];
  opened.length = 0;
  window.location.hash = "";
});
after(() => server.close());

const dialog = () => window.document.querySelector('[role="dialog"]');
const escape = async () => {
  await act(async () =>
    window.document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
};
/** A click as a pointer makes it; answers whether the page left it to the browser. */
async function click(element, init = {}) {
  const event = new window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  await act(async () => element.dispatchEvent(event));
  await settle();
  return !event.defaultPrevented;
}

const picture = (documentId, caption, credit = null) => ({
  documentId,
  kind: "image",
  title: caption,
  caption,
  alt: `${caption} picture`,
  credit,
  status: "ready",
  publicationId: null,
});

function gallery({ provider = true, link = true } = {}) {
  const tiles = h(
    ui.FigureGalleryScope,
    { at: -1 },
    h(
      "ul",
      null,
      [picture(NORTH, "North"), picture(SOUTH, "South")].map((item, at) =>
        h(
          "li",
          { key: item.documentId },
          h(ui.PictureTile, { picture: item, at, link }),
        ),
      ),
    ),
  );
  return provider
    ? h(ui.FigureLightboxProvider, { figures: "pictures" }, tiles)
    : tiles;
}

test("a project's gallery tile opens the gallery in the lightbox at that tile, never a new tab; Esc closes it and focus is back on the tile", async () => {
  const container = await mount(gallery());
  const tile = container.querySelector(`[data-project-picture="${SOUTH}"]`);
  assert.equal(tile.tagName, "BUTTON", "the tile is a button, not a link");
  assert.equal(tile.getAttribute("href"), null);
  assert.equal(tile.getAttribute("target"), null);
  assert.equal(tile.getAttribute("aria-label"), "South");
  assert.equal(tile.disabled, false, "its picture is read");
  assert.ok(tile.classList.contains("cursor-zoom-in"), tile.className);
  tile.focus();
  await click(tile);
  assert.ok(dialog(), "the lightbox is open");
  assert.equal(opened.length, 0, "no new browser tab");
  assert.equal(window.location.hash, "", "the page does not move");
  assert.ok(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    "the gallery opens as one sequence",
  );
  assert.equal(
    dialog().querySelectorAll('[aria-roledescription="slide"]').length,
    2,
  );
  assert.match(dialog().textContent, /South/);
  const open = [...dialog().querySelectorAll("a")].find(
    (a) => a.textContent === ui.FIGURE_LIGHTBOX_LABELS.openInAtlas,
  );
  assert.ok(open, "the lightbox keeps Open in Atlas");
  assert.equal(open.getAttribute("href"), `#m/doc/${SOUTH}`);
  await escape();
  assert.equal(dialog(), null, "Esc closes it");
  assert.equal(
    window.document.activeElement,
    tile,
    "focus is back on the tile",
  );
});

// DG-314 (owner 2026-11-04): a picture's credit shows in the full-size view, not on its tile.
// The shade over a picture draws once its pixels are read, which jsdom never does; the
// dialog's description carries the same caption and credit lines.
const CREDIT = "Credit: Photo by Ada Example";
const openText = () => dialog().textContent;

test("a project's gallery picture shows its credit in the lightbox, not on its tile", async () => {
  const container = await mount(
    h(
      ui.FigureLightboxProvider,
      { figures: "pictures" },
      h(
        ui.FigureGalleryScope,
        { at: -1 },
        h(ui.PictureTile, {
          picture: picture(NORTH, "North", "Photo by Ada Example"),
          at: 0,
          link: true,
        }),
      ),
    ),
  );
  const tile = container.querySelector(`[data-project-picture="${NORTH}"]`);
  assert.doesNotMatch(
    tile.textContent,
    /Ada Example/,
    "the tile has no credit",
  );
  await click(tile);
  assert.ok(dialog(), "the lightbox is open");
  assert.ok(openText().includes(CREDIT), openText());
  await escape();
});

test("a product's gallery picture shows its credit in the lightbox, not on its tile; one without a credit shows none", async () => {
  const container = await mount(
    h(
      ui.FigureLightboxProvider,
      { figures: "pictures" },
      h(ui.ProductGallery, {
        gallery: [
          picture(NORTH, "North", "Photo by Ada Example"),
          picture(SOUTH, "South"),
        ],
      }),
    ),
  );
  const tiles = container.querySelectorAll(
    '[data-slot="product-gallery-picture"]',
  );
  assert.equal(tiles.length, 2);
  assert.doesNotMatch(
    container.textContent,
    /Ada Example/,
    "no tile shows the credit",
  );
  const [north, south] = [...tiles].map((tile) => tile.querySelector("button"));
  assert.ok(north && !north.disabled, "the first picture is read");
  await click(north);
  assert.ok(dialog(), "the lightbox is open");
  assert.ok(openText().includes(CREDIT), openText());
  // The caption is the heading already; the lines under it carry only the credit, so the
  // caption is not shown twice (seen on the hosted product page 2026-11-05).
  const description = window.document.getElementById(
    dialog().getAttribute("aria-describedby"),
  );
  assert.equal(description?.textContent, CREDIT);
  await escape();
  assert.equal(dialog(), null);
  await click(south);
  assert.ok(dialog(), "the lightbox is open on the second picture");
  assert.ok(!openText().includes("Credit:"), openText());
  await escape();
});

test("a project's gallery tile is a button in the tab order, so Enter opens it as a click does", async () => {
  const container = await mount(gallery());
  const tile = container.querySelector(`[data-project-picture="${NORTH}"]`);
  // A button turns Enter into a click; jsdom does not, so the click is what is checked above.
  assert.equal(tile.getAttribute("type"), "button");
  assert.equal(tile.getAttribute("tabindex"), null, "in the tab order");
});

test("the organizer's tile and a tile outside any lightbox open nothing and are no link", async () => {
  for (const shown of [{ link: false }, { provider: false }]) {
    const container = await mount(gallery(shown));
    const tile = container.querySelector(`[data-project-picture="${NORTH}"]`);
    assert.equal(tile.tagName, "DIV", JSON.stringify(shown));
    assert.equal(container.querySelector("button, a"), null);
    await click(tile);
    assert.equal(dialog(), null, JSON.stringify(shown));
  }
});

function pictures(figures, wrapped = false) {
  const framed = h(ui.FramedPicture, {
    at: 10,
    src: SRC,
    alt: "Queue",
    title: "The queue",
    caption: "Work waiting",
    framing: {},
    href: `#m/doc/${NORTH}`,
  });
  return h(
    ui.FigureLightboxProvider,
    figures ? { figures } : null,
    h(
      "div",
      null,
      wrapped ? h("a", { href: "#m/doc/elsewhere" }, framed) : framed,
      h(ui.ExpandablePicture, { at: 20, src: SRC, alt: "Plain" }),
    ),
  );
}

test("a click on a document picture opens it in the lightbox, where the lightbox holds every figure or pictures only", async () => {
  for (const figures of [undefined, "pictures"]) {
    const container = await mount(pictures(figures));
    const framed = container.querySelector('[data-figure-id="f-0"]');
    assert.ok(framed.hasAttribute("data-figure-picture"), String(figures));
    assert.equal(
      await click(framed.querySelector("img")),
      false,
      "the page handles the click",
    );
    assert.ok(dialog(), `${figures}: the lightbox is open`);
    assert.equal(opened.length, 0);
    assert.match(dialog().textContent, /The queue/);
    const open = [...dialog().querySelectorAll("a")].find(
      (a) => a.textContent === ui.FIGURE_LIGHTBOX_LABELS.openInAtlas,
    );
    assert.equal(open?.getAttribute("href"), `#m/doc/${NORTH}`);
    await escape();
    assert.equal(dialog(), null);
    const plain = container.querySelector('[data-figure-id="f-1"] img');
    await click(plain);
    assert.ok(dialog(), `${figures}: an inline picture opens too`);
    await escape();
    for (const { container: c, reactRoot } of mounted.splice(0)) {
      await act(async () => reactRoot.unmount());
      c.remove();
    }
  }
});

test("a modified click is the browser's, and a picture inside a link follows the link", async () => {
  const container = await mount(pictures("pictures"));
  const image = container.querySelector('[data-figure-id="f-0"] img');
  assert.equal(await click(image, { ctrlKey: true }), true);
  assert.equal(await click(image, { metaKey: true }), true);
  assert.equal(await click(image, { button: 1 }), true);
  assert.equal(dialog(), null);
  const linked = await mount(pictures("pictures", true));
  const inLink = linked.querySelector("a img");
  assert.equal(await click(inLink), true, "the link is followed");
  assert.equal(dialog(), null);
});

function Diagram({ at }) {
  const figures = ui.useWebFigures(at, [
    { title: "Flow", picture: { kind: "image", src: SRC, alt: "Flow" } },
  ]);
  return h(
    "div",
    { "data-diagram": "", ...ui.figureRootProps(figures?.[0]) },
    "diagram",
  );
}

test("where the lightbox holds pictures only, a diagram stays as it is; a product page's own lightbox inside keeps its diagrams", async () => {
  const pictureOnly = await mount(
    h(
      ui.FigureLightboxProvider,
      { figures: "pictures" },
      h(Diagram, { at: 0 }),
    ),
  );
  assert.equal(
    pictureOnly.querySelector("[data-diagram]").getAttribute("data-figure-id"),
    null,
  );
  const nested = await mount(
    h(
      ui.FigureLightboxProvider,
      { figures: "pictures" },
      h(ui.FigureLightboxProvider, null, h(Diagram, { at: 0 })),
    ),
  );
  const diagram = nested.querySelector("[data-diagram]");
  assert.equal(diagram.getAttribute("data-figure-id"), "f-0");
  assert.equal(
    diagram.hasAttribute("data-figure-picture"),
    false,
    "a diagram opens with Enter or its control, not a click",
  );
  await act(async () =>
    diagram.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  await settle();
  assert.ok(dialog(), "the product page's lightbox opens its diagram");
  await escape();
});

function Present() {
  const present = ui.usePresentPicture();
  return h(
    "button",
    {
      type: "button",
      onClick: () =>
        present?.({
          title: "Loose",
          picture: { kind: "image", src: SRC, alt: "Loose" },
        }),
    },
    "show",
  );
}

test("a picture the page hands over (the Pages view's) opens alone; Esc closes it", async () => {
  const container = await mount(
    h(ui.FigureLightboxProvider, { figures: "pictures" }, h(Present)),
  );
  await click(container.querySelector("button"));
  assert.ok(dialog());
  assert.match(dialog().textContent, /Loose/);
  assert.equal(
    dialog().querySelector('[aria-roledescription="carousel"]'),
    null,
    "a lone picture has no sequence",
  );
  await escape();
  assert.equal(dialog(), null);
});

/** The lightbox's arrows, dots, carousel and pictures: what a reader can move through. */
function navigation() {
  const named = (label) =>
    [...dialog().querySelectorAll("button")].filter(
      (button) => button.getAttribute("aria-label") === label,
    ).length;
  return {
    carousel: dialog().querySelectorAll('[aria-roledescription="carousel"]')
      .length,
    previous: named("Previous figure"),
    next: named("Next figure"),
    dots: dialog().querySelectorAll('[data-slot="carousel-dot"]').length,
    pictures: dialog().querySelectorAll('[data-slot="figure-lightbox-picture"]')
      .length,
  };
}

test("owner-approved mock-up: a picture on its own shows no arrows, dots or neighbours; a gallery shows one dot per picture and both arrows", async () => {
  const lone = await mount(
    h(ui.FigureLightboxProvider, { figures: "pictures" }, h(Present)),
  );
  await click(lone.querySelector("button"));
  assert.deepEqual(navigation(), {
    carousel: 0,
    previous: 0,
    next: 0,
    dots: 0,
    pictures: 1,
  });
  await escape();
  const framed = await mount(pictures("pictures"));
  await click(framed.querySelector('[data-figure-id="f-0"] img'));
  assert.deepEqual(navigation(), {
    carousel: 0,
    previous: 0,
    next: 0,
    dots: 0,
    pictures: 1,
  });
  await escape();
  const tiles = await mount(gallery());
  await click(tiles.querySelector(`[data-project-picture="${NORTH}"]`));
  assert.deepEqual(navigation(), {
    carousel: 1,
    previous: 1,
    next: 1,
    dots: 2,
    pictures: 2,
  });
  // The carousel places slides by their measured box, so a neighbour's shrink sits on
  // an inner wrapper; scaling the slide itself put the neighbours unevenly, and on a
  // phone the previous one over the picture in view.
  const slides = [
    ...dialog().querySelectorAll('[aria-roledescription="slide"]'),
  ];
  assert.equal(slides.length, 2);
  for (const slide of slides)
    assert.doesNotMatch(slide.className, /(^|\s)scale-/, "slide box unscaled");
  assert.ok(
    slides.some((slide) =>
      /(^|\s)scale-\[0\.84\]/.test(slide.firstElementChild?.className ?? ""),
    ),
    "the neighbour's inner wrapper is shrunk",
  );
  await escape();
});

// The bar follows the lightbulb once per animation frame.
const frames = async (count) => {
  for (let i = 0; i < count; i += 1)
    await act(
      async () =>
        new Promise((resolve) => window.requestAnimationFrame(() => resolve())),
    );
};

test("the lightbox's top bar ends before the feedback lightbulb drawn above every modal, so it never covers Close, and lines up with it", async () => {
  // The lightbulb's copy over a modal (src/feedback/feedback-button.tsx) stands where the
  // header's lightbulb is: here inside the bar's right end, as on a 1440 px screen.
  const lightbulb = window.document.createElement("button");
  lightbulb.setAttribute("data-feedback-button", "");
  window.document.body.append(lightbulb);
  const original = window.HTMLElement.prototype.getBoundingClientRect;
  const box = (left, top, width, height) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
  });
  // The copy is placed a few frames after the lightbox opens and follows the header while it
  // settles (a phone re-lays it), so it starts out of sight and moves in later.
  let bulb = box(0, 0, 0, 0);
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this === lightbulb) return bulb;
    // A browser draws the bar where its own shift moves it, so the stub does too.
    if (this.getAttribute("data-slot") === "figure-lightbox-bar")
      return box(
        100,
        8 + (parseFloat(this.style.translate.split(" ")[1] ?? "") || 0),
        1240,
        44,
      );
    return original.call(this);
  };
  try {
    const container = await mount(gallery());
    await click(container.querySelector(`[data-project-picture="${NORTH}"]`));
    await frames(3);
    const bar = dialog().querySelector('[data-slot="figure-lightbox-bar"]');
    assert.equal(bar.style.paddingInlineEnd, "", "no lightbulb in the way yet");
    bulb = box(1312, 10, 28, 28);
    await frames(3);
    // 1340 (the bar's end) - 1312 (the lightbulb's start) + an 8 px gap.
    assert.equal(bar.style.paddingInlineEnd, "36px");
    // The bar's centre line (8 + 44 / 2 = 30) moves onto the lightbulb's (10 + 28 / 2 = 24).
    assert.equal(bar.style.translate, "0 -6px");
    // What it sets does not change its own answer: it holds frame after frame.
    for (let i = 0; i < 6; i += 1) {
      await frames(1);
      assert.equal(bar.style.paddingInlineEnd, "36px", `frame ${i}`);
      assert.equal(bar.style.translate, "0 -6px", `frame ${i}`);
    }
    // The header moves the lightbulb below the bar: the bar gets its own padding back.
    bulb = box(1312, 80, 28, 28);
    await frames(3);
    assert.equal(bar.style.paddingInlineEnd, "");
    assert.equal(bar.style.translate, "");
    await escape();
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = original;
    lightbulb.remove();
  }
  // Without a lightbulb (signed out, or no feedback) the bar keeps its own padding.
  const container = await mount(gallery());
  await click(container.querySelector(`[data-project-picture="${NORTH}"]`));
  assert.equal(
    dialog().querySelector('[data-slot="figure-lightbox-bar"]').style
      .paddingInlineEnd,
    "",
  );
  await escape();
});

test("on a phone, Close stands in the free strip right of the lightbulb, so the bar's title keeps its room; the focus stays on Close", async () => {
  // Walk `pictureClickWalk` (390 px, full walk 2026-11-20 and 2026-11-21): the header's controls
  // right of the lightbulb (the inbox bell, wider with an unread count, and the theme switcher)
  // lie under the modal, yet the bar reserved that whole strip and the title got no room.
  const lightbulb = window.document.createElement("button");
  lightbulb.setAttribute("data-feedback-button", "");
  window.document.body.append(lightbulb);
  const original = window.HTMLElement.prototype.getBoundingClientRect;
  const box = (left, top, width, height) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
  });
  // A 390 px phone: the bar spans 4..386, the lightbulb stands at 207..239 with 147 px after it.
  let bulb = box(207, 6, 32, 32);
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this === lightbulb) return bulb;
    if (this.getAttribute("data-slot") === "figure-lightbox-bar")
      return box(
        4,
        4 + (parseFloat(this.style.translate.split(" ")[1] ?? "") || 0),
        382,
        44,
      );
    if (
      this.getAttribute("aria-label") === "Close" &&
      this.closest('[data-slot="figure-lightbox-bar"]')
    )
      return box(0, 0, 44, 44);
    return original.call(this);
  };
  try {
    const container = await mount(gallery());
    await click(container.querySelector(`[data-project-picture="${NORTH}"]`));
    await frames(3);
    const bar = dialog().querySelector('[data-slot="figure-lightbox-bar"]');
    const close = [...bar.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Close",
    );
    assert.equal(window.document.activeElement, close, "Close has focus");
    // The rest of the bar still ends one gap before the lightbulb: 386 - 207 + 8.
    assert.equal(bar.style.paddingInlineEnd, "187px");
    // Close stands one gap after the lightbulb (239 + 8 - 4 from the bar's left edge), out of
    // the bar's row, so the row's room before the lightbulb is the title's and the link's.
    assert.equal(close.style.position, "absolute");
    assert.equal(close.style.left, "243px");
    for (let i = 0; i < 4; i += 1) {
      await frames(1);
      assert.equal(close.style.left, "243px", `frame ${i}`);
    }
    // Where Close does not fit right of the lightbulb, it is back in the bar's row, before it.
    bulb = box(330, 6, 32, 32);
    await frames(3);
    assert.equal(close.style.position, "");
    assert.equal(bar.style.paddingInlineEnd, "64px");
    assert.equal(window.document.activeElement, close, "still the same Close");
    await escape();
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = original;
    lightbulb.remove();
  }
});

test("in a gallery's lightbox the focus starts on Close, and the arrow keys page through it, wrapping at the ends", async () => {
  const container = await mount(gallery());
  await click(container.querySelector(`[data-project-picture="${SOUTH}"]`));
  const current = () =>
    dialog()
      .querySelector('[aria-roledescription="slide"][data-current="true"]')
      ?.querySelector("img")
      ?.getAttribute("alt");
  const title = () => dialog().querySelector("h2")?.textContent;
  const dot = () =>
    [...dialog().querySelectorAll('[data-slot="carousel-dot"]')].findIndex(
      (button) => button.getAttribute("aria-current") === "true",
    );
  const focused = window.document.activeElement;
  assert.equal(focused.getAttribute("aria-label"), "Close", "Close has focus");
  assert.equal(current(), "South picture");
  assert.equal(title(), "South");
  // Owner-approved mock-up: the title stands at the bar's left, on a phone too.
  const heading = dialog().querySelector("h2");
  assert.ok(
    heading.closest('[data-slot="figure-lightbox-bar"]'),
    "the title is in the top bar",
  );
  assert.doesNotMatch(
    heading.className,
    /(^|\s)(sr-only|max-sm:hidden|hidden)(\s|$)/,
    "the title is shown, not only read out",
  );
  assert.equal(dot(), 1);
  const press = async (key) => {
    await act(async () =>
      window.document.activeElement.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await settle();
  };
  await press("ArrowRight");
  assert.equal(current(), "North picture", "ArrowRight wraps to the first");
  assert.equal(title(), "North");
  assert.equal(dot(), 0);
  await press("ArrowLeft");
  assert.equal(current(), "South picture", "ArrowLeft wraps to the last");
  assert.equal(title(), "South");
  assert.ok(dialog(), "the lightbox stays open");
  await escape();
});

test("on the Pages view's paper a picture carries the mark its static copy opens from; an editor or export without a lightbox draws none", async () => {
  const paper = (element) =>
    h(
      ui.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true, paper: true } },
      element,
    );
  const marked = await mount(paper(pictures("pictures")));
  assert.deepEqual(
    [...marked.querySelectorAll("[data-picture-src]")].map((node) => [
      node.tagName,
      node.getAttribute("data-picture-src"),
    ]),
    [
      ["FIGURE", SRC],
      ["SPAN", SRC],
    ],
  );
  assert.equal(marked.querySelector("[data-figure-picture]"), null);
  const unhosted = await mount(
    paper(
      h(
        "div",
        null,
        h(ui.FramedPicture, { at: 1, src: SRC, alt: "A", framing: {} }),
        h(ui.ExpandablePicture, { at: 2, src: SRC, alt: "B" }),
      ),
    ),
  );
  assert.equal(unhosted.querySelector("[data-picture-src]"), null);
  const screen = await mount(pictures("pictures"));
  assert.equal(screen.querySelector("[data-picture-src]"), null);
});

test("the Pages view: framed and bare pictures open, a picture in a link and one outside the pages do not", () => {
  const host = window.document.createElement("div");
  host.innerHTML = `
    <div data-slot="paged-view-sheets">
      <figure data-picture-src="/framed.png">
        <span data-slot="reference-title">Framed</span>
        <span data-picture-src="/framed.png" class="contents"><img alt="Framed alt" src="/framed.png"></span>
        <figcaption data-slot="reference-footer">Its caption</figcaption>
      </figure>
      <p><span data-picture-src="/bare.png" class="contents"><img alt="Bare" src="/bare.png"></span></p>
      <p><span data-picture-src="/drawn.svg" class="contents"><svg><title>Drawn</title><rect width="4" height="4"></rect></svg></span></p>
      <p><img alt="Unmarked" src="/unmarked.png"></p>
      <a href="#m/doc/x"><span data-picture-src="/linked.png" class="contents"><img alt="Linked" src="/linked.png"></span></a>
    </div>
    <span data-picture-src="/outside.png" class="contents"><img alt="Outside" src="/outside.png"></span>`;
  window.document.body.append(host);
  try {
    assert.deepEqual(
      ui.pagedPictures(host).map((node) => node.tagName),
      ["FIGURE", "SPAN", "SPAN", "SPAN", "SPAN"],
      "a framed picture counts once; an unmarked image is none",
    );
    const framed = ui.pagedPicture(host.querySelector("figure img"));
    assert.equal(framed.element.tagName, "FIGURE");
    assert.deepEqual(framed.slide, {
      title: "Framed",
      caption: "Its caption",
      picture: { kind: "image", src: "/framed.png", alt: "Framed alt" },
    });
    const bare = ui.pagedPicture(host.querySelector('img[alt="Bare"]'));
    assert.deepEqual(bare.slide, {
      picture: { kind: "image", src: "/bare.png", alt: "Bare" },
    });
    const drawn = ui.pagedPicture(host.querySelector("rect"));
    assert.deepEqual(drawn.slide, {
      picture: { kind: "image", src: "/drawn.svg", alt: "Drawn" },
    });
    assert.equal(
      ui.pagedPicture(host.querySelector('img[alt="Unmarked"]')),
      null,
    );
    assert.equal(
      ui.pagedPicture(host.querySelector('img[alt="Linked"]')),
      null,
    );
    assert.equal(
      ui.pagedPicture(host.querySelector('img[alt="Outside"]')),
      null,
    );
    assert.equal(ui.pagedPicture(host.querySelector("p")), null);
  } finally {
    host.remove();
  }
});
