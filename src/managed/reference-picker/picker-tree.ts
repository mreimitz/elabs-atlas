/**
 * The reference picker's tree is the side bar's tree (owner report 2026-11-06: "why can i not
 * simply have the same tree like i normally see on the left nav bar to pick from"): Personal,
 * Shared with me, Public and Catalog in the side bar's order, with its names, its folder nesting
 * and order (`nav-tree.ts`), built from the same navigation state (`managedNavStore`), so a
 * folder's documents load when it opens, as they do there. A picker offers its own kinds: every
 * folder shows, a document of another kind does not. A project or product folder is one item, as
 * in the side bar: it is the project's or product's file, and a product opens only to its
 * sub-products. The Catalog area lists the catalog's entries in its folder tree where the picker
 * offers entries.
 */
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { sharedFolderLabel, sharedFolderOwner } from "../areas";
import { isColleaguePersonalRoot } from "../areas";
import type { ManagedFolder } from "../guards";
import type { FolderListing } from "../library-collections";
import { isDraftListing } from "../library-collections";
import { NAV_LABELS } from "../nav-labels";
import {
  NAV_AREA_LABELS,
  NAV_AREAS,
  navChildFolders,
  navFolderDocuments,
  navSharedTops,
  type NavAreaId,
} from "../nav-tree";
import { isProfileFolder } from "../profile/profile-folder";
import { buildSharedTree, SHARED_TREE_LABELS } from "../shared-tree";
import type { SharedTreeNode } from "../shared-tree";
import type { FolderDocuments, ManagedNavState } from "../store";
import {
  catalogTree,
  KIND_DETAIL,
  PICKER_EMPTY,
  type CatalogLayout,
  type PartPick,
  type TreeNode,
  type TreeSection,
} from "./model";

/** The navigation state the picker's tree reads. */
export type PickerNav = Pick<
  ManagedNavState,
  "personal" | "shared" | "public" | "catalog" | "documents"
>;

export interface NavSectionOptions {
  /** The document kinds the picker offers; a folder always shows. */
  kinds: readonly string[];
  /** Every folder the navigation knows (`knownFolders`). */
  known: readonly ManagedFolder[];
  /**
   * The catalog's entries and layout, listed in the Catalog area; absent where the picker offers
   * no entry. `loaded`: the catalog's first load settled.
   */
  catalog?: {
    entries: readonly CatalogEntry[];
    layout?: CatalogLayout;
    loaded: boolean;
  };
  /** The Catalog's entries alone (a picker choosing an entry, or a catalog-only identity). */
  catalogOnly?: boolean;
}

const loadingRow = (id: string): TreeNode => ({
  id: `loading:${id}`,
  label: NAV_LABELS.loading,
  disabled: true,
});

const emptyRow = (id: string, label = PICKER_EMPTY): TreeNode => ({
  id: `empty:${id}`,
  label,
  disabled: true,
});

/** Whether a folder's documents may have more pages (the store's `hasMoreDocuments`). */
function hasMore(docs: FolderDocuments | undefined): boolean {
  return Boolean(docs && Object.values(docs.cursors).some(Boolean));
}

/** A document row: its pick, a library entry with its publication. */
function documentNode(doc: FolderListing): TreeNode {
  const pick: PartPick = {
    source: "ws",
    documentId: doc.id,
    title: doc.title,
    kind: doc.kind,
    ...(isDraftListing(doc) ? {} : { publicationId: doc.publicationId }),
  };
  return {
    id: `ws:${doc.id}`,
    label: doc.title,
    detail: KIND_DETAIL[doc.kind],
    pick,
  };
}

/** The picker's tree of the side bar's areas, built from the navigation state. */
export function navSections(
  nav: PickerNav,
  { kinds, known, catalog, catalogOnly = false }: NavSectionOptions,
): TreeSection[] {
  const offered = (doc: { kind: string }) => kinds.includes(doc.kind);

  /** A folder's status rows and its documents' rows, below its child folders. */
  const contents = (
    folder: ManagedFolder,
    folders: TreeNode[],
    empty: string | null,
  ): TreeNode[] => {
    const docs = nav.documents[folder.id];
    const listed = navFolderDocuments(folder, docs?.items ?? [])
      .filter(offered)
      .map(documentNode);
    const out = [...folders, ...listed];
    if (!docs || docs.status === "loading" || docs.status === "idle")
      out.push(loadingRow(folder.id));
    else if (docs.status === "error")
      out.push({
        id: `retry:${folder.id}`,
        label: NAV_LABELS.retry,
        ...(docs.error ? { detail: docs.error } : {}),
        action: { kind: "retry-documents", folderId: folder.id },
      });
    else if (hasMore(docs))
      out.push({
        id: `more:${folder.id}`,
        label: NAV_LABELS.moreDocuments,
        action: { kind: "more-documents", folderId: folder.id },
      });
    else if (out.length === 0 && empty !== null)
      out.push(emptyRow(folder.id, empty));
    return out;
  };

  /** A folder's row; a Shared top reads as the side bar's (its owner's avatar, where it lives). */
  const folderNode = (
    folder: ManagedFolder,
    shared = false,
    depth = 0,
  ): TreeNode => {
    const { name, from } = shared
      ? sharedFolderLabel(folder)
      : { name: folder.name, from: null };
    const owner = shared ? sharedFolderOwner(folder) : null;
    const below =
      depth > 24
        ? []
        : navChildFolders(folder, known).map((child) =>
            folderNode(child, false, depth + 1),
          );
    const base: TreeNode = {
      id: `folder:${folder.id}`,
      label: name,
      folderId: folder.id,
      glyph: { kind: "folder", folder },
      ...(from ? { hint: from } : {}),
      ...(owner
        ? {
            owner: { ...owner, personal: isColleaguePersonalRoot(folder) },
          }
        : {}),
      ...(folder.accessMode === "restricted" ? { restricted: true } : {}),
    };
    if (isProfileFolder(folder) && folder.profile) {
      // A project or product is one item: its file, and a product's sub-products below it.
      const { kind, documentId } = folder.profile;
      const pick: PartPick | undefined = offered({ kind })
        ? {
            source: "ws",
            documentId,
            title: folder.name,
            kind,
            ...(kind === "product"
              ? { catalog: folder.product?.catalog ?? null }
              : {}),
          }
        : undefined;
      return {
        ...base,
        ...(pick ? { pick, detail: KIND_DETAIL[kind] } : {}),
        ...(below.length > 0 ? { children: below } : {}),
        ...(!pick && below.length === 0 ? { disabled: true } : {}),
      };
    }
    return { ...base, children: contents(folder, below, PICKER_EMPTY) };
  };

  const statusRows = (
    area: NavAreaId,
    status: { status: string; error: string | null },
    ready: string,
  ): TreeNode[] =>
    status.status === "error"
      ? [
          {
            id: `retry:${area}`,
            label: NAV_LABELS.retry,
            ...(status.error ? { detail: status.error } : {}),
            action: { kind: "retry-area", area },
          },
        ]
      : status.status === "ready"
        ? [emptyRow(area, ready)]
        : [loadingRow(area)];

  const moreFolders = (area: NavAreaId, cursor: unknown): TreeNode[] =>
    cursor
      ? [
          {
            id: `more:${area}`,
            label: NAV_LABELS.moreFolders,
            action: { kind: "more-folders", area },
          },
        ]
      : [];

  const rootContents = (root: ManagedFolder, empty: string | null) =>
    contents(
      root,
      navChildFolders(root, known).map((child) => folderNode(child)),
      empty,
    );

  const personal = (): TreeNode[] => {
    const area =
      nav.personal.area?.status === "ready" ? nav.personal.area : null;
    if (area)
      return [
        ...rootContents(area.root, NAV_LABELS.personalEmpty),
        ...moreFolders("personal", area.cursor),
      ];
    if (nav.personal.status === "ready")
      return [emptyRow("personal", NAV_LABELS.personalPlaceholder)];
    return statusRows("personal", nav.personal, NAV_LABELS.personalEmpty);
  };

  const shared = (): TreeNode[] => {
    const tops = navSharedTops(nav.shared.folders, known);
    const tree = buildSharedTree(
      tops,
      nav.shared.arrangement ?? [],
      nav.shared.documents ?? [],
    );
    const sharedDocs = (list: readonly FolderListing[]) =>
      list.filter(offered).map(documentNode);
    const arranged = (node: SharedTreeNode, depth = 0): TreeNode => {
      const children = [
        ...(depth > 24
          ? []
          : node.children.map((child) => arranged(child, depth + 1))),
        ...node.items.map((item) => folderNode(item, true)),
        ...sharedDocs(node.documents),
      ];
      return {
        id: `arranged:${node.folder.id}`,
        label: node.folder.name,
        glyph: { kind: "folder", folder: {} },
        children:
          children.length > 0
            ? children
            : [
                emptyRow(
                  `arranged:${node.folder.id}`,
                  SHARED_TREE_LABELS.empty,
                ),
              ],
      };
    };
    const out: TreeNode[] = [];
    if (tree.everyone.length > 0 || tree.everyoneDocuments.length > 0)
      out.push({
        id: "group:everyone",
        label: SHARED_TREE_LABELS.everyone,
        glyph: { kind: "group" },
        children: [
          ...tree.everyone.map((item) => folderNode(item, true)),
          ...sharedDocs(tree.everyoneDocuments),
        ],
      });
    out.push(
      ...tree.folders.map((node) => arranged(node)),
      ...tree.top.map((item) => folderNode(item, true)),
      ...sharedDocs(tree.topDocuments),
    );
    if (nav.shared.status === "error")
      out.push(...statusRows("shared", nav.shared, NAV_LABELS.sharedEmpty));
    else if (nav.shared.status === "loading" || nav.shared.status === "idle")
      out.push(loadingRow("shared"));
    else if (out.length === 0 && !nav.shared.cursor)
      out.push(emptyRow("shared", NAV_LABELS.sharedEmpty));
    if (nav.shared.status === "ready")
      out.push(...moreFolders("shared", nav.shared.cursor));
    return out;
  };

  const publicArea = (): TreeNode[] => {
    const area = nav.public.area?.status === "ready" ? nav.public.area : null;
    if (area)
      return [
        ...rootContents(area.root, null),
        ...moreFolders("public", area.cursor),
      ];
    return statusRows("public", nav.public, NAV_LABELS.publicEmpty);
  };

  const catalogArea = (): TreeNode[] => {
    const entries = catalog ? catalogTree(catalog.entries, catalog.layout) : [];
    const waiting =
      catalog && !catalog.loaded ? [loadingRow("catalog-entries")] : [];
    if (catalogOnly)
      return entries.length > 0 || waiting.length > 0
        ? [...entries, ...waiting]
        : [emptyRow("catalog", NAV_LABELS.catalogEmpty)];
    const area = nav.catalog.area?.status === "ready" ? nav.catalog.area : null;
    if (area)
      return [
        ...entries,
        ...waiting,
        ...rootContents(area.root, null),
        ...moreFolders("catalog", area.cursor),
      ];
    return [
      ...entries,
      ...waiting,
      ...(nav.catalog.status === "ready" && entries.length > 0
        ? []
        : statusRows("catalog", nav.catalog, NAV_LABELS.catalogEmpty)),
    ];
  };

  const build: Record<NavAreaId, () => TreeNode[]> = {
    personal,
    shared,
    public: publicArea,
    catalog: catalogArea,
  };
  return (catalogOnly ? (["catalog"] as const) : NAV_AREAS).map((id) => ({
    id,
    label: NAV_AREA_LABELS[id],
    nodes: build[id](),
  }));
}

/**
 * The folder whose documents an open row shows: a folder row's (`…/folder:<id>`), or an area's
 * root for the area's own row (`section:<area>`), from `roots`.
 */
export function openFolderId(
  rowId: string,
  roots: Partial<Record<NavAreaId, string>>,
): string | null {
  const section = /^section:(personal|shared|public|catalog)$/.exec(rowId);
  if (section) return roots[section[1] as NavAreaId] ?? null;
  const folder = /(?:^|\/)folder:([^/]+)$/.exec(rowId);
  return folder ? folder[1]! : null;
}
