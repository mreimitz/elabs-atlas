/**
 * Pure mapping from the hosted sidebar's loaded data onto Home's collection pages (DG-111
 * step 2), and the client-side sidebar search over that same data. React-free. Hosted has no
 * server search route: the search only sees what the sidebar holds.
 *
 * Library kinds come from a document's kind and the Templates section's slot, never from a folder
 * name (DG-298, owner decision 2026-11-01): a component is any document of kind `component`,
 * wherever it lives (Public, the person's own, Shared); Public/Templates holds templates;
 * everything else holds diagrams. No folder makes a document a component any more: Personal has
 * no fixed folders (DG-297) and the former Public/Components is an ordinary folder under Assets.
 *
 * A folder's listing merges what the person may author (the two document views) with what they
 * may read as published (the library), so a reader sees a shared folder's published documents.
 */
import { naturalCompare } from "../spec/natural-order";
import type { EntryMatch } from "../spec/search-fields";
import type { SearchHit as ServerSearchHit } from "./guards";
import type {
  ManagedDocument,
  FolderSlot,
  ManagedFolder,
  PublishedDocumentItem,
} from "./guards";

/**
 * One document of a folder listing: the authoring entry when the person may author it, else the
 * library's published entry (all a reader sees). Each document is listed once.
 */
export type FolderListing = ManagedDocument | PublishedDocumentItem;

/** The authoring entry (it has a draft head); a library entry is read-only for the person. */
export function isDraftListing(doc: FolderListing): doc is ManagedDocument {
  return "headRevisionId" in doc;
}

/**
 * The merge rule of a folder listing: `current` (earlier pages) plus this folder's documents from
 * the authoring pages and the library page, each document once. An authoring entry wins: it
 * replaces a library entry of the same document, so someone who may author a published document
 * sees it once, as its draft. Order is kept: earlier pages first, then drafts, then the library.
 * Entries of other folders are dropped; the pages are already this folder's (both the document
 * views and the library are asked with `folderId`), so this only guards the listing.
 */
export function mergeFolderListing(
  folderId: string,
  current: readonly FolderListing[],
  drafts: readonly ManagedDocument[],
  published: readonly PublishedDocumentItem[],
): FolderListing[] {
  const out = [...current];
  const at = new Map(out.map((doc, index) => [doc.id, index]));
  for (const doc of drafts) {
    if (doc.folderId !== folderId) continue;
    const index = at.get(doc.id);
    if (index === undefined) {
      at.set(doc.id, out.length);
      out.push(doc);
    } else if (!isDraftListing(out[index]!)) out[index] = doc;
  }
  for (const doc of published)
    if (doc.folderId === folderId && !at.has(doc.id)) {
      at.set(doc.id, out.length);
      out.push(doc);
    }
  return out;
}

/** The library folders that back Home's Components and Templates pages. */
export type LibraryFolderName = "components" | "templates";

type Slotted = Pick<ManagedFolder, "id" | "parentId" | "slot">;

const SLOT_KIND: Partial<Record<FolderSlot, LibraryFolderName>> = {
  "public-templates": "templates",
};

/**
 * `templates` when this is Public/Templates, the one fixed library folder left (DG-298:
 * components are found by kind, not by a folder).
 */
export function libraryFolderKind(
  folder: Pick<ManagedFolder, "slot">,
): LibraryFolderName | null {
  return (folder.slot && SLOT_KIND[folder.slot]) ?? null;
}

/** The ID of the folder with this slot, if the caller can see it. */
export function slotFolderId(
  folders: readonly Pick<ManagedFolder, "id" | "slot">[],
  slot: FolderSlot,
): string | null {
  return folders.find((f) => f.slot === slot)?.id ?? null;
}

/**
 * What a new document in this folder is by default: its nearest fixed ancestor (or itself)
 * decides; Public/Templates and below make a template, everything else a diagram. A component
 * is what its entry point asks for ("New component…"), never what a folder says (DG-298).
 */
export function libraryRoleOf(
  folderId: string,
  folders: readonly Slotted[],
): "diagram" | "template" {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot)
      return libraryFolderKind(current) === "templates"
        ? "template"
        : "diagram";
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return "diagram";
}

function reachesRoot(
  folderId: string,
  folders: readonly Slotted[],
  rootSlots: readonly string[],
): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot && rootSlots.includes(current.slot)) return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * DG-315: whether `folderId` is the caller's Personal root (`personalRootId`) or below it, as far
 * as the loaded folders tell. The one "in Personal" check: the folder menus' `personal` set
 * (`actionsForFolder`), the File menu and the document page (`inPersonalTree`) all ask it.
 */
export function inPersonalFolder(
  folderId: string,
  personalRootId: string | null,
  folders: readonly Pick<ManagedFolder, "id" | "parentId">[],
): boolean {
  if (!personalRootId) return false;
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.id === personalRootId) return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/** Whether a folder is the Public root or below it, as far as the loaded folders tell. */
export function inPublicTree(
  folderId: string,
  folders: readonly Slotted[],
): boolean {
  return reachesRoot(folderId, folders, ["public-root"]);
}

/**
 * DG-315: whether a reader's menu offers Suggest changes… on a listed document: a library entry
 * (`draft` false: the person does not author it) in Public that they may copy. The suggestion is
 * made from their copy in Personal, to this document.
 */
export function readerSuggests(
  listing: { folderId: string },
  draft: boolean,
  copy: boolean,
  folders: readonly Slotted[],
): boolean {
  return !draft && copy && inPublicTree(listing.folderId, folders);
}

/**
 * Whether a folder is the Catalog root or below it (DG-299: Catalog is its own top-level area,
 * out of the Public tree), as far as the loaded folders tell.
 */
export function inCatalogArea(
  folderId: string,
  folders: readonly Slotted[],
): boolean {
  return reachesRoot(folderId, folders, ["catalog-root"]);
}

/**
 * Whether a folder is in a tree everyone signed in reads and whose folders their owners and
 * co-owners govern: Public or Catalog. These two areas share their rules (DG-134, DG-299).
 */
export function inOpenAreaTree(
  folderId: string,
  folders: readonly Slotted[],
): boolean {
  return reachesRoot(folderId, folders, ["public-root", "catalog-root"]);
}

/**
 * Whether a person co-owns a Public or Catalog folder (DG-134, DG-299): an ordinary (slotless) folder on the walk
 * from it up to the Public root lists them as owner. Owners recorded on the root or a fixed
 * folder count for nothing, as on the server (`server/managed/policy.mjs`); a walk that never
 * reaches the Public root proves nothing.
 */
export function coOwnsPublicFolder(
  subjectId: string | null,
  folderId: string,
  folders: readonly Pick<
    ManagedFolder,
    "id" | "parentId" | "slot" | "ownerIds"
  >[],
): boolean {
  if (!subjectId) return false;
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current = byId.get(folderId);
  let listed = false;
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot === "public-root" || current.slot === "catalog-root")
      return listed;
    if (current.slot === undefined && current.ownerIds.includes(subjectId))
      listed = true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * Whether a folder's people can be edited at all: never on a fixed folder. Who may edit them is
 * `managesFolder` (session.ts); inside Public only Co-owner is granted (DG-134).
 */
export function sharingOffered(folder: Pick<ManagedFolder, "slot">): boolean {
  return folder.slot === undefined;
}

/** Catalog folder editing (New folder) is offered to platform administrators only. */
export function catalogMenuOffered(administrator: boolean): boolean {
  return administrator;
}

type DocsByFolder = Readonly<
  Record<string, { items: readonly FolderListing[] } | undefined>
>;

const byTitle = (
  a: Pick<FolderListing, "title">,
  b: Pick<FolderListing, "title">,
) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });

/** Every loaded document the person can see, once each. */
export function allDocuments(documents: DocsByFolder): FolderListing[] {
  const seen = new Set<string>();
  const out: FolderListing[] = [];
  for (const entry of Object.values(documents))
    for (const doc of entry?.items ?? [])
      if (!seen.has(doc.id)) {
        seen.add(doc.id);
        out.push(doc);
      }
  return out;
}

/** Template documents: what the Templates folder holds. */
export function templateDocuments(
  documents: DocsByFolder,
  templatesFolder: string | null,
): FolderListing[] {
  if (templatesFolder === null) return [];
  return allDocuments(documents)
    .filter((d) => d.folderId === templatesFolder)
    .sort(byTitle);
}

/** The Home collection (DG-111 step 2) a readable hosted document is listed in. */
export type HostedCollectionKind = "diagram" | "component" | "template";

/**
 * Where hosted Home's collection pages list a document, as local mode files its workspace: a
 * component is any document of kind `component`, wherever it lives (DG-298: Public/Templates and
 * any Assets folder included); the Public/Templates tree holds the other templates; everything
 * else is a diagram. A document (kind `doc`) lists with the diagrams, or with the templates under
 * Public/Templates, never as a component. A catalog-entry document is in no collection (`null`).
 */
export function hostedCollectionKind(
  doc: Pick<ManagedDocument, "kind" | "folderId">,
  folders: readonly Slotted[],
): HostedCollectionKind | null {
  if (doc.kind === "catalog-entry") return null;
  if (doc.kind === "component") return "component";
  return libraryRoleOf(doc.folderId, folders) === "template"
    ? "template"
    : "diagram";
}

/**
 * The documents a folder's sidebar row lists. The Catalog area shows the catalog as its folder tree
 * only (owner decision 2026-10-12): its catalog files are the tree's source, edited on the catalog
 * page, not rows to open as diagrams or move to the Trash from the sidebar. GitHub #18: the rows
 * come by title in natural order ("2" before "10", case-blind), as the Explorer lists them. The
 * server pages a folder in the same order (DG-477: title, then id), so a first page is the folder's
 * first titles; this sort still merges the drafts and library pages into one order.
 */
export function sidebarDocuments<
  T extends Pick<FolderListing, "kind" | "title">,
>(folder: Pick<ManagedFolder, "slot">, docs: readonly T[]): readonly T[] {
  return (
    folder.slot === "catalog-root"
      ? docs.filter((doc) => doc.kind !== "catalog-entry")
      : [...docs]
  ).sort((a, b) => naturalCompare(a.title, b.title));
}

/** At most this many folders' documents load for a collection page (the sidebar search's bound). */
export const COLLECTION_FOLDER_LIMIT = 100;

/**
 * The folders whose first page of documents a collection page loads: the fixed folders first
 * (their pages must not fall outside the bound), then the other folders of the Public tree (DG-298:
 * Public's components live in ordinary folders under Assets, Templates and Examples), then every
 * other known folder, once each, at most `COLLECTION_FOLDER_LIMIT`. There is no server search by
 * kind, so a collection lists what these listings hold.
 */
export function collectionFolderIds(folders: readonly Slotted[]): string[] {
  const fixed = folders.filter((f) => f.slot !== undefined);
  // One walk per folder over one lookup, remembering each folder's answer.
  const byId = new Map(folders.map((f) => [f.id, f]));
  const known = new Map<string, boolean>();
  const publicOf = (start: Slotted): boolean => {
    const path: string[] = [];
    let current: Slotted | undefined = start;
    let answer = false;
    for (let depth = 0; current && depth < 64; depth += 1) {
      const cached = known.get(current.id);
      if (cached !== undefined) {
        answer = cached;
        break;
      }
      path.push(current.id);
      if (current.slot === "public-root" || current.slot === "catalog-root") {
        answer = true;
        break;
      }
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    for (const id of path) known.set(id, answer);
    return answer;
  };
  const inPublic = folders.filter(publicOf);
  const ids = new Set([...fixed, ...inPublic, ...folders].map((f) => f.id));
  return [...ids].slice(0, COLLECTION_FOLDER_LIMIT);
}

/**
 * The folder the hosted Create dialog starts in from a collection page's New menu, as local
 * mode's `initialForBrowse` picks a role's base folder: a Templates page entry in
 * Public/Templates for an administrator (only administrators create inside Public); everything
 * else at the Personal top (DG-297: Personal has no fixed folders). `null` before the Personal
 * area is ready (the dialog then uses Personal).
 */
export function hostedCreateFolder(
  requested: "diagram" | "component",
  collection: string,
  folders: readonly Pick<ManagedFolder, "id" | "slot">[],
  personalRootId: string | null,
  administrator = false,
): string | null {
  if (requested === "component") return personalRootId;
  if (collection === "templates" && administrator) {
    const templates = slotFolderId(folders, "public-templates");
    if (templates) return templates;
  }
  return personalRootId;
}

/**
 * What the hosted Create dialog preselects: `hostedCreateFolder` plus the role the entry point
 * asked for. Personal has no fixed folders (DG-297), so the folder cannot say "component";
 * "New component" and New on the Components page must carry it. `undefined` before the
 * Personal area is ready.
 */
export function hostedCreateInitial(
  requested: "diagram" | "component",
  collection: string,
  folders: readonly Pick<ManagedFolder, "id" | "slot">[],
  personalRootId: string | null,
  administrator = false,
): { folder: string; role: "diagram" | "component" } | undefined {
  const folder = hostedCreateFolder(
    requested,
    collection,
    folders,
    personalRootId,
    administrator,
  );
  if (!folder) return undefined;
  const component = requested === "component" || collection === "components";
  return { folder, role: component ? "component" : "diagram" };
}

export interface SearchHit {
  kind: "document" | "folder" | "catalog";
  /**
   * DG-136: `doc` for a Markdown document (DG-145 `image`, DG-256 `product`), so a result row can
   * show its own icon, also when the hit's folder is not loaded.
   */
  documentKind?: "doc" | "image" | "product";
  /**
   * DG-259: a product folder, or its product file, as a hit: what its icon is drawn from
   * (`ProfileGlyph`, the one product icon rule).
   */
  product?: {
    iconDocumentId: string | null;
    /** DG-311: a catalog entry its icon names (`defaults.icon`). */
    iconCatalog: string | null;
    catalog: string | null;
  };
  id: string;
  /** DG-111 step 6: a server full-text hit's evidence, rendered as local search rows do. */
  match?: EntryMatch;
  label: string;
  /** For a catalog hit `id` is the entry slug. Second line: the folder a document is in, or the vendor of a catalog entry. */
  detail: string;
}

export interface SearchInput {
  folders: readonly ManagedFolder[];
  documents: readonly FolderListing[];
  /**
   * DG-111 step 6: the server's full-text hits for this query. When present they are the
   * document results (authorized and matched by the server); titles of the loaded listings are
   * matched only while they are absent (the request is in flight or failed).
   */
  serverHits?: readonly ServerSearchHit[];
  catalog: readonly {
    name: string;
    slug: string;
    label: string;
    vendor: string;
  }[];
}

/** A server full-text hit's evidence in the shape local search rows render (`EntryMatch`). */
export function hitMatch(hit: ServerSearchHit): EntryMatch {
  return {
    titleMatch: hit.titleMatch,
    titleRanges: hit.titleRanges,
    reasons: hit.matches,
  };
}

export const SEARCH_RESULT_LIMIT = 50;

/** Words of a query: lower-cased, whitespace-split. A hit must contain every word. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Client-side hits over the loaded folders, documents and catalog entry names. */
export function searchManaged(
  query: string,
  { folders, documents, catalog, serverHits }: SearchInput,
): SearchHit[] {
  const words = searchWords(query);
  if (words.length === 0) return [];
  const matches = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((w) => lower.includes(w));
  };
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  const productOf = (
    folder: ManagedFolder | undefined,
    documentId?: string,
  ): Pick<SearchHit, "product"> =>
    folder?.product &&
    (documentId === undefined || folder.product.documentId === documentId)
      ? {
          product: {
            iconDocumentId: folder.product.iconDocumentId,
            iconCatalog: folder.product.iconCatalog,
            catalog: folder.product.catalog,
          },
        }
      : {};
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const hits: SearchHit[] = [];
  if (serverHits)
    for (const hit of serverHits)
      hits.push({
        kind: "document",
        ...(hit.kind === "doc" || hit.kind === "image" || hit.kind === "product"
          ? { documentKind: hit.kind }
          : {}),
        ...(hit.kind === "product" && hit.folderId
          ? productOf(folderById.get(hit.folderId), hit.id)
          : {}),
        id: hit.id,
        label: hit.title,
        detail: (hit.folderId && folderName.get(hit.folderId)) || "",
        match: hitMatch(hit),
      });
  else
    for (const doc of [...documents].sort(byTitle))
      if (matches(doc.title))
        hits.push({
          kind: "document",
          ...(doc.kind === "doc" ||
          doc.kind === "image" ||
          doc.kind === "product"
            ? { documentKind: doc.kind }
            : {}),
          ...(doc.kind === "product"
            ? productOf(folderById.get(doc.folderId), doc.id)
            : {}),
          id: doc.id,
          label: doc.title,
          detail: folderName.get(doc.folderId) ?? "",
        });
  for (const folder of [...folders].sort((a, b) =>
    a.name.localeCompare(b.name),
  ))
    if (matches(folder.name))
      hits.push({
        kind: "folder",
        ...productOf(folder),
        id: folder.id,
        label: folder.name,
        detail: "",
      });
  for (const entry of catalog)
    if (matches(`${entry.label} ${entry.name}`))
      hits.push({
        kind: "catalog",
        id: entry.slug,
        label: entry.label,
        detail: entry.vendor,
      });
  return hits.slice(0, SEARCH_RESULT_LIMIT);
}
