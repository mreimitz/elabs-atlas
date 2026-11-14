/**
 * DG-153 — what the explorer's browser lists (concept RS-11 §6.12), the Public Catalog folder
 * included: until the catalog's vendors become folders (DG-129), that folder lists the release
 * catalog's vendors before its own subfolders and documents, and a vendor lists its catalog
 * folders and the entries filed in it, as each of its folders does (owner 2026-10-18: the
 * catalog is browsed like any folder, from the browser or the explorer's tree). The folders and
 * their names are the sidebar's catalog tree's own (`catalogRoots`, `.folders.yaml`); a group
 * root ("Vendors") is listed as the vendors it holds. Catalog items are read-only here:
 * they open on the Catalog page (the same addresses the sidebar's catalog tree links).
 *
 * The catalog is subscribed to only while the Public Catalog folder is shown: subscribing loads
 * it and starts its polling.
 *
 * DG-202 (owner 2026-10-27): inside a vendor, the grid layout shows the entries as the icon grid,
 * with a search and a vendor filter on top (`CatalogIcons`); a search lists the vendor's entries
 * from all its folders, best match first (`rankIconMatches`).
 */
import { useMemo, useSyncExternalStore } from "react";
import {
  catalogRoots,
  type CatalogHierarchy,
} from "../../server/catalog-hierarchy.mjs";
import {
  LUCIDE_VENDOR,
  catalogService,
  type CatalogEntry,
} from "../catalog/catalog-service";
import { designPieces, type DesignPiece } from "../catalog/design-catalog";
import { rankIconMatches } from "../catalog/icon-search";
import {
  designPictureUrl,
  useDesignOverrides,
} from "../catalog/design-overrides";
import { DESIGN_SHELF_LABELS, DESIGN_VENDOR } from "../catalog/design-shelf";
import { browserNavigationState } from "../home/browser-navigation";
import { DEFAULT_BROWSER_STATE, browserParams } from "../home/browser-state";
import type { ManagedFolder } from "../managed/guards";
import { useManagedSession } from "../managed/session";
import { hasMoreDocuments, useManagedNav } from "../managed/store";
import type { FolderDocuments } from "../managed/store";
import { toHash } from "../routes/use-hash";
import {
  explorerItems,
  sortExplorerItems,
  type CatalogFolderItem,
  type ExplorerItem,
} from "./explorer-items";
import { useExplorer } from "./explorer-store";

/** What the explorer reads of the catalog. */
export interface ExplorerCatalog {
  roots: NonNullable<CatalogHierarchy["roots"]>;
  labels: Readonly<Record<string, string>>;
  folders: Readonly<Record<string, string>>;
  entries: ReadonlyMap<string, CatalogEntry>;
  /** The first load settled. */
  loaded: boolean;
  error: string | null;
}

const byLabel = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** The name the sidebar's catalog tree gives a catalog path (`CatalogFolderTree`). */
function catalogName(catalog: ExplorerCatalog, path: string): string {
  return (
    catalog.folders[path] ??
    catalog.labels[path] ??
    catalog.roots.find((root) => root.id === path)?.label ??
    path.slice(path.lastIndexOf("/") + 1)
  );
}

const vendorOf = (path: string): string => path.split("/")[0]!;

/** The catalog folder at `path` (a group root's `vendor` is `null`). */
export function catalogFolder(
  catalog: ExplorerCatalog,
  path: string,
): CatalogFolderItem {
  if (path === DESIGN_VENDOR)
    return { id: path, name: DESIGN_SHELF_LABELS.title, vendor: DESIGN_VENDOR };
  const group = catalog.roots.find((root) => root.group && root.id === path);
  return {
    id: path,
    name: catalogName(catalog, path),
    vendor: group ? null : vendorOf(path),
  };
}

const folderItem = (catalog: ExplorerCatalog, path: string): ExplorerItem => ({
  kind: "catalog-folder",
  id: path,
  catalog: catalogFolder(catalog, path),
});

/** The vendors the catalog has entries for (generic glyphs aside). */
function catalogVendors(catalog: ExplorerCatalog): Set<string> {
  return new Set(
    [...catalog.entries.values()]
      .map((entry) => entry.vendor)
      .filter((vendor) => vendor !== LUCIDE_VENDOR),
  );
}

/**
 * DG-178: the Design folder (the document artwork, `catalog/design.yaml`), listed after the
 * vendors as the sidebar's catalog tree lists it; its pieces are read-only entries here and are
 * changed on the Catalog page's Design shelf, which the folder and each piece open.
 */
function designFolderItem(): ExplorerItem {
  return {
    kind: "catalog-folder",
    id: DESIGN_VENDOR,
    catalog: {
      id: DESIGN_VENDOR,
      name: DESIGN_SHELF_LABELS.title,
      vendor: DESIGN_VENDOR,
    },
  };
}

/** A design piece as the explorer lists a catalog entry (its picture is its own file). */
export function designCatalogEntry(piece: DesignPiece): CatalogEntry {
  return {
    name: piece.name,
    folder: DESIGN_VENDOR,
    vendor: DESIGN_VENDOR,
    slug: piece.slug,
    label: piece.label,
    description: piece.description,
    tags: [...piece.tags],
    aliases: [...piece.aliases],
    icon: piece.name,
    curated: piece.curated,
    iconPath: designPictureUrl(piece.slug),
  };
}

export function designEntryItems(): ExplorerItem[] {
  return designPieces().map((piece) => ({
    kind: "catalog-entry",
    id: piece.name,
    entry: designCatalogEntry(piece),
  }));
}

/** The catalog's vendors in the sidebar tree's order, a group root as the vendors it holds. */
export function catalogVendorItems(catalog: ExplorerCatalog): ExplorerItem[] {
  return [
    ...catalogRoots(
      { roots: catalog.roots, labels: catalog.labels },
      catalogVendors(catalog),
    ).flatMap((root) =>
      root.group
        ? root.vendors.map((id) => folderItem(catalog, id))
        : [folderItem(catalog, root.id)],
    ),
    ...(designPieces().length ? [designFolderItem()] : []),
  ];
}

/** DG-202: the vendor whose entries `path` shows as icons: a vendor or one of its folders. */
export function catalogIconVendor(
  catalog: ExplorerCatalog,
  path: string | null,
): string | null {
  if (!path) return null;
  const { vendor } = catalogFolder(catalog, path);
  return vendor && vendor !== DESIGN_VENDOR ? vendor : null;
}

/** DG-202: the vendor's entries from all its folders matching `query`, best match first. */
export function catalogVendorSearch(
  catalog: Pick<ExplorerCatalog, "entries">,
  vendor: string,
  query: string,
): ExplorerItem[] {
  const entries = [...catalog.entries.values()]
    .filter((entry) => entry.vendor === vendor)
    .sort((a, b) => byLabel(a.label, b.label));
  return rankIconMatches(entries, query).map((entry) => ({
    kind: "catalog-entry",
    id: entry.name,
    entry,
  }));
}

/** The catalog folder an entry is filed in: its own folder, else its vendor's top level. */
function entryFolder(entry: CatalogEntry): string {
  const { folder, vendor } = entry;
  return folder && (folder === vendor || folder.startsWith(`${vendor}/`))
    ? folder
    : vendor;
}

/** What the catalog list's Entries and Vendor columns say about one row. */
export interface CatalogRowFacts {
  /** The entries filed in the folder or below it; `null` for an entry itself. */
  entries: number | null;
  /** The vendor the row belongs to. */
  vendor: string;
}

/**
 * DG-200: the catalog list's Entries and Vendor columns for a catalog row (a vendor's row shows
 * the entries it holds, so no vendor row says only a dash), `null` for any other item. The count
 * is every entry filed in the folder or below it.
 */
export function catalogRowFacts(
  catalog: ExplorerCatalog,
  item: ExplorerItem,
): CatalogRowFacts | null {
  if (item.kind === "catalog-entry")
    return {
      entries: null,
      vendor:
        item.entry.vendor === DESIGN_VENDOR
          ? DESIGN_SHELF_LABELS.title
          : catalogName(catalog, item.entry.vendor),
    };
  if (item.kind !== "catalog-folder") return null;
  const { id, vendor } = item.catalog;
  if (id === DESIGN_VENDOR)
    return {
      entries: designPieces().length,
      vendor: DESIGN_SHELF_LABELS.title,
    };
  let entries = 0;
  for (const entry of catalog.entries.values()) {
    const folder = entryFolder(entry);
    if (folder === id || folder.startsWith(`${id}/`)) entries += 1;
  }
  return { entries, vendor: catalogName(catalog, vendor ?? id) };
}

/**
 * The folders directly inside the catalog path `path`, by name: the hierarchy's own
 * (`.folders.yaml`), and any folder an entry is filed in that the hierarchy does not name, so no
 * entry is out of reach.
 */
function childCatalogFolders(catalog: ExplorerCatalog, path: string): string[] {
  const paths = new Set(Object.keys(catalog.folders));
  for (const entry of catalog.entries.values()) {
    const parts = entryFolder(entry).split("/");
    for (let depth = 2; depth <= parts.length; depth += 1)
      paths.add(parts.slice(0, depth).join("/"));
  }
  return [...paths]
    .filter((child) => child.slice(0, child.lastIndexOf("/")) === path)
    .sort((a, b) => byLabel(catalogName(catalog, a), catalogName(catalog, b)));
}

/** The entries filed directly in the catalog path `path`, by name. */
export function catalogEntryItems(
  catalog: Pick<ExplorerCatalog, "entries">,
  path: string,
): ExplorerItem[] {
  return [...catalog.entries.values()]
    .filter((entry) => entryFolder(entry) === path)
    .sort((a, b) => byLabel(a.label, b.label))
    .map((entry) => ({ kind: "catalog-entry", id: entry.name, entry }));
}

/**
 * What the catalog path `path` lists: a group root its vendors; a vendor or one of its folders
 * its folders, then the entries filed there.
 */
export function catalogFolderItems(
  catalog: ExplorerCatalog,
  path: string,
): ExplorerItem[] {
  if (path === DESIGN_VENDOR) return designEntryItems();
  const group = catalog.roots.find((root) => root.group && root.id === path);
  if (group) {
    const vendors = catalogVendors(catalog);
    return catalogRoots(
      { roots: catalog.roots, labels: catalog.labels },
      vendors,
    )
      .filter((root) => root.group && root.id === path)
      .flatMap((root) =>
        root.group ? root.vendors.map((id) => folderItem(catalog, id)) : [],
      );
  }
  return [
    ...childCatalogFolders(catalog, path).map((child) =>
      folderItem(catalog, child),
    ),
    ...catalogEntryItems(catalog, path),
  ];
}

/**
 * The catalog folders from the Public Catalog folder down to `path`, the path's last: a vendor's
 * folders under the vendor ("generic", "generic/analytics"); a group root, or a vendor, alone (the
 * Public Catalog folder lists a group's vendors itself).
 */
export function catalogTrail(
  catalog: ExplorerCatalog,
  path: string | null,
): CatalogFolderItem[] {
  if (!path) return [];
  const parts = path.split("/");
  return parts.map((_, index) =>
    catalogFolder(catalog, parts.slice(0, index + 1).join("/")),
  );
}

/** Where Backspace goes from the catalog path `path`: its parent, or the folder's own listing. */
export function catalogParent(path: string): string | null {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? null : path.slice(0, cut);
}

const isCatalogFolder = (folder: ManagedFolder): boolean =>
  folder.slot === "catalog-root";

/**
 * The browser's items: a folder's own (`explorerItems`); in the Public Catalog folder, the
 * catalog's vendors first, or with `catalogPath` that catalog folder's contents.
 */
export function browserItems(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  docs: FolderDocuments | undefined,
  catalog: ExplorerCatalog,
  catalogPath: string | null,
): ExplorerItem[] {
  if (!isCatalogFolder(folder)) return explorerItems(folder, known, docs);
  if (catalogPath) return catalogFolderItems(catalog, catalogPath);
  return [
    ...catalogVendorItems(catalog),
    ...explorerItems(folder, known, docs),
  ];
}

/**
 * Where a catalog item is shown in full: a catalog folder's collection on the Catalog page (the
 * link the sidebar's catalog tree writes, `#home&collection=catalog&vendor=…&folder=…`), an
 * entry's own page.
 */
export function catalogItemHref(
  item: Extract<ExplorerItem, { kind: "catalog-folder" | "catalog-entry" }>,
): string {
  // DG-178: a design piece opens the Design shelf, where an administrator changes it.
  if (item.kind === "catalog-entry" && item.entry.vendor === DESIGN_VENDOR)
    return `#home${browserParams(
      browserNavigationState(DEFAULT_BROWSER_STATE, {
        collection: "catalog",
        folder: "",
        vendor: DESIGN_VENDOR,
      }),
    )}`;
  if (item.kind === "catalog-entry")
    return toHash({
      kind: "catalog",
      vendor: item.entry.vendor,
      entry: item.entry.slug,
    });
  const { id, vendor } = item.catalog;
  return `#home${browserParams(
    browserNavigationState(DEFAULT_BROWSER_STATE, {
      collection: "catalog",
      folder: vendor && id !== vendor ? id : "",
      vendor: vendor ?? id,
    }),
  )}`;
}

const NO_CATALOG: ExplorerCatalog = {
  roots: [],
  labels: {},
  folders: {},
  entries: new Map(),
  loaded: false,
  error: null,
};
const noCatalog = () => NO_CATALOG;
const subscribeToNothing = () => () => {};
const catalogState = (): ExplorerCatalog => catalogService.state();

/** The catalog while `shown`; otherwise nothing is loaded or polled. */
function useExplorerCatalog(shown: boolean): ExplorerCatalog {
  return useSyncExternalStore(
    shown ? catalogService.subscribe : subscribeToNothing,
    shown ? catalogState : noCatalog,
    shown ? catalogState : noCatalog,
  );
}

/** The browser's listing and its state, as the browser and the detail card read it. */
export interface BrowserListing {
  /** In the person's sort (`explorer-sort.ts`), the same in every layout and column. */
  items: ExplorerItem[];
  /** The catalog folder shown inside the Public Catalog folder, if one is. */
  catalogFolder: CatalogFolderItem | null;
  /** The catalog folders from the Public Catalog folder down to the one shown (`catalogTrail`). */
  catalogTrail: CatalogFolderItem[];
  loading: boolean;
  /** The listing failed and has nothing to show: the error's text. */
  error: string | null;
  failed: boolean;
  /** A retry, where one is the browser's to offer (a folder's documents). */
  retry: boolean;
  /** More documents can be loaded. */
  more: boolean;
  /**
   * DG-200: the catalog list's Entries and Vendor cells for a row; present when the listing
   * shows the catalog (vendors, catalog folders or entries), where the list swaps its Owner,
   * Created and Updated columns for them.
   */
  catalogRow?: (item: ExplorerItem) => CatalogRowFacts | null;
  /**
   * DG-202: present inside a vendor (or one of its folders), where the grid shows the entries as
   * icons: the vendor, the vendors the filter offers and their names, and the vendor's search.
   */
  catalogIcons?: CatalogIcons;
}

/** DG-202: what the grid's icon view of a vendor reads. */
export interface CatalogIcons {
  vendor: string;
  vendors: string[];
  labels: Readonly<Record<string, string>>;
  search: (query: string) => ExplorerItem[];
}

/**
 * `catalogPath`: which catalog folder's contents the Public Catalog folder shows; by default the
 * one the explorer shows (`catalogPath` in the store). The column view lists that folder's own
 * column with none.
 */
export function useBrowserListing(
  folder: ManagedFolder | null,
  known: readonly ManagedFolder[],
  catalogPath?: string | null,
): BrowserListing {
  const docs = useManagedNav((s) =>
    folder ? s.documents[folder.id] : undefined,
  );
  const catalogShown = folder !== null && isCatalogFolder(folder);
  const shownPath = useExplorer((s) => (catalogShown ? s.catalogPath : null));
  const path = !catalogShown
    ? null
    : catalogPath === undefined
      ? shownPath
      : catalogPath;
  const catalog = useExplorerCatalog(catalogShown);
  const sort = useExplorer((s) => s.sort);
  const selfId = useManagedSession()?.subject.id ?? null;
  // DG-178: the Document artwork folder lists the tenant's current pieces.
  const designVersion = useDesignOverrides().version;
  const items = useMemo(
    () =>
      folder
        ? sortExplorerItems(
            browserItems(folder, known, docs, catalog, path),
            sort,
            selfId,
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [folder, known, docs, catalog, path, sort, selfId, designVersion],
  );
  const trail = useMemo(() => catalogTrail(catalog, path), [catalog, path]);
  const catalogRow = useMemo(
    () =>
      items.some(
        (item) =>
          item.kind === "catalog-folder" || item.kind === "catalog-entry",
      )
        ? (item: ExplorerItem) => catalogRowFacts(catalog, item)
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [items, catalog, designVersion],
  );
  const iconVendor = catalogIconVendor(catalog, path);
  const catalogIcons = useMemo<CatalogIcons | undefined>(
    () =>
      iconVendor
        ? {
            vendor: iconVendor,
            vendors: [...catalogVendors(catalog)],
            labels: Object.fromEntries(
              [...catalogVendors(catalog)].map((id) => [
                id,
                catalogName(catalog, id),
              ]),
            ),
            search: (query) => catalogVendorSearch(catalog, iconVendor, query),
          }
        : undefined,
    [catalog, iconVendor],
  );
  if (path) {
    return {
      catalogRow,
      catalogIcons,
      items,
      catalogFolder: trail.at(-1) ?? null,
      catalogTrail: trail,
      loading: !catalog.loaded,
      error: catalog.error,
      failed: catalog.loaded && catalog.error !== null,
      retry: false,
      more: false,
    };
  }
  return {
    catalogRow,
    items,
    catalogFolder: null,
    catalogTrail: trail,
    loading:
      !docs || docs.status === "loading" || (catalogShown && !catalog.loaded),
    error: docs?.error ?? null,
    failed: docs?.status === "error",
    retry: true,
    more: hasMoreDocuments(docs),
  };
}
