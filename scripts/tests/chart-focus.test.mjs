/**
 * DG-562 (milestone 6): a walkthrough step can put one part in focus (`state.focus`). The format
 * reads, refuses and writes it in drawn and card charts, the edits keep it and drop it with its
 * part, and both sheets dim the other parts, unless the part in focus is not shown.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-focus.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { parse, stringify } from "yaml";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import chartSchema from "../../src/spec/chart-json-schema.mjs";
import { loadChart, serializeChart } from "../../src/spec/chart-source.mjs";
import { resolveChartState } from "../../src/spec/chart-values.mjs";
import { chartCardSheetModel } from "../../src/chart/chart-card-model.mjs";
import * as edit from "../../src/chart/chart-edit.mjs";
import { chartSheetModel } from "../../src/chart/chart-sheet-model.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const drawnSource = (state = { focus: "peak" }) => ({
  chart: 1,
  title: "Orders",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "orders", label: "Orders", type: "number" },
    ],
    rows: [
      ["2026-01", 10],
      ["2026-02", 30],
      ["2026-03", 20],
    ],
  },
  encoding: { x: "month", y: ["orders"] },
  parts: [
    { id: "peak", kind: "figure", value: "peak", phone: "hide" },
    { id: "chart", kind: "chart", width: "two-thirds" },
    { id: "words", kind: "text", text: "February was best.", width: "third" },
  ],
  steps: [{ id: "one", title: "One", state }, { id: "two" }],
});
const cardSource = (state) => {
  const source = parse(CHART_CARD_STARTERS.pace);
  source.steps = [{ id: "one", title: "One", state }, { id: "two" }];
  return source;
};
const CARDS = cardSource({}).parts.map((part) => part.id);
const load = (source) => loadChart(stringify(source));
function ok(source) {
  const { chart, diagnostics } = load(source);
  assert.deepEqual(diagnostics, []);
  return chart;
}
const found = (source) =>
  load(source).diagnostics.map((item) => [item.code, item.path]);
const KINDS = [
  ["drawn", drawnSource, "peak"],
  ["card", cardSource, CARDS[1]],
];

test("a step's focus names a part, is written back, and is absent without one", () => {
  for (const [name, source, part] of KINDS) {
    const chart = ok(source({ focus: part }));
    assert.equal(chart.steps[0].state.focus, part, name);
    assert.equal(chart.steps[1].state.focus, null, name);
    const written = serializeChart(chart);
    assert.deepEqual(loadChart(written).chart, chart, name);
    assert.equal(parse(written).steps[0].state.focus, part, name);
    assert.equal("state" in parse(written).steps[1], false, name);
    assert.equal(resolveChartState(chart, "one").focus, part, name);
    assert.equal(resolveChartState(chart, "two").focus, null, name);
    assert.equal(resolveChartState(chart).focus, null, name);
  }
});

test("an unknown part, a mark and anything but an ID are refused", () => {
  const at = "steps[0].state.focus";
  for (const [name, source] of KINDS) {
    assert.deepEqual(
      found(source({ focus: "nowhere" })),
      [["unknown-reference", at]],
      name,
    );
    assert.deepEqual(
      found(source({ focus: ["peak"] })),
      [["wrong-type", at]],
      name,
    );
  }
  const marked = drawnSource({ focus: "line" });
  marked.marks = [{ id: "line", kind: "reference-line", value: 15 }];
  assert.deepEqual(found(marked), [["unknown-reference", at]]);
});

test("a card chart's step still has no marks, emphasis or panels", () => {
  for (const key of ["marks", "emphasis", "panels"])
    assert.deepEqual(found(cardSource({ [key]: [] })), [
      ["unknown-prop", `steps[0].state.${key}`],
    ]);
});

test("the JSON Schema takes a focus in both kinds of chart", () => {
  const validate = new Ajv2020({ strict: false }).compile(chartSchema);
  for (const [name, source, part] of KINDS) {
    assert.equal(validate(source({ focus: part })), true, name);
    assert.equal(validate(source({ focus: [part] })), false, name);
  }
  assert.equal(validate(cardSource({ marks: [] })), false);
});

const done = (result) => {
  assert.deepEqual(result.diagnostics, []);
  return result.chart;
};

test("a step takes and loses its focus, and a new step starts from what shows", () => {
  for (const [name, source, part] of KINDS) {
    const chart = ok(source({}));
    const focused = done(edit.setStepState(chart, "two", { focus: part }));
    assert.equal(focused.steps[1].state.focus, part, name);
    assert.equal(edit.shownState(focused, "two").focus, part, name);
    assert.equal(edit.shownState(focused).focus, null, name);
    const added = done(
      edit.addStep(focused, edit.shownState(focused, "two"), { after: "two" }),
    );
    assert.equal(added.steps[2].state.focus, part, name);
    const cleared = done(edit.setStepState(focused, "two", { focus: null }));
    assert.equal(cleared.steps[1].state.focus, null, name);
    const wrong = edit.setStepState(chart, "two", { focus: "nowhere" });
    assert.equal(wrong.chart, null, name);
    assert.equal(wrong.diagnostics[0].code, "unknown-reference", name);
  }
});

test("another change of a step keeps its focus", () => {
  const source = drawnSource();
  source.marks = [{ id: "line", kind: "reference-line", value: 15 }];
  const chart = done(edit.setStepState(ok(source), "one", { marks: [] }));
  assert.equal(chart.steps[0].state.focus, "peak");
  assert.deepEqual(chart.steps[0].state.marks, []);
});

test("a removed part leaves the focus; the other parts keep theirs", () => {
  for (const [name, source, part] of KINDS) {
    const chart = ok(source({ focus: part }));
    assert.equal(
      done(edit.removePart(chart, part)).steps[0].state.focus,
      null,
      name,
    );
    const other = chart.parts.find(
      (item) => item.id !== part && item.kind !== "chart",
    );
    assert.equal(
      done(edit.removePart(chart, other.id)).steps[0].state.focus,
      part,
      name,
    );
  }
  const chart = ok(drawnSource());
  assert.equal(
    done(edit.setParts(chart, chart.parts.slice(1))).steps[0].state.focus,
    null,
  );
});

test("the model names the part in focus only while it is shown beside others", () => {
  const chart = ok(drawnSource());
  const focus = (options) => chartSheetModel(chart, options).focus;
  assert.equal(focus({ step: "one" }), "peak");
  assert.equal(focus({ step: "two" }), null);
  assert.equal(focus({}), null);
  assert.equal(focus({ step: "one", width: "column" }), "peak");
  assert.equal(focus({ step: "one", width: "phone" }), null);
  const alone = drawnSource({ focus: "chart" });
  alone.parts = [alone.parts[1]];
  assert.equal(chartSheetModel(ok(alone), { step: "one" }).focus, null);

  const source = cardSource({ focus: CARDS[1] });
  source.parts[1].phone = "hide";
  const cards = ok(source);
  const card = (options) => chartCardSheetModel(cards, options).focus;
  assert.equal(card({ step: "one" }), CARDS[1]);
  assert.equal(card({ step: "two" }), null);
  assert.equal(card({}), null);
  assert.equal(card({ step: "one", width: "phone" }), null);
});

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
// The sheet loads this one when a card chart is drawn; loaded here, it is at hand.
await server.ssrLoadModule(`${root}src/chart/chart-card-sheet.tsx`);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

/** Each part of the sheet at `stepId`: its ID, `data-focus` and `aria-current`. */
async function partsAt(chart, stepId) {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  const sheet = h(ChartSheet, { chart, stepId, width: "full" });
  await act(async () =>
    mounted.render(h(ThemeProvider, null, h(TooltipProvider, null, sheet))),
  );
  for (
    let turn = 0;
    turn < 200 && !host.querySelector('[data-part="chart-parts"]');
    turn += 1
  )
    await act(() => new Promise((done) => setTimeout(done, 10)));
  const parts = [...host.querySelectorAll("[data-part-id]")].map((part) => [
    part.getAttribute("data-part-id"),
    part.getAttribute("data-focus"),
    part.getAttribute("aria-current"),
  ]);
  await act(async () => mounted.unmount());
  host.remove();
  return parts;
}

test("both sheets dim every part but the one in focus", async () => {
  for (const [name, source, part] of KINDS) {
    const chart = ok(source({ focus: part }));
    assert.deepEqual(
      await partsAt(chart, "one"),
      chart.parts.map(({ id }) =>
        id === part ? [id, "on", "true"] : [id, "dimmed", null],
      ),
      name,
    );
    for (const step of ["two", undefined])
      assert.deepEqual(
        await partsAt(chart, step),
        chart.parts.map(({ id }) => [id, null, null]),
        name,
      );
  }
});
