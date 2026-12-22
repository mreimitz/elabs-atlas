/**
 * DG-315 (owner 2026-11-05) — whether someone besides its owner reads a folder of the person's
 * own Personal tree, so its documents' menus offer Publish… only where a publication changes
 * what someone else reads (`publishesInPlace`). A folder's readers are the grants on it and on
 * every folder above it up to its access boundary (the first `restricted` folder, as the server
 * walks them in `policy.mjs`); each folder's own grants are read once per policy revision
 * (`GET /folders/{id}/grants`, as the Access dialog reads them) and kept here.
 *
 * Until every folder on that walk is read the answer is "no one else" (Publish… stays hidden,
 * Publish to Public… stays).
 *
 * A document shared on its own (DG-301) is read by others too: its own grants are read with the
 * Access dialog's call (`GET /documents/{id}/access`) when an item menu opens on it or its page
 * shows, once per page load, kept with their access ETag; the Access dialog's save writes them
 * here (`noteDocumentGrants`). A refused read (not shareable there) counts as no own grants.
 */
import { useCallback, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  assetAccessClient,
  assetAccessRefused,
  type AssetAccessClient,
} from "./asset-access";
import type { Grant, ManagedDocument, ManagedFolder } from "./guards";
import { useManagedSession } from "./session";
import {
  inPersonalTree,
  managedClient,
  managedNavStore,
  useKnownFolders,
} from "./store";

type Walked = Pick<ManagedFolder, "id" | "parentId" | "accessMode">;
type Revised = Walked & Pick<ManagedFolder, "policyRevision">;

/** Whether `grants` name anyone besides the person `selfId`: a group, or another user. */
export function grantsReachOthers(
  grants: readonly Pick<Grant, "principal">[],
  selfId: string | null,
): boolean {
  return grants.some(
    (grant) =>
      grant.principal.type !== "user" ||
      selfId === null ||
      grant.principal.subjectId !== selfId,
  );
}

/**
 * The folders whose grants decide who reads `folderId`: it and those above it, up to and with
 * the first `restricted` one (or the top). `null` when a folder on the way is not loaded.
 */
export function accessWalk<T extends Walked>(
  folderId: string,
  known: readonly T[],
): T[] | null {
  const byId = new Map(known.map((folder) => [folder.id, folder]));
  const walk: T[] = [];
  let id: string | null = folderId;
  for (let depth = 0; id !== null && depth < 64; depth += 1) {
    const folder = byId.get(id);
    if (!folder) return null;
    walk.push(folder);
    if (folder.accessMode === "restricted") return walk;
    id = folder.parentId;
  }
  return id === null ? walk : null;
}

/**
 * Whether someone besides `selfId` reads `folderId`, from the folders' own grants read so far
 * (`others`, by `folderKey`): `true` as soon as one folder on the walk names someone else,
 * `false` while any is unknown.
 */
export function readByOthers(
  folderId: string,
  known: readonly Revised[],
  others: Readonly<Record<string, boolean>>,
): boolean {
  const walk = accessWalk(folderId, known);
  return walk !== null && walk.some((folder) => others[folderKey(folder)]);
}

function folderKey(folder: Pick<Revised, "id" | "policyRevision">): string {
  return `${folder.id}:${folder.policyRevision}`;
}

/** A document's own grants as last read or saved, with the access ETag they were read under. */
export interface DocumentGrants {
  etag: string | null;
  grants: readonly Pick<Grant, "principal">[];
}

export interface AudienceState {
  /** Whether a folder's own grants name someone else, by `folderKey`. */
  others: Readonly<Record<string, boolean>>;
  /** A document's own grants (DG-301), by document id. */
  documents: Readonly<Record<string, DocumentGrants>>;
}

/**
 * Whether someone besides `selfId` reads a document in `folderId`: through the folders
 * (`readByOthers`), or through the document's own grants (shared on its own, DG-301).
 */
export function documentReadByOthers(
  folderId: string,
  documentId: string,
  known: readonly Revised[],
  state: AudienceState,
  selfId: string | null,
): boolean {
  const own = state.documents[documentId];
  return (
    readByOthers(folderId, known, state.others) ||
    (own !== undefined && grantsReachOthers(own.grants, selfId))
  );
}

const audienceStore = createStore<AudienceState>({ others: {}, documents: {} });
const reading = new Set<string>();
/** The own-grants read of each document asked this page load. */
const documentReads = new Map<string, Promise<void>>();

/** Reads `folder`'s own grants once for its policy revision (after the render that asked). */
function requestGrants(folder: Revised, selfId: string | null): void {
  const key = folderKey(folder);
  if (reading.has(key) || key in audienceStore.get().others) return;
  reading.add(key);
  queueMicrotask(() => {
    void managedClient()
      .listGrants(folder.id)
      .then(
        (page) =>
          audienceStore.set((state) => ({
            ...state,
            others: {
              ...state.others,
              [key]: grantsReachOthers(page.value.items, selfId),
            },
          })),
        // Not readable now: unknown, so Publish… stays hidden; a later menu asks again.
        () => undefined,
      )
      .finally(() => reading.delete(key));
  });
}

/** Keep a document's own grants (as the Access dialog saved them, or a read returned). */
export function noteDocumentGrants(
  documentId: string,
  grants: readonly Pick<Grant, "principal">[],
  etag: string | null,
): void {
  audienceStore.set((state) => ({
    ...state,
    documents: { ...state.documents, [documentId]: { etag, grants } },
  }));
}

/**
 * Read a document's own grants once per page load (`GET /documents/{id}/access`). A refusal
 * (4xx: not shareable there, or not by this person) is kept as no own grants; any other failure
 * leaves it unknown and is asked again at the next open.
 */
export function loadDocumentGrants(
  documentId: string,
  client: () => Pick<AssetAccessClient, "getAccess"> = assetAccessClient,
): Promise<void> {
  if (documentId in audienceStore.get().documents) return Promise.resolve();
  const asked = documentReads.get(documentId);
  if (asked) return asked;
  const read = client()
    .getAccess(documentId)
    .then(
      ({ grants, etag }) => noteDocumentGrants(documentId, grants, etag),
      (caught: unknown) => {
        if (assetAccessRefused(caught))
          noteDocumentGrants(documentId, [], null);
        else documentReads.delete(documentId);
      },
    );
  documentReads.set(documentId, read);
  return read;
}

/** How long an item menu waits for a document's own grants before it opens without them. */
export const AUDIENCE_MENU_WAIT_MS = 2000;

/**
 * Whether a document's own grants matter to its menus: a shareable item (not a private copy) of
 * the person's own Personal tree, where Publish… depends on who else reads it. A chart or table
 * that belongs to a document has no grants of its own.
 */
export function asksDocumentGrants(
  document: Pick<
    ManagedDocument,
    "folderId" | "visibility" | "parentDocumentId"
  > | null,
): boolean {
  return (
    document !== null &&
    document.visibility !== "private" &&
    !document.parentDocumentId &&
    inPersonalTree(managedNavStore.get(), document.folderId)
  );
}

/**
 * Before an item menu opens on `document`: `null` when there is nothing to wait for (its own
 * grants known, or not asked for it), else a promise settling when the read ends or after
 * `wait` ms, so the first open already offers Publish… where the item is shared on its own.
 */
export function documentAudienceBeforeOpen(
  document:
    | (Pick<ManagedDocument, "folderId" | "visibility" | "parentDocumentId"> & {
        id: string;
      })
    | null,
  wait = AUDIENCE_MENU_WAIT_MS,
): Promise<void> | null {
  if (!document || !asksDocumentGrants(document)) return null;
  if (document.id in audienceStore.get().documents) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, wait);
  });
  return Promise.race([loadDocumentGrants(document.id), waited]).finally(() =>
    clearTimeout(timer),
  );
}

/** What is known now: the folders' answers and the documents' own grants. */
export function audienceState(): AudienceState {
  return audienceStore.get();
}

/** Test seam: forget every grant read and kept. */
export function resetAudience(): void {
  reading.clear();
  documentReads.clear();
  audienceStore.set({ others: {}, documents: {} });
}

/**
 * Whether someone besides the person reads a folder (`readByOthers`), for menus that resolve
 * many items at once: asking reads the grants still missing on its walk, and the menus redraw
 * when they arrive. Ask only for folders of the person's own Personal tree.
 */
export function useFolderAudience(): (
  folderId: string,
  documentId?: string,
) => boolean {
  const known = useKnownFolders();
  const selfId = useManagedSession()?.subject.id ?? null;
  const state = useSyncExternalStore(
    audienceStore.subscribe,
    audienceStore.get,
    audienceStore.get,
  );
  return useCallback(
    (folderId: string, documentId?: string) => {
      const walk = accessWalk(folderId, known);
      for (const folder of walk ?? [])
        if (!(folderKey(folder) in state.others)) requestGrants(folder, selfId);
      return documentId === undefined
        ? readByOthers(folderId, known, state.others)
        : documentReadByOthers(folderId, documentId, known, state, selfId);
    },
    [known, selfId, state],
  );
}
