import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  normalizedPoint,
  mountPresenterPointer,
  mountPointerMarker,
  currentSlide,
} = (
  await runnerImport(`${root}src/story-player/present/presenter-pointer.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("during a transition the pointer and focus find the scene entered, never the layer leaving (DG-367)", () => {
  // The stage never moves a container: going back, the layer leaving comes first in the DOM.
  const dom = new JSDOM(`<div id="stage">
    <section data-story-stage data-scene="s-b" data-stage-layer="leave" inert aria-hidden="true">
      <div aria-roledescription="slide" id="leaving-slide"></div>
    </section>
    <section data-story-stage data-scene="s-a" data-stage-layer="enter" tabindex="-1">
      <div aria-roledescription="slide" id="entered-slide"></div>
    </section>
    <section data-story-stage data-scene="s-c" hidden>
      <div aria-roledescription="slide"></div>
    </section>
  </div>`);
  const stage = dom.window.document.querySelector("#stage");
  assert.equal(currentSlide(stage)?.id, "entered-slide");

  // A diagram scene entered while a slide leaves: the pointer maps onto the diagram canvas.
  const mixed = new JSDOM(`<div id="stage">
    <section data-story-stage data-stage-layer="leave" inert>
      <div aria-roledescription="slide" id="leaving-slide"></div>
    </section>
    <section data-story-stage data-stage-layer="enter">
      <div data-slot="canvas-scene" id="entered-canvas"></div>
    </section>
  </div>`);
  const mixedStage = mixed.window.document.querySelector("#stage");
  assert.equal(currentSlide(mixedStage)?.id, "entered-canvas");

  // Once the transition is over the leave layer is hidden and nothing else changes.
  const leaving = stage.querySelector('[data-stage-layer="leave"]');
  leaving.removeAttribute("data-stage-layer");
  leaving.hidden = true;
  assert.equal(currentSlide(stage)?.id, "entered-slide");
});

test("coordinates use the fitted slide, exclude letterboxing and reproject on a differently sized audience", () => {
  assert.deepEqual(
    normalizedPoint({ left: 100, top: 200, width: 800, height: 450 }, 300, 425),
    { x: 0.25, y: 0.5 },
  );
  assert.equal(
    normalizedPoint({ left: 100, top: 200, width: 800, height: 450 }, 99, 425),
    null,
  );
  const dom = new JSDOM(
    '<div id="stage"><section data-story-stage><div aria-roledescription="slide"></div></section></div>',
  );
  const stage = dom.window.document.querySelector("#stage");
  const slide = stage.querySelector("[aria-roledescription]");
  stage.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 1600,
    height: 1200,
  });
  slide.getBoundingClientRect = () => ({
    left: 0,
    top: 150,
    width: 1600,
    height: 900,
  });
  const marker = mountPointerMarker(stage);
  marker.show({ x: 0.25, y: 0.5, color: "#00aa66" });
  const circle = stage.querySelector("[data-slot=story-pointer]");
  assert.equal(circle.style.left, "400px");
  assert.equal(circle.style.top, "450px");
  assert.equal(circle.parentElement.style.top, "150px");
  assert.equal(circle.style.width, "48px");
  assert.equal(circle.style.pointerEvents, "none");
  marker.dispose();
});

test("right hold is stage-only, focus-neutral and cancelled without delayed resurrection", (t) => {
  const dom = new JSDOM(
    '<button id="control">Continue</button><div id="stage"><section data-story-stage><div aria-roledescription="slide"></div></section></div>',
    { pretendToBeVisual: true },
  );
  globalThis.ShadowRoot = dom.window.ShadowRoot;
  const win = dom.window;
  const stage = win.document.querySelector("#stage");
  const slide = stage.querySelector("[aria-roledescription]");
  stage.getBoundingClientRect = slide.getBoundingClientRect = () => ({
    left: 100,
    top: 100,
    width: 800,
    height: 450,
  });
  let next = 0;
  const frames = new Map();
  win.requestAnimationFrame = (fn) => {
    frames.set(++next, fn);
    return next;
  };
  win.cancelAnimationFrame = (id) => frames.delete(id);
  const flush = () => {
    for (const [id, fn] of [...frames]) {
      frames.delete(id);
      fn();
    }
  };
  const resets = new Set();
  const sent = [];
  const session = {
    stage,
    snapshot: () => ({}),
    pointer: (point) => {
      sent.push(point);
      return true;
    },
    onPointerReset: (fn) => {
      resets.add(fn);
      return () => resets.delete(fn);
    },
  };
  const dispose = mountPresenterPointer(session);
  t.after(() => {
    dispose();
    win.close();
  });
  const emit = (target, type, properties = {}) => {
    const event = new win.MouseEvent(type, {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 2,
      buttons: 2,
      clientX: 300,
      clientY: 325,
      ...properties,
    });
    Object.defineProperty(event, "pointerId", { value: 7 });
    target.dispatchEvent(event);
    return event;
  };
  const control = win.document.querySelector("#control");
  control.focus();
  emit(control, "pointerdown");
  flush();
  assert.deepEqual(sent, []);
  emit(slide, "pointerdown", { button: 0, buttons: 1 });
  flush();
  assert.deepEqual(sent, []);
  assert.equal(emit(slide, "contextmenu").defaultPrevented, true);
  assert.equal(emit(control, "contextmenu").defaultPrevented, false);
  emit(slide, "pointerdown");
  flush();
  assert.equal(sent.at(-1).x, 0.25);
  assert.equal(sent.at(-1).y, 0.5);
  assert.equal(win.document.activeElement, control);
  emit(win, "pointerup", { button: 0, buttons: 2 });
  assert.notEqual(
    sent.at(-1),
    null,
    "releasing left while holding right keeps pointing",
  );
  assert.equal(
    emit(stage, "contextmenu").defaultPrevented,
    true,
    "capture-retargeted contextmenu is suppressed",
  );
  emit(stage, "pointermove", { clientX: 700 });
  emit(win, "pointerup", { buttons: 0 });
  flush();
  assert.equal(sent.at(-1), null);
  assert.equal(stage.querySelector("[data-slot=story-pointer]").hidden, true);
  for (const boundary of [
    "blur",
    "pointercancel",
    "lostpointercapture",
    "pagehide",
    "unload",
  ]) {
    emit(slide, "pointerdown");
    flush();
    emit(boundary === "lostpointercapture" ? stage : win, boundary);
    flush();
    assert.equal(sent.at(-1), null, boundary);
  }
  emit(slide, "pointerdown");
  flush();
  for (const reset of resets) reset();
  assert.equal(sent.at(-1), null);
});
