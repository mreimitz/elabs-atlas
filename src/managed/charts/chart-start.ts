/**
 * DG-554: the source a new chart starts with. The Create dialog makes a chart from the default
 * starter with the author's name as its title; the richer create step (a question, a form and
 * the data) arrives with the chart editor.
 */
import { parseChart } from "../../spec/chart-source.mjs";
import { CHART_STARTERS } from "../../spec/chart-starters.mjs";

/** The starter a chart is made from when the author picks none. */
export const CHART_DEFAULT_STARTER = "chart-only";

/** The default starter's text with `title` as the chart's title; comments and order are kept. */
export function chartStartText(title: string): string {
  const text = CHART_STARTERS[CHART_DEFAULT_STARTER];
  const document = parseChart(text).document;
  if (!document) return text;
  document.set("title", title);
  return document.toString({ lineWidth: 0 });
}
