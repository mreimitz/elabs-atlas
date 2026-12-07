/**
 * DG-562: "Values on the chart" writes values on bars, which read it as lines and areas do:
 * the last, the first, the highest or every value of each series. Bars on top of each other are
 * not offered it, and no bars are offered "Date labels", which a bar axis never reads.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-bar-values.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { designOptionsFor } from "../../src/chart/chart-design-options.mjs";
import { GROWN, chartFrom, readDrawing } from "./helpers/chart-sheet-mount.mjs";

const chartOf = (form, design, rest = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "depot", label: "Depot", type: "text" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "returns", label: "Returns", type: "number" },
      ],
      rows: [
        ["Harbour", 101, 33],
        ["Airport", 317, 21],
        ["Old Town", 243, 47],
      ],
    },
    encoding: { x: "depot", y: "orders" },
    text: { headline: { text: "The airport leads" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...(design ? { design } : {}),
    ...rest,
  });
const values = (placement, rest = {}) => ({
  labels: { values: { placement } },
  ...rest,
});

/** The values written on the bars, in the order they are drawn. */
const written = (drawing) =>
  [...drawing.querySelectorAll("svg text.text-chart-value")].map((node) =>
    node.textContent.trim(),
  );

for (const form of ["columns", "bars"]) {
  test(`${form} write the values the option names`, async () => {
    const read = (design) =>
      readDrawing(chartOf(form, design), 900, written, GROWN);
    assert.deepEqual(await read(undefined), [], "none unless asked for");
    assert.deepEqual(await read(values("first")), ["101"]);
    assert.deepEqual(await read(values("last")), ["243"]);
    assert.deepEqual(await read(values("peaks")), ["317"]);
    assert.deepEqual(await read(values("all")), ["101", "317", "243"]);
  });
}

test("the last value is the last in the data, however the bars are ordered", async () => {
  const chart = chartOf("columns", values("last", { sort: "desc" }));
  assert.deepEqual(await readDrawing(chart, 900, written, GROWN), ["243"]);
});

test("each series of grouped bars writes its own value, in the chart's number format", async () => {
  const chart = chartOf(
    "grouped-bars",
    values("peaks", { valueFormat: "currency", currency: "EUR" }),
    { encoding: { x: "depot", y: ["orders", "returns"] } },
  );
  const texts = await readDrawing(chart, 900, written, GROWN);
  assert.equal(texts.length, 2);
  assert.ok(texts[0].includes("317") && texts[0].includes("€"), texts[0]);
  assert.ok(texts[1].includes("47") && texts[1].includes("€"), texts[1]);
});

test("bars are offered only what they read", () => {
  const dates = {
    columns: [
      { key: "depot", label: "Month", type: "date" },
      { key: "orders", label: "Orders", type: "number" },
    ],
    rows: [["2026-01-01", 4]],
  };
  const offered = (form) =>
    designOptionsFor({ ...chartOf("columns"), form, data: dates }).map(
      (option) => option.id,
    );
  const bars = CHART_FORMS.filter((form) => form.draws === "bar");
  assert.ok(bars.length >= 4);
  for (const { id } of bars) {
    assert.ok(!offered(id).includes("date-format"), `${id}: date labels`);
    assert.equal(
      offered(id).includes("value-labels"),
      id !== "stacked-bars",
      `${id}: values`,
    );
  }
  assert.ok(offered("area").includes("date-format"));
});
