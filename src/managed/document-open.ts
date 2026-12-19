/**
 * Opening a managed document page: the reads it needs, started as early as each one can be.
 *
 * Every request costs a database round trip in production, so the page never waits for one
 * read only to learn what the next one needs. Once the document read names the head revision,
 * the revision read and (for a diagram) its render snapshot start together; for a Markdown
 * document the head's references start alongside the revision read and wait in the prefetch of
 * `use-document-references.ts`, where the page's own references read takes them. The reader
 * visit is not started here: it records what the page shows, after it shows it.
 *
 * Failures are those of the serial reads before: a snapshot that cannot be read leaves links
 * unresolved (null); a references failure is the page's own `null`, never shown. React-free.
 */
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import type { ComponentFiles } from "../spec/compose/resolver";
import { isAbort, type ManagedClient } from "./client";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import type { ManagedDocument, ManagedRevision, Publication } from "./guards";
import { asksReferences } from "./image-asset-page";
import {
  publishedDocumentView,
  readDocumentOrPublished,
} from "./published-read";
import { prefetchDocumentReferences } from "./use-document-references";

export interface OpenedDocument {
  document: ManagedDocument;
  etag: string;
  head: ManagedRevision;
  /** The head's pinned components, so `ref: ws/components/...` links resolve. */
  components: ComponentFiles;
  catalog: CatalogLookup;
  snapshotRevisionId?: string;
  /**
   * Present when the person may read only the current publication (`published-read.ts`): the
   * page shows it read-only, with `document`/`head` projected from it and no ETag.
   */
  published?: Publication;
}

export type OpenClient = Pick<
  ManagedClient,
  | "getDocument"
  | "getPublishedDocument"
  | "getRevision"
  | "getRevisionSnapshot"
  | "documentReferences"
  | "publicationReferences"
>;

/** Reads the page's document; aborting `signal` also drops a references read nobody took. */
export async function openManagedDocument(
  client: OpenClient,
  id: string,
  signal: AbortSignal,
  {
    markdown,
    source,
    prefetchReferences = prefetchDocumentReferences,
  }: {
    /** The document is drawn by the Markdown workspace (no snapshot, catalog or compile). */
    markdown: (document: Pick<ManagedDocument, "kind">) => boolean;
    /** An explicit story version never silently falls back to a different source. */
    source?: "head" | "published";
    prefetchReferences?: typeof prefetchDocumentReferences;
  },
): Promise<OpenedDocument> {
  // The author read; a reader who may read only the publication gets that instead.
  const read =
    source === "published"
      ? {
          source: "published" as const,
          published: await client.getPublishedDocument(id, signal),
        }
      : source === "head"
        ? await client.getDocument(id, signal).then(({ value, etag }) => ({
            source: "head" as const,
            document: value,
            etag,
          }))
        : await readDocumentOrPublished(client, id, signal);
  if (read.source === "published") {
    const { snapshot, publication } = read.published;
    return {
      ...publishedDocumentView(read.published),
      etag: "",
      components: snapshotComponentFiles(snapshot),
      catalog: snapshotCatalog(snapshot),
      snapshotRevisionId: snapshot.root.revisionId,
      published: publication,
    };
  }
  const { document, etag } = read;
  // DG-543: a whiteboard retired by a merge answers the board it moved into; its revisions are
  // read under that board's id (the page then moves its address there).
  const documentId = document.id;
  const headId = document.headRevisionId;
  const text = markdown(document);
  // Only the Markdown workspace asks the head's references (an Image asset never does).
  if (text && asksReferences(document.kind) && !signal.aborted) {
    const drop = prefetchReferences(client, documentId, headId);
    signal.addEventListener("abort", drop, { once: true });
  }
  const revisionRead = client.getRevision(documentId, headId, signal);
  // A snapshot that cannot be read leaves links unresolved (the compiler says so). A Markdown
  // document has no links to resolve (DG-136).
  const snapshotRead = text
    ? Promise.resolve(null)
    : client
        .getRevisionSnapshot(documentId, headId, signal)
        .catch((error: unknown) => {
          if (isAbort(error)) throw error;
          return null;
        });
  const [head, snapshot] = await Promise.all([revisionRead, snapshotRead]);
  return {
    document,
    etag,
    head,
    components: snapshotComponentFiles(snapshot),
    catalog: snapshotCatalog(snapshot),
    snapshotRevisionId: head.id,
  };
}
