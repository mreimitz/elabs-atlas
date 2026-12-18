/**
 * DG-555: what the chart sheet (`chart-sheet.tsx`) and its lazily loaded drawing
 * (`chart-sheet-plot.tsx`) share: what can be selected on a sheet, and the drawing's colours.
 * Free of the chart library, so the sheet's shell stays in the main bundle without it.
 */

/** The kinds of thing a sheet lets an editor select. */
export type ChartSheetThing =
  | "headline"
  | "subheader"
  | "source"
  | "note"
  | "byline"
  | "download"
  | "logo"
  | "mark"
  | "panel"
  | "part"
  | "series"
  | "value"
  | "axis"
  /** DG-564: one column of a table; `id` is its place in the table's list. */
  | "table-column";

/**
 * One selected thing. `id` is the mark's or the part's id, the panel's value of the panel
 * column, the series' key (a value column's key, or a value of the series column), one value
 * (`valueSelectionId`: its series and its x value, DG-563), or the axis (`value` or `category`); the frame texts (headline, subheader, source, note, byline, and
 * the data download and logo switches, DG-562) have none. A frame text that is switched off can
 * be selected too (from the sheet's "Hidden:" line), so its settings entry can switch it on.
 */
export interface ChartSheetSelection {
  kind: ChartSheetThing;
  id?: string;
}

/** DG-563: the id of one selected value, a point or a bar: its series and its x value. */
export const valueSelectionId = (series: string, x: string | number) =>
  JSON.stringify([series, x]);

/** The series and the x value a value's id names; null for an id that is not one. */
export function readValueSelection(
  id: string | undefined,
): { series: string; x: string | number } | null {
  if (id === undefined) return null;
  try {
    const value: unknown = JSON.parse(id);
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      (typeof value[1] === "string" || typeof value[1] === "number")
    )
      return { series: value[0], x: value[1] };
  } catch {
    // Not a value's id.
  }
  return null;
}

/** Whether the selection is this thing. */
export function isSheetSelected(
  selected: ChartSheetSelection | null | undefined,
  kind: ChartSheetThing,
  id?: string,
): boolean {
  return selected?.kind === kind && (id === undefined || selected.id === id);
}

/**
 * The colours of the drawing, from the theme. The emphasis is the whitepaper's teal ink
 * (`managed/blocks/whitepaper-blocks.css`: the brand teal on a light sheet, the first chart
 * colour on a dark one); everything else is the chart tokens' neutral ink.
 */
export const SHEET_INK = {
  emphasis: "var(--atlas-wp-teal-ink, var(--chart-accent))",
  context: "var(--chart-mono-2, var(--muted-foreground))",
  mark: "var(--chart-foreground, var(--foreground))",
  muted: "var(--chart-foreground-muted, var(--muted-foreground))",
} as const;

/**
 * DG-562: the colour a series is drawn in. While one series is emphasised it has the emphasis
 * colour and the others the context grey: a shared colour can itself be a grey of the theme.
 * Otherwise its shared colour when the parts share one colour per series, else the emphasis.
 */
export const seriesInk = (series: {
  tone: "emphasis" | "context" | "plain";
  color: string | null;
}): string =>
  series.tone === "context"
    ? SHEET_INK.context
    : series.tone === "emphasis"
      ? SHEET_INK.emphasis
      : (series.color ?? SHEET_INK.emphasis);

/**
 * DG-556: a series' name in a text of the sheet. A shared colour is made for areas and can be too
 * pale to read (a lime on white): the letters take it mixed with the ink, the underline as it is.
 */
export const seriesNameStyle = (series: {
  tone: "emphasis" | "context" | "plain";
  color: string | null;
}) =>
  series.tone === "plain" && series.color
    ? {
        color: `color-mix(in oklab, ${series.color} 40%, ${SHEET_INK.mark})`,
        textDecoration: `underline 2px ${series.color}`,
        textUnderlineOffset: 3,
      }
    : {
        // The grey of a line is too pale for letters; the sheet's quiet text is not.
        color: series.tone === "context" ? SHEET_INK.muted : seriesInk(series),
      };

/**
 * The footer of a sheet (source line, period): smaller than any text of the chart itself and
 * set apart by a rule and more room, so a reader sees at once it is about the chart, not in it.
 */
export const SHEET_FOOTER_CLASS =
  "border-t text-[11px] leading-4 tracking-wide";
export const SHEET_FOOTER_STYLE = {
  marginTop: 28,
  paddingTop: 10,
  color: SHEET_INK.muted,
} as const;

/** The ring of a selected thing. */
export const SHEET_SELECTED_RING = "0 0 0 2px var(--foreground)";

/**
 * DG-562: what the element of a part says when a step puts one part in focus: the others are
 * dimmed as a series outside a highlight is. Without a focus, nothing.
 */
export const focusMark = (focus: string | null, id: string) =>
  focus === null
    ? {}
    : focus === id
      ? { "data-focus": "on", "aria-current": true }
      : { "data-focus": "dimmed" };
/**
 * DG-558: a mark that a step brings in fades in (`@starting-style`); one that leaves goes at once,
 * so two steps' marks never stand over each other.
 */
export const FADE_IN =
  "transition-opacity duration-300 starting:opacity-0 motion-reduce:transition-none";
/** DG-558: around the lines of a chart: a step that changes the emphasis recolours them softly. */
export const LINES_MOVE =
  "[&_path]:transition-[stroke,stroke-width] [&_path]:duration-300 motion-reduce:[&_path]:transition-none";
/** The class of a part that a step can dim. */
export const DIMMABLE =
  "transition-opacity duration-300 motion-reduce:transition-none data-[focus=dimmed]:opacity-30";
