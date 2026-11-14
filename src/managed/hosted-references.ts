/**
 * DG-110 step 4: linking components from the editor in a hosted document.
 *
 * A hosted `ws/` reference resolves only through an exact dependency pin. This module is the one
 * place the browser decides what a `ws/` reference in a hosted document names:
 *
 * - **Alias rule.** A component the document does not pin yet is named `ws/<document ID>`, the
 *   rule Promote lens already uses (`hostedSourceRef`). The render snapshot hands a pinned text
 *   back under `refFileOf(reference)` (`component-files.ts`), so `ws/<id>` is the file `<id>.yaml`
 *   in the compiler's map and the drill-in opens it as in local mode. A document ID is the one
 *   stable name a hosted document has; a title is neither unique nor stable. Pins the document
 *   already has (`ws/components/…` from the seed) keep their names.
 * - **Completions** offer the pinned components plus every diagram and component in the hosted
 *   listings this tab has loaded (the same listings the collection pages read) that a save can
 *   pin (`referenceSource`): a published one, or a draft the person may edit (owner decision
 *   2026-10-28). A folder listing merges the library (`GET /library`), so a document someone may
 *   read only as published is offered too.
 * - **Pin on save.** A save whose text names `ws/<id>` that the parent revision does not pin
 *   (`diagram` or `component`, not this document itself) sends `addedDependencySelections`: a pin
 *   to its current publication, else, for a draft the person may edit, to its current revision.
 *   A publication pin needs only `publication.read`: when the author read is refused, the
 *   published read (`getPublishedDocument`) resolves it. A draft pin keeps the revision it was
 *   saved with, and the server refuses to publish this document until the draft is published. A
 *   shared document never pins a private draft (the server refuses it: the folder could not read
 *   it). Nothing is sent for a reference that cannot be resolved; the server then reports
 *   `ref-missing` as before.
 * - **Feedback.** An unpinned reference that cannot be resolved is marked missing in the
 *   compiler's file map (`null`, local mode's "file not found"), so the editor shows local
 *   mode's `ref-missing` before the server refuses the save. A resolvable one stays unresolved
 *   until the save pins it and the snapshot refresh brings its text.
 *
 * Every answer comes from a server read for this session; no route is added.
 */
import { neededFiles } from "../spec/compose/resolver";
import { normalizeArch } from "../spec/dialect/normalize";
import { parseArchYaml } from "../spec/dialect/parse";
import { diagramRefsOf } from "../spec/dialect/ids";
import type { ComponentFiles } from "../spec/compose/resolver";
import type { ArchDiagram } from "../spec/dialect/types";
import {
  isManagedApiError,
  type DiagramDependencySelection,
  type ManagedClient,
  type SourceSelection,
} from "./client";
import { refFileOf } from "../spec/dialect/ids";
import type { ManagedDocument } from "./guards";
import { readDocumentOrPublished } from "./published-read";
import {
  allDocuments,
  collectionFolderIds,
  hostedCollectionKind,
  isDraftListing,
  type FolderListing,
} from "./library-collections";
import {
  knownFolders,
  managedNavActions,
  managedNavStore,
  type ManagedNavState,
} from "./store";

const DOCUMENT_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The reference a hosted document is linked by when it is not pinned yet: `ws/<document ID>`. */
export const hostedReferenceOf = (documentId: string): string =>
  `ws/${documentId}`;

/** The document ID a compiler file path (`refFileOf`) names under the alias rule, else null. */
export function aliasedDocumentId(path: string): string | null {
  const id = path.replace(/\.yaml$/, "");
  return DOCUMENT_ID_RE.test(id) ? id : null;
}

/** The pin reference for a compiler file path (the server's `normalizeDiagramReference`). */
const referenceOfPath = (path: string) => `ws/${path.replace(/\.yaml$/, "")}`;

/** A diagram or component a `ws/` completion may offer. */
export interface HostedReferenceTarget {
  /** The compiler file path (`<id>.yaml`); the completion inserts `ws/<id>`. */
  path: string;
  title: string;
  /** Where it is, for help text: the folder's name, never an ID. */
  detail: string;
  /** What the collection pages call it (`hostedCollectionKind`). */
  kind: "diagram" | "component";
  /** How a save pins it (`referenceSource`). */
  source: "publication" | "draft";
}

/** What a save can pin a listed or read document by, for a `ws/` reference. */
type ReferableDocument = Pick<FolderListing, "kind" | "publicationId"> &
  Partial<Pick<ManagedDocument, "headRevisionId" | "visibility" | "canEdit">>;

/**
 * How a save of a document that is `shared` (or private) pins `doc`: its current publication,
 * else its current revision when it is a draft the person may edit, else not at all. Only a
 * diagram or a component is a part; a shared document never pins a private draft (the server
 * refuses it: the document's folder could not read the part).
 */
export function referenceSource(
  doc: ReferableDocument,
  shared: boolean,
): "publication" | "draft" | null {
  if (doc.kind !== "diagram" && doc.kind !== "component") return null;
  if (doc.publicationId !== null) return "publication";
  return doc.headRevisionId !== undefined &&
    doc.canEdit !== false &&
    !(shared && doc.visibility === "private")
    ? "draft"
    : null;
}

/**
 * Diagrams and components in the loaded hosted listings that a save of `exclude` (the open
 * document) can pin, by title, without `exclude` itself or templates. The open document counts
 * as shared unless its own listed entry says private, so a private draft is never offered where
 * the save would be refused.
 */
export function hostedReferenceTargets(
  state: Pick<
    ManagedNavState,
    "documents" | "personal" | "shared" | "index"
  > = managedNavStore.get(),
  exclude: string | null = null,
): HostedReferenceTarget[] {
  const folders = knownFolders(state as ManagedNavState);
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  const docs = allDocuments(state.documents);
  const self = docs.find((doc) => doc.id === exclude);
  const shared = !(
    self &&
    isDraftListing(self) &&
    self.visibility === "private"
  );
  const out: HostedReferenceTarget[] = [];
  for (const doc of docs) {
    if (doc.id === exclude) continue;
    const kind = hostedCollectionKind(doc, folders);
    const source = referenceSource(doc, shared);
    if (!source || (kind !== "diagram" && kind !== "component")) continue;
    out.push({
      path: `${doc.id}.yaml`,
      title: doc.title,
      detail: folderName.get(doc.folderId) ?? "",
      kind,
      source,
    });
  }
  return out.sort((a, b) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
  );
}

/** How often a grown listing asks again while the list it would reopen is not on screen yet. */
const GROWN_RETRY_MS = 250;

/**
 * Calls `grown` when the loaded listings offer a target (`hostedReferenceTargets`) that
 * `offered` (the paths a completion list showed) lacks, until it answers true (it acted) or `ms` pass. A false
 * answer (the list is not on screen yet: its results may still be rendering) is asked again
 * every `GROWN_RETRY_MS`. Returns the stop function.
 */
export function watchHostedReferences(
  offered: ReadonlySet<string>,
  exclude: string | null,
  grown: () => boolean,
  ms = 30_000,
): () => void {
  let stopped = false;
  let retry: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    stopped = true;
    off();
    clearTimeout(timer);
    clearInterval(retry);
  };
  const check = () => {
    if (stopped) return;
    const targets = hostedReferenceTargets(managedNavStore.get(), exclude);
    if (targets.every((target) => offered.has(target.path))) return;
    if (grown()) stop();
    else retry ??= setInterval(check, GROWN_RETRY_MS);
  };
  const off = managedNavStore.subscribe(check);
  const timer = setTimeout(stop, ms);
  return stop;
}

/**
 * Starts the listings the completions read (what a collection page loads: the Personal and
 * Shared areas, the folder index, and the first page of each known folder, bounded), each only
 * when missing; the folders the areas and the index add follow as they arrive. Resolves once
 * none of them is loading, including loads someone else started (a second completion request,
 * the sidebar), so a list is never read half loaded.
 *
 * Only a `ref:` completion calls this (never opening a document). The listings it loads stay in
 * the navigation store, so a later completion asks only for folders still missing; completion
 * requests while one priming runs (every keystroke in a `ref:` value) share it. Its folder loads
 * are background loads: at most `FOLDER_LISTING_CONCURRENCY` run at once, behind folders the
 * person opens.
 */
export function primeHostedComponents(): Promise<void> {
  priming ??= startPriming().finally(() => {
    priming = null;
  });
  return priming;
}

let priming: Promise<void> | null = null;

function startPriming(): Promise<void> {
  return new Promise((settle) => {
    let off: (() => void) | null = null;
    let done = false;
    const step = () => {
      if (done) return;
      const state = managedNavStore.get();
      if (state.personal.status === "idle")
        void managedNavActions.loadPersonal();
      if (state.shared.status === "idle") void managedNavActions.loadShared();
      if (state.index.status === "idle") void managedNavActions.loadIndex();
      for (const id of collectionFolderIds(knownFolders(state)))
        if (!state.documents[id])
          void managedNavActions.loadDocuments(id, false, { background: true });
      const now = managedNavStore.get();
      const busy =
        [now.personal.status, now.shared.status, now.index.status].includes(
          "loading",
        ) ||
        collectionFolderIds(knownFolders(now)).some(
          (id) => now.documents[id]?.status === "loading",
        );
      if (busy) return;
      done = true;
      off?.();
      settle();
    };
    off = managedNavStore.subscribe(step);
    step();
  });
}

/** A `ws/` file path the open document names and the publication that resolves it. */
export interface ResolvedReference {
  documentId: string;
  publicationId: string;
}

/** The reads that resolve a reference: the author read, else the published read. */
export type ReferenceClient = Pick<
  ManagedClient,
  "getDocument" | "getPublishedDocument"
>;

/**
 * The document the alias form `path` names, as the server shows it to this session, or null for
 * any other path, `ownId`, and a document this person cannot read. Someone who may read the
 * document only as published (the author read is 404 for them) gets its current publication
 * (`published-read.ts`).
 */
async function readReferenced(
  client: ReferenceClient,
  path: string,
  ownId: string,
): Promise<(ReferableDocument & { id: string }) | null> {
  const id = aliasedDocumentId(path);
  if (!id || id === ownId) return null;
  try {
    const read = await readDocumentOrPublished(client, id);
    return read.source === "head"
      ? read.document
      : {
          ...read.published.document,
          publicationId: read.published.publication.id,
        };
  } catch (error) {
    // Unknown or unreadable: never pinned (no existence leaks either way).
    if (isManagedApiError(error) && [400, 403, 404].includes(error.status))
      return null;
    throw error;
  }
}

/**
 * The current publication `path` names for this session, or null: the alias form, a document
 * the server lets this person read, published, a diagram or component, and not `ownId`. A pin
 * needs only `publication.read`.
 */
export async function resolvePublishedReference(
  client: ReferenceClient,
  path: string,
  ownId: string,
): Promise<ResolvedReference | null> {
  const doc = await readReferenced(client, path, ownId);
  if (!doc?.publicationId || referenceSource(doc, true) !== "publication")
    return null;
  return { documentId: doc.id, publicationId: doc.publicationId };
}

/**
 * The source a save of `ownId` (`shared` or private) pins `path` to, or null
 * (`referenceSource`): the current publication, else a draft's current revision.
 */
export async function resolveReferenceSource(
  client: ReferenceClient,
  path: string,
  ownId: string,
  shared: boolean,
): Promise<SourceSelection | null> {
  const doc = await readReferenced(client, path, ownId);
  const source = doc ? referenceSource(doc, shared) : null;
  if (source === "publication")
    return { type: "publication", publicationId: doc!.publicationId! };
  if (source === "draft")
    return {
      type: "revision",
      documentId: doc!.id,
      revisionId: doc!.headRevisionId!,
    };
  return null;
}

function astOf(yaml: string): ArchDiagram | null {
  try {
    const parsed = parseArchYaml(yaml);
    return normalizeArch(parsed.raw, parsed.sourceMap).ast ?? null;
  } catch {
    return null;
  }
}

const hasText = (files: ComponentFiles, path: string) => {
  const file = files.get(path);
  return !!file && "text" in file;
};

/**
 * The pins a save of `yaml` adds: one pin per `ws/<id>` the parent revision does not cover and
 * that resolves (`resolveReferenceSource`; `shared` is the saved document's visibility, shared
 * when not given). `files` is the shown snapshot's map;
 * when every reference has text there, nothing is read. Otherwise the parent revision's own
 * snapshot is read, so a pin the server already has (from a save the shown snapshot predates)
 * is never sent twice.
 */
export async function addedReferencePins({
  client,
  yaml,
  documentId,
  parentRevisionId,
  files,
  shared = true,
}: {
  client: ReferenceClient & Pick<ManagedClient, "getRevisionSnapshot">;
  yaml: string;
  documentId: string;
  parentRevisionId: string;
  files: ComponentFiles;
  shared?: boolean;
}): Promise<DiagramDependencySelection[]> {
  const ast = astOf(yaml);
  if (!ast) return [];
  const uncovered = [...new Set(diagramRefsOf(ast))].filter(
    (path) => !hasText(files, path) && aliasedDocumentId(path) !== null,
  );
  if (uncovered.length === 0) return [];
  const snapshot = await client.getRevisionSnapshot(
    documentId,
    parentRevisionId,
  );
  const pinned = new Set(
    snapshot.components.flatMap((c) => refFileOf(c.reference) ?? []),
  );
  const out: DiagramDependencySelection[] = [];
  for (const path of uncovered) {
    if (pinned.has(path)) continue;
    const source = await resolveReferenceSource(
      client,
      path,
      documentId,
      shared,
    );
    if (source)
      out.push({ kind: "diagram", reference: referenceOfPath(path), source });
  }
  return out;
}

/** The compiler's file map and recompile, as the browser binds them. */
export interface ReferenceCheckBinding {
  client: () => ReferenceClient;
  /** The open hosted document this check serves, or null. */
  documentId: () => string | null;
  /** The shown text's parsed diagram (the compile's AST), when it belongs to `documentId`. */
  ast: () => ArchDiagram | null | undefined;
  files: () => ComponentFiles;
  putFiles: (files: ComponentFiles) => void;
  recompile: () => void;
  subscribe: (listener: () => void) => () => void;
  /** Whether the open document is shared (the default) or private, for `referenceSource`. */
  shared?: () => boolean;
  /** Loaded listings, for a verdict without a request. */
  listed?: () => readonly (ReferableDocument & { id: string })[];
}

type Verdict = "pinnable" | "missing";

/**
 * Keeps local mode's `ref-missing` for every unpinned `ws/` reference of the open hosted document
 * that cannot be resolved: marks it missing (`null`) in the compiler's file map and recompiles.
 * A snapshot refresh replaces the map; the next change marks it again. Verdicts are kept per
 * document; a resolvable one is never marked, so it is drawn as soon as its pin is saved.
 */
export function startHostedReferenceCheck(
  binding: ReferenceCheckBinding,
): () => void {
  let forDocument: string | null = null;
  const verdicts = new Map<string, Verdict>();
  const asked = new Set<string>();
  let stopped = false;
  /** The last AST and file map checked: other store changes (selection, layout) cost nothing. */
  let seen: { ast: ArchDiagram; files: ComponentFiles } | null = null;

  const shared = () => binding.shared?.() ?? true;

  function listedVerdict(id: string): Verdict | null {
    const doc = binding.listed?.().find((d) => d.id === id);
    return doc && referenceSource(doc, shared()) ? "pinnable" : null;
  }

  function check() {
    if (stopped) return;
    const documentId = binding.documentId();
    if (documentId !== forDocument) {
      forDocument = documentId;
      verdicts.clear();
      asked.clear();
      seen = null;
    }
    if (!documentId) return;
    const ast = binding.ast();
    if (!ast) return;
    const files = binding.files();
    if (seen?.ast === ast && seen.files === files) return;
    seen = { ast, files };
    const missing: string[] = [];
    for (const path of neededFiles(ast, files)) {
      const id = aliasedDocumentId(path);
      const verdict =
        verdicts.get(path) ??
        (id === null || id === documentId ? "missing" : listedVerdict(id));
      if (verdict) verdicts.set(path, verdict);
      else if (!asked.has(path)) {
        asked.add(path);
        void resolveReferenceSource(
          binding.client(),
          path,
          documentId,
          shared(),
        )
          .then(
            (resolved) => (resolved ? "pinnable" : "missing") as Verdict,
            // A network failure decides nothing; the next change asks again.
            () => null,
          )
          .then((answer) => {
            if (stopped || forDocument !== documentId) return;
            if (answer) verdicts.set(path, answer);
            else asked.delete(path);
            seen = null;
            check();
          });
      }
      if (verdict === "missing") missing.push(path);
    }
    if (missing.length === 0) return;
    const next = new Map(files);
    for (const path of missing) next.set(path, null);
    binding.putFiles(next);
    binding.recompile();
  }

  const unsubscribe = binding.subscribe(check);
  check();
  return () => {
    stopped = true;
    unsubscribe();
  };
}
