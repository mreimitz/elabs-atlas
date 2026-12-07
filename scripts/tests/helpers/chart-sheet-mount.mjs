/**
 * DG-562: a chart sheet, or a chart block of a document, mounted in the test DOM at a given width,
 * so a test can read what the chart library drew. The test DOM has no layout: every box reports
 * the width asked for, and the height set in pixels on it or on the nearest box around it.
 */
import assert from "node:assert/strict";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import { installDom } from "./story-studio-dom.mjs";
import { ssrTestServer } from "./vite-server.mjs";

installDom();
// The test DOM has no layout: every box is as wide as the place the chart stands in.
let measured = 342;
const HEIGHT = 260;
const heightOf = (element) => {
  for (let box = element; box; box = box.parentElement)
    if (/^[\d.]+px$/.test(box.style?.height ?? ""))
      return Number.parseFloat(box.style.height);
  return HEIGHT;
};
window.Element.prototype.getBoundingClientRect = function () {
  return new window.DOMRect(0, 0, measured, heightOf(this));
};
for (const [name, size] of [
  ["offsetWidth", () => measured],
  ["offsetHeight", heightOf],
])
  Object.defineProperty(window.HTMLElement.prototype, name, {
    configurable: true,
    get() {
      return size(this);
    },
  });
window.SVGElement.prototype.getTotalLength = () => measured;
window.SVGElement.prototype.getPointAtLength = () => ({ x: 0, y: 0 });
const observers = new Set();
globalThis.ResizeObserver = class {
  constructor(report) {
    this.report = report;
    this.targets = [];
  }
  tell() {
    for (const target of this.targets)
      this.report(
        [{ target, contentRect: target.getBoundingClientRect() }],
        this,
      );
  }
  observe(target) {
    this.targets.push(target);
    observers.add(this);
    setTimeout(() => this.tell(), 0);
  }
  unobserve() {}
  disconnect() {
    this.targets = [];
    observers.delete(this);
  }
};
window.ResizeObserver = globalThis.ResizeObserver;

const root = fileURLToPath(new URL("../../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const { ChartSheet } = await server.ssrLoadModule(
  `${root}src/chart/chart-sheet.tsx`,
);
// The sheet loads its plot on its own: loaded here, no test waits for the chart library.
await server.ssrLoadModule(`${root}src/chart/chart-sheet-plot.tsx`);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

/** The chart of a source given as an object; fails on a source that does not load. */
export function chartFrom(source) {
  const { chart, diagnostics } = loadChart(JSON.stringify(source));
  assert.ok(chart, JSON.stringify(diagnostics));
  return chart;
}

/** Longer than the library lets bars grow: it writes the values on them only after that. */
export const GROWN = 1500;

/** Mounts a drawing at a width, hands `read` the `found` element in it, and takes it down. */
async function readMounted(element, found, name, width, read, settle) {
  measured = width;
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  try {
    await act(async () => mounted.render(h(ThemeProvider, null, element)));
    const pause = (time = 60) =>
      act(() => new Promise((done) => setTimeout(done, time)));
    for (let tries = 0; tries < 200; tries += 1) {
      if (host.querySelector(`${found} svg`)) break;
      await pause();
    }
    await pause(settle);
    const drawing = host.querySelector(found);
    assert.ok(drawing, `${name} is drawn by the chart library`);
    assert.ok(drawing.querySelector("svg"), `${name} has a plot`);
    return read(drawing);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}

/**
 * Mounts the sheet at a width, hands `read` the library's drawing in it, and takes it down.
 * `settle` is how long the drawing stands before it is read, in milliseconds.
 */
export const readDrawing = (chart, width, read, settle = 60) =>
  readMounted(
    h(ChartSheet, {
      chart,
      stepId: null,
      width: width < 480 ? "phone" : "full",
    }),
    '[data-part="chart-auto"]',
    chart.form,
    width,
    read,
    settle,
  );

/** The same, with the whole sheet handed to `read`: its colour key, figures and every part. */
export const readSheet = (chart, width, read, settle = 300) =>
  readMounted(
    h(ChartSheet, {
      chart,
      stepId: null,
      width: width < 480 ? "phone" : "full",
    }),
    '[data-part="chart-sheet"]',
    chart.form,
    width,
    read,
    settle,
  );

/** The same for a chart block written in a document: `{ type, head, csv, paper? }`. */
export async function readBlock(block, width, read, settle = 60) {
  const blocks = `${root}src/document-editor/blocks`;
  const { chartSpecOf, readChartHead } = await server.ssrLoadModule(
    `${blocks}/chart-head.ts`,
  );
  const { default: ChartSpecView } = await server.ssrLoadModule(
    `${blocks}/chart-spec-view.tsx`,
  );
  const [header, ...rows] = block.csv
    .split("\n")
    .map((line) => line.split(","));
  const head = readChartHead(block.head);
  const spec = chartSpecOf({
    type: block.type,
    title: "Orders",
    header,
    rows,
    head,
  });
  return readMounted(
    h(
      "div",
      { "data-part": "chart-block" },
      h(ChartSpecView, { spec, head, paper: block.paper }),
    ),
    '[data-part="chart-block"]',
    block.type,
    width,
    read,
    settle,
  );
}

/**
 * Mounts the sheet as a reader gets it, without a preview width, in a place of `widths[0]` pixels
 * that then takes each of the other widths. Returns what `read(host)` gives at each of them.
 */
export async function readPlaced(chart, widths, read) {
  measured = widths[0];
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const out = [];
  try {
    await act(async () =>
      mounted.render(h(ThemeProvider, null, h(ChartSheet, { chart }))),
    );
    // A card chart's sheet comes with its own chunk.
    for (let tries = 0; tries < 200; tries += 1) {
      if (host.querySelector('[data-part="chart-sheet"]')) break;
      await act(() => new Promise((done) => setTimeout(done, 20)));
    }
    for (const width of widths) {
      measured = width;
      await act(async () => {
        for (const observer of [...observers]) observer.tell();
      });
      out.push(read(host));
    }
    return out;
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}

const WHOLE_NUMBER = /^\d+$/;

/** The texts in a drawing that are whole numbers on their own: what an axis writes. */
export const numbersIn = (root) =>
  [...root.querySelectorAll("*")]
    .filter((node) => node.childElementCount === 0)
    .filter((node) => !node.closest(".sr-only"))
    .map((node) => node.textContent.trim())
    .filter((text) => WHOLE_NUMBER.test(text))
    .map(Number);

/** A module of the app, loaded as the sheet's is, for a test that mounts another part of it. */
export const loadSource = (file) => server.ssrLoadModule(`${root}${file}`);
