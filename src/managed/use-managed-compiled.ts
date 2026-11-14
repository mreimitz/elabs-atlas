/**
 * The managed Home's pictures: a managed document read through the managed API only and
 * compiled for the read-only canvases of the "Recently opened" cards. Never the
 * local `/api/workspace/*`, `/api/catalog` or `/api/components` services, and never the editor's shared component files (`putComponentFiles`): the pinned
 * components of the head's render snapshot are passed to the compiler directly, as the
 * document page's `RevisionBody` does. Nothing is written anywhere.
 *
 * Per document: `getDocument`, then the head's render snapshot (root text and pinned
 * components); a snapshot that cannot be read falls back to the head revision with no component
 * files, so links stay unresolved and the compiler says so. Someone who may read the document
 * only as published (`getDocument` refused) gets its current publication and that publication's
 * pinned snapshot instead (`published-read.ts`); a document readable neither way (403 or 404)
 * forgets the recent entry.
 * Texts are cached in memory by revision (a small LRU), so a Home visit after another one asks
 * only whether the head moved. Cards load at most two at a time; every load is abortable.
 */
import { useEffect, useState } from "react";
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import { compileText, type CompiledDiagram } from "../state/compile-text";
import type { ComponentFiles } from "../spec/compose/resolver";
import { shapeOfYaml, type DiagramShape } from "../workspace/diagram-shape";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  type ManagedClient,
} from "./client";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import type {
  ManagedDocument,
  PublishedDocumentItem,
  RenderSnapshot,
} from "./guards";
import type { FolderListing } from "./library-collections";
import { publishedRecent, readDocumentOrPublished } from "./published-read";
import { forgetManagedOpen, noteManagedTitle } from "./recent";
import { managedClient } from "./store";

/** How many revision texts stay in memory (each with its pinned components). */
export const SOURCE_CACHE_LIMIT = 24;
/** How many card loads run at once (each is a document read, then at most two text reads). */
export const CARD_CONCURRENCY = 2;

interface Source {
  yaml: string;
  files: ComponentFiles;
  catalog: CatalogLookup;
  /** Computed on first use. `null`: the text has no shape a cover can draw. */
  shape?: DiagramShape | null;
  compiled?: CompiledDiagram;
}

const sources = new Map<string, Source>();
/**
 * The last document read per ID: titles and heads for an immediate picture on a revisit. A
 * reader's entry is the library's published entry (`published-read.ts`).
 */
const documents = new Map<string, FolderListing>();

/**
 * What a picture of `document` is drawn from: a draft's head revision, or (for someone who may
 * read only that) the current publication. Also the canvas identity: it changes with the text.
 */
export function pictureKey(
  document:
    | Pick<ManagedDocument, "id" | "headRevisionId">
    | Pick<PublishedDocumentItem, "id" | "publicationId">,
): string {
  return "headRevisionId" in document
    ? `${document.id}:${document.headRevisionId}`
    : `${document.id}:publication:${document.publicationId}`;
}

const sourceKey = pictureKey;

function sourceOf(snapshot: RenderSnapshot): Source {
  return {
    yaml: snapshot.root.yaml,
    files: snapshotComponentFiles(snapshot),
    catalog: snapshotCatalog(snapshot),
  };
}

function cached(key: string): Source | undefined {
  const hit = sources.get(key);
  if (hit) {
    // Most recently used last.
    sources.delete(key);
    sources.set(key, hit);
  }
  return hit;
}

function remember(key: string, source: Source): void {
  sources.delete(key);
  sources.set(key, source);
  while (sources.size > SOURCE_CACHE_LIMIT)
    sources.delete(sources.keys().next().value!);
}

/** Test seam: forget every cached document and text. */
export function clearManagedCompiledCache(): void {
  sources.clear();
  documents.clear();
}

function shapeOf(source: Source): DiagramShape | undefined {
  if (source.shape === undefined)
    source.shape = shapeOfYaml(source.yaml) ?? null;
  return source.shape ?? undefined;
}

function compiledOf(source: Source): CompiledDiagram {
  return (source.compiled ??= compileText(source.yaml, {
    files: source.files,
    catalog: source.catalog,
  }));
}

/**
 * The document's current head or, for someone who may read only that, its current publication
 * (whose text is kept at once: the read carries it). A document neither readable as a draft nor
 * as published (403 or 404) leaves Recent.
 */
export async function readManagedDocument(
  id: string,
  signal: AbortSignal,
  client: ManagedClient = managedClient(),
): Promise<FolderListing> {
  try {
    const read = await readDocumentOrPublished(client, id, signal);
    if (read.source === "head") {
      documents.set(id, read.document);
      noteManagedTitle(read.document);
      return read.document;
    }
    const { document, snapshot } = read.published;
    remember(sourceKey(document), sourceOf(snapshot));
    documents.set(id, document);
    noteManagedTitle(publishedRecent(document));
    return document;
  } catch (error) {
    if (
      !isAbort(error) &&
      isManagedApiError(error) &&
      (error.status === 403 || error.status === 404)
    ) {
      documents.delete(id);
      forgetManagedOpen(id);
    }
    throw error;
  }
}

/**
 * The head revision's (or a reader's publication's) text and pinned components, from memory when
 * it did not move.
 */
export async function readManagedSource(
  document:
    | Pick<ManagedDocument, "id" | "headRevisionId">
    | Pick<PublishedDocumentItem, "id" | "publicationId">,
  signal: AbortSignal,
  client: ManagedClient = managedClient(),
): Promise<Source> {
  const key = sourceKey(document);
  const hit = cached(key);
  if (hit) return hit;
  if (!("headRevisionId" in document)) {
    // A publication's pinned snapshot (`publication.read`); there is no draft text to fall to.
    const { snapshot } = await client.getPublicationSnapshot(
      document.publicationId,
      signal,
    );
    const source = sourceOf(snapshot);
    remember(key, source);
    return source;
  }
  let source: Source;
  try {
    const snapshot = await client.getRevisionSnapshot(
      document.id,
      document.headRevisionId,
      signal,
    );
    source = sourceOf(snapshot);
  } catch (error) {
    if (isAbort(error)) throw error;
    // No snapshot (no `history.read`, or it cannot be resolved): the head's own text.
    const revision = await client.getRevision(
      document.id,
      document.headRevisionId,
      signal,
    );
    source = {
      yaml: revision.yaml,
      files: snapshotComponentFiles(null),
      catalog: snapshotCatalog(null),
    };
  }
  remember(key, source);
  return source;
}

export interface ManagedCover {
  document: FolderListing;
  compiled: CompiledDiagram;
  shape?: DiagramShape;
}

function abortError(): DOMException {
  return new DOMException("The load was cancelled.", "AbortError");
}

/** Runs at most `max` tasks at once; a task whose signal aborts while queued never starts. */
export function createLimiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    while (active < max && queue.length > 0) queue.shift()!();
  };
  const run = <T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const start = () => {
        signal.removeEventListener("abort", cancel);
        active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            next();
          });
      };
      const cancel = () => {
        const index = queue.indexOf(start);
        if (index >= 0) queue.splice(index, 1);
        reject(abortError());
      };
      signal.addEventListener("abort", cancel, { once: true });
      queue.push(start);
      next();
    });
  return {
    run,
    /** Tasks running now (for tests). */
    active: () => active,
    /** Tasks waiting (for tests). */
    waiting: () => queue.length,
  };
}

export const cardLimiter = createLimiter(CARD_CONCURRENCY);

/** A card: the current revision compiled with pinned components, two cards at a time. */
export function loadManagedCover(
  id: string,
  signal: AbortSignal,
): Promise<ManagedCover> {
  return cardLimiter.run(async () => {
    const document = await readManagedDocument(id, signal);
    const source = await readManagedSource(document, signal);
    if (signal.aborted) throw abortError();
    const shape = shapeOf(source);
    return {
      document,
      compiled: compiledOf(source),
      ...(shape ? { shape } : {}),
    };
  }, signal);
}

/** What memory already knows of a document: no request. */
function peek(id: string): {
  document: FolderListing | null;
  source: Source | undefined;
} {
  const document = documents.get(id) ?? null;
  return {
    document,
    source: document ? cached(sourceKey(document)) : undefined,
  };
}

export type ManagedCoverState =
  | {
      status: "loading";
      document: FolderListing | null;
      shape?: DiagramShape;
    }
  | ({ status: "ready" } & ManagedCover)
  | {
      status: "error";
      document: FolderListing | null;
      shape?: DiagramShape;
      error: string;
    };

function initialCover(id: string): ManagedCoverState {
  const { document, source } = peek(id);
  const shape = source ? shapeOf(source) : undefined;
  if (document && source)
    return {
      status: "ready",
      document,
      compiled: compiledOf(source),
      ...(shape ? { shape } : {}),
    };
  return { status: "loading", document };
}

/** A card's title and compiled scene, loaded only when its cover is near the viewport. */
export function useManagedCover(id: string, enabled = true): ManagedCoverState {
  const [state, setState] = useState<ManagedCoverState>(() =>
    enabled ? initialCover(id) : { status: "loading", document: null },
  );
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState(initialCover(id));
    loadManagedCover(id, controller.signal).then(
      (cover) => {
        if (!controller.signal.aborted) setState({ status: "ready", ...cover });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState({
          status: "error",
          document: peek(id).document,
          error: managedErrorMessage(error),
        });
      },
    );
    return () => controller.abort();
  }, [id, enabled]);
  return state;
}
