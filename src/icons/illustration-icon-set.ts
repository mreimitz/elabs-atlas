/**
 * The organization pack's illustration icon set (manifest `icons.sets`, the set marked
 * `illustration`): the icons the illustration `icon` slot, the whitepaper blocks and their
 * editor forms draw. A pack without one has none: the slot offers no icon, and the whitepaper
 * blocks take the base line icons instead (`BLOCK_ICON_SET`).
 */
import { BASE_LINE_ICON_SET } from "../../server/catalog-hierarchy.mjs";
import { sets } from "./pack-icons";

/** The illustration icon set's name, or undefined when the active pack has none. */
export const ILLUSTRATION_ICON_SET: string | undefined = sets.find(
  (set) => set.illustration,
)?.name;

/** `<set>/<slug>` in the illustration icon set, or undefined when the pack has no such set. */
export function illustrationIcon(slug: string): string | undefined {
  return ILLUSTRATION_ICON_SET ? `${ILLUSTRATION_ICON_SET}/${slug}` : undefined;
}

/**
 * DG-356 (owner decision 2026-11-14): the icon set a document's callout and feature blocks take.
 * The illustration icon set, or, under a pack without one, the freely licensed base line icons
 * (`lucide/<name>`), so a callout, whose icon is required, can always be written.
 */
export const BLOCK_ICON_SET: string =
  ILLUSTRATION_ICON_SET ?? BASE_LINE_ICON_SET;

/**
 * A callout's or feature's icon: `slug` of the illustration icon set, or `lineName` of the base
 * line icons under a pack without that set.
 */
export function blockIcon(slug: string, lineName: string): string {
  return illustrationIcon(slug) ?? `${BASE_LINE_ICON_SET}/${lineName}`;
}

/** The icon sets the image picker lists without a catalog shelf (manifest `picker`). */
export const SHELFLESS_ICON_SETS: ReadonlySet<string> = new Set(
  sets.filter((set) => set.picker).map((set) => set.name),
);
