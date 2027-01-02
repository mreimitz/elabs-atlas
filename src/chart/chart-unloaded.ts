/**
 * DG-593: what a reader of a chart says while the rows of its table are not loaded. The chart
 * format refuses such a text with the error `rows-not-loaded`; every place that would draw it
 * says this sentence instead of a general failure, and never an empty chart.
 */
import type { ChartDiagnostic } from "../spec/chart-source.mjs";

export const ROWS_NOT_LOADED =
  "This chart reads a table. Its rows are not loaded here.";

/** DG-593: what a browser download says in place of a file of such a chart. */
export const ROWS_NO_DOWNLOAD =
  "This chart reads its rows from a table, so it has no picture or download yet. It is shown in Atlas itself.";

/**
 * DG-593: what an export says after the author's text where it leaves such a chart out. The
 * Markdown export writes the same sentence (`CHART_ROWS_NOTE`, document-flatten.mjs).
 */
export const ROWS_NOT_EXPORTED =
  "This chart reads its rows from a table. They are not in this export; open the chart in Atlas to see them.";

const isMissingRows = (item: ChartDiagnostic) =>
  item.code === "rows-not-loaded";

/** The sentence for a text refused because its rows are not there; else null. */
export const rowsNote = (
  diagnostics: readonly ChartDiagnostic[],
): string | null => (diagnostics.some(isMissingRows) ? ROWS_NOT_LOADED : null);

/** As `rowsNote`, for a place that offers a picture or a download. */
export const downloadNote = (
  diagnostics: readonly ChartDiagnostic[],
): string | null => (rowsNote(diagnostics) === null ? null : ROWS_NO_DOWNLOAD);

/** The errors of the text itself, without the missing rows. */
export const textErrors = (
  diagnostics: readonly ChartDiagnostic[],
): readonly ChartDiagnostic[] =>
  diagnostics.filter(
    (item) => item.severity === "error" && !isMissingRows(item),
  );

/** Why a text holds no chart to draw, in words: the sentence above, else its first error. */
export const chartFailure = (
  diagnostics: readonly ChartDiagnostic[],
): string | undefined =>
  rowsNote(diagnostics) ?? textErrors(diagnostics)[0]?.message;
