/**
 * Owner request 2026-10-21: a chart's width and height can be changed, by dragging its edges in
 * the editor and by fields in the chart editor. The grammar takes `width`, `align` and `height`
 * on a chart, the model reads them, the chart block draws at that width and place, and the
 * editor writes only sizes in range.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
let graph;
const blocks = () =>
  (graph ??= load("scripts/tests/helpers/brand-blocks-entry.ts"));
const dialog = () => load("src/document-editor/views/chart-editor-dialog.tsx");
const editorView = () =>
  load("src/document-editor/views/brand-block-editor-view.tsx");

const diagnosticsOf = async (text) =>
  (
    await import("../../server/managed/document-references.mjs")
  ).parseDocumentBody(text).diagnostics;

const chart = (attributes) =>
  `:::chart{type="bar" ${attributes}}\nA,B\nx,1\n:::`;

test("the grammar takes a chart's width, align and height and reports values out of range", async () => {
  for (const attributes of [
    'width="60%" align="center" height="400"',
    'width="480px" align="right"',
    'height="120"',
  ])
    assert.deepEqual(await diagnosticsOf(chart(attributes)), [], attributes);
  for (const [attributes, code] of [
    ['height="0"', "out-of-range"],
    ['height="tall"', "wrong-type"],
    ['width="2%"', "out-of-range"],
    ['align="middle"', "not-in-enum"],
  ]) {
    const found = await diagnosticsOf(chart(attributes));
    assert.ok(
      found.some((d) => d.severity === "error"),
      `${code} for ${attributes}: ${JSON.stringify(found)}`,
    );
  }
});

test("the chart model reads width, align and height, and ignores a height it cannot draw", async () => {
  const { brandBlockModel } = await blocks();
  const sized = brandBlockModel(
    "chart",
    { type: "bar", width: "60%", align: "center", height: "400" },
    "A,B\nx,1",
  );
  assert.deepEqual(sized.framing, { width: "60%", align: "center" });
  assert.equal(sized.height, 400);
  const plain = brandBlockModel("chart", { type: "bar" }, "A,B\nx,1");
  assert.equal(plain.framing.width, undefined);
  assert.equal("height" in plain, false);
  for (const height of ["0", "tall", "99999"])
    assert.equal(
      "height" in brandBlockModel("chart", { type: "bar", height }, "A,B\nx,1"),
      false,
      height,
    );
});

test("the chart block draws at its width and place and names its height", async () => {
  const { brandBlockModel, ChartBlock } = await blocks();
  const markup = renderToStaticMarkup(
    h(ChartBlock, {
      model: brandBlockModel(
        "chart",
        { type: "kpi", width: "60%", align: "center", height: "400" },
        "Metric,Value\nRevenue,10",
      ),
    }),
  );
  assert.match(markup, /data-width="60%"/);
  assert.match(markup, /data-height="400"/);
  assert.match(markup, /style="width:60%;margin-inline:auto"/);
  const plain = renderToStaticMarkup(
    h(ChartBlock, {
      model: brandBlockModel(
        "chart",
        { type: "kpi" },
        "Metric,Value\nRevenue,10",
      ),
    }),
  );
  assert.doesNotMatch(plain, /data-height|style="width/);
});

test("the chart editor writes sizes in range, align only with a width", async () => {
  const { chartSizeAttributes } = await dialog();
  const base = { type: "bar", title: "T" };
  assert.deepEqual(
    chartSizeAttributes(base, { width: "60%", height: "400", align: "center" }),
    { ...base, width: "60%", align: "center", height: "400" },
  );
  assert.deepEqual(
    chartSizeAttributes(base, { width: "3%", height: "5", align: "left" }),
    { ...base, width: "10%", height: "80" },
  );
  assert.deepEqual(
    chartSizeAttributes(
      { ...base, width: "50%", align: "right", height: "300" },
      { width: "100%", height: "", align: "right" },
    ),
    base,
  );
  assert.deepEqual(
    chartSizeAttributes(base, { width: "", height: "9000", align: "center" }),
    { ...base, height: "2000" },
  );
});

test("dragging a chart's edges gives a whole percentage and a height in steps of ten", async () => {
  const { draggedChartWidth, draggedChartHeight } = await editorView();
  assert.equal(draggedChartWidth(600, -300, 600, "left"), "50%");
  assert.equal(draggedChartWidth(300, 150, 600, "center"), "");
  assert.equal(draggedChartWidth(300, -60, 600, "center"), "30%");
  assert.equal(draggedChartWidth(300, 60, 600, "right"), "40%");
  assert.equal(draggedChartWidth(600, -590, 600, "left"), "10%");
  assert.equal(draggedChartHeight(320, 47), "370");
  assert.equal(draggedChartHeight(320, -400), "80");
  assert.equal(draggedChartHeight(1990, 400), "2000");
});
