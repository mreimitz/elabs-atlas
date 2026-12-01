/** Shared read model and selectors for Home's grid and table. No document writes. */
import { SEARCH_MAX_PAGES, useFilterHits } from "../managed/full-text-search";
import { hitMatch } from "../managed/library-collections";
import type { SearchHit as ServerSearchHit } from "../managed/guards";
import { useEffect, useMemo } from "react";
import type { CatalogEntry } from "../catalog/catalog-entry";
import { useCatalog } from "../catalog/catalog-service";
import type { ManagedFolder } from "../managed/guards";
import {
  allDocuments,
  collectionFolderIds,
  hostedCollectionKind,
} from "../managed/library-collections";
import { folderLabel } from "../managed/managed-landing";
import { naturalCompare } from "../spec/natural-order";
import {
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
  type FolderListing,
  type LoadStatus,
} from "../managed/store";
import { useGateSession } from "../shell/sign-in-screen";
import { isManagedPath, managedPath } from "../state/managed-path";
import type { WorkspaceFile } from "../workspace/workspace-file";
import {
  matchEntry,
  normalizeText,
  queryWords,
  type EntryMatch,
  type MatchRange,
  type SearchEntry,
} from "../spec/search-fields";
import {
  type BrowseId,
  type OpenedItem,
  recentBrowseItems,
} from "./browser-history";
import {
  BROWSER_PAGE_SIZE,
  useBrowserState,
  type BrowserState,
} from "./browser-state";

export type BrowseKind = "diagram" | "component" | "template" | "catalog";
/**
 * The hosted kinds a result labels by their own kind instead of drawing as a diagram: a Markdown
 * document (DG-136), an Image asset (DG-145) and a product's file (DG-256, which opens its product
 * page).
 */
export type ItemAssetKind = "doc" | "image" | "product";
/** The item asset kind of a hosted document kind, if it has one. */
export const itemAssetKindOf = (kind: string): ItemAssetKind | null =>
  kind === "doc" || kind === "image" || kind === "product" ? kind : null;
interface BrowseBase {
  id: BrowseId;
  kind: BrowseKind;
  title: string;
  description: string;
}
export interface WorkspaceBrowseItem extends BrowseBase {
  source: "workspace";
  kind: "diagram" | "component" | "template";
  path: string;
  folder: string;
  /** When last edited, ms since the epoch; 0 when not known. */
  mtime: number;
  /** DG-154: when created, ms since the epoch; absent when not known. */
  created?: number;
  /**
   * DG-136: set to `doc` for a hosted Markdown document, DG-145 to `image` for an Image asset,
   * DG-256 to `product` for a product's file; each lists with the diagrams, never drawn as one.
   */
  assetKind?: ItemAssetKind;
  /** DG-111 step 6: a hosted document's server full-text evidence for the current query. */
  serverMatch?: EntryMatch;
  /** DG-482: its place in the search window's answer; Home lists the hits in that order. */
  serverRank?: number;
  thumbnail?: string;
  file: WorkspaceFile;
}
export interface CatalogBrowseItem extends BrowseBase {
  source: "catalog";
  kind: "catalog";
  vendor: string;
  /** The vendor's display name (`.folders.yaml` `labels`), else its id. */
  vendorLabel: string;
  capability?: string;
  icon: string;
  referenceId: string;
  catalog: CatalogEntry;
}
export type BrowseItem = WorkspaceBrowseItem | CatalogBrowseItem;

/**
 * A hosted Markdown document (DG-136), Image asset (DG-145) or product file (DG-256): listed and
 * labelled by its kind, never compiled as a diagram.
 */
export const isDocumentItem = (item: BrowseItem): boolean =>
  item.source === "workspace" && item.assetKind !== undefined;

/** The asset kind of a document item (`doc` when it has none). */
export const itemAssetKind = (item: BrowseItem): ItemAssetKind =>
  (item.source === "workspace" && item.assetKind) || "doc";

export type BrowserMatchField =
  | "title"
  | "fileName"
  | "folder"
  | "id"
  | "ref"
  | "boxTitle"
  | "subtitle"
  | "icon"
  | "description"
  | "name"
  | "vendor"
  | "alias"
  | "tag"
  | "capability";
export interface BrowserMatch {
  titleMatch: boolean;
  titleRanges?: MatchRange[];
  reasons?: { field: BrowserMatchField; text: string; ranges: MatchRange[] }[];
}
export interface BrowseHit {
  item: BrowseItem;
  match: BrowserMatch | null;
  openedAt?: number | null;
}
export interface BrowserResults {
  items: BrowseHit[];
  total: number;
  workspaceCount: number;
  catalogCount: number;
  folders: string[];
  page: number;
  pageCount: number;
}

const stemOf = (path: string) =>
  (path.split("/").pop() ?? path).replace(/\.ya?ml$/i, "");

/** The catalog's entries as the browser lists them (Lucide's plain icons are not products). */
export function catalogBrowseItems(
  catalogEntries: Iterable<CatalogEntry>,
  vendorLabels: Readonly<Record<string, string>> = {},
): CatalogBrowseItem[] {
  const catalog: CatalogBrowseItem[] = [];
  for (const entry of catalogEntries) {
    if (entry.vendor === "lucide") continue;
    catalog.push(catalogBrowseItem(entry, vendorLabels));
  }
  return catalog;
}

/** One catalog entry as the browser lists it (the explorer's detail card draws it the same). */
export function catalogBrowseItem(
  entry: CatalogEntry,
  vendorLabels: Readonly<Record<string, string>> = {},
): CatalogBrowseItem {
  return {
    id: `catalog:${entry.name}`,
    source: "catalog",
    kind: "catalog",
    title: entry.label,
    description: entry.description ?? "",
    vendor: entry.vendor,
    vendorLabel: vendorLabels[entry.vendor] ?? entry.vendor,
    capability: entry.capability,
    icon: entry.icon,
    referenceId: `catalog/${entry.name}`,
    catalog: entry,
  };
}

export interface HostedBrowseInput {
  /** The loaded folder listings (`managedNavStore` `documents`). */
  documents: Readonly<
    Record<string, { items: readonly FolderListing[] } | undefined>
  >;
  /** Every known folder (`knownFolders`). */
  folders: readonly ManagedFolder[];
  personalRootId: string | null;
}

/**
 * DG-111 step 2 ("One UI"): the hosted documents Home's collection pages list, as the items
 * the removed local workspace tree once gave, so the same grid, table, sort and preview drawer
 * show them. `source: "workspace"` means a document (not a catalog entry); its `path` is the
 * reserved managed path `openDoc` and `#m/doc/<id>` take, never shown as text. `folder` is where
 * hosted Home's cards already say a document lives (`folderLabel`). Listings carry no
 * description or thumbnail, so those stay empty. DG-154: a
 * listing's `createdAt` and `updatedAt` (DG-153, migration 031) are its created and last-edited
 * times; an older server's listing without them shows none.
 */
/** A contract `date-time` as ms since the epoch; 0 when absent or not a time. */
function listingTime(value: string | undefined): number {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

export function hostedBrowseItems({
  documents,
  folders,
  personalRootId,
}: HostedBrowseInput): WorkspaceBrowseItem[] {
  const items: WorkspaceBrowseItem[] = [];
  for (const doc of allDocuments(documents)) {
    const kind = hostedCollectionKind(doc, folders);
    if (!kind) continue;
    const path = managedPath(doc.id);
    const asset = itemAssetKindOf(doc.kind);
    items.push({
      id: `workspace:${path}`,
      source: "workspace",
      kind,
      ...(asset ? { assetKind: asset } : {}),
      title: doc.title,
      description: "",
      path,
      folder: folderLabel(doc.folderId, personalRootId, folders) ?? "",
      mtime: listingTime(doc.updatedAt),
      ...(listingTime(doc.createdAt)
        ? { created: listingTime(doc.createdAt) }
        : {}),
      file: {
        path,
        title: doc.title,
        kind: kind === "component" ? "component" : "diagram",
        mtime: 0,
        size: 0,
        hasThumb: false,
        // A hosted component is published once it has a publication to pin.
        ...(kind === "component"
          ? {
              componentState: doc.publicationId
                ? ("published" as const)
                : ("draft" as const),
            }
          : {}),
      },
    });
  }
  return items;
}

/**
 * DG-111 step 6: Home search over the server's full-text hits. Once the server answered the
 * query, its hits are the hosted documents (authorized and matched by the server, with their
 * evidence); a hit not among the loaded listings joins as an item of its own. `null` hits (the
 * request is pending or failed) keep the loaded items, which then match by title only.
 */
export function withServerHits(
  items: readonly WorkspaceBrowseItem[],
  hits: readonly ServerSearchHit[] | null,
  folders: HostedBrowseInput["folders"],
  personalRootId: string | null,
): WorkspaceBrowseItem[] {
  if (!hits) return [...items];
  const byPath = new Map(items.map((item) => [item.path, item]));
  const out: WorkspaceBrowseItem[] = [];
  for (const [serverRank, hit] of hits.entries()) {
    const path = managedPath(hit.id);
    const listed = byPath.get(path);
    if (listed) {
      out.push({ ...listed, serverMatch: hitMatch(hit), serverRank });
      continue;
    }
    const kind = hostedCollectionKind(
      { kind: hit.kind, folderId: hit.folderId ?? "" },
      folders,
    );
    if (!kind) continue;
    const asset = itemAssetKindOf(hit.kind);
    out.push({
      id: `workspace:${path}`,
      source: "workspace",
      kind,
      ...(asset ? { assetKind: asset } : {}),
      title: hit.title,
      description: "",
      path,
      folder:
        (hit.folderId && folderLabel(hit.folderId, personalRootId, folders)) ||
        "",
      mtime: 0,
      serverMatch: hitMatch(hit),
      serverRank,
      file: {
        path,
        title: hit.title,
        kind: kind === "component" ? "component" : "diagram",
        mtime: 0,
        size: 0,
        hasThumb: false,
      },
    });
  }
  return out;
}

function ranges(text: string, word: string): MatchRange[] {
  const chars = Array.from(text);
  let normalized = "";
  const offsets: number[] = [];
  let original = 0;
  for (const char of chars) {
    for (const folded of normalizeText(char)) {
      normalized += folded;
      offsets.push(original);
    }
    original += char.length;
  }
  const out: MatchRange[] = [];
  let from = 0;
  for (;;) {
    const at = normalized.indexOf(word, from);
    if (at < 0) break;
    const start = offsets[at] ?? 0;
    out.push({ start, end: (offsets[at + word.length - 1] ?? start) + 1 });
    from = at + Math.max(word.length, 1);
  }
  return out;
}

function catalogMatch(
  item: CatalogBrowseItem,
  words: readonly string[],
): BrowserMatch | null {
  const fields: { field: BrowserMatchField; text: string; weight: number }[] = [
    { field: "title", text: item.title, weight: 100 },
    { field: "name", text: item.catalog.name, weight: 90 },
    { field: "ref", text: item.referenceId, weight: 90 },
    { field: "vendor", text: item.vendorLabel, weight: 45 },
    ...item.catalog.aliases.map((text) => ({
      field: "alias" as const,
      text,
      weight: 75,
    })),
    ...item.catalog.tags.map((text) => ({
      field: "tag" as const,
      text,
      weight: 40,
    })),
    ...(item.capability
      ? [{ field: "capability" as const, text: item.capability, weight: 55 }]
      : []),
    ...(item.description
      ? [{ field: "description" as const, text: item.description, weight: 25 }]
      : []),
  ];
  const hits = fields
    .map((field) => ({
      ...field,
      words: words.flatMap((word, index) =>
        normalizeText(field.text).includes(word) ? [index] : [],
      ),
    }))
    .filter((field) => field.words.length > 0);
  const covered = new Set(
    hits.find((hit) => hit.field === "title")?.words ?? [],
  );
  if (new Set(hits.flatMap((hit) => hit.words)).size !== words.length)
    return null;
  const reasons: NonNullable<BrowserMatch["reasons"]> = [];
  while (covered.size < words.length) {
    const best = hits
      .filter((hit) => hit.words.some((index) => !covered.has(index)))
      .sort(
        (a, b) =>
          b.words.filter((index) => !covered.has(index)).length -
            a.words.filter((index) => !covered.has(index)).length ||
          b.weight - a.weight,
      )[0]!;
    reasons.push({
      field: best.field,
      text: best.text,
      ranges: words.flatMap((word) => ranges(best.text, word)),
    });
    best.words.forEach((index) => covered.add(index));
  }
  return {
    titleMatch: reasons.length === 0,
    titleRanges: words.flatMap((word) => ranges(item.title, word)),
    reasons,
  };
}

/** Unknown or empty documentation never advertises a reading action. */
export function hasBrowseDocumentation(item: BrowseItem): boolean {
  return item.source === "catalog"
    ? Boolean(item.catalog.documentation?.trim())
    : false;
}

/** A hosted document's name is its title: its reserved path is never searchable text. */
const nameOf = (item: WorkspaceBrowseItem) =>
  isManagedPath(item.path) ? item.title : stemOf(item.path);

/** What `matchEntry` reads of a listed document: its name, folder and title, no contents. */
function searchEntry(item: WorkspaceBrowseItem): SearchEntry {
  const hosted = isManagedPath(item.path);
  return {
    path: item.path,
    fileName: hosted ? item.title : (item.path.split("/").pop() ?? item.path),
    // No folder: `matchEntry` would otherwise offer the reserved path as a match.
    folder: hosted ? "" : item.folder,
    title: item.title,
    description: item.description,
    boxes: [],
  };
}

function score(item: BrowseItem, query: string, match: BrowserMatch): number {
  const needle = normalizeText(query.trim());
  const title = normalizeText(item.title);
  const identity = normalizeText(
    item.source === "workspace" ? nameOf(item) : item.catalog.name,
  );
  if (title === needle) return 1000;
  if (identity === needle) return 980;
  if (title.startsWith(needle)) return 900;
  if (identity.startsWith(needle)) return 880;
  if (match.titleMatch) return 800;
  if (match.titleRanges?.length) return 700;
  const reason = match.reasons?.[0]?.field;
  return reason === "name" || reason === "fileName" || reason === "alias"
    ? 600
    : reason === "id" || reason === "ref"
      ? 500
      : reason === "description"
        ? 200
        : 300;
}

/** Accent-folded AND search, with explanations from the existing workspace content index. */
export function searchBrowseItems(
  items: readonly BrowseItem[],
  query: string,
): BrowseHit[] {
  const words = queryWords(query);
  if (words.length === 0) return items.map((item) => ({ item, match: null }));
  return items
    .flatMap((item) => {
      const match: BrowserMatch | null =
        item.source === "workspace"
          ? (item.serverMatch ??
            (matchEntry(
              searchEntry(item),
              item.folder.split("/").filter(Boolean),
              words,
            ) as EntryMatch | null))
          : catalogMatch(item, words);
      return match ? [{ item, match }] : [];
    })
    .sort(
      (a, b) =>
        (a.item.source === "workspace" ? 0 : 1) -
          (b.item.source === "workspace" ? 0 : 1) ||
        // DG-482: the search window's order for its hits (only they carry a rank).
        // An unranked item never ties the top hit.
        (a.item.source === "workspace"
          ? (a.item.serverRank ?? Number.MAX_SAFE_INTEGER)
          : 0) -
          (b.item.source === "workspace"
            ? (b.item.serverRank ?? Number.MAX_SAFE_INTEGER)
            : 0) ||
        score(b.item, query, b.match!) - score(a.item, query, a.match!) ||
        naturalCompare(a.item.title, b.item.title),
    );
}

function inCollection(
  item: BrowseItem,
  collection: BrowserState["collection"],
): boolean {
  // Owner round 4: Recent is the documents a person worked in, never a catalog entry or a
  // template.
  if (collection === "recent")
    return item.source === "workspace" && item.kind !== "template";
  return collection === "catalog"
    ? item.source === "catalog"
    : item.source === "workspace" && item.kind === collection.slice(0, -1);
}

/** A page of at most 48; all counts refer to the filtered result set, not the page. */
export function browseResults(
  items: readonly BrowseItem[],
  state: BrowserState,
  history: readonly OpenedItem[],
  folderPaths: readonly string[] = [],
  /** Catalog group roots (`.folders.yaml` `roots`): group id → the vendors it holds. */
  vendorGroups: Readonly<Record<string, readonly string[]>> = {},
): BrowserResults {
  const searching = queryWords(state.query).length > 0;
  const recent = !searching && state.collection === "recent";
  const opened = recentBrowseItems(items, history);
  const times = new Map(
    opened.map(({ item, openedAt }) => [item.id, openedAt]),
  );
  const source = recent ? opened.map(({ item }) => item) : items;
  const baseFolder =
    state.folder ||
    (state.collection === "components"
      ? "components"
      : state.collection === "templates"
        ? "templates"
        : "");
  const filtered = source.filter(
    (item) =>
      inCollection(item, state.collection) &&
      (item.source !== "catalog" ||
        !state.vendor ||
        item.vendor === state.vendor ||
        (Object.hasOwn(vendorGroups, state.vendor) &&
          vendorGroups[state.vendor]!.includes(item.vendor))) &&
      (item.source !== "catalog" ||
        !state.folder ||
        item.catalog.folder === state.folder ||
        item.catalog.folder?.startsWith(`${state.folder}/`)) &&
      (item.source !== "catalog" ||
        !state.catalogKind ||
        item.catalog.kind === state.catalogKind) &&
      (item.source !== "catalog" ||
        !state.tag ||
        item.catalog.tags.includes(state.tag)) &&
      (item.source !== "catalog" || !state.curated || item.catalog.curated) &&
      // A hosted document's collection is its kind (`hostedCollectionKind`), not a path prefix.
      (item.source !== "workspace" ||
        isManagedPath(item.path) ||
        !baseFolder ||
        item.folder === baseFolder ||
        item.folder.startsWith(`${baseFolder}/`)) &&
      (item.source !== "workspace" ||
        searching ||
        recent ||
        !state.folder ||
        item.folder === state.folder),
  );
  const hits = searching
    ? searchBrowseItems(filtered, state.query)
    : filtered.map((item) => ({ item, match: null }));
  if (!searching && !recent) {
    // DG-477: titles in the server's A to Z order (natural, case-blind), so a page of a busy
    // folder lists as the server paged it: "Order 2" before "Order 10".
    hits.sort((a, b) =>
      state.sort === "modified" &&
      a.item.source === "workspace" &&
      b.item.source === "workspace"
        ? b.item.mtime - a.item.mtime ||
          naturalCompare(a.item.title, b.item.title)
        : naturalCompare(a.item.title, b.item.title),
    );
  }
  const pageCount = Math.max(1, Math.ceil(hits.length / BROWSER_PAGE_SIZE));
  const page = Math.min(Math.max(1, state.page), pageCount);
  const pageItems = hits
    .slice((page - 1) * BROWSER_PAGE_SIZE, page * BROWSER_PAGE_SIZE)
    .map((hit) => ({
      ...hit,
      ...(times.has(hit.item.id) ? { openedAt: times.get(hit.item.id) } : {}),
    }));
  const allowedFolder = (path: string) =>
    state.collection === "components"
      ? path.startsWith("components/")
      : state.collection === "templates"
        ? path.startsWith("templates/")
        : path !== "components" &&
          !path.startsWith("components/") &&
          path !== "templates" &&
          !path.startsWith("templates/") &&
          path !== "_trash" &&
          !path.startsWith("_trash/");
  const folders =
    state.collection === "catalog" || state.collection === "recent"
      ? []
      : [
          ...new Set(
            [
              ...folderPaths,
              ...items
                .filter(
                  (item): item is WorkspaceBrowseItem =>
                    item.source === "workspace" &&
                    !isManagedPath(item.path) &&
                    inCollection(item, state.collection),
                )
                .map((item) => item.folder),
            ]
              .filter(
                (folder) =>
                  allowedFolder(folder) &&
                  folder.startsWith(baseFolder ? `${baseFolder}/` : ""),
              )
              .map(
                (folder) =>
                  folder
                    .slice(baseFolder ? baseFolder.length + 1 : 0)
                    .split("/")[0],
              )
              .filter((name): name is string => Boolean(name))
              .map((name) => (baseFolder ? `${baseFolder}/${name}` : name)),
          ),
        ].sort((a, b) => a.localeCompare(b));
  return {
    items: pageItems,
    total: hits.length,
    workspaceCount: hits.filter((hit) => hit.item.source === "workspace")
      .length,
    catalogCount: hits.filter((hit) => hit.item.source === "catalog").length,
    folders,
    page,
    pageCount,
  };
}

export interface CatalogShelf {
  vendor: string;
  label: string;
  count: number;
  curatedCount: number;
  /** The shelf's rail: curated and described entries first, then by name. */
  top: CatalogBrowseItem[];
}

const shelfRank = (item: CatalogBrowseItem) =>
  (item.catalog.curated ? 0 : 2) + (item.description ? 0 : 1);

/**
 * DG-84: the catalog root, one shelf per vendor; parts ride with their vendor. `order` is the
 * `.folders.yaml` display order (the roots' vendors, flattened); vendors it does not name follow,
 * largest first.
 */
export function catalogShelves(
  items: readonly BrowseItem[],
  railSize = 6,
  order: readonly string[] = [],
): CatalogShelf[] {
  const rank = new Map(order.map((vendor, index) => [vendor, index]));
  const position = (vendor: string) => rank.get(vendor) ?? order.length;
  const byVendor = new Map<string, CatalogBrowseItem[]>();
  for (const item of items) {
    if (item.source !== "catalog") continue;
    const list = byVendor.get(item.vendor);
    if (list) list.push(item);
    else byVendor.set(item.vendor, [item]);
  }
  return [...byVendor]
    .map(([vendor, entries]) => ({
      vendor,
      label: entries[0]?.vendorLabel ?? vendor,
      count: entries.length,
      curatedCount: entries.filter((item) => item.catalog.curated).length,
      top: [...entries]
        .sort(
          (a, b) =>
            shelfRank(a) - shelfRank(b) || a.title.localeCompare(b.title),
        )
        .slice(0, railSize),
    }))
    .sort(
      (a, b) =>
        position(a.vendor) - position(b.vendor) ||
        b.count - a.count ||
        a.vendor.localeCompare(b.vendor),
    );
}

const settled = (status: LoadStatus | undefined) =>
  status === "ready" || status === "error";

/**
 * DG-482 (owner decision 2026-12-01): the hits the Home library filter narrows by, the search
 * window's answer read up to four pages of 50 (the tree filter reads one).
 */
export function useHomeSearchHits(
  query: string,
  enabled: boolean,
  client?: NonNullable<Parameters<typeof useFilterHits>[2]>["client"],
): readonly ServerSearchHit[] | null {
  return useFilterHits(query, enabled, { pages: SEARCH_MAX_PAGES, client });
}

/**
 * DG-111 step 2: a hosted session's documents, from the managed server's folder listings (the
 * loaders the sidebar uses). A collection page loads the Personal and Shared areas, the folder
 * index, and the first page of every known folder (bounded, library folders first); the catalog
 * collection loads none of them. `loaded` once every one of those answered (or failed).
 */
function useHostedDocuments(enabled: boolean): {
  items: WorkspaceBrowseItem[];
  loaded: boolean;
} {
  const { collection, query } = useBrowserState();
  const wanted = enabled && collection !== "catalog";
  const known = useKnownFolders();
  const documents = useManagedNav((state) => state.documents);
  const personal = useManagedNav((state) => state.personal);
  const sharedStatus = useManagedNav((state) => state.shared.status);
  const indexStatus = useManagedNav((state) => state.index.status);
  const targets = useMemo(() => collectionFolderIds(known), [known]);
  useEffect(() => {
    if (!wanted) return;
    const state = managedNavStore.get();
    if (state.personal.status === "idle") void managedNavActions.loadPersonal();
    if (state.shared.status === "idle") void managedNavActions.loadShared();
    void managedNavActions.loadIndex();
    for (const id of targets)
      if (!state.documents[id])
        void managedNavActions.loadDocuments(id, false, { background: true });
  }, [wanted, targets]);
  const rootId =
    personal.area?.status === "ready" ? personal.area.root.id : null;
  // DG-482 (owner decision 2026-12-01): Home search reads the search window's answer, its
  // hits in its order; loaded titles stand in while it is pending or failed.
  const serverHits = useHomeSearchHits(query, enabled);
  const items = useMemo(
    () =>
      enabled
        ? withServerHits(
            hostedBrowseItems({
              documents,
              folders: known,
              personalRootId: rootId,
            }),
            serverHits,
            known,
            rootId,
          )
        : [],
    [enabled, documents, known, rootId, serverHits],
  );
  return {
    items,
    loaded:
      settled(personal.status) &&
      settled(sharedStatus) &&
      indexStatus !== "loading" &&
      targets.every((id) => settled(documents[id]?.status)),
  };
}

const NO_FOLDERS: readonly string[] = [];

export function useBrowserItems(): {
  items: BrowseItem[];
  folders: readonly string[];
  /** The hosted listings answered. */
  documentsLoaded: boolean;
  catalogLoaded: boolean;
  catalogLive: boolean;
  catalogError: string | null;
  catalogProblems: readonly string[];
} {
  const catalog = useCatalog();
  // Data-source selection (DG-111 step 2): a hosted session lists the managed server's
  // documents. It has no file contents to index, so its search matches titles and folders.
  const hosted = useGateSession() !== null;
  const hostedDocuments = useHostedDocuments(hosted);
  const items = useMemo(
    () => [
      ...(hosted ? hostedDocuments.items : []),
      ...catalogBrowseItems(catalog.entries.values(), catalog.labels),
    ],
    [hosted, hostedDocuments.items, catalog.entries, catalog.labels],
  );
  return {
    items,
    folders: NO_FOLDERS,
    documentsLoaded: hosted && hostedDocuments.loaded,
    catalogLoaded: catalog.loaded,
    catalogLive: catalog.live,
    catalogError: catalog.error,
    catalogProblems: catalog.problems,
  };
}
