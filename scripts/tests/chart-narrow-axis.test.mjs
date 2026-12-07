/**
 * DG-562: a narrow chart keeps the numbers on its value axis. The chart library leaves them out
 * of a chart under 480 px unless it is told otherwise, and gridlines without numbers say nothing.
 * The sheet is mounted at a phone's width, with every box reporting that width.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-narrow-axis.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
// The test DOM has no layout: every box is as wide as the place the chart stands in.
let measured = 342;
const HEIGHT = 260;
window.Element.prototype.getBoundingClientRect = () =>
  new window.DOMRect(0, 0, measured, HEIGHT);
for (const [name, size] of [
  ["offsetWidth", () => measured],
  ["offsetHeight", () => HEIGHT],
])
  Object.defineProperty(window.HTMLElement.prototype, name, {
    configurable: true,
    get: size,
  });
window.SVGElement.prototype.getTotalLength = () => measured;
window.SVGElement.prototype.getPointAtLength = () => ({ x: 0, y: 0 });
globalThis.ResizeObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe(target) {
    const contentRect = target.getBoundingClientRect();
    setTimeout(() => this.report([{ target, contentRect }], this), 0);
  }
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;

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
  ],
});
after(() => server.close());
const { ChartSheet } = await server.ssrLoadModule(
  `${root}src/chart/chart-sheet.tsx`,
);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const chartOf = (form) => {
  const { chart, diagnostics } = loadChart(
    JSON.stringify({
      chart: 1,
      title: "Orders",
      form,
      data: {
        columns: [
          { key: "month", label: "Month", type: "date" },
          { key: "orders", label: "Orders", type: "number" },
        ],
        rows: [
          ["2026-01", 100],
          ["2026-02", 240],
          ["2026-03", 310],
        ],
      },
      encoding: { x: "month", y: "orders" },
      text: { headline: { text: "Orders tripled" } },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
    }),
  );
  assert.ok(chart, JSON.stringify(diagnostics));
  return chart;
};

const WHOLE_NUMBER = /^\d+$/;

/** The texts of the drawing that are numbers on their own, at a container width. */
async function axisNumbers(form, width) {
  measured = width;
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  try {
    await act(async () =>
      mounted.render(
        h(
          ThemeProvider,
          null,
          h(ChartSheet, {
            chart: chartOf(form),
            stepId: null,
            width: width < 480 ? "phone" : "full",
          }),
        ),
      ),
    );
    // The plot's code loads on its own, the first time after the sheet is there.
    const pause = () => act(() => new Promise((done) => setTimeout(done, 60)));
    for (let tries = 0; tries < 200; tries += 1) {
      if (host.querySelector('[data-part="chart-auto"] svg')) break;
      await pause();
    }
    await pause();
    const drawing = host.querySelector('[data-part="chart-auto"]');
    assert.ok(drawing, `${form} is drawn by the library's general drawing`);
    assert.ok(drawing.querySelector("svg"), `${form} has a plot`);
    return [...drawing.querySelectorAll("*")]
      .filter((node) => node.childElementCount === 0)
      .filter((node) => !node.closest(".sr-only"))
      .map((node) => node.textContent.trim())
      .filter((text) => WHOLE_NUMBER.test(text))
      .map(Number);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}

for (const form of ["columns", "area"])
  test(`${form}: the value axis has its numbers on a phone as on a wide page`, async () => {
    const wide = await axisNumbers(form, 900);
    assert.ok(wide.length >= 3, `wide: ${wide}`);
    const narrow = await axisNumbers(form, 342);
    assert.ok(narrow.length >= 3, `narrow: ${narrow}`);
    assert.ok(narrow.includes(0) && Math.max(...narrow) >= 300, `${narrow}`);
  });
