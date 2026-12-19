/**
 * DG-561 (milestone 3, product call of the chart track 2026-12-19): publishing refuses a chart
 * with a blocking check. A blocking check says the chart draws something untrue about its numbers
 * (a pie of negative values, shares of 100 % or bars from a middle line with negative amounts;
 * docs/chart-checks.md), so no folder setting may let it through: the rule holds for every
 * publication of a chart, through the UI and MCP alike. It applies only when a version is
 * published: a draft still saves, Export and preview still draw it, and a version published
 * before stays as it is.
 *
 * The checks are the editor's own module (src/chart/chart-checks.mjs), run without a palette:
 * the colour checks are warnings and never decide a publication.
 */
import { readChart } from "../../src/spec/chart-source.mjs";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { StoreError } from "./store-errors.mjs";

/** The blocking results of a stored chart's text; none when it is no chart a reader can draw. */
export function blockingChartChecks(text) {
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
