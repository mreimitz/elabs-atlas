/**
 * DG-561 (milestone 3, product call of the chart track 2026-12-19): publishing refuses a chart
 * with a blocking check. A blocking check says the chart draws something untrue about its numbers
 * (a pie of negative values, shares of 100 % or bars from a middle line with negative amounts;
 * docs/chart-checks.md), so no folder setting may let it through: the rule holds for every
 * publication of a chart, through the UI and MCP alike. It applies only when a version is
 * published: a draft still saves, Export and preview still draw it, and a version published
 * before stays as it is.
 *
 * DG-593: a chart that reads its rows from a table (`data.table`) is refused here too, whatever else
 * its text holds: readers would get a chart without rows. Every new publication is written through this
 * one check (`insertPublication`), so no path to Public can miss it. Restoring history has an insert of
 * its own (repositories/restore-history.mjs) without this check: it replays publications that were
 * made before, and decides none. The refusal falls when a publication keeps a fixed copy of the rows.
 *
 * The checks are the editor's own module (src/chart/chart-checks.mjs), run without a palette:
 * the colour checks are warnings and never decide a publication.
 */
import { isAlias, isMap, isScalar } from "yaml";
import { parseChart, readChart } from "../../src/spec/chart-source.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { StoreError } from "./store-errors.mjs";

const READS_TABLE = Object.freeze({
  id: "reads-table",
  severity: "blocking",
  message:
    "This chart reads its rows from a table and cannot be published yet.",
  route: Object.freeze({ view: "data" }),
});

/**
 * Whether a chart's text names a table as its data. Asked of the parsed YAML, not of the chart: a
 * text that is no valid chart (an unknown key, a key given twice, an anchor, too large) still does.
 */
function readsTable(text) {
  const { document } = parseChart(text, { maxBytes: Infinity });
  if (!document) return false;
  const resolved = (node) => (isAlias(node) ? node.resolve(document) : node);
  const valuesOf = (node, name) => {
    const map = resolved(node);
    if (!isMap(map)) return [];
    return map.items
      .filter(({ key }) => {
        const at = resolved(key);
        return isScalar(at) && at.value === name;
      })
      .map((pair) => pair.value);
  };
  return valuesOf(document.contents, "data").some(
    (data) => valuesOf(data, "table").length > 0,
  );
}

/**
 * The blocking results of a stored chart's text; none when it is no chart a reader can draw and
 * names no table.
 */
export function blockingChartChecks(text) {
  if (readsTable(text)) return [READS_TABLE];
  const { chart } = readChart(text);
  if (!chart) return [];
  return checkChart(chart).results.filter(
    (result) => result.severity === "blocking",
  );
}

/**
 * The refusal of a chart's publication (`chart-checks-refused`, 422 `validation-failed`,
 * "This chart cannot be published. “Sales by region”: A pie cannot show ..."), or null when no
 * blocking check fails. `title` is the title the chart is published under.
 */
export function chartPublishRefusal(text, title) {
  const checks = blockingChartChecks(text);
  if (!checks.length) return null;
  return Object.assign(new StoreError("chart-checks-refused"), {
    title: typeof title === "string" ? title : "",
    checks: checks.map(({ id, message, route }) => ({ id, message, route })),
  });
}

/** A stored revision's text, as `tx.revisions.get` returns it. */
export const revisionText = (revision) =>
  Buffer.from(revision?.sourceBytes ?? []).toString("utf8");
