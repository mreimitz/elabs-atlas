/**
 * DG-593: for tests of what happens to a saved chart that reads a table.
 *
 * Today every save refuses such a chart before it is stored (`inspectChart` in
 * server/managed/content-compatibility.mjs: `rows-not-loaded`). `savesTableCharts` lets its
 * definition in, so a test reaches what comes after the check. The commit that lets a save take
 * such a chart removes this function; "today a save refuses such a chart" in
 * chart-save-stayed-draft.test.mjs goes red then.
 */
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { loadChartDefinition } from "../../../src/spec/chart-source.mjs";

/** The plain starter chart with its rows taken from table `id`. */
export function chartReading(id) {
  const text = CHART_STARTERS["chart-only"].replace(
    /^data:\n( {2}columns:\n(?: {4}- .*\n)+) {2}rows:\n(?: {4}- .*\n)+/m,
    (_, columns) =>
      `data:\n  table:\n    ref: ws/${id}\n${columns.replace(/^/gm, "  ").trimEnd()}\n`,
  );
  if (loadChartDefinition(text).chart?.rowsFrom?.ref !== `ws/${id}`)
    throw new Error("The starter's rows were not replaced.");
  return text;
}

/** `compatibility` that accepts a chart reading a table when its definition alone is sound. */
export function savesTableCharts(compatibility) {
  return {
    ...compatibility,
    async inspectContent(input) {
      const result = await compatibility.inspectContent(input);
      return input.kind === "chart" &&
        loadChartDefinition(input.yamlText).chart?.rowsFrom
        ? { ...result, status: "valid", ok: true, canPublish: true, issues: [] }
        : result;
    },
  };
}
