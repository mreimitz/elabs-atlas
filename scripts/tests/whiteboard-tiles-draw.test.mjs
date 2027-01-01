/**
 * DG-537: the picture of a chart and of a diagram for a board's tile while the page is hidden and
 * shown again, with the real drawing (`tile-draw.tsx`), chart library and diagram canvas.
 *
 * The test DOM has no frames of its own here: as in a browser, a hidden page gets no animation
 * frame and no report of a box's size, and both go on when it is shown. The test DOM cannot copy
 * styles into a picture either, so the picture here is the drawing's markup when it is taken.
 */
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { newChartText } from "../../src/chart/chart-create-model.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";

installDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

/** The page's frames: none while it is hidden, or while it is shown but `busy`. */
const page = { busy: false, time: 1_000, wants: new Map(), boxes: [] };
let hidden = false;
Object.defineProperty(page, "hidden", {
  get: () => hidden,
  set(next) {
    if (next === hidden) return;
    hidden = next;
    document.dispatchEvent(new window.Event("visibilitychange"));
  },
});
let asked = 0;
const frames = {
  requestAnimationFrame(task) {
    page.wants.set((asked += 1), task);
    return asked;
  },
  cancelAnimationFrame: (id) => void page.wants.delete(id),
};
Object.assign(globalThis, frames);
Object.assign(window, frames);
Object.defineProperty(document, "visibilityState", {
  get: () => (page.hidden ? "hidden" : "visible"),
});
const ticking = setInterval(() => {
  if (page.hidden || page.busy) return;
  page.time += 16;
  const tasks = [...page.wants.values()];
  page.wants.clear();
  for (const task of tasks) task(page.time);
  for (const report of page.boxes.splice(0)) report();
}, 4);
// The chart library's own marks grow by this clock, which a page shares with its frames.
performance.now = () => page.time;
window.ResizeObserver = globalThis.ResizeObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe(target) {
    const contentRect = target.getBoundingClientRect();
    page.boxes.push(() => this.report([{ target, contentRect }], this));
  }
  unobserve() {}
  disconnect() {}
};
window.IntersectionObserver = globalThis.IntersectionObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe(target) {
    page.boxes.push(() =>
      this.report(
        [{ target, isIntersecting: true, intersectionRatio: 1 }],
        this,
      ),
    );
  }
  unobserve() {}
  disconnect() {}
};
const WIDTH = 640;
const HEIGHT = 420;
window.Element.prototype.getBoundingClientRect = () =>
  new window.DOMRect(0, 0, WIDTH, HEIGHT);
for (const [name, size] of [
  ["offsetWidth", WIDTH],
  ["offsetHeight", HEIGHT],
])
  Object.defineProperty(window.HTMLElement.prototype, name, {
    configurable: true,
    get: () => size,
  });
window.HTMLCanvasElement.prototype.getContext = () => null;
window.DOMMatrixReadOnly = class {
  m22 = 1;
};
window.SVGElement.prototype.getTotalLength = () => WIDTH;
window.SVGElement.prototype.getPointAtLength = () => ({ x: 0, y: 0 });

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
    {
      name: "picture-is-markup",
      enforce: "pre",
      resolveId: (id, importer) =>
        id.endsWith("/io/export") &&
        /\/(tile-draw|offscreen-figure)\.tsx$/.test(importer ?? "")
          ? "\0picture"
          : null,
      load: (id) =>
        id === "\0picture"
          ? `export const pictureOfCanvas = async (_, { canvas }) => ({ svg: canvas.innerHTML, width: 6, height: 4 });
             export const svgBlob = ({ svg }) => new Blob([svg]);`
          : null,
    },
  ],
});
after(async () => {
  clearInterval(ticking);
  await server.close();
});
const tiles = `${root}src/whiteboard/tiles`;
const { tileDrawing } = await server.ssrLoadModule(`${tiles}/tile-draw.tsx`);
const { standsStill, LONGEST_MS, QUIET_MS } = await server.ssrLoadModule(
  `${tiles}/tile-still.ts`,
);

const CHART = `chart: 1
title: Orders
form: bars
data:
  columns:
    - { key: region, type: text }
    - { key: orders, type: number }
  rows:
    - [North, 10]
    - [South, 24]
encoding: { x: region, y: orders }
parts:
  - { id: chart, kind: chart }
`;
/** Stacked bars: like plain bars they stand at once on paper, since DG-557 draws both itself. */
const STACKED = `chart: 1
title: Orders
form: stacked-bars
data:
  columns:
    - { key: region, type: text }
    - { key: orders, type: number }
    - { key: returns, type: number }
  rows:
    - [North, 10, 4]
    - [South, 24, 6]
encoding: { x: region, y: [orders, returns] }
parts:
  - { id: chart, kind: chart }
`;
/** A radar, which the chart library draws itself: on paper it does not grow from its middle. */
const RADAR = `chart: 1
title: Orders
form: radar
data:
  columns:
    - { key: region, type: text }
    - { key: orders, type: number }
    - { key: returns, type: number }
    - { key: repairs, type: number }
  rows:
    - [North, 40, 20, 60]
    - [South, 80, 40, 30]
encoding: { x: region, y: [orders, returns, repairs] }
parts:
  - { id: chart, kind: chart }
`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (what, name) => {
  for (let i = 0; i < 2_000; i += 1) {
    if (what()) return;
    await wait(2);
  }
  assert.fail(`${name} did not come`);
};
const stage = () => document.querySelector('[data-slot="tile-stage"]');
const follow = (drawing) => {
  const result = { state: "waiting", blob: null, error: null };
  result.done = drawing.then(
    (blob) => Object.assign(result, { state: "drawn", blob }),
    (error) => Object.assign(result, { state: "failed", error }),
  );
  return result;
};
const draw = (signal = new AbortController().signal, text = CHART) =>
  follow(tileDrawing.chart(text, "light", signal, 1.5));
/** The size of each bar in a picture or in the sheet on the stage: `12px` or `12`. */
const barsOf = (markup) =>
  [...markup.matchAll(/<rect [^>]*fill="var\(--chart-1\)"[^>]*>/g)].map(
    ([bar]) =>
      ["width", "height"].map((side) =>
        Math.round(parseFloat(bar.match(` ${side}="([^"]*)"`)[1])),
      ),
  );
/** How far each series of a radar reaches from the middle, for each of the two regions. */
const shapesOf = (markup) =>
  [...markup.matchAll(/<path [^>]*stroke-linejoin="round"[^>]*>/g)].map(
    ([path]) =>
      path
        .match(/ d="M [^,]*,([^ ]*) L [^,]*,([^ ]*) Z"/)
        .slice(1)
        .map((y) => Math.abs(Math.round(Number(y)))),
  );
/** The three series, whole: 100 is the radar's edge, 150 from its middle. */
const WHOLE_RADAR = [
  [60, 120],
  [30, 60],
  [90, 45],
];
/** Both bars, whole: 10 and 24 on an axis to 28 over the plot's 560. */
const WHOLE = [
  [200, 124],
  [480, 124],
];
/** The orders of both stacks, whole: the same 10 and 24, standing. */
const WHOLE_STACKED = [
  [204, 113],
  [204, 272],
];
// The chart library is loaded by the first chart: here, so that no test waits for it.
assert.deepEqual(barsOf(await (await draw().done).blob.text()), WHOLE);

test("a chart that reads a table gives the sentence about its rows, not a picture", async () => {
  assert.deepEqual(
    await tileDrawing.chart(
      TABLE_CHART,
      "light",
      new AbortController().signal,
      1.5,
    ),
    { note: ROWS_NOT_LOADED },
  );
});

test("a chart's picture has no sheet behind it: it stands on the board itself", async () => {
  const markup = await (await draw().done).blob.text();
  const sheet = markup.match(/<figure [^>]*data-part="chart-sheet"[^>]*>/)?.[0];
  assert.match(sheet, /class="[^"]* bg-transparent! /);
  // What the chart paints in its sheet's colour takes the board's.
  assert.match(sheet, /class="[^"]*\[--card:var\(--canvas\)\]/);
});

/** The clock on the wall, which goes on while the page is hidden. */
let ahead = 0;
beforeEach((t) => {
  ahead = 0;
  const now = Date.now.bind(Date);
  t.mock.method(Date, "now", () => now() + ahead);
});
afterEach(() => {
  page.hidden = false;
  page.busy = false;
});

test("no frame for longer than the quiet time, before the marks grow and while they do: the chart stands after that", async () => {
  const chart = document.createElement("div");
  chart.innerHTML = '<svg><rect height="0"></rect></svg>';
  const bar = chart.querySelector("rect");
  page.hidden = true;
  let height = 0;
  const grow = () => {
    height += 10;
    bar.setAttribute("height", String(height));
    if (height < 100) requestAnimationFrame(grow);
  };
  requestAnimationFrame(grow);
  let still = false;
  const done = standsStill(chart, new AbortController().signal).then(() => {
    still = true;
  });
  ahead = 2 * LONGEST_MS;
  await wait(2 * QUIET_MS);
  assert.ok(!still, "an unseen chart does not stand");
  page.hidden = false;
  await until(() => height >= 50, "half of the bar");
  page.hidden = true;
  ahead += 2 * LONGEST_MS;
  await wait(2 * QUIET_MS);
  assert.ok(!still && height < 100, "half a bar does not stand");
  page.hidden = false;
  await done;
  assert.equal(bar.getAttribute("height"), "100");
});

test("a chart asked for on a hidden page is laid out after the return, and its picture has its bars", async () => {
  page.hidden = true;
  const chart = draw();
  ahead = 60_000;
  await wait(2 * QUIET_MS);
  assert.equal(chart.state, "waiting");
  assert.ok(stage() === null, "nothing is laid out unseen");
  page.hidden = false;
  await chart.done;
  assert.equal(chart.error, null);
  assert.deepEqual(barsOf(await chart.blob.text()), WHOLE);
  assert.ok(stage() === null);
});

test("hidden in every step of a drawing for longer than its limits: no failure, and the marks are whole", async () => {
  for (const { text, marksOf, whole } of [
    { text: RADAR, marksOf: shapesOf, whole: WHOLE_RADAR },
    { text: STACKED, marksOf: barsOf, whole: WHOLE_STACKED },
    { text: CHART, marksOf: barsOf, whole: WHOLE },
  ]) {
    const chart = draw(undefined, text);
    const seen = new Set();
    /** Hides the page once per step, longer than every limit. */
    const away = async (step) => {
      if (seen.has(step)) return;
      seen.add(step);
      page.hidden = true;
      ahead += 60_000;
      await wait(2 * QUIET_MS);
      assert.equal(chart.state, "waiting", step);
      page.hidden = false;
    };
    while (chart.state === "waiting") {
      const pass = stage()?.querySelector("[data-pass]")?.dataset.pass;
      if (pass) await away(`layout ${pass}`);
      const [first] = pass === "4" ? marksOf(stage()?.innerHTML ?? "") : [];
      const part = first?.some((side, i) => side > 0 && side < whole[0][i]);
      assert.ok(!part, "a mark on paper does not grow");
      await wait(1);
    }
    assert.equal(chart.error, null);
    assert.deepEqual(
      [...seen],
      ["layout 1", "layout 2", "layout 3", "layout 4"],
      "three layouts measured, the best one drawn",
    );
    assert.deepEqual(marksOf(await chart.blob.text()), whole);
  }
});

test("the forms that grow or fade in on a page stand at once in a picture", async () => {
  const pasted = {
    radar: "Region,A,B,C\nNorth,60,70,90\nSouth,90,50,50\nWest,60,85,70",
    scatter: "Region,A,B,C\nNorth,60,70,90\nSouth,90,50,50\nWest,60,85,70",
    candlestick: "Month\tSales\tCost\n2026-01\t10\t5\n2026-02\t13\t7",
    other: "Region,Orders\nNorth,10\nSouth,24\nWest,7",
  };
  for (const form of [
    "radar",
    "funnel",
    "donut",
    "scatter",
    "candlestick",
    "heat-grid",
  ]) {
    const { text, error } = newChartText({
      form,
      pasted: pasted[form] ?? pasted.other,
    });
    assert.equal(error, "", form);
    const chart = draw(undefined, text);
    const looks = new Set();
    while (chart.state === "waiting") {
      const last = stage()?.querySelector('[data-pass="4"]');
      if (last?.querySelector("svg")) looks.add(last.innerHTML);
      await wait(1);
    }
    assert.equal(chart.error, null, form);
    // Laid out, measured, drawn: a mark that grows gives a new look with every frame.
    assert.ok(looks.size > 0 && looks.size <= 5, `${form}: ${looks.size}`);
    assert.doesNotMatch(await chart.blob.text(), /[" ]animate-in /, form);
  }
});

test("an abort on a hidden page ends the drawing at once, leaves nothing behind and lets the next one through", async () => {
  for (const started of [false, true]) {
    page.hidden = !started;
    // The chart library keeps a frame of its own from the drawings before.
    const before = page.wants.size;
    const gone = new AbortController();
    const first = draw(gone.signal);
    if (started) await until(() => stage()?.querySelector("svg"), "the sheet");
    page.hidden = true;
    // Past the idle moment, in the wait for a frame.
    await wait(100);
    const second = draw();
    await wait(20);
    gone.abort();
    await wait(50);
    assert.equal(first.state, "failed", `started: ${started}`);
    assert.equal(first.error.name, "AbortError");
    assert.ok(stage() === null);
    assert.equal(getEventListeners(gone.signal, "abort").length, 0);
    if (!started)
      assert.equal(page.wants.size, before + 1, "only the next one waits");
    assert.equal(second.state, "waiting");
    page.hidden = false;
    await second.done;
    assert.deepEqual(barsOf(await second.blob.text()), WHOLE);
  }
});

const DIAGRAM = `diagram: "1"
title: Two parts
nodes:
  - { id: a, title: Alpha }
  - { id: b, title: Beta }
edges:
  - { from: a, to: b }
`;
const figure = () => document.querySelector('[data-slot="figure-stage"]');
/** A diagram in the middle of its layout, which gets no frame until the test says so. */
async function layingOut(signal = new AbortController().signal) {
  const diagram = follow(
    tileDrawing.diagram(
      { yaml: DIAGRAM, files: {}, catalog: [] },
      "light",
      signal,
    ),
  );
  await until(figure, "the canvas");
  page.busy = true;
  return diagram;
}
/** The time a layout may take passes, and the try that was running ends. */
const outOfTime = async () => {
  ahead += 60_000;
  await until(() => figure() === null, "the end of the try");
  await wait(20);
};
const isWhole = async ({ blob }) => {
  const markup = await blob.text();
  assert.equal(markup.match(/react-flow__node /g)?.length, 2);
  assert.match(markup, /Alpha[^]*Beta/);
};

test("a diagram whose layout ran out of time with the page hidden is drawn anew after the return", async () => {
  for (const back of [false, true]) {
    const diagram = await layingOut();
    page.hidden = true;
    // Also when the page is back already when the try ends.
    if (back) page.hidden = false;
    await outOfTime();
    assert.equal(diagram.state, "waiting", `back: ${back}`);
    assert.ok(figure() === null, "nothing is laid out unseen");
    page.hidden = false;
    page.busy = false;
    await diagram.done;
    assert.equal(diagram.error, null);
    await isWhole(diagram);
    assert.ok(figure() === null);
  }
});

test("a diagram that fails on a page seen all the while has failed, also after a try that was hidden", async () => {
  for (const hiddenFirst of [false, true]) {
    page.busy = false;
    const diagram = await layingOut();
    if (hiddenFirst) {
      page.hidden = true;
      await outOfTime();
      page.hidden = false;
      page.busy = false;
      await until(figure, "the second try");
      page.busy = true;
    }
    await outOfTime();
    assert.equal(diagram.state, "failed", `hidden first: ${hiddenFirst}`);
    assert.equal(diagram.error.message, "The diagram could not be laid out.");
  }
});

test("an abort while a diagram waits for the return ends it at once and lets the next one through", async () => {
  const gone = new AbortController();
  const diagram = await layingOut(gone.signal);
  page.hidden = true;
  page.busy = false;
  await outOfTime();
  assert.equal(diagram.state, "waiting");
  const next = draw();
  const before = page.wants.size;
  gone.abort();
  await wait(0);
  assert.equal(diagram.state, "failed");
  assert.equal(diagram.error.name, "AbortError");
  assert.equal(page.wants.size, before - 1, "it waits for no frame any more");
  assert.equal(getEventListeners(gone.signal, "abort").length, 0);
  assert.equal(next.state, "waiting");
  page.hidden = false;
  await next.done;
  assert.deepEqual(barsOf(await next.blob.text()), WHOLE);
  assert.ok(figure() === null);
});
