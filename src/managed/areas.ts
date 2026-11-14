/**
 * The three top-level managed areas (owner decisions for DG-56 navigation and of 2026-10-10,
 * DG-126/DG-127):
 *
 * - **Personal**: the signed-in person's own private folder tree, where they create subfolders.
 *   It has no fixed children (DG-297): the person makes and nests their own, and any kind may
 *   sit in any of them or at the top.
 * - **Shared with me** (the Shared area): everything shared with them: team folders and
 *   colleagues' shared Personal folders. Never the Public tree.
 * - **Public**: one folder tree per server, owned by administrators and read by everyone signed
 *   in (`GET /api/v1/public`), with the sections Products, Assets, Projects, Templates and
 *   Examples (DG-298).
 * - **Catalog** (DG-299): its own tree beside Public, read by everyone signed in
 *   (`GET /api/v1/catalog-area`); the owners and co-owners of each Catalog folder govern it.
 *
 * Public's former Diagrams, Documents and Components sections are ordinary folders under Assets.
 * The Library finds components by their kind and templates by the Templates section, never by a
 * folder name.
 *
 * `endpointAreaSource` reads the DG-75 operations (`GET /api/v1/personal`, `GET /api/v1/shared`;
 * docs/managed-platform-contract.md, "Personal and Shared areas"). Against an older server that
 * does not mount them (the foundation answers 401, or 404), it falls back to
 * `interimAreaSource` for the rest of the page's life: Shared derived from `GET /api/v1/folders`
 * (the readable folders whose parent is not readable) and Personal reported as unavailable. No
 * source ever invents a Personal folder.
 */
import { assetAccessClient, type SharedDocument } from "./asset-access";
import {
  isManagedApiError,
  type CreatePersonalFolderInput,
  type ManagedClient,
} from "./client";
import {
  FOLDER_SLOTS,
  type ManagedFolder,
  type Page,
  type SharedArrangementFolder,
} from "./guards";
import { naturalCompare } from "../spec/natural-order";

export type PersonalArea =
  /** The server has no Personal endpoint yet: the UI shows a placeholder, not data. */
  | { status: "unavailable" }
  | {
      status: "ready";
      root: ManagedFolder;
      /** Subfolders of the Personal tree known so far (any depth). */
      folders: ManagedFolder[];
      /** Continuation of the root's children; `null` when every child is listed. */
      cursor: string | null;
      /** Create a subfolder under any folder of the Personal tree. */
      createFolder: (parentId: string, name: string) => Promise<ManagedFolder>;
    };

export type PublicArea =
  /**
   * No Public area to show: an administrator's first read has not provisioned it yet (404), or
   * the server predates it.
   */
  | { status: "absent" }
  | {
      status: "ready";
      root: ManagedFolder;
      /** Subfolders of the Public tree known so far (any depth). */
      folders: ManagedFolder[];
      /** Continuation of the root's children; `null` when every child is listed. */
      cursor: string | null;
    };

/** The Catalog area (DG-299): the same shape as Public, rooted at the Catalog folder. */
export type CatalogArea = PublicArea;

export interface ManagedAreaSource {
  personal(signal?: AbortSignal): Promise<PersonalArea>;
  /** The Public area (DG-126); a source without it reports none. */
  public?(signal?: AbortSignal): Promise<PublicArea>;
  /** The Catalog area (DG-299); a source without it reports none. */
  catalog?(signal?: AbortSignal): Promise<CatalogArea>;
  /** The next page of the Catalog root's children. */
  catalogChildren?(
    cursor: string,
    signal?: AbortSignal,
  ): Promise<Page<ManagedFolder>>;
  /** The next page of the Public root's children (after a `cursor` the area reported). */
  publicChildren?(
    cursor: string,
    signal?: AbortSignal,
  ): Promise<Page<ManagedFolder>>;
  /** The next page of the Personal root's children (after a `cursor` the area reported). */
  personalChildren?(
    cursor: string,
    signal?: AbortSignal,
  ): Promise<Page<ManagedFolder>>;
  /**
   * One page of folders that belong to the Shared area. The tree is built from `parentId`:
   * a folder whose parent is not among the loaded ones is shown at the top.
   */
  sharedFolders(
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<Page<ManagedFolder>>;
  /**
   * Readable folders at any depth, for subfolders the area lists do not carry (the endpoint
   * areas list only the top level). `undefined` when the Shared list already is that index.
   */
  folderIndex?(
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<Page<ManagedFolder>>;
  /**
   * DG-300: the person's own folders in Shared with me; a source without them (or a server
   * that does not serve them yet) has none, and every Shared item sits at the top.
   */
  sharedArrangement?(signal?: AbortSignal): Promise<SharedArrangementFolder[]>;
  /**
   * DG-301: the single diagrams and documents shared with the person on their own; a source
   * without them (or a server before DG-301) has none.
   */
  sharedDocuments?(signal?: AbortSignal): Promise<SharedDocument[]>;
}

/** DG-301: at most this many pages (of 100) of single shared items per load. */
export const SHARED_DOCUMENT_PAGE_CAP = 10;

export const FOLDER_PAGE_LIMIT = 100;

/**
 * The areas' names wherever they appear: sidebar, Home, Move destinations (owner decision
 * of 2026-10-04: the Shared area reads "Shared with me" everywhere).
 */
export const AREA_LABELS = {
  personal: "Personal",
  shared: "Shared with me",
  public: "Public",
  catalog: "Catalog",
} as const;

export function interimAreaSource(client: ManagedClient): ManagedAreaSource {
  return {
    personal: async () => ({ status: "unavailable" }),
    sharedFolders: (cursor, signal) =>
      client.listFolders({ cursor, limit: FOLDER_PAGE_LIMIT, signal }),
  };
}

/**
 * The server does not serve this operation (yet): the foundation's 401 for an unmounted
 * `/api/v1/*` path, or a 404. A genuinely ended session is caught by the interim reads, which
 * then fail with the same 401 and show it.
 */
export function isNotMounted(error: unknown): boolean {
  return (
    isManagedApiError(error) && (error.status === 401 || error.status === 404)
  );
}

/**
 * The DG-75 area endpoints, with a one-way fallback to `interimAreaSource` per area. A cursor
 * is only ever continued against the operation that issued it.
 */
export function endpointAreaSource(client: ManagedClient): ManagedAreaSource {
  const interim = interimAreaSource(client);
  let personalMounted: boolean | null = null;
  let sharedMounted: boolean | null = null;
  return {
    async personal(signal) {
      if (personalMounted === false) return interim.personal(signal);
      try {
        const { value } = await client.getPersonalArea({
          limit: FOLDER_PAGE_LIMIT,
          signal,
        });
        personalMounted = true;
        return readyPersonalArea(
          client,
          value.root,
          value.children.items,
          value.children.nextCursor,
        );
      } catch (error) {
        if (personalMounted === null && isNotMounted(error)) {
          personalMounted = false;
          return interim.personal(signal);
        }
        throw error;
      }
    },
    async personalChildren(cursor, signal) {
      const { value } = await client.getPersonalArea({
        cursor,
        limit: FOLDER_PAGE_LIMIT,
        signal,
      });
      return value.children;
    },
    // Asked again on every load: the area appears once an administrator's read provisions it.
    async public(signal) {
      try {
        const { value } = await client.getPublicArea({
          limit: FOLDER_PAGE_LIMIT,
          signal,
        });
        return {
          status: "ready",
          root: value.root,
          folders: value.children.items,
          cursor: value.children.nextCursor,
        };
      } catch (error) {
        if (isNotMounted(error)) return { status: "absent" };
        throw error;
      }
    },
    async publicChildren(cursor, signal) {
      const { value } = await client.getPublicArea({
        cursor,
        limit: FOLDER_PAGE_LIMIT,
        signal,
      });
      return value.children;
    },
    async catalog(signal) {
      try {
        const { value } = await client.getCatalogArea({
          limit: FOLDER_PAGE_LIMIT,
          signal,
        });
        return {
          status: "ready",
          root: value.root,
          folders: value.children.items,
          cursor: value.children.nextCursor,
        };
      } catch (error) {
        if (isNotMounted(error)) return { status: "absent" };
        throw error;
      }
    },
    async catalogChildren(cursor, signal) {
      const { value } = await client.getCatalogArea({
        cursor,
        limit: FOLDER_PAGE_LIMIT,
        signal,
      });
      return value.children;
    },
    async sharedFolders(cursor, signal) {
      if (sharedMounted === false) return interim.sharedFolders(cursor, signal);
      try {
        const page = await client.listShared({
          cursor,
          limit: FOLDER_PAGE_LIMIT,
          signal,
        });
        sharedMounted = true;
        return page;
      } catch (error) {
        if (sharedMounted === null && cursor === null && isNotMounted(error)) {
          sharedMounted = false;
          return interim.sharedFolders(null, signal);
        }
        throw error;
      }
    },
    async sharedArrangement(signal) {
      if (sharedMounted === false) return [];
      try {
        return await client.listSharedArrangementFolders(signal);
      } catch (error) {
        if (isNotMounted(error)) return [];
        throw error;
      }
    },
    async sharedDocuments(signal) {
      if (sharedMounted === false) return [];
      const out: SharedDocument[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < SHARED_DOCUMENT_PAGE_CAP; page += 1) {
        const next = await assetAccessClient().listSharedDocuments(
          cursor,
          signal,
        );
        out.push(...next.items);
        cursor = next.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
    // Only the endpoint lists are top-level only; the interim Shared list is already the index.
    get folderIndex() {
      return sharedMounted === false
        ? undefined
        : (cursor: string | null, signal?: AbortSignal) =>
            client.listFolders({ cursor, limit: FOLDER_PAGE_LIMIT, signal });
    },
  };
}

/**
 * The request for a subfolder in the caller's Personal tree: the server defaults its owner to
 * the caller, so no directory object ID; `inherited` keeps it as private as its parent.
 */
export function personalFolderInput(
  parentId: string,
  name: string,
): CreatePersonalFolderInput {
  return { parentId, name, accessMode: "inherited", grants: [] };
}

/**
 * A ready Personal area (`GET /api/v1/personal`): its root, the subfolders it listed, and
 * folder creation through the owner-defaulting request above.
 */
export function readyPersonalArea(
  client: ManagedClient,
  root: ManagedFolder,
  folders: ManagedFolder[] = [],
  cursor: string | null = null,
): PersonalArea {
  return {
    status: "ready",
    root,
    folders,
    cursor,
    createFolder: (parentId, name) =>
      client.createFolder(personalFolderInput(parentId, name)),
  };
}

/**
 * Top-level folders among `folders`: no visible parent, or a parent that is not loaded.
 * Order is the server's; children keep it too.
 */
export function topFolders(folders: readonly ManagedFolder[]): ManagedFolder[] {
  const known = new Set(folders.map((folder) => folder.id));
  return folders.filter(
    (folder) => folder.parentId === null || !known.has(folder.parentId),
  );
}

export function childFolders(
  folders: readonly ManagedFolder[],
  parentId: string,
): ManagedFolder[] {
  const seen = new Set<string>();
  return folders.filter((folder) => {
    if (folder.parentId !== parentId || seen.has(folder.id)) return false;
    seen.add(folder.id);
    return true;
  });
}

/**
 * The fixed folders first, in the area's order (Products, Assets, Projects, Templates, Examples,
 * then Catalog in Public; DG-298), then the others by name in natural order (GitHub #18: "2"
 * before "10", case-blind), never in the server's order, which pages by id.
 */
export function fixedFirst<T extends Pick<ManagedFolder, "slot" | "name">>(
  folders: readonly T[],
): T[] {
  const rank = (folder: T) =>
    folder.slot ? FOLDER_SLOTS.indexOf(folder.slot) : FOLDER_SLOTS.length;
  return [...folders].sort(
    (a, b) => rank(a) - rank(b) || naturalCompare(a.name, b.name),
  );
}

/** Every folder id below `id` among `folders` (for "not into itself" in the move picker). */
export function descendantIds(
  folders: readonly ManagedFolder[],
  id: string,
): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const folder of folders)
      if (folder.parentId === current && !out.has(folder.id)) {
        out.add(folder.id);
        queue.push(folder.id);
      }
  }
  return out;
}

/** "Alice's Personal": the label of a colleague's shared Personal area. */
export function personalOf(ownerDisplay: string): string {
  return `${ownerDisplay}’s Personal`;
}

/** "in Alice's Personal": where a colleague's shared subfolder lives. */
export function inPersonalOf(ownerDisplay: string): string {
  return `in ${personalOf(ownerDisplay)}`;
}

/**
 * The name every Personal root has. The server provisions it as a restricted root named
 * `Personal` and refuses renaming it, making it inherited, or moving it
 * (docs/managed-policy.md, "Personal root").
 */
export const PERSONAL_ROOT_NAME = "Personal";

/**
 * A colleague's shared Personal ROOT, as opposed to a subfolder of their Personal area that
 * they shared on its own. Both come from `GET /api/v1/shared` with `ownerDisplay` and with
 * `parentId: null` (a parent the caller cannot read is reported as null), so `parentId` cannot
 * tell them apart. The root is recognised by what the server guarantees about it: a restricted
 * root named `Personal`. A subfolder the colleague named "Personal" and restricted reads like
 * the root; that is the one remaining ambiguity, since the contract has no root flag.
 */
export function isColleaguePersonalRoot(folder: ManagedFolder): boolean {
  return (
    Boolean(folder.ownerDisplay) &&
    folder.parentId === null &&
    folder.name === PERSONAL_ROOT_NAME &&
    folder.accessMode === "restricted"
  );
}

/**
 * Whether a folder may be someone's Personal root: the caller's own (on a server without the
 * Personal endpoint it is listed among the readable folders) or a colleague's. Such a folder is
 * never offered for deletion. A restricted top folder named `Personal` reads like one (the
 * contract has no root flag); erring that way only hides Delete for it.
 */
export function mayBePersonalRoot(folder: ManagedFolder): boolean {
  return (
    folder.parentId === null &&
    folder.name === PERSONAL_ROOT_NAME &&
    folder.accessMode === "restricted"
  );
}

/**
 * How a Shared folder reads (wave-2 review of DG-56): a colleague's shared Personal root as
 * "Alice's Personal"; a subfolder of a colleague's Personal area by its own name, with "in
 * Alice's Personal" as a hint; a team folder by its name alone.
 */
export function sharedFolderLabel(folder: ManagedFolder): {
  name: string;
  from: string | null;
} {
  if (!folder.ownerDisplay) return { name: folder.name, from: null };
  if (isColleaguePersonalRoot(folder))
    return { name: personalOf(folder.ownerDisplay), from: null };
  return { name: folder.name, from: inPersonalOf(folder.ownerDisplay) };
}

/**
 * Whose Personal area a Shared folder comes from (issue #26: the avatar at the end of its tree
 * row): the folder's first owner, by id where the server names one, and the owner's display
 * name. `null` for a folder without `ownerDisplay` (a team folder).
 */
export function sharedFolderOwner(
  folder: ManagedFolder,
): { subjectId: string | null; name: string } | null {
  if (!folder.ownerDisplay) return null;
  return {
    subjectId: folder.owner?.id ?? folder.ownerIds[0] ?? null,
    name: folder.owner?.displayName ?? folder.ownerDisplay,
  };
}

/**
 * A Shared folder's label as one line, for accessible names and pickers:
 * "Deployment designs (in Alice's Personal)", or just the name.
 */
export function sharedFolderText(label: {
  name: string;
  from: string | null;
}): string {
  return label.from ? `${label.name} (${label.from})` : label.name;
}
