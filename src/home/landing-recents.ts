/**
 * Owner round 4 (2026-10-05) — what Home's "Recently opened" shows: the documents a person
 * worked in. Diagrams, components and the bundled examples; never a catalog entry (a part is
 * looked up, not opened) and never a template (a starting point, DG-23). No React import; the
 * landing turns this into chips and cards.
 */
import type { BrowseItem } from "./browser-model";

export const EXAMPLES_FOLDER = "examples";

/** The three groups the Recent chips offer. */
export type RecentKind = "diagram" | "component" | "example";

export const RECENT_FILTERS = [
  ["all", "All"],
  ["diagram", "Diagrams"],
  ["component", "Components"],
  ["example", "Examples"],
] as const satisfies readonly (readonly [RecentKind | "all", string])[];

export type RecentFilter = (typeof RECENT_FILTERS)[number][0];

/** The group an opened item belongs to, or `null` when it never counts as recent. */
export function recentKind(item: BrowseItem): RecentKind | null {
  if (item.source !== "workspace") return null;
  if (item.kind === "template") return null;
  if (item.kind === "component") return "component";
  return item.path === EXAMPLES_FOLDER ||
    item.path.startsWith(`${EXAMPLES_FOLDER}/`)
    ? "example"
    : "diagram";
}

/** The opened items Home lists, in the order given (newest first from the history). */
export function landingRecents<T extends { item: BrowseItem }>(
  hits: readonly T[],
  filter: RecentFilter = "all",
): T[] {
  return hits.filter((hit) => {
    const kind = recentKind(hit.item);
    return kind !== null && (filter === "all" || kind === filter);
  });
}
