// DG-285 (RS-24 "Signature interaction: document figure to diagram"): following a figure's
// Atlas link lays a copy of the figure's picture over the page and, once the opened diagram's
// canvas is drawn, carries it to the canvas's bounds in 240 ms on the standard curve, fading as
// it lands. When the diagram cannot be shown the copy only fades where it is; under reduced
// motion nothing is laid over; navigation never waits for any of it. Drawn in JSDOM with the
// Web Animations call recorded; the motion on screen is measured by the hosted walk.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SOURCE = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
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
  await runnerImport(`${root}scripts/tests/helpers/figure-motion-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;
m.setManagedRoutes(true);
m.updateExternalDocument(m.managedPath(SOURCE), { title: "API reference" });

const GHOST = `[data-slot="${m.FIGURE_MOTION_SLOT}"]`;
const wait = (ms) => act(async () => new Promise((r) => setTimeout(r, ms)));
const box = (left, top, width, height) => () => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
});

/** Records every Web Animations call; `finish()` ends the last one. */
const animations = [];
function recordAnimations() {
  animations.length = 0;
  window.HTMLElement.prototype.animate = function (keyframes, options) {
    const animation = {
      element: this,
      keyframes,
      options,
      onfinish: null,
      oncancel: null,
      finish() {
        animation.onfinish?.();
      },
    };
    animations.push(animation);
    return animation;
  };
}

/** Mounts a reader with one drawn figure (its picture at 100,200 400×200) and its link. */
async function mount() {
  window.location.hash = `#m/doc/${SOURCE}`;
  await wait(20);
  m.forgetFigureReturns();
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  function Reader() {
    const scroller = m.useRef(null);
    m.useFigureReturnSource(scroller, { active: true, ready: true });
    return h("section", {
      ref: scroller,
      "data-slot": "markdown-preview",
      dangerouslySetInnerHTML: {
        __html: `<p>Intro</p>
          <div data-slot="document-figure"><div data-slot="document-embed" data-embed-offset="10">
            <figure><img src="http://localhost/figure.svg" alt="The landscape" />
            <a href="#m/doc/${TARGET}">Open in Atlas</a></figure></div></div>`,
      },
    });
  }
  await act(async () => view.render(h(m.StrictMode, null, h(Reader))));
  host.querySelector("img").getBoundingClientRect = box(100, 200, 400, 200);
  return {
    link: () => host.querySelector("a"),
    async unmount() {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

/** The opened diagram's view, its canvas at 0,0 1000×700 with one drawn node. */
function drawDiagram() {
  const view = document.createElement("div");
  view.setAttribute("data-managed-document-id", TARGET);
  view.innerHTML = `<div class="react-flow"><div class="react-flow__node">store</div></div>`;
  document.body.append(view);
  view.querySelector(".react-flow").getBoundingClientRect = box(
    0,
    0,
    1000,
    700,
  );
  return view;
}

test("the figure's picture travels to the opened canvas in 240 ms", async () => {
  recordAnimations();
  document.documentElement.removeAttribute("data-motion-pref");
  const reader = await mount();
  reader.link().click();
  await wait(20);
  assert.equal(window.location.hash, `#m/doc/${TARGET}`, "followed at once");
  const ghost = document.querySelector(GHOST);
  assert.ok(ghost, "the copy is laid over the page");
  assert.equal(ghost.getAttribute("aria-hidden"), "true");
  assert.equal(ghost.style.pointerEvents, "none");
  assert.equal(ghost.style.position, "fixed");
  assert.equal(ghost.style.left, "100px");
  assert.equal(ghost.style.width, "400px");
  assert.equal(ghost.querySelector("img").getAttribute("alt"), "");
  assert.equal(animations.length, 0, "it waits for the canvas");
  await reader.unmount();
  const diagram = drawDiagram();
  await wait(60);
  assert.equal(animations.length, 1);
  const [{ keyframes, options, element }] = animations;
  assert.equal(element, ghost);
  assert.equal(options.duration, 240);
  assert.equal(m.FIGURE_MOTION_MS, 240);
  assert.equal(options.easing, "cubic-bezier(0.2, 0, 0, 1)");
  assert.equal(keyframes[0].transform, "translate(0px, 0px) scale(1)");
  assert.equal(keyframes[0].opacity, 1);
  // Kept in proportion: 400×200 fits 1000×700 at 2.5 (1000×500), centred: 0, 100.
  const last = keyframes.at(-1);
  assert.equal(last.transform, "translate(-100px, -100px) scale(2.5)");
  assert.equal(last.opacity, 0);
  for (const frame of keyframes) {
    assert.ok(!("width" in frame) && !("height" in frame), "no size tween");
  }
  animations[0].finish();
  assert.equal(document.querySelector(GHOST), null, "removed as it lands");
  diagram.remove();
});

test("a browser that follows the link after a frame: the copy waits for the address", async () => {
  // Firefox follows a link after the click's task, so the first frames can still see the old
  // address; the copy faded there, and never travelled. This is that order on purpose.
  recordAnimations();
  const reader = await mount();
  const link = reader.link();
  link.addEventListener("click", (event) => event.preventDefault(), {
    once: true,
  });
  link.click();
  for (let i = 0; i < 3; i++)
    await new Promise((run) => window.requestAnimationFrame(run));
  assert.equal(window.location.hash, `#m/doc/${SOURCE}`, "not followed yet");
  assert.equal(animations.length, 0, "the old address is not a move");
  assert.ok(document.querySelector(GHOST), "the copy is still laid over");
  window.location.hash = `#m/doc/${TARGET}`;
  await wait(20);
  await reader.unmount();
  const diagram = drawDiagram();
  await wait(60);
  assert.equal(animations.length, 1);
  assert.equal(
    animations[0].keyframes.at(-1).transform,
    "translate(-100px, -100px) scale(2.5)",
    "it travels",
  );
  animations[0].finish();
  diagram.remove();
});

test("a diagram that cannot be shown: the copy fades where it is", async () => {
  recordAnimations();
  const reader = await mount();
  reader.link().click();
  await wait(20);
  await reader.unmount();
  const failure = document.createElement("div");
  failure.setAttribute("data-slot", "open-failure");
  document.body.append(failure);
  await wait(60);
  assert.equal(animations.length, 1);
  const [{ keyframes, options }] = animations;
  assert.deepEqual(keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(options.duration, 120, "the fast rung");
  animations[0].finish();
  assert.equal(document.querySelector(GHOST), null);
  failure.remove();
  // The address moved on before the canvas drew: the same fade.
  const again = await mount();
  again.link().click();
  await wait(20);
  window.location.hash = `#m/doc/${SOURCE}`;
  await wait(60);
  assert.deepEqual(animations.at(-1).keyframes, [
    { opacity: 1 },
    { opacity: 0 },
  ]);
  animations.at(-1).finish();
  assert.equal(document.querySelector(GHOST), null);
  await again.unmount();
});

test("a canvas that never draws: the copy fades after the wait", async () => {
  recordAnimations();
  const reader = await mount();
  reader.link().click();
  await wait(m.FIGURE_MOTION_WAIT_MS + 100);
  assert.equal(animations.length, 1);
  assert.deepEqual(animations[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  animations[0].finish();
  assert.equal(document.querySelector(GHOST), null);
  await reader.unmount();
});

test("reduced motion: nothing is laid over and the link is followed at once", async () => {
  recordAnimations();
  document.documentElement.setAttribute("data-motion-pref", "reduced");
  const reader = await mount();
  reader.link().click();
  assert.equal(document.querySelector(GHOST), null, "no copy");
  await wait(20);
  assert.equal(window.location.hash, `#m/doc/${TARGET}`);
  assert.ok(m.currentFigureReturn().active, "the return path is kept");
  await reader.unmount();
  const diagram = drawDiagram();
  await wait(60);
  assert.equal(animations.length, 0);
  diagram.remove();
  document.documentElement.removeAttribute("data-motion-pref");
});

test("without Web Animations the copy is removed as the canvas draws", async () => {
  delete window.HTMLElement.prototype.animate;
  const reader = await mount();
  reader.link().click();
  await wait(20);
  assert.ok(document.querySelector(GHOST));
  await reader.unmount();
  const diagram = drawDiagram();
  await wait(60);
  assert.equal(document.querySelector(GHOST), null);
  diagram.remove();
});
