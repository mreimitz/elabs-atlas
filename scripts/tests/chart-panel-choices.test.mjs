/**
 * DG-563: what the chart editor's Panels section offers. "Each series" splits by series, and the
 * column that names the series is not offered a second time; a baseline is offered only where
 * the form draws one and the panels hold one series each; the panel title's menu shows the
 * first panel's own values and its name.
 *
 * Run: node --test scripts/tests/chart-panel-choices.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  PANELS_BY_SERIES,
  PANELS_NONE,
  baselineChoices,
  firstPanel,
  panelSplitChoices,
  panelSplitPatch,
} from "../../src/chart/chart-panel-choices.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";

/** Long data: a region column names the series, a team column could split them too. */
const long = (more = {}) => {
  const { chart, diagnostics } = loadChart(
    JSON.stringify({
      chart: 1,
      title: "Sales",
      form: "line",
      data: {
        columns: [
          { key: "year", label: "Year", type: "text" },
          { key: "region", label: "Region", type: "text" },
          { key: "team", label: "Team", type: "text" },
          { key: "sales", label: "Sales", type: "number" },
        ],
        rows: [
          ["2024", "North", "A", 1],
          ["2025", "North", "A", 3],
          ["2024", "South", "B", 2],
          ["2025", "South", "B", 5],
          ["2024", "West", "A", 4],
          ["2025", "West", "A", 2],
        ],
      },
      encoding: { x: "year", y: ["sales"], series: "region" },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...more,
    }),
  );
  assert.ok(chart, JSON.stringify(diagnostics));
  return chart;
};

/** Wide data: one value column per series, named by its label. */
const wide = (more = {}) => {
  const { chart, diagnostics } = loadChart(
    JSON.stringify({
      chart: 1,
      title: "Rates",
      form: "line",
      data: {
        columns: [
          { key: "year", label: "Year", type: "text" },
          { key: "plan", label: "Plan", type: "number" },
          { key: "actual", label: "Actual", type: "number" },
        ],
        rows: [
          ["2024", 1, 2],
          ["2025", 3, 4],
        ],
      },
      encoding: { x: "year", y: ["plan", "actual"] },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...more,
    }),
  );
  assert.ok(chart, JSON.stringify(diagnostics));
  return chart;
};

test("one small chart per: none, each series, or a text column other than the series column", () => {
  const none = panelSplitChoices(long());
  assert.equal(none.value, PANELS_NONE);
  assert.deepEqual(
    none.choices.map((choice) => choice.label),
    ["None, one chart", "Each series", "Year", "Team"],
  );
  assert.equal(panelSplitChoices(long({ panels: {} })).value, PANELS_BY_SERIES);
  // A chart split by the column that names the series is split by series: one choice for it.
  assert.equal(
    panelSplitChoices(long({ panels: { by: "region" } })).value,
    PANELS_BY_SERIES,
  );
  assert.equal(
    panelSplitChoices(long({ panels: { by: "team" } })).value,
    "team",
  );

  assert.equal(panelSplitPatch(PANELS_NONE), null);
  assert.deepEqual(panelSplitPatch(PANELS_BY_SERIES), { by: null });
  assert.deepEqual(panelSplitPatch("team"), { by: "team" });
});

test("a chart of one series is not offered each series, unless it is chosen", () => {
  const one = (more) =>
    loadChart(
      JSON.stringify({
        chart: 1,
        title: "One",
        form: "line",
        data: {
          columns: [
            { key: "year", label: "Year", type: "text" },
            { key: "v", label: "Value", type: "number" },
          ],
          rows: [
            ["2024", 1],
            ["2025", 2],
          ],
        },
        encoding: { x: "year", y: ["v"] },
        parts: [{ id: "chart", kind: "chart", width: "full" }],
        ...more,
      }),
    ).chart;
  assert.deepEqual(
    panelSplitChoices(one()).choices.map((choice) => choice.value),
    [PANELS_NONE, "year"],
  );
  assert.ok(
    panelSplitChoices(one({ panels: {} })).choices.some(
      (choice) => choice.value === PANELS_BY_SERIES,
    ),
  );
});

test("a baseline is offered where the form draws one and each panel holds one series", () => {
  assert.deepEqual(baselineChoices(long()), [], "no panels: no baseline");
  assert.deepEqual(
    baselineChoices(long({ panels: {} })).map((choice) => choice.label),
    ["North", "South", "West"],
  );
  assert.deepEqual(
    baselineChoices(long({ panels: { by: "team" } })),
    [],
    "panels by another column hold several series",
  );
  assert.deepEqual(
    baselineChoices(long({ form: "pie", panels: {} })),
    [],
    "a pie draws no baseline",
  );
  assert.deepEqual(
    baselineChoices(wide({ panels: {} })).map((choice) => choice.label),
    ["Plan", "Actual"],
  );
});

test("the panel title's values are the first panel's, under its own name", () => {
  assert.equal(firstPanel(long()), null);
  assert.deepEqual(firstPanel(long({ panels: {} })), {
    key: "North",
    name: "North",
  });
  // The baseline has no panel of its own.
  assert.deepEqual(firstPanel(long({ panels: { baseline: "North" } })), {
    key: "South",
    name: "South",
  });
  assert.deepEqual(firstPanel(long({ panels: { by: "team" } })), {
    key: "A",
    name: "A",
  });
  // A series of wide data is named by its column's label.
  assert.deepEqual(firstPanel(wide({ panels: {} })), {
    key: "plan",
    name: "Plan",
  });
});
