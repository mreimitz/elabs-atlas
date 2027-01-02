/**
 * DG-593: what the review of a request says about the rows of one chart, and whether it counts as
 * shown. Apart from `approval-charts.ts`, which `client.ts` imports: the rows reader imports the
 * store, and the store builds the client. Imported by the view and its tests only. React free.
 */
import { APPROVAL_CHART_LABELS } from "./approval-charts";
import { CHART_ROWS_LABELS, type ChartRowsResult } from "./charts/chart-rows";
import { formatWhen } from "./session";

/** Only a chart drawn from rows the approval accepts counts as shown. */
export const rowsShown = (result: ChartRowsResult): boolean =>
  result.status === "chart" && !result.facts?.cannotPublish?.length;

/** Whether the read failed, so that reading again may help. */
export const rowsReadFailed = (result: ChartRowsResult): boolean =>
  result.status === "problem" &&
  (result.problem === "failed" || result.problem === "too-slow");

/**
 * What stands under the chart, or in its place where none is drawn. `result` is of the rows of a
 * request that waits for a decision, and not a failed read.
 */
export function rowsLines(result: ChartRowsResult): string[] {
  const L = APPROVAL_CHART_LABELS;
  if (result.status === "published") return [L.rowsUnavailable];
  const { asOf, notes, newerRows, cannotPublish } = result.facts ?? {};
  const refused = cannotPublish?.length
    ? [L.cannotPublish, ...cannotPublish]
    : [];
  const when = asOf ? CHART_ROWS_LABELS.asOf(formatWhen(asOf)) : "";
  if (result.status === "unavailable") {
    if (refused.length) return [...refused, when];
    return when ? [`${when} ${L.tableClosed}`] : [L.rowsUnavailable];
  }
  return [
    ...refused,
    result.status !== "problem"
      ? ""
      : result.message === CHART_ROWS_LABELS.empty
        ? L.noRows
        : result.message,
    // "Readers will see" only where the server says so: a chart is drawn, and the approval takes
    // it (null). An author is not told (absent).
    result.status === "chart" && cannotPublish === null && when
      ? `${when} ${L.readersSee}`
      : when,
    newerRows ? L.newerRows : "",
    ...(notes ?? []),
  ].filter(Boolean);
}
