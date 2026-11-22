/**
 * DG-417 (RS-36 contract A7) — the key a marketecture draws in its sheet, under the regions: one
 * row of swatches (a 16 px square in a fill, or a solid or dashed square outline), each followed
 * by its label in 12 px text. The compiler reserves the band as the root stack's bottom padding
 * and the row's width as the root's minimum width, so the regions shrink to leave room and the
 * row always fits; the root region's renderer draws the row in that band. Pure: no DOM, no React.
 */
import { tw } from "./lane-grid-util";

/** The swatch side in px. */
export const LEGEND_SWATCH = 16;
/** Space between a swatch and its label. */
export const LEGEND_LABEL_GAP = 6;
/** Space between one entry's label and the next swatch. */
export const LEGEND_ENTRY_GAP = 20;
/** The row's height (the swatch with room for the 12 px label's line). */
export const LEGEND_ROW = 20;
/** Space between the last region and the row. */
export const LEGEND_TOP_GAP = 16;
/** The band the root keeps under its regions for the row. */
export const LEGEND_BAND = LEGEND_TOP_GAP + LEGEND_ROW;

export interface LegendBoxEntry {
  readonly label: string;
}

/** Each entry's label width in px (the shared 12 px estimate, rounded up). */
const labelWidth = (label: string) => Math.ceil(tw(label));

/** The row's width in px. */
export function legendRowWidth(entries: readonly LegendBoxEntry[]): number {
  return entries.reduce(
    (width, entry, index) =>
      width +
      (index ? LEGEND_ENTRY_GAP : 0) +
      LEGEND_SWATCH +
      LEGEND_LABEL_GAP +
      labelWidth(entry.label),
    0,
  );
}
