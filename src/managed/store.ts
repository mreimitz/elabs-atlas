/**
 * Managed navigation state: the Personal, Shared and Public areas, the expanded folders, and the
 * documents of each opened folder. Everything is loaded on demand, page by page, and kept in
 * memory only. Nothing here talks to the local workspace stores.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  createManagedClient,
  isAbort,
  isInvalidCursor,
  isManagedApiError,
  managedErrorMessage,
  type DocumentView,
  type ManagedClient,
} from "./client";
import {
  endpointAreaSource,
  type ManagedAreaSource,
  type PersonalArea,
  type CatalogArea,
  type PublicArea,
} from "./areas";
import type {
  ManagedFolder,
  Page,
  PublishedDocumentItem,
  SharedArrangementFolder,
  SharedPlacement,
} from "./guards";
import { afterArrangementDelete, type SharedDocumentItem } from "./shared-tree";
import {
  inPersonalFolder,
  isDraftListing,
  mergeFolderListing,
  type FolderListing,
} from "./library-collections";
import { createListingLimit } from "./listing-limit";
import { clearPageCache } from "./page-cache";

export { isDraftListing, type FolderListing };

export const DOCUMENT_PAGE_LIMIT = 50;
/** One library page of a folder (the contract's maximum). */
export const LIBRARY_PAGE_LIMIT = 100;
const VIEWS: readonly DocumentView[] = ["shared-drafts", "mine"];

/**
 * Where a folder's documents come from: the two authoring views (`shared-drafts`, `mine`) list
 * what the caller may author; the library lists what the caller may read as published, which is
 * all a reader sees.
 */
export type ListingSource = DocumentView | "library";
const SOURCES: readonly ListingSource[] = [...VIEWS, "library"];

export type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface FolderDocuments {
  status: LoadStatus;
  error: string | null;
  items: FolderListing[];
  /** Per source: `undefined` before the first page, `null` when exhausted. */
  cursors: Record<ListingSource, string | null | undefined>;
}

const noCursors = (): FolderDocuments["cursors"] => ({
  mine: undefined,
  "shared-drafts": undefined,
  library: undefined,
});

/**
 * No answer, or a server failure (5xx, also the development proxy's bare 500 when a connection
 * drops): worth asking once more. A refusal (4xx, such as a stale cursor) and an answer that
 * failed its contract check are final.
 */
function transientFailure(error: unknown): boolean {
  return (
    !isAbort(error) &&
    isManagedApiError(error) &&
    error.code !== "invalid-response" &&
    (error.status === 0 || error.status >= 500)
  );
}

/**
 * One library page of `folderId`: the server lists only that folder's published documents
 * (`listLibrary?folderId`), so a folder never pages through other folders' publications.
 * Asked once more after a transient failure, so one dropped request does not fail the folder.
 */
function libraryPage(
  folderId: string,
  cursor: string | null,
): Promise<Page<PublishedDocumentItem>> {
  const ask = () =>
    client.listLibrary({ folderId, cursor, limit: LIBRARY_PAGE_LIMIT });
  return ask().catch((error: unknown) => {
    if (!transientFailure(error)) throw error;
    return ask();
  });
}

export interface ManagedNavState {
  personal: {
    status: LoadStatus;
    area: PersonalArea | null;
    error: string | null;
  };
  shared: {
    status: LoadStatus;
    error: string | null;
    folders: ManagedFolder[];
    cursor: string | null | undefined;
    /** DG-300: the person's own folders in Shared with me (only they read them). */
    arrangement: SharedArrangementFolder[];
    /** DG-301: single diagrams and documents shared with the person on their own. */
    documents?: SharedDocumentItem[];
  };
  /** The Public area (DG-126): its root and fixed children, once loaded. */
  public: {
    status: LoadStatus;
    area: PublicArea | null;
    error: string | null;
  };
  /** The Catalog area (DG-299): its root and first page of children, once loaded. */
  catalog: {
    status: LoadStatus;
    area: CatalogArea | null;
    error: string | null;
  };
  /**
   * Readable folders at any depth (`GET /api/v1/folders`), loaded once on the first folder
   * expansion when the area lists carry only their top level. Supplies lazy subfolders.
   */
  index: {
    status: LoadStatus;
    error: string | null;
    folders: ManagedFolder[];
  };
  expanded: ReadonlySet<string>;
  documents: Readonly<Record<string, FolderDocuments>>;
}

/** At most this many index pages (of 100) per load; the index is a convenience, not a scan. */
export const INDEX_PAGE_CAP = 20;

const initial = (): ManagedNavState => ({
  personal: { status: "idle", area: null, error: null },
  shared: {
    status: "idle",
    error: null,
    folders: [],
    cursor: undefined,
    arrangement: [],
    documents: [],
  },
  public: { status: "idle", area: null, error: null },
  catalog: { status: "idle", area: null, error: null },
  index: { status: "idle", error: null, folders: [] },
  expanded: new Set(),
  documents: {},
});

/** Every folder the navigation knows, once each (areas first, then the index). */
export function knownFolders(state: ManagedNavState): ManagedFolder[] {
  const area =
    state.personal.area?.status === "ready" ? state.personal.area : null;
  const publicArea =
    state.public.area?.status === "ready" ? state.public.area : null;
  const catalogArea =
    state.catalog.area?.status === "ready" ? state.catalog.area : null;
  const all = [
    ...(area ? [area.root, ...area.folders] : []),
    ...state.shared.folders,
    ...(publicArea ? [publicArea.root, ...publicArea.folders] : []),
    ...(catalogArea ? [catalogArea.root, ...catalogArea.folders] : []),
    ...state.index.folders,
  ];
  const seen = new Set<string>();
  return all.filter((folder) => {
    if (seen.has(folder.id)) return false;
    seen.add(folder.id);
    return true;
  });
}

let knownCache: { state: ManagedNavState; folders: ManagedFolder[] } | null =
  null;
/** `knownFolders` for the current state, stable between renders. */
export function useKnownFolders(): ManagedFolder[] {
  return useManagedNav((state) => {
    if (knownCache?.state !== state)
      knownCache = { state, folders: knownFolders(state) };
    return knownCache.folders;
  });
}

/**
 * Where a new item goes when no folder was asked for (DG-297: Personal has no fixed folders, any
 * kind may sit at the top): the Personal root; `null` before the Personal area is ready.
 */
export function personalDefaultFolder(state: ManagedNavState): string | null {
  const area = state.personal.area;
  if (area?.status !== "ready") return null;
  return area.root.id;
}

/** Whether a folder belongs to the caller's own Personal tree (as far as it is loaded). */
export function inPersonalTree(
  state: ManagedNavState,
  folderId: string,
): boolean {
  const area = state.personal.area;
  if (area?.status !== "ready") return false;
  return inPersonalFolder(folderId, area.root.id, knownFolders(state));
}

export const managedNavStore = createStore<ManagedNavState>(initial());

let client: ManagedClient = createManagedClient();
let source: ManagedAreaSource = endpointAreaSource(client);

/** The one client the managed UI uses. */
export function managedClient(): ManagedClient {
  return client;
}

/** Test and future-endpoint seam: swap the client and/or the area source, and start over. */
export function configureManaged(next: {
  client?: ManagedClient;
  source?: ManagedAreaSource;
}): void {
  if (next.client) client = next.client;
  // DG-338: answers another client gave are not this one's.
  clearPageCache();
  source = next.source ?? endpointAreaSource(client);
  continued.clear();
  listingLimit = createListingLimit(FOLDER_LISTING_CONCURRENCY);
  managedNavStore.set(initial());
}

export function useManagedNav<T>(select: (state: ManagedNavState) => T): T {
  return useSyncExternalStore(
    managedNavStore.subscribe,
    () => select(managedNavStore.get()),
    () => select(managedNavStore.get()),
  );
}

/**
 * Each folder's latest listing request: an answer to an older one is dropped, so a background
 * re-read never overwrites a load the person started after it.
 */
const listingRequests = new Map<string, number>();
const nextListingRequest = (folderId: string): number => {
  const request = (listingRequests.get(folderId) ?? 0) + 1;
  listingRequests.set(folderId, request);
  return request;
};
const isLatestListing = (folderId: string, request: number): boolean =>
  listingRequests.get(folderId) === request;
/** Folders shown past their first page ("Load more"): a re-read would drop those pages. */
const continued = new Set<string>();

/**
 * At most this many folder listings (each three requests) run at once; the rest wait in line,
 * what the person asked for first (`listing-limit.ts`).
 */
export const FOLDER_LISTING_CONCURRENCY = 4;
let listingLimit = createListingLimit(FOLDER_LISTING_CONCURRENCY);

/** How a folder's documents are asked for: a background load waits behind direct ones. */
export interface LoadOptions {
  /** A bulk load (a collection page, a search, completions, a refresh), not a folder opened. */
  background?: boolean;
}

/**
 * `readListing` once a listing slot is free; `null` when a newer request for the folder
 * replaced this one while it waited, so a superseded listing never asks the server.
 */
function limitedListing(
  folderId: string,
  request: number,
  background: boolean,
  cursors: FolderDocuments["cursors"],
  previous: readonly FolderListing[],
): Promise<Pick<FolderDocuments, "items" | "cursors"> | null> {
  return listingLimit.run(
    () =>
      isLatestListing(folderId, request)
        ? readListing(folderId, cursors, previous)
        : Promise.resolve(null),
    { background, key: folderId },
  );
}

/** One page of each source that still has a cursor, merged after `previous`. */
async function readListing(
  folderId: string,
  cursors: FolderDocuments["cursors"],
  previous: readonly FolderListing[],
): Promise<Pick<FolderDocuments, "items" | "cursors">> {
  const next = { ...cursors };
  const views = VIEWS.filter((view) => next[view] !== null);
  const [pages, library] = await Promise.all([
    Promise.all(
      views.map((view) =>
        managedClient().listDocuments({
          view,
          folderId,
          cursor: next[view] ?? null,
          limit: DOCUMENT_PAGE_LIMIT,
        }),
      ),
    ),
    next.library === null ? null : libraryPage(folderId, next.library ?? null),
  ]);
  views.forEach((view, index) => {
    next[view] = pages[index]!.nextCursor;
  });
  if (library) next.library = library.nextCursor;
  const items = mergeFolderListing(
    folderId,
    previous,
    pages.flatMap((page) => page.items),
    library?.items ?? [],
  );
  return { items, cursors: next };
}

function setDocs(folderId: string, patch: Partial<FolderDocuments>) {
  managedNavStore.set((state) => {
    const current: FolderDocuments = state.documents[folderId] ?? {
      status: "idle",
      error: null,
      items: [],
      cursors: noCursors(),
    };
    return {
      documents: { ...state.documents, [folderId]: { ...current, ...patch } },
    };
  });
}

export const managedNavActions = {
  async loadPersonal(): Promise<void> {
    const { personal } = managedNavStore.get();
    if (personal.status === "loading") return;
    managedNavStore.set({
      personal: { status: "loading", area: personal.area, error: null },
    });
    try {
      const area = await source.personal();
      managedNavStore.set({ personal: { status: "ready", area, error: null } });
    } catch (error) {
      managedNavStore.set({
        personal: {
          status: "error",
          area: null,
          error: managedErrorMessage(error),
        },
      });
    }
  },

  /** The Public area; none when the source has no Public read. */
  async loadPublic(): Promise<void> {
    const current = managedNavStore.get().public;
    if (current.status === "loading") return;
    if (!source.public) {
      managedNavStore.set({
        public: { status: "ready", area: { status: "absent" }, error: null },
      });
      return;
    }
    managedNavStore.set({
      public: { status: "loading", area: current.area, error: null },
    });
    try {
      const area = await source.public();
      managedNavStore.set({ public: { status: "ready", area, error: null } });
    } catch (error) {
      managedNavStore.set({
        public: {
          status: "error",
          area: null,
          error: managedErrorMessage(error),
        },
      });
    }
  },

  /** The next page of the Public root's children. */
  async loadMorePublic(): Promise<void> {
    const area = managedNavStore.get().public.area;
    if (area?.status !== "ready" || !area.cursor || !source.publicChildren)
      return;
    try {
      const page = await source.publicChildren(area.cursor);
      managedNavStore.set((state) => {
        const current = state.public.area;
        if (current?.status !== "ready") return {};
        const seen = new Set(current.folders.map((f) => f.id));
        return {
          public: {
            ...state.public,
            area: {
              ...current,
              folders: [
                ...current.folders,
                ...page.items.filter((f) => !seen.has(f.id)),
              ],
              cursor: page.nextCursor,
            },
          },
        };
      });
    } catch (error) {
      if (isAbort(error)) return;
      managedNavStore.set((state) => ({
        public: {
          ...state.public,
          error: managedErrorMessage(error),
          ...(isInvalidCursor(error) ? { status: "error" as const } : {}),
        },
      }));
    }
  },

  /** The Catalog area (DG-299); none when the source has no Catalog read. */
  async loadCatalog(): Promise<void> {
    const current = managedNavStore.get().catalog;
    if (current.status === "loading") return;
    if (!source.catalog) {
      managedNavStore.set({
        catalog: { status: "ready", area: { status: "absent" }, error: null },
      });
      return;
    }
    managedNavStore.set({
      catalog: { status: "loading", area: current.area, error: null },
    });
    try {
      const area = await source.catalog();
      managedNavStore.set({ catalog: { status: "ready", area, error: null } });
    } catch (error) {
      managedNavStore.set({
        catalog: {
          status: "error",
          area: null,
          error: managedErrorMessage(error),
        },
      });
    }
  },

  /** The next page of the Catalog root's children. */
  async loadMoreCatalog(): Promise<void> {
    const area = managedNavStore.get().catalog.area;
    if (area?.status !== "ready" || !area.cursor || !source.catalogChildren)
      return;
    try {
      const page = await source.catalogChildren(area.cursor);
      managedNavStore.set((state) => {
        const current = state.catalog.area;
        if (current?.status !== "ready") return {};
        const seen = new Set(current.folders.map((f) => f.id));
        return {
          catalog: {
            ...state.catalog,
            area: {
              ...current,
              folders: [
                ...current.folders,
                ...page.items.filter((f) => !seen.has(f.id)),
              ],
              cursor: page.nextCursor,
            },
          },
        };
      });
    } catch (error) {
      if (isAbort(error)) return;
      managedNavStore.set((state) => ({
        catalog: {
          ...state.catalog,
          error: managedErrorMessage(error),
          ...(isInvalidCursor(error) ? { status: "error" as const } : {}),
        },
      }));
    }
  },

  /** First page, or the next one when `more`. */
  async loadShared(more = false): Promise<void> {
    const { shared } = managedNavStore.get();
    if (shared.status === "loading") return;
    if (more && !shared.cursor) return;
    const cursor = more ? (shared.cursor ?? null) : null;
    managedNavStore.set({
      shared: {
        ...shared,
        status: "loading",
        error: null,
        ...(more ? {} : { folders: [] }),
      },
    });
    try {
      // DG-300: the first page comes with the person's own folders, so each item is drawn
      // where they placed it.
      const [page, arrangement, documents] = await Promise.all([
        source.sharedFolders(cursor),
        // A failed read of them keeps the order already shown; it never fails the listing.
        more || !source.sharedArrangement
          ? undefined
          : source.sharedArrangement().catch(() => undefined),
        // DG-301: likewise the single items shared on their own, read with the first page.
        more || !source.sharedDocuments
          ? undefined
          : source.sharedDocuments().catch(() => undefined),
      ]);
      managedNavStore.set((state) => {
        const seen = new Set(state.shared.folders.map((f) => f.id));
        return {
          shared: {
            status: "ready",
            error: null,
            folders: [
              ...state.shared.folders,
              ...page.items.filter((f) => !seen.has(f.id)),
            ],
            cursor: page.nextCursor,
            arrangement: arrangement ?? state.shared.arrangement,
            documents: documents ?? state.shared.documents ?? [],
          },
        };
      });
    } catch (error) {
      if (isAbort(error)) return;
      const restart = isInvalidCursor(error);
      managedNavStore.set((state) => ({
        shared: {
          ...state.shared,
          status: "error",
          error: managedErrorMessage(error),
          // A refused cursor means the listing must start over from the first page.
          ...(restart ? { cursor: undefined } : {}),
        },
      }));
    }
  },

  /** DG-300: a new folder of the person's own in Shared with me (`parentId` null: the top). */
  async createSharedFolder(
    parentId: string | null,
    name: string,
  ): Promise<void> {
    const folder = await client.createSharedArrangementFolder({
      name,
      parentId,
    });
    managedNavStore.set((state) => ({
      shared: {
        ...state.shared,
        arrangement: [...state.shared.arrangement, folder],
      },
    }));
  },

  /** DG-300: rename and/or move one of the person's Shared folders under its etag. */
  async updateSharedFolder(
    folder: SharedArrangementFolder,
    input: { name?: string; parentId?: string | null },
  ): Promise<void> {
    const next = await client.updateSharedArrangementFolder(
      folder.id,
      folder.etag,
      input,
    );
    managedNavStore.set((state) => ({
      shared: {
        ...state.shared,
        arrangement: state.shared.arrangement.map((entry) =>
          entry.id === next.id ? next : entry,
        ),
      },
    }));
  },

  /**
   * DG-300: delete one of the person's Shared folders and its subfolders; what sat in them goes
   * back to the top (the server does the same). No shared item is removed.
   */
  async deleteSharedFolder(folder: SharedArrangementFolder): Promise<void> {
    await client.deleteSharedArrangementFolder(folder.id, folder.etag);
    managedNavStore.set((state) => {
      const next = afterArrangementDelete(
        state.shared.folders,
        state.shared.arrangement,
        folder.id,
      );
      const documents = afterArrangementDelete(
        state.shared.documents ?? [],
        state.shared.arrangement,
        folder.id,
      ).items;
      return {
        shared: {
          ...state.shared,
          folders: next.items,
          arrangement: next.arrangement,
          documents,
        },
      };
    });
  },

  /** DG-301: place one single shared diagram or document, as `moveSharedItem` does a folder. */
  async moveSharedDocument(
    item: SharedDocumentItem,
    target: { area: SharedPlacement["area"]; folderId?: string },
  ): Promise<void> {
    const placement = await client.moveSharedItem(item.id, {
      kind: "document",
      ...target,
    });
    managedNavStore.set((state) => ({
      shared: {
        ...state.shared,
        documents: (state.shared.documents ?? []).map((entry) =>
          entry.id === item.id
            ? { ...entry, sharedPlacement: placement }
            : entry,
        ),
      },
    }));
  },

  /** DG-300: place one Shared item at the top, in the group or in one of the person's folders. */
  async moveSharedItem(
    item: ManagedFolder,
    target: { area: SharedPlacement["area"]; folderId?: string },
  ): Promise<void> {
    const placement = await client.moveSharedItem(item.id, {
      kind: "folder",
      ...target,
    });
    managedNavStore.set((state) => ({
      shared: {
        ...state.shared,
        folders: state.shared.folders.map((entry) =>
          entry.id === item.id
            ? { ...entry, sharedPlacement: placement }
            : entry,
        ),
      },
    }));
  },

  /** Create a Personal subfolder through the area source, then show it, expanded parent. */
  async createPersonalFolder(parentId: string, name: string): Promise<void> {
    const area = managedNavStore.get().personal.area;
    if (area?.status !== "ready") return;
    const folder = await area.createFolder(parentId, name);
    managedNavStore.set((state) =>
      state.personal.area?.status === "ready"
        ? {
            personal: {
              ...state.personal,
              area: {
                ...state.personal.area,
                folders: [...state.personal.area.folders, folder],
              },
            },
          }
        : {},
    );
    managedNavActions.toggle(parentId, true);
  },

  /**
   * A folder created outside the Personal tree: known through the folder index (where lazy
   * subfolders come from) until the next reload lists it.
   */
  addFolder(folder: ManagedFolder): void {
    managedNavStore.set((state) => ({
      index: {
        ...state.index,
        folders: [
          ...state.index.folders.filter((f) => f.id !== folder.id),
          folder,
        ],
      },
    }));
  },

  /**
   * DG-311: re-read one folder and put it in place wherever the navigation holds it (after its
   * product or project file is saved, its row shows the new name and icon). A folder it does not
   * hold is left out; a failed read changes nothing. Its loaded documents are re-read too, so the
   * file's own row in the open folder takes the new title.
   */
  async reloadFolder(folderId: string): Promise<void> {
    void managedNavActions.revalidateDocuments(folderId);
    let folder: ManagedFolder;
    try {
      folder = (await client.getFolder(folderId)).value;
    } catch {
      return;
    }
    managedNavStore.set((state) => {
      const put = (folders: ManagedFolder[]) =>
        folders.some((f) => f.id === folderId)
          ? folders.map((f) => (f.id === folderId ? folder : f))
          : folders;
      const area = state.personal.area;
      const publicArea = state.public.area;
      const catalogArea = state.catalog.area;
      return {
        personal:
          area?.status === "ready"
            ? {
                ...state.personal,
                area: { ...area, folders: put(area.folders) },
              }
            : state.personal,
        shared: { ...state.shared, folders: put(state.shared.folders) },
        public:
          publicArea?.status === "ready"
            ? {
                ...state.public,
                area: { ...publicArea, folders: put(publicArea.folders) },
              }
            : state.public,
        catalog:
          catalogArea?.status === "ready"
            ? {
                ...state.catalog,
                area: { ...catalogArea, folders: put(catalogArea.folders) },
              }
            : state.catalog,
        index: { ...state.index, folders: put(state.index.folders) },
      };
    });
  },

  /** Drop a deleted folder from the areas, the index, the open folders and their documents. */
  forgetFolder(folderId: string): void {
    managedNavStore.set((state) => {
      const drop = (folders: ManagedFolder[]) =>
        folders.filter((folder) => folder.id !== folderId);
      const area = state.personal.area;
      const publicArea = state.public.area;
      const catalogArea = state.catalog.area;
      const expanded = new Set(state.expanded);
      expanded.delete(folderId);
      const documents = { ...state.documents };
      delete documents[folderId];
      return {
        personal:
          area?.status === "ready"
            ? {
                ...state.personal,
                area: { ...area, folders: drop(area.folders) },
              }
            : state.personal,
        shared: { ...state.shared, folders: drop(state.shared.folders) },
        public:
          publicArea?.status === "ready"
            ? {
                ...state.public,
                area: { ...publicArea, folders: drop(publicArea.folders) },
              }
            : state.public,
        catalog:
          catalogArea?.status === "ready"
            ? {
                ...state.catalog,
                area: { ...catalogArea, folders: drop(catalogArea.folders) },
              }
            : state.catalog,
        index: { ...state.index, folders: drop(state.index.folders) },
        expanded,
        documents,
      };
    });
  },

  /** The next page of the Personal root's children. */
  async loadMorePersonal(): Promise<void> {
    const area = managedNavStore.get().personal.area;
    if (area?.status !== "ready" || !area.cursor || !source.personalChildren)
      return;
    try {
      const page = await source.personalChildren(area.cursor);
      managedNavStore.set((state) => {
        const current = state.personal.area;
        if (current?.status !== "ready") return {};
        const seen = new Set(current.folders.map((f) => f.id));
        return {
          personal: {
            ...state.personal,
            area: {
              ...current,
              folders: [
                ...current.folders,
                ...page.items.filter((f) => !seen.has(f.id)),
              ],
              cursor: page.nextCursor,
            },
          },
        };
      });
    } catch (error) {
      if (isAbort(error)) return;
      managedNavStore.set((state) => ({
        personal: {
          ...state.personal,
          error: managedErrorMessage(error),
          // A refused cursor: reload the area from its first page.
          ...(isInvalidCursor(error) ? { status: "error" as const } : {}),
        },
      }));
    }
  },

  /**
   * Lazy subfolders: page `GET /api/v1/folders` into the index (bounded) the first time a
   * folder opens, when the area lists carry only their top level.
   */
  async loadIndex(force = false): Promise<void> {
    const { index } = managedNavStore.get();
    const fetchPage = source.folderIndex;
    if (!fetchPage || index.status === "loading") return;
    if (!force && index.status !== "idle") return;
    managedNavStore.set({
      index: { ...index, status: "loading", error: null },
    });
    try {
      const folders: ManagedFolder[] = [];
      let cursor: string | null = null;
      for (let pages = 0; pages < INDEX_PAGE_CAP; pages += 1) {
        const page: Page<ManagedFolder> = await fetchPage(cursor);
        folders.push(...page.items);
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      managedNavStore.set({ index: { status: "ready", error: null, folders } });
    } catch (error) {
      managedNavStore.set((state) => ({
        index: {
          ...state.index,
          status: "error",
          error: managedErrorMessage(error),
        },
      }));
    }
  },

  /**
   * After a move or sharing change: reload the areas and the index, and the documents of
   * every folder that was loaded. Expanded folders stay expanded.
   */
  async refreshAll(): Promise<void> {
    managedNavStore.set((state) => ({
      index: { ...state.index, status: "idle" as const },
    }));
    await Promise.all([
      managedNavActions.loadPersonal(),
      managedNavActions.loadShared(),
      managedNavActions.loadPublic(),
      managedNavActions.loadCatalog(),
    ]);
    const { expanded, documents } = managedNavStore.get();
    if (expanded.size > 0) void managedNavActions.loadIndex();
    for (const folderId of Object.keys(documents))
      void managedNavActions.loadDocuments(folderId, false, {
        background: true,
      });
  },

  toggle(folderId: string, open?: boolean): void {
    const expanded = new Set(managedNavStore.get().expanded);
    const next = open ?? !expanded.has(folderId);
    if (next) expanded.add(folderId);
    else expanded.delete(folderId);
    managedNavStore.set({ expanded });
    // Opened while a background load of it waits: it goes first.
    if (next) listingLimit.promote(folderId);
    if (next && !managedNavStore.get().documents[folderId])
      void managedNavActions.loadDocuments(folderId);
    else if (next) void managedNavActions.revalidateDocuments(folderId);
    if (next) void managedNavActions.loadIndex();
  },

  /**
   * The documents in a folder: both authoring views (`shared-drafts`, then `mine`) and the
   * library's published documents in this folder, merged by `mergeFolderListing`. `more`
   * continues whichever source still has a cursor: one more page each, never all of them.
   * At most `FOLDER_LISTING_CONCURRENCY` listings run at once; a `background` one waits behind
   * folders the person opened.
   */
  async loadDocuments(
    folderId: string,
    more = false,
    { background = false }: LoadOptions = {},
  ): Promise<void> {
    const current = managedNavStore.get().documents[folderId];
    if (current?.status === "loading") {
      // Asked for directly while it waits in the background: it goes first.
      if (!background) listingLimit.promote(folderId);
      return;
    }
    const cursors = more && current ? { ...current.cursors } : noCursors();
    const request = nextListingRequest(folderId);
    if (more) continued.add(folderId);
    else continued.delete(folderId);
    setDocs(folderId, {
      status: "loading",
      error: null,
      ...(more ? {} : { items: [], cursors }),
    });
    try {
      const listing = await limitedListing(
        folderId,
        request,
        background,
        cursors,
        more && current ? current.items : [],
      );
      if (!listing || !isLatestListing(folderId, request)) return;
      setDocs(folderId, { status: "ready", error: null, ...listing });
    } catch (error) {
      if (!isLatestListing(folderId, request)) return;
      setDocs(folderId, {
        status: "error",
        error: managedErrorMessage(error),
        // A refused cursor restarts the folder's listing from its first page.
        ...(isInvalidCursor(error) ? { items: [], cursors: noCursors() } : {}),
      });
    }
  },

  /**
   * Re-read a loaded folder's first page in the background, so a document moved or deleted by
   * another client (or another tab) leaves it. The list stays as shown until the answer
   * arrives, and stays as it was if the re-read fails. A folder shown past its first page is
   * left alone: re-reading it would drop the pages the person loaded.
   */
  async revalidateDocuments(folderId: string): Promise<void> {
    const current = managedNavStore.get().documents[folderId];
    if (current?.status !== "ready" || continued.has(folderId)) return;
    const request = nextListingRequest(folderId);
    try {
      const listing = await limitedListing(
        folderId,
        request,
        true,
        noCursors(),
        [],
      );
      if (!listing || !isLatestListing(folderId, request)) return;
      setDocs(folderId, { status: "ready", error: null, ...listing });
    } catch {
      // The shown list stays; the next expand or navigation asks again.
    }
  },

  /** After a navigation: re-read every expanded folder and the Personal root's own diagrams. */
  revalidateExpanded(): void {
    const { expanded, documents, personal } = managedNavStore.get();
    const rootId =
      personal.area?.status === "ready" ? personal.area.root.id : null;
    for (const folderId of Object.keys(documents))
      if (expanded.has(folderId) || folderId === rootId)
        void managedNavActions.revalidateDocuments(folderId);
  },

  /** Retry after an error: continue the next page, or restart when nothing is kept. */
  retryDocuments(folderId: string): void {
    const docs = managedNavStore.get().documents[folderId];
    void managedNavActions.loadDocuments(
      folderId,
      Boolean(docs && docs.items.length > 0 && hasMoreDocuments(docs)),
    );
  },

  /** After a create, delete or restore: reload a folder's documents if it was loaded. */
  refreshFolder(folderId: string): void {
    if (managedNavStore.get().documents[folderId])
      void managedNavActions.loadDocuments(folderId);
  },

  /** Drop one document from every loaded folder (after a delete). */
  forgetDocument(documentId: string): void {
    managedNavStore.set((state) => ({
      documents: Object.fromEntries(
        Object.entries(state.documents).map(([folderId, docs]) => [
          folderId,
          { ...docs, items: docs.items.filter((d) => d.id !== documentId) },
        ]),
      ),
    }));
  },

  /**
   * DG-319: after an item's tags are saved, every listing that holds it shows the saved tags
   * (the folder wherever the navigation keeps it, the document in every loaded folder). Tags
   * are metadata: nothing else about the item changes, and nothing is re-read.
   */
  setItemTags(
    target: { kind: "document" | "folder"; id: string },
    tags: readonly string[],
  ): void {
    const tagged = <T extends { id: string; tags?: string[] }>(item: T): T => {
      if (item.id !== target.id) return item;
      const next = { ...item };
      if (tags.length) next.tags = [...tags];
      else delete next.tags;
      return next;
    };
    if (target.kind === "document") {
      managedNavStore.set((state) => ({
        documents: Object.fromEntries(
          Object.entries(state.documents).map(([folderId, docs]) => [
            folderId,
            docs.items.some((d) => d.id === target.id)
              ? { ...docs, items: docs.items.map(tagged) }
              : docs,
          ]),
        ),
      }));
      return;
    }
    managedNavStore.set((state) => {
      const put = (folders: ManagedFolder[]) =>
        folders.some((f) => f.id === target.id) ? folders.map(tagged) : folders;
      const area = state.personal.area;
      const publicArea = state.public.area;
      const catalogArea = state.catalog.area;
      return {
        personal:
          area?.status === "ready"
            ? {
                ...state.personal,
                area: { ...area, folders: put(area.folders) },
              }
            : state.personal,
        shared: { ...state.shared, folders: put(state.shared.folders) },
        public:
          publicArea?.status === "ready"
            ? {
                ...state.public,
                area: { ...publicArea, folders: put(publicArea.folders) },
              }
            : state.public,
        catalog:
          catalogArea?.status === "ready"
            ? {
                ...state.catalog,
                area: { ...catalogArea, folders: put(catalogArea.folders) },
              }
            : state.catalog,
        index: { ...state.index, folders: put(state.index.folders) },
      };
    });
  },
};

/** True when a folder's documents may have more pages. */
export function hasMoreDocuments(docs: FolderDocuments | undefined): boolean {
  return Boolean(docs && SOURCES.some((source) => docs.cursors[source]));
}
