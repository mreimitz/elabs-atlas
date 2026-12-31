// DG-218: an Image asset's picture draws its rect comments with DG-207's marks and chips, over
// the pixels of the picture (letterboxed `object-contain`), with room for the chips above and
// below it, and left out of exported pictures. The same picture outside the asset's own page (a
// review, a version, a publication preview) draws and takes nothing.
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
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
// A chip's face watches whether it may move.
globalThis.MutationObserver = window.MutationObserver;
globalThis.localStorage = window.localStorage;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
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

// One module graph, so the picture reads the same context objects the test provides.
const { CommentablePicture, PictureCommentsContext, CommentMarksContext } = (
  await runnerImport("virtual:image-comments-test", {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "entry",
        resolveId: (id) =>
          id === "virtual:image-comments-test" ? "\0image-comments-test" : null,
        load: (id) =>
          id === "\0image-comments-test"
            ? `export { CommentablePicture, PictureCommentsContext } from "${root}src/comments/image-comments.tsx";\n` +
              `export { CommentMarksContext } from "${root}src/comments/marks/context.ts";`
            : null,
      },
    ],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

// The surface is 600 x 500; its picture element 600 x 300, 100 down; the picture 1200 x 300,
// so drawn 600 x 150, 175 down (letterboxed above and below inside its element).
const rects = new Map();
window.HTMLElement.prototype.getBoundingClientRect = function () {
  const box = rects.get(this.dataset.box) ?? { x: 0, y: 0, w: 0, h: 0 };
  return {
    left: box.x,
    top: box.y,
    width: box.w,
    height: box.h,
    right: box.x + box.w,
    bottom: box.y + box.h,
  };
};
const thread = (id, number, anchor) => ({
  id,
  number,
  anchor,
  authorId: `u-${id}`,
  authorName: "Ada Lovelace",
  firstLine: `First line of ${id}`,
  status: "open",
  createdAt: "2026-10-27T10:00:00Z",
});
const THREADS = [
  thread("t1", 1, { kind: "rect", x: 0.5, y: 0, w: 0.5, h: 1 }),
  thread("t2", 2, { kind: "element", elementId: "api" }),
];

async function mount({ page, marks }) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const picture = h(
    CommentablePicture,
    { label: "Rack front" },
    h("img", { alt: "Rack front", src: "data:,", "data-box": "img" }),
  );
  await act(async () => {
    reactRoot.render(
      h(
        CommentMarksContext.Provider,
        {
          value: {
            focusedThreadId: null,
            onFocus() {},
            onOpen() {},
            onOpenMany() {},
            ...marks,
          },
        },
        page
          ? h(PictureCommentsContext.Provider, { value: true }, picture)
          : picture,
      ),
    );
  });
  const surface = host.querySelector("[data-comment-picture]");
  const image = host.querySelector("img");
  Object.defineProperty(image, "naturalWidth", { value: 1200 });
  Object.defineProperty(image, "naturalHeight", { value: 300 });
  if (surface) surface.dataset.box = "surface";
  rects.set("surface", { x: 0, y: 0, w: 600, h: 500 });
  rects.set("img", { x: 0, y: 100, w: 600, h: 300 });
  await act(async () => {
    image.dispatchEvent(new window.Event("load"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { host, unmount: () => act(() => reactRoot.unmount()) };
}

test("outside the asset's own page the picture is only the picture", async () => {
  const view = await mount({
    page: false,
    marks: { threads: THREADS, visible: true },
  });
  assert.equal(view.host.querySelector("[data-comment-picture]"), null);
  assert.equal(view.host.querySelector("[data-slot=comment-marks]"), null);
  assert.ok(view.host.querySelector("img"));
  await view.unmount();
});

test("the toggle off draws nothing and leaves the picture its own size", async () => {
  const view = await mount({
    page: true,
    marks: { threads: THREADS, visible: false },
  });
  const surface = view.host.querySelector("[data-comment-picture]");
  assert.ok(surface);
  assert.equal(surface.style.paddingTop, "");
  assert.equal(view.host.querySelector("[data-slot=comment-marks]"), null);
  await view.unmount();
});

test("a rect thread is a frame over its pixels with its chip in a gutter beside it", async () => {
  const view = await mount({
    page: true,
    marks: { threads: THREADS, visible: true },
  });
  const surface = view.host.querySelector("[data-comment-picture]");
  assert.equal(surface.style.paddingTop, "100px", "room for a row of chips");
  const layer = view.host.querySelector("[data-slot=comment-marks]");
  assert.equal(layer.getAttribute("data-diagram-export"), "exclude");
  const mark = view.host.querySelector('[data-comment-mark][data-thread="t1"]');
  assert.equal(mark.getAttribute("data-mark-kind"), "frame");
  assert.equal(
    view.host.querySelector('[data-comment-mark][data-thread="t2"]'),
    null,
    "an element anchor has no place on a picture",
  );
  const chip = view.host.querySelector('[data-comment-chip][data-thread="t1"]');
  assert.equal(
    chip.getAttribute("aria-label"),
    "Comment 1 by Ada Lovelace, open",
  );
  // The frame's centre is at y 250 (the drawn picture 175..325): the lower half of the
  // drawing's middle line is 250, so it goes below: 325 + 28.
  assert.equal(chip.style.top, "353px");
  // Centred over the frame (the right half, 300..600): 450 - 224 / 2.
  assert.equal(chip.style.left, "338px");
  await view.unmount();
});
