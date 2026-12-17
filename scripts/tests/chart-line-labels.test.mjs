/**
 * DG-557: what an older chart wrote, a converted one can write too. A line writes its values and
 * its name at its end, also when it is the only one; two dates close together are not written over
 * each other; the grid lines of shares stand at their labels; a ranking has no key beside names.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-line-labels.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { designOptionsFor } from "../../src/chart/chart-design-options.mjs";
import { spacedDates } from "../../src/chart/chart-sheet-model.mjs";
import { GROWN, chartFrom, readSheet } from "./helpers/chart-sheet-mount.mjs";

const chartOf = (form, design, { x = "text", y = "orders", rows } = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "when", label: "When", type: x },
        {
          key: "orders",
          label: "Orders",
          type: "number",
          format: { style: "grouped" },
        },
        { key: "returns", label: "Returns", type: "number" },
      ],
      rows: rows ?? [
        ["Jan", 1210, 330],
        ["Feb", 3170, 210],
        ["Mar", 2430, 470],
      ],
    },
    encoding: { x: "when", y },
    text: { headline: { text: "February leads" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...(design ? { design } : {}),
  });
/** The texts a reader sees on the sheet, each as it was written. */
const texts = (sheet) =>
  [...sheet.querySelectorAll("*")]
    .filter((node) => node.childElementCount === 0)
    .filter((node) => !node.closest(".sr-only"))
    .map((node) => node.textContent.trim());
const read = (chart, width = 900) => readSheet(chart, width, texts, GROWN);
const both = { y: ["orders", "returns"] };

test("a line writes the values the setting names, in their column's number format", async () => {
  const values = (placement) => ({ labels: { values: { placement } } });
  const written = async (design) =>
    (await read(chartOf("line", design))).filter((text) =>
      ["1,210", "3,170", "2,430"].includes(text),
    );
  assert.deepEqual(await written(undefined), []);
  assert.deepEqual(await written(values("last")), ["2,430"]);
  assert.deepEqual((await written(values("all"))).sort(), [
    "1,210",
    "2,430",
    "3,170",
  ]);
});

test("the Legend setting shows or hides the name at a line's end", async () => {
  const names = async (...args) =>
    (await read(chartOf("line", ...args))).filter((text) =>
      ["Orders", "Returns"].includes(text),
    );
  assert.deepEqual(await names(undefined), [], "one line has none by itself");
  assert.deepEqual(await names({ legend: true }), ["Orders"]);
  assert.deepEqual((await names(undefined, both)).sort(), [
    "Orders",
    "Returns",
  ]);
  assert.deepEqual(await names({ legend: false }, both), []);
  const offered = (chart) => designOptionsFor(chart).map(({ id }) => id);
  const chart = chartOf("line");
  assert.ok(offered(chart).includes("legend"));
  const split = { ...chart, panels: { by: "when" } };
  assert.ok(!offered(split).includes("legend"), "panels always name lines");
});

test("dates are written by their distance where counted ones would touch", () => {
  const at = (date) => (Date.parse(date) - Date.parse("2026-01-01")) / 86400000;
  const days = ["2026-01-01", "2026-01-08", "2026-02-20", "2026-04-01"];
  assert.equal(
    spacedDates(days, (date) => at(date) * 20, 4),
    null,
    "all have room",
  );
  assert.deepEqual(
    spacedDates(days, (date) => at(date) * 5, 4),
    ["2026-01-01", "2026-02-20", "2026-04-01"],
  );
  assert.deepEqual(
    spacedDates(days, (date) => at(date) * 0.1, 4),
    ["2026-01-01"],
    "no room for a second one",
  );
  assert.equal(spacedDates(["2026-01-01"], at, 4), null);
});

test("two close dates are not both written on a line chart", async () => {
  const rows = [
    ["2026-01-05", 1, 1],
    ["2026-01-12", 2, 1],
    ["2026-02-20", 3, 1],
    ["2026-04-01", 4, 1],
  ];
  const chart = chartOf("line", undefined, { x: "date", rows });
  const written = await read(chart, 520);
  assert.ok(written.includes("Jan 5"), written.join("|"));
  assert.ok(!written.includes("Jan 12"), written.join("|"));
  assert.ok(written.includes("Apr 1"), written.join("|"));
});

for (const form of ["stacked-bars", "stacked-area"])
  test(`the grid lines of ${form} as shares stand at their labels`, async () => {
    const drawn = await readSheet(
      chartOf(form, { shares: true }, both),
      900,
      (sheet) => ({
        labels: texts(sheet).filter((text) => /^\d+ %$/.test(text)),
        lines: sheet.querySelectorAll("svg .visx-rows line").length,
      }),
      GROWN,
    );
    assert.deepEqual(drawn.labels, ["0 %", "25 %", "50 %", "75 %", "100 %"]);
    assert.equal(drawn.lines, 5);
  });

test("a ranking has the names at its lines and no key", async () => {
  const chart = chartFrom({
    chart: 1,
    title: "Ranks",
    form: "rank-over-time",
    data: {
      columns: [
        { key: "year", label: "Year", type: "text" },
        { key: "team", label: "Team", type: "text" },
        { key: "points", label: "Points", type: "number" },
      ],
      rows: [
        ["2025", "Ada", 5],
        ["2025", "Bo", 7],
        ["2026", "Ada", 9],
        ["2026", "Bo", 4],
      ],
    },
    encoding: { x: "year", y: "points", series: "team" },
    text: { headline: { text: "Ada takes the lead" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
  const all = await readSheet(chart, 900, texts, GROWN);
  assert.ok(all.includes("Ada") && all.includes("Bo"), all.join("|"));
  assert.ok(!all.includes("Points"), all.join("|"));
});
