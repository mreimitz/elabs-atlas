/** Types of chart-language.mjs: how a chart writes numbers, dates and its own words (DG-559). */
import type { ChartLanguage } from "./chart-schema.mjs";
import type { ColumnFormat } from "./chart-source.mjs";

/** How a value is written; without a format and a language, as charts always were. */
export interface ChartWriting {
  format?: ColumnFormat;
  language?: ChartLanguage;
}
export type ChartWord =
  | "noData"
  | "rose"
  | "fell"
  | "unchanged"
  | "atLine"
  | "low"
  | "lowUntil"
  | "gap"
  | "largestPart"
  | "suggestPoint"
  | "suggestPointOne"
  | "suggestChange"
  | "suggestGap"
  | "suggestBelow"
  | "suggestBelowOne"
  | "suggestLargest"
  | "suggestLargestOne"
  | "suggestContributor"
  | "suggestDriver"
  | "comparedWith"
  | "moreFigures"
  | "segment"
  | "markAt"
  | "limitAt"
  | "axisShortened"
  | "range"
  | "percentagePoints"
  | "change"
  | "total"
  | "peak"
  | "peakUntil"
  | "belowCount"
  | "referenceLine"
  | "noReferenceLine"
  | "lowest"
  | "highest"
  | "average"
  | "averageLast"
  | "largestGain"
  | "largestGainUntil"
  | "noValues"
  | "fromTo"
  | "endsOn"
  | "endsBelow"
  | "endsAbove"
  | "emphasised"
  | "noteAt"
  | "onLine"
  | "belowLine"
  | "aboveLine"
  | "noValue"
  | "hasNoValue"
  | "mapRegions"
  | "treeItems"
  | "treeSince"
  | "treeDriver"
  | "treePlainItems"
  | "flowLinks"
  | "networkLinks"
  | "mapBorders"
  | "mapBorderSource";
export declare function chartWords(
  language?: ChartLanguage,
): Readonly<Record<ChartWord, string>>;
/** A template with its `{name}` places filled. */
export declare function sayChart(
  template: string,
  places: Record<string, string | number>,
): string;
/** The locale `Intl` and the chart library are given. */
export declare function chartLocale(language?: ChartLanguage): string;
/** The mark before the decimals: `.` or `,`. */
export declare function chartDecimalMark(language?: ChartLanguage): string;
export declare function hasWriting(writing?: ChartWriting): boolean;
/** The decimals a number is rounded to. */
export declare function writtenDecimals(
  writing: ChartWriting & { decimals: number },
): number;
/** A number without its sign. */
export declare function writeChartNumber(
  size: number,
  writing: ChartWriting & { decimals: number },
): string;
/** A date cell as a reader reads it. */
export declare function writeChartDate(
  text: string,
  writing?: ChartWriting,
): string;
