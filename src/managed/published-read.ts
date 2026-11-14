/**
 * Opening a document someone may read only as published. `GET /api/v1/documents/{id}` is the
 * author read (`document.read`): a reader of a shared folder gets 404 there. They may still read
 * the document's current publication (`GET /api/v1/documents/{id}/published`,
 * `publication.read`), so the document page, Home's covers and previews, the palette's titles
 * and the editor's `ws/` links read that instead.
 *
 * The rule (`readDocumentOrPublished`): the author read first, so an author always gets the head.
 * Only its refusal (404, or 403 from an older server) falls back to the published read. When
 * that is refused as well, the author read's own error stands: someone who may read neither sees
 * the same non-leaking "could not be opened" as before. Any other failure (an outage, a
 * malformed answer) is never masked by the fallback. React-free.
 */
import { isAbort, isManagedApiError, type ManagedClient } from "./client";
import type {
  ManagedDocument,
  ManagedRevision,
  PublishedDocument,
  PublishedDocumentItem,
} from "./guards";

export const PUBLISHED_READ_LABELS = {
  /** The page's reason in place of Edit (and the File menu's "View only."). */
  readOnly: "This is the published version. Only its authors can edit it.",
} as const;

/** The author read was refused: the document may still be readable as published. */
export function authorReadRefused(error: unknown): boolean {
  return (
    !isAbort(error) &&
    isManagedApiError(error) &&
    (error.status === 404 || error.status === 403)
  );
}

export type DocumentRead =
  | { source: "head"; document: ManagedDocument; etag: string }
  | { source: "published"; published: PublishedDocument };

/** The author read, or (only when it is refused) the current publication. See the file note. */
export async function readDocumentOrPublished(
  client: Pick<ManagedClient, "getDocument" | "getPublishedDocument">,
  id: string,
  signal?: AbortSignal,
): Promise<DocumentRead> {
  try {
    const { value, etag } = await client.getDocument(id, signal);
    return { source: "head", document: value, etag };
  } catch (error) {
    if (!authorReadRefused(error)) throw error;
    let published: PublishedDocument;
    try {
      published = await client.getPublishedDocument(id, signal);
    } catch (fallback) {
      // Neither read: the author read's own answer, so the two reveal nothing together.
      throw authorReadRefused(fallback) ? error : fallback;
    }
    return { source: "published", published };
  }
}

/**
 * The publication in the page's own shapes, so a reader gets the same page, bar and dialogs: the
 * published revision stands where an author sees the head. Nothing is ever written through it
 * (`version` is empty, the page offers no write), and `headRevisionId` is the published revision.
 */
export function publishedDocumentView(published: PublishedDocument): {
  document: ManagedDocument;
  head: ManagedRevision;
} {
  const { document: item, publication, snapshot } = published;
  const root = snapshot.root;
  return {
    document: {
      id: item.id,
      folderId: item.folderId,
      title: item.title,
      kind: item.kind,
      // A publication's audience is its folder's: a published document is never a private draft.
      visibility: "shared",
      ownerId: item.owner.id,
      headRevisionId: root.revisionId,
      publicationId: publication.id,
      lineage: null,
      deletedAt: null,
      version: "",
    },
    head: {
      id: root.revisionId,
      documentId: item.id,
      parentRevisionId: null,
      restoredFromRevisionId: null,
      actorId: publication.author.id,
      createdAt: publication.createdAt,
      summary: "",
      yaml: root.yaml,
      contentHash: root.contentHash,
      schemaVersion: root.schemaVersion,
      valid: root.valid,
      diagnostics: root.diagnostics,
      lineage: null,
      reviewBasePublicationId: null,
      author: publication.author,
    },
  };
}

/** A listing entry as the recent list records it (a published document is never private). */
export function publishedRecent(
  item: PublishedDocumentItem,
): Pick<ManagedDocument, "id" | "title" | "visibility" | "kind"> {
  return {
    id: item.id,
    title: item.title,
    visibility: "shared",
    kind: item.kind,
  };
}
