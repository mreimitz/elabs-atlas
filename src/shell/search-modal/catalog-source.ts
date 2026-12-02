/**
 * DG-516 (RS-38 contract 4 section 7): the insert mode's local catalog source. A chooser of a
 * catalog entry or of an icon opens the search modal with the entries it offers, read in the
 * browser from `/api/catalog/all` (`catalogService.all()`); the modal ranks them here, with the
 * completion's own ranking (`catalogPicks`, `rankIconMatches` through `iconSections`), and asks
 * the server no search. No React.
 *
 * - Entries view: a typed question lists the best entries first (at most the completion's
 *   limit); nothing typed lists every entry, by vendor, each by its name.
 * - Icons view: the picture grid's sections (Recent, then the vendor's icons), and the icon the
 *   selection is on: the one moved to while it is drawn, else the first.
 */
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { ICON_GRID_LIMIT } from "../../catalog/icon-grid";
import {
  catalogPicks,
  pickableCatalogEntries,
} from "../../managed/reference-picker/model";
import { iconSections } from "../../managed/reference-picker/picker-icons";
import { SEARCH_LABELS } from "./labels";
import type { ActionLike, RecentLike, Row, Section } from "./model";

/** What opens the modal on a local catalog source (`SearchModal`'s `catalog`). */
export interface CatalogInsert {
  mode: "catalog";
  /** A list of entries, or the icons' picture grid. */
  view: "entries" | "icons";
  /** The dialog's name and the context chip's words. */
  title: string;
  description: string;
  /** The entries offered, read once as the modal opens. */
  read: (signal: AbortSignal) => Promise<readonly CatalogEntry[]>;
  /** The chosen entry; the modal closes after it. */
  onChoose: (entry: CatalogEntry) => void;
  onClose: () => void;
}

export type CatalogEntries =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; entries: readonly CatalogEntry[] };

/** An entry's row: keyed by the reference it stands for, as the picker's rows were. */
export function catalogRow<
  R extends RecentLike = RecentLike,
  A extends ActionLike = ActionLike,
>(entry: CatalogEntry): Row<R, A> {
  return { type: "catalog", key: `catalog:catalog/${entry.name}`, entry };
}

/**
 * The entries view's sections. Typed: one section, best first (`catalogPicks`: no icon-only
 * vendor, at most its limit). Nothing typed: every entry a reference can name, one section per
 * vendor (by the vendor's name), each entry by its name.
 */
export function catalogEntrySections(
  entries: readonly CatalogEntry[],
  query: string,
  vendorNames: Readonly<Record<string, string>>,
): Section[] {
  const typed = query.trim();
  if (typed !== "") {
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    const rows = catalogPicks(entries, typed).flatMap((pick) => {
      const entry = pick.source === "catalog" ? byName.get(pick.name) : null;
      return entry ? [catalogRow(entry)] : [];
    });
    return rows.length === 0
      ? []
      : [
          {
            id: "catalog",
            label: SEARCH_LABELS.sections.catalog,
            count: rows.length,
            rows,
          },
        ];
  }
  const name = (vendor: string) => vendorNames[vendor] ?? vendor;
  const byVendor = new Map<string, CatalogEntry[]>();
  for (const entry of pickableCatalogEntries(entries)) {
    const list = byVendor.get(entry.vendor);
    if (list) list.push(entry);
    else byVendor.set(entry.vendor, [entry]);
  }
  return [...byVendor]
    .sort(([a], [b]) => name(a).localeCompare(name(b)))
    .map(([vendor, list]) => {
      const rows = [...list]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((entry) => catalogRow(entry));
      return {
        id: `vendor:${vendor}` as const,
        label: name(vendor) || SEARCH_LABELS.catalog.vendorOther,
        count: rows.length,
        rows,
      };
    });
}

export type IconSection = ReturnType<typeof iconSections>[number];

/** The icons view's sections: Recent, then the vendor's icons, both narrowed by the question. */
export function catalogIconSections(
  entries: readonly CatalogEntry[],
  recent: readonly string[],
  vendor: string,
  query: string,
): IconSection[] {
  return iconSections(entries, recent, vendor, query.trim());
}

/** The tiles the grid draws, in the order the keys walk them. */
function drawnIcons(sections: readonly IconSection[]): CatalogEntry[] {
  return sections.flatMap((section) =>
    section.entries.slice(0, ICON_GRID_LIMIT),
  );
}

/** The icon the selection is on: `selected` while it is drawn, else the first tile. */
export function shownIcon(
  sections: readonly IconSection[],
  selected: string | null,
): CatalogEntry | null {
  const drawn = drawnIcons(sections);
  return (
    (selected !== null
      ? drawn.find((entry) => entry.name === selected)
      : undefined) ??
    drawn[0] ??
    null
  );
}

/** How many icons the question found (Recent repeats some, so the icons' own section). */
export function iconCount(sections: readonly IconSection[]): number {
  return sections.find((section) => section.id === "all")?.entries.length ?? 0;
}
