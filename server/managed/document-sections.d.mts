/** Types of document-sections.mjs: the parts of a Markdown document a comment sits on (DG-208). */

export const FIGURE_DIRECTIVES: readonly string[];
export const OPENING_BLOCK_ID: "_opening";
export function normalizeQuote(text: string): string;
export function quoteInWords(words: string, quote: string): boolean;
export function documentAnchorsOf(text: unknown): Map<
  string,
  {
    words: string;
    charts: {
      /** DG-268: the chart's hidden name (its `id`), or null. */
      id: string | null;
      /** DG-268: its place among the block's charts, from 1. */
      index: number;
      /** DG-557: its offset in the text. */
      start: number;
      series: Set<string>;
      categories: Set<string>;
    }[];
    figures: Set<string>;
    /** DG-557: the figures that are placed charts (`::chart-asset`). */
    placedCharts: Set<string>;
  }
>;

/** A text anchor's quote, written plainly in its block's source (DG-209). */
export interface PlainQuoteAnchor {
  blockId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
}
export function locatePlainQuote(
  text: string,
  anchor: PlainQuoteAnchor,
): { start: number; end: number } | null;
export function applySuggestion(
  text: string,
  patch: PlainQuoteAnchor & { replacement: string },
): string | null;
