/**
 * DG-495: the pure parts of Your published work on Home. The words of the block and the one
 * figure line under each title: "112 views in the last 30 days · 2 open comments · used in 3
 * assets". A figure of zero is left out of the line (ruling 6 of 2026-12-01 words the views as
 * "in the last 30 days"); a publication with all three at zero has the title alone. MCP reads
 * are the statistics' separate figure and are not part of this line. No React, no request.
 */
import type { PublishedWorkRow } from "../guards";

export const PUBLISHED_LABELS = {
  title: "Your published work",
  statistics: "Statistics",
  /** "Could not load Your published work." names the slot, as the other slots' failures do. */
  failed: "Could not load Your published work.",
  views: (n: number) =>
    `${n} ${n === 1 ? "view" : "views"} in the last 30 days`,
  openComments: (n: number) => `${n} open ${n === 1 ? "comment" : "comments"}`,
  usedIn: (n: number) => `used in ${n} ${n === 1 ? "asset" : "assets"}`,
} as const;

/**
 * Where "Statistics" leads: Settings on its Activity tab (main's `#settings&tab=activity`
 * address, DG-399). A plain route object, so this module stays free of React; the slot turns it
 * into a link with `toHash`.
 */
export const STATISTICS_ROUTE = { kind: "settings", tab: "activity" } as const;

const SEPARATOR = " · ";

/** The figures of one row, in the image's order, with every zero left out; empty when all are. */
export function publishedFigureParts(
  row: Pick<PublishedWorkRow, "views30d" | "openComments" | "usedIn">,
): string[] {
  return [
    row.views30d > 0 ? PUBLISHED_LABELS.views(row.views30d) : null,
    row.openComments > 0
      ? PUBLISHED_LABELS.openComments(row.openComments)
      : null,
    row.usedIn > 0 ? PUBLISHED_LABELS.usedIn(row.usedIn) : null,
  ].filter((part): part is string => part !== null);
}

/** The figure line, or `null` when every figure is zero (the row shows its title alone). */
export function publishedFigureLine(
  row: Pick<PublishedWorkRow, "views30d" | "openComments" | "usedIn">,
): string | null {
  const parts = publishedFigureParts(row);
  return parts.length > 0 ? parts.join(SEPARATOR) : null;
}
