/**
 * DG-111 step 5: the hosted documents the ⌘K palette lists, by title — the hosted data source of
 * the same palette list local mode fills from its workspace tree ("One UI"). Built only from what
 * the hosted stores already hold: the person's recently opened documents (newest first), then
 * every loaded folder listing (by title). Every entry came from a server answer for this account,
 * so it is readable; a recent document the server now refuses leaves Recent when asked again.
 * The internal `atlas:managed:<uuid>` path is the entry's identity for `openDoc`, never its text.
 *
 * Search seam: `hits` takes the documents the server's full-text search (DG-111 step 6,
 * `useHostedSearch`) returned for the typed query, authorized per result in the server. Each
 * carries its matched snippets (`matched`), which the palette adds to the row's keywords, so a
 * hit whose title does not contain the query still passes the palette's own filter. Titles of
 * the loaded listings stay listed (loading every known folder's first page once a query is
 * typed, bounded like the sidebar search).
 *
 * DG-284 (owner decision Q7): the server's title-only search runs beside the whole search, and
 * its hits come first, so every document whose title holds the query is listed even when the
 * whole search stopped at its page cap; the palette then ranks the merged list.
 */
import { useEffect } from "react";
import { managedPath } from "../state/managed-path";
import type { EntryMatch } from "../spec/search-fields";
import type { DocumentKind, ManagedFolder } from "./guards";
import { allDocuments, hitMatch, searchWords } from "./library-collections";
import {
  recentManagedStore,
  useRecentManaged,
  type RecentManaged,
} from "./recent";
import {
  knownFolders,
  managedNavActions,
  managedNavStore,
  type FolderListing,
  useKnownFolders,
  useManagedNav,
} from "./store";
import { readManagedDocument } from "./use-managed-compiled";
import {
  answersQuery,
  mergeTitleHits,
  useHostedSearch,
  useHostedTitleSearch,
} from "./full-text-search";

export interface PaletteDocument {
  id: string;
  /** The tab and route identity `openDoc` takes (`#m/doc/<id>`). Never rendered. */
  path: string;
  title: string;
  /** The folder the document is in, when known; never an ID or an internal path. */
  detail: string;
  /** DG-111 step 6: snippets a server search matched (text the caller may read). */
  matched?: readonly string[];
  /** DG-192: what the palette needs to group and preview it, where its source carries it. */
  kind?: DocumentKind;
  folderId?: string | null;
  updatedAt?: string;
  /** The server search's evidence for the typed query (a server hit only). */
  match?: EntryMatch;
}

/** A document a search returned: its identity, title, folder when readable, and snippets. */
export interface PaletteHit {
  id: string;
  title: string;
  folderId?: string | null;
  matched?: readonly string[];
  kind?: DocumentKind;
  updatedAt?: string;
  match?: EntryMatch;
}

export interface PaletteDocumentsInput {
  recent: readonly (Pick<RecentManaged, "id" | "title"> &
    Partial<Pick<RecentManaged, "kind">>)[];
  documents: Readonly<
    Record<string, { items: readonly FolderListing[] } | undefined>
  >;
  folders: readonly Pick<ManagedFolder, "id" | "name">[];
  /** Paths already listed elsewhere (the open tabs). */
  exclude?: ReadonlySet<string>;
  /** Documents a search returned for the typed query (DG-111 step 6). */
  hits?: readonly PaletteHit[];
}

/** At most this many folders' documents load for a query (the sidebar search's bound). */
export const PALETTE_FOLDER_LIMIT = 100;

const byTitle = (a: PaletteHit, b: PaletteHit) =>
  a.title.localeCompare(b.title, undefined, { sensitivity: "base" });

/**
 * Recents first (their store order, newest first), then every other listed document by title;
 * once each, without the excluded paths. A recent whose title nobody has told this tab yet is
 * left out until the server supplies it (`primeHostedPalette`).
 */
export function paletteDocuments({
  recent,
  documents,
  folders,
  exclude,
  hits = [],
}: PaletteDocumentsInput): PaletteDocument[] {
  const folderName = new Map(folders.map((folder) => [folder.id, folder.name]));
  const listed = new Map<string, PaletteHit>();
  for (const doc of [...hits, ...allDocuments(documents)])
    if (!listed.has(doc.id)) listed.set(doc.id, doc);
  const out: PaletteDocument[] = [];
  const seen = new Set<string>();
  const add = (
    id: string,
    title: string | undefined,
    doc: Omit<PaletteHit, "id" | "title"> = {},
  ) => {
    const name = title?.trim();
    const path = managedPath(id);
    if (!name || seen.has(id) || exclude?.has(path)) return;
    seen.add(id);
    const { folderId, matched, kind, updatedAt, match } = doc;
    out.push({
      id,
      path,
      title: name,
      detail: (folderId && folderName.get(folderId)) || "",
      ...(matched?.length ? { matched } : {}),
      ...(kind ? { kind } : {}),
      ...(folderId ? { folderId } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      ...(match ? { match } : {}),
    });
  };
  for (const item of recent) {
    const doc = listed.get(item.id);
    add(item.id, doc?.title ?? item.title, {
      ...(item.kind ? { kind: item.kind } : {}),
      ...doc,
    });
  }
  for (const doc of [...listed.values()].sort(byTitle))
    add(doc.id, doc.title, doc);
  return out;
}

/** Recents whose title this tab asked the server for already (once each per page load). */
const titlesAsked = new Set<string>();

/**
 * The bounded loads behind the list, each started only when missing: the Personal and Shared
 * areas and the Personal root's documents (what the hosted Home loads), the title of a recent
 * document after a reload (at most `RECENT_LIMIT` reads, once each), and — once a query is
 * typed — the first page of every known folder, as the sidebar search does.
 */
export function primeHostedPalette(query: string): void {
  const state = managedNavStore.get();
  if (state.personal.status === "idle") void managedNavActions.loadPersonal();
  if (state.shared.status === "idle") void managedNavActions.loadShared();
  const area =
    state.personal.area?.status === "ready" ? state.personal.area : null;
  if (area && !state.documents[area.root.id])
    void managedNavActions.loadDocuments(area.root.id);
  const listed = new Set(allDocuments(state.documents).map((doc) => doc.id));
  for (const item of recentManagedStore.get().items)
    if (!item.title && !listed.has(item.id) && !titlesAsked.has(item.id)) {
      titlesAsked.add(item.id);
      // A refusal or a missing document leaves Recent (`readManagedDocument`).
      void readManagedDocument(item.id, new AbortController().signal).catch(
        () => {},
      );
    }
  if (searchWords(query).length === 0) return;
  for (const folder of knownFolders(state).slice(0, PALETTE_FOLDER_LIMIT))
    if (!state.documents[folder.id])
      void managedNavActions.loadDocuments(folder.id, false, {
        background: true,
      });
}

/** Test seam: forget which recent titles were asked for. */
export function resetPaletteTitleRequests(): void {
  titlesAsked.clear();
}

/** The palette's hosted documents; empty (and no request) unless `enabled` and `open`. */
export function useHostedPaletteDocuments({
  enabled,
  open,
  query,
  exclude,
}: {
  enabled: boolean;
  open: boolean;
  query: string;
  exclude: ReadonlySet<string>;
}): PaletteDocument[] {
  const recent = useRecentManaged();
  const documents = useManagedNav((state) => state.documents);
  const folders = useKnownFolders();
  const active = enabled && open;
  const server = useHostedSearch(query, active);
  const titles = useHostedTitleSearch(query, active);
  useEffect(() => {
    if (active) primeHostedPalette(query);
  }, [active, query, folders, recent]);
  if (!active) return [];
  // DG-284: a hit is the server's match only in the answer to the query as typed now. One the
  // older answer still holds (the newer query is being answered) keeps no match, so it is listed
  // only where its own title or snippets hold the newer query's words.
  const answered = new Set(
    [
      ...(answersQuery(titles, query) ? titles.hits : []),
      ...(answersQuery(server, query) ? server.hits : []),
    ].map((hit) => hit.id),
  );
  return paletteDocuments({
    recent,
    documents,
    folders,
    exclude,
    hits: mergeTitleHits(titles, server).hits.map((hit) => ({
      id: hit.id,
      title: hit.title,
      folderId: hit.folderId,
      matched: hit.matches.map((match) => match.text),
      kind: hit.kind,
      ...(answered.has(hit.id) ? { match: hitMatch(hit) } : {}),
    })),
  });
}
