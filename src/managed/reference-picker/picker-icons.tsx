/**
 * DG-202: the reference picker's Icons view (owner 2026-10-27): the catalog entries a reference
 * can name as the shared picture grid (`IconGrid`), Recent first (the icons this person inserted,
 * `recent-icons.ts`), then every icon of the chosen vendor, ranked by the search
 * (`rankIconMatches`). Choosing a tile picks the same catalog part the text list picks
 * (`catalogPick`), so Insert writes the same directive.
 */
import { useEffect, useMemo, useState } from "react";
import { StatePanel } from "@elabs-ai/components-ui";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { IconGrid } from "../../catalog/icon-grid";
import { rankIconMatches } from "../../catalog/icon-search";
import { pickableCatalogEntries, type PickerReads } from "./model";

export const PICKER_ICON_LABELS = {
  grid: "Icons",
  recent: "Recent",
  all: "Icons",
  loading: "Loading the catalog…",
  failed: "Could not load the catalog",
  noResults: "Nothing matches.",
} as const;

export type IconEntries =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; entries: CatalogEntry[] };

/** The catalog entries the Icons view offers, read once `active`. */
export function useIconEntries(
  reads: PickerReads,
  active: boolean,
): IconEntries {
  const [state, setState] = useState<IconEntries>({ status: "loading" });
  const ready = state.status === "ready";
  useEffect(() => {
    if (!active || ready) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    reads
      .catalog(controller.signal)
      .then((entries) => {
        if (controller.signal.aborted) return;
        setState({
          status: "ready",
          entries: pickableCatalogEntries(entries).sort((a, b) =>
            a.label.localeCompare(b.label),
          ),
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      });
    return () => controller.abort();
  }, [reads, active, ready]);
  return state;
}

/** The vendors the entries hold, for the vendor filter. */
export function iconVendors(entries: readonly CatalogEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.vendor))];
}

/** The grid's sections: Recent (in the order used) and the icons, both narrowed alike. */
export function iconSections(
  entries: readonly CatalogEntry[],
  recent: readonly string[],
  vendor: string,
  query: string,
): { id: string; label: string; entries: CatalogEntry[] }[] {
  const ofVendor =
    vendor === "all"
      ? entries
      : entries.filter((entry) => entry.vendor === vendor);
  const found = rankIconMatches(ofVendor, query);
  const byName = new Map(found.map((entry) => [entry.name, entry]));
  const used = recent.flatMap((name) => byName.get(name) ?? []);
  return [
    { id: "recent", label: PICKER_ICON_LABELS.recent, entries: used },
    { id: "all", label: PICKER_ICON_LABELS.all, entries: found },
  ];
}

export function PickerIcons({
  icons,
  recent,
  vendor,
  query,
  selected,
  onSelect,
  onActivate,
}: {
  icons: IconEntries;
  recent: readonly string[];
  vendor: string;
  query: string;
  selected: string | null;
  onSelect: (entry: CatalogEntry) => void;
  onActivate: (entry: CatalogEntry) => void;
}) {
  const entries = icons.status === "ready" ? icons.entries : null;
  const sections = useMemo(
    () => (entries ? iconSections(entries, recent, vendor, query) : []),
    [entries, recent, vendor, query],
  );
  if (icons.status === "loading")
    return <StatePanel kind="loading" title={PICKER_ICON_LABELS.loading} />;
  if (icons.status === "failed")
    return <StatePanel kind="error" title={PICKER_ICON_LABELS.failed} />;
  if (sections.every((section) => section.entries.length === 0))
    return <StatePanel kind="empty" title={PICKER_ICON_LABELS.noResults} />;
  return (
    <IconGrid
      label={PICKER_ICON_LABELS.grid}
      sections={sections}
      selected={selected}
      onSelect={onSelect}
      onActivate={onActivate}
    />
  );
}
