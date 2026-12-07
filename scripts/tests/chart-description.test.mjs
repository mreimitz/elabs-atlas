/**
 * DG-561: the authored description for screen readers, `text.description` (docs/chart-format.md).
 * It reads and writes back, a chart without one is written as before, a bad one is refused, an
 * edit keeps the rest of the text, and the sheet reads it out once without drawing it.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-description.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import * as edits from "../../src/chart/chart-edit.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const DRAWN = CHART_STARTERS["chart-only"];
const CARDS = Object.values(CHART_CARD_STARTERS)[0];
const WORDS = "Two regions end below the target.";

const read = (text) => {
  const { chart, diagnostics } = loadChart(text);
  assert.deepEqual(diagnostics, []);
  return chart;
};
/** `text` with the lines of `description` first under its `text:`. */
const withDescription = (text, description) => {
  assert.equal(text.split("\ntext:\n").length, 2, "one text block");
  return text.replace("\ntext:\n", `\ntext:\n  description: ${description}\n`);
};
const problems = (text) =>
  loadChart(text).diagnostics.map((item) => [item.code, item.path]);

test("a description reads and writes back, on a drawn chart and on cards", () => {
  for (const text of [DRAWN, CARDS]) {
    const chart = read(withDescription(text, `{ text: "${WORDS}" }`));
    assert.deepEqual(chart.text.description, { text: WORDS });
    const again = read(serializeChart(chart));
    assert.deepEqual(again, chart);
  }
});

test("a chart without a description is written without one", () => {
  const all = { ...CHART_STARTERS, ...CHART_CARD_STARTERS };
  for (const [name, text] of Object.entries(all)) {
    const chart = read(text);
    assert.deepEqual(chart.text.description, { text: "" }, name);
    const out = serializeChart(chart);
    assert.ok(!out.includes("description"), name);
    assert.equal(editChartText(text, chart, chart), text, name);
  }
});

test("a description that is not one text is refused, on a drawn chart and on cards", () => {
  for (const text of [DRAWN, CARDS]) {
    const refused = (value, path) => {
      const found = problems(withDescription(text, value));
      assert.equal(found.length, 1, `${value}: ${JSON.stringify(found)}`);
      assert.equal(found[0][1], path, value);
    };
    refused("just words", "text.description");
    refused("{ text: 7 }", "text.description.text");
    refused(`{ text: "${"x".repeat(601)}" }`, "text.description.text");
    refused('{ text: "Now {no.such}." }', "text.description.text");
    // It is never drawn, so there is nothing to show or hide.
    refused('{ text: "Words.", show: false }', "text.description.show");
  }
});

test("writing, changing and clearing it keeps the comments and every other line", () => {
  const typed = `# Kept by the operations team.\n${DRAWN.replace("encoding:", "# Months across.\nencoding:")}`;
  const start = read(typed);
  const set = (text, chart, words) => {
    const result = edits.setTextSlot(chart, "description", words);
    assert.deepEqual(result.diagnostics, []);
    return {
      chart: result.chart,
      text: editChartText(text, chart, result.chart),
    };
  };
  const written = set(typed, start, WORDS);
  const was = typed.split("\n");
  const now = written.text.split("\n");
  assert.deepEqual(
    was.filter((line) => !now.includes(line)),
    [],
    "no line of the author is lost",
  );
  assert.equal(read(written.text).text.description.text, WORDS);
  const cleared = set(written.text, written.chart, "");
  assert.equal(cleared.text, typed, "cleared, the text is what it was");
});

test("it cannot be switched on or off by an edit", () => {
  const refused = edits.setTextShown(read(DRAWN), "description", false);
  assert.ok(!refused.chart);
  assert.equal(refused.diagnostics[0].path, "text.description");
});

// The sheet -------------------------------------------------------------------------------------

installDom();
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
// The sheet loads this one when a card chart is drawn, which took longer than `sheet` waits on a
// busy machine. Loaded here, it is at hand.
await server.ssrLoadModule(`${root}src/chart/chart-card-sheet.tsx`);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

/** The chart's sheet as a reader gets it, once its parts are loaded; a copy without React. */
async function sheet(chart) {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  await act(async () =>
    mounted.render(
      h(
        ThemeProvider,
        null,
        h(TooltipProvider, null, h(ChartSheet, { chart, width: "full" })),
      ),
    ),
  );
  for (
    let turn = 0;
    turn < 200 && !host.querySelector('[data-part="chart-parts"]');
    turn += 1
  )
    await act(() => new Promise((done) => setTimeout(done, 10)));
  const page = host.cloneNode(true);
  await act(async () => mounted.unmount());
  host.remove();
  return page;
}

test("the sheet reads it out once, before its parts, with its values filled in, and draws none", async () => {
  const texts = [
    [DRAWN, "{series.count} regions are drawn.", /^\d+ regions are drawn\.$/],
    [CARDS, WORDS, /^Two regions end below the target\.$/],
  ];
  for (const [text, words, expected] of texts) {
    const plain = await sheet(read(text));
    assert.equal(plain.querySelector('[data-part="chart-description"]'), null);
    const page = await sheet(
      read(withDescription(text, `{ text: "${words}" }`)),
    );
    const found = page.querySelectorAll('[data-part="chart-description"]');
    assert.equal(found.length, 1);
    assert.match(found[0].textContent, expected);
    assert.ok(found[0].classList.contains("sr-only"), "heard, not seen");
    const parts = page.querySelector('[data-part="chart-parts"]');
    assert.ok(
      found[0].compareDocumentPosition(parts) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      "before the parts",
    );
    assert.ok(
      page.querySelector("figure")?.contains(found[0]),
      "inside the chart's figure",
    );
  }
});
