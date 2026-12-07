/** Types of chart-text.mjs: an edited chart's text, written into the text it came from (DG-555). */
import type { Chart } from "../spec/chart-source.mjs";

/**
 * The text of `after`, written into `text` (the text `before` was read from): comments, key
 * order and quoting stay wherever the edit did not change them. Falls back to
 * `serializeChart(after)` when the result would not read back as `after`.
 *
 * `loaded`: `before` was read from this very `text`. Data the edit left alone is then kept byte for
 * byte without being read again, which is most of the cost for a large table.
 */
export declare function editChartText(
  text: string,
  before: Chart,
  after: Chart,
  options?: { readonly loaded?: boolean },
): string;
