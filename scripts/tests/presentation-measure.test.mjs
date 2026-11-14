/**
 * DG-223c, milestone 6: the measured lint stage's pure parts in Node and a DOM (jsdom).
 *
 * jsdom draws no layout, so each element's geometry (`getBoundingClientRect`, `getClientRects`,
 * `scrollHeight`, `clientHeight`, `offsetWidth`) is set by hand: the test checks what
 * `measureSlide` reports for a given geometry, the browser runner
 * (scripts/tests/presentation-measured-browser.mjs) checks the geometry a real renderer draws.
 *
 * Run: node --test scripts/tests/presentation-measure.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { chromeZones, measureSlide, mergeMeasured, MIN_ELEMENT_PX } = (
  await runnerImport(`${root}src/story-player/slide/slide-measure.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const CANVAS = { width: 1920, height: 1080 };

/** A `DOMRect`-like rectangle. */
const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
});

/** Gives a jsdom element a drawn geometry (canvas pixels, scale 1). */
function place(el, box, { scroll = box.height } = {}) {
  el.getBoundingClientRect = () => box;
  el.getClientRects = () => [box];
  Object.defineProperty(el, "clientHeight", { value: box.height });
  Object.defineProperty(el, "scrollHeight", { value: scroll });
  return el;
}

/** A `.pr-slide` 1920 × 1080 with one region `content` and the given boxes. */
function slideWith(region, boxes = []) {
  const { document } = new JSDOM("<!doctype html><body></body>").window;
  const slide = document.createElement("div");
  slide.className = "pr-slide";
  slide.setAttribute("data-slide", "s-probe");
  Object.defineProperty(slide, "offsetWidth", { value: CANVAS.width });
  slide.getBoundingClientRect = () => rect(0, 0, CANVAS.width, CANVAS.height);
  const r = place(document.createElement("div"), region.box, region);
  r.setAttribute("data-region", "content");
  for (const b of boxes) {
    const el = place(document.createElement("div"), b.box, b);
    el.setAttribute("data-box", "");
    el.setAttribute("data-id", b.id);
    if (b.z) el.style.zIndex = "1";
    r.append(el);
  }
  slide.append(r);
  document.body.append(slide);
  return slide;
}

const codes = (diagnostics) =>
  diagnostics.map((d) => `${d.code}:${d.region}:${d.element ?? ""}`).sort();

test("no manifest, or a fixed zone without area, gives no chrome zone", () => {
  assert.deepEqual(chromeZones(null), []);
  assert.deepEqual(
    chromeZones({ fixed: { bad: { x: 0, y: 0, w: 0, h: 10 } } }),
    [],
    "a zone without area is no zone",
  );
});

test("a region whose content is taller than its room is L-201; one pixel more is rounding", () => {
  const over = measureSlide(
    slideWith({ box: rect(100, 200, 800, 600), scroll: 655 }),
    [],
    CANVAS,
  );
  assert.deepEqual(codes(over), ["L-201:content:"]);
  assert.equal(over[0].stage, "measured");
  assert.equal(over[0].severity, "error");
  assert.equal(over[0].slide, "s-probe");
  assert.match(over[0].message, /overflows by 55 px/);

  const rounding = measureSlide(
    slideWith({ box: rect(100, 200, 800, 600), scroll: 601 }),
    [],
    CANVAS,
  );
  assert.deepEqual(rounding, []);
});

test("a box over fixed chrome and content past the canvas are L-202", () => {
  const out = measureSlide(
    slideWith({ box: rect(100, 150, 1700, 900) }, [
      { id: "b-top", box: rect(400, 100, 300, 100) },
      { id: "b-low", box: rect(900, 1000, 300, 100) },
    ]),
    [{ name: "contrail", x: 345, y: 0, w: 1575, h: 119 }],
    CANVAS,
  );
  assert.deepEqual(codes(out), ["L-202:content:b-low", "L-202:content:b-top"]);
  assert.match(
    out.find((d) => d.element === "b-top").message,
    /overlaps the fixed contrail \(300 × 19 px\)/,
  );
  assert.match(
    out.find((d) => d.element === "b-low").message,
    /20 px outside the 1920 × 1080 canvas/,
  );
});

test("overlapping boxes without z and a box below 24 px are L-203 warnings", () => {
  const out = measureSlide(
    slideWith({ box: rect(100, 150, 1700, 800) }, [
      { id: "a", box: rect(200, 200, 300, 300) },
      { id: "b", box: rect(400, 400, 300, 300) },
      { id: "c", box: rect(1000, 200, 300, 300), z: true },
      { id: "d", box: rect(1100, 300, 300, 300) },
      { id: "tiny", box: rect(1500, 700, MIN_ELEMENT_PX - 2, 100) },
      { id: "edge", box: rect(1600, 700, MIN_ELEMENT_PX - 1, 100) },
    ]),
    [],
    CANVAS,
  );
  assert.deepEqual(codes(out), ["L-203:content:a", "L-203:content:tiny"]);
  assert.ok(out.every((d) => d.severity === "warn"));
});

test("several beats' measurements merge without repeats", () => {
  const d = (code, element) => ({
    code,
    severity: "error",
    stage: "measured",
    slide: "s",
    region: "content",
    element,
    range: null,
    message: `${code} ${element}`,
  });
  assert.deepEqual(
    mergeMeasured([
      [d("L-201", "x"), d("L-202", "y")],
      [d("L-201", "x"), d("L-201", "z")],
      [],
    ]),
    [d("L-201", "x"), d("L-202", "y"), d("L-201", "z")],
  );
});
