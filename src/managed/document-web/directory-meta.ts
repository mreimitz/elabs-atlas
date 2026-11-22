/**
 * DG-377 (RS-33 contract 4 section 2): a directory row's meta, the resolved asset's state and the
 * date of its latest revision, from the reader's own read of the linked document (the author
 * read, else its current publication, as the document page reads it: `readDocumentOrPublished`).
 * Every document is read once per page however often it is linked, at most four at a time
 * (`link-cache.ts`). Neither read answering is `restricted`, whatever the reason (missing,
 * refused, failed): the row keeps the link's words, is no link and shows no meta, so it reveals
 * neither the target's existence nor its state. Outside the hosted app (the published view, no
 * link layer) nothing is read and the row draws no meta.
 */
import { createLinkCache, useLinkCache } from "../../links/link-cache";
import { linkLayerActive } from "../../interaction/surface-link";
import { readDocumentOrPublished } from "../published-read";
import { managedClient } from "../store";

export type DirectoryMeta =
  | { status: "loading" }
  | { status: "none" }
  | { status: "restricted" }
  | {
      status: "ready";
      /** `published` when the reader sees a publication of it, else `draft`. */
      state: "published" | "draft";
      /** When its latest revision the reader sees was made (an ISO date-time), if known. */
      date: string | null;
    };

type Read = Exclude<DirectoryMeta, { status: "loading" } | { status: "none" }>;

async function readMeta(id: string): Promise<Read> {
  try {
    const read = await readDocumentOrPublished(managedClient(), id);
    if (read.source === "head") {
      const { document } = read;
      return {
        status: "ready",
        state: document.publicationId ? "published" : "draft",
        date: document.updatedAt ?? null,
      };
    }
    return {
      status: "ready",
      state: "published",
      date: read.published.publication.createdAt ?? null,
    };
  } catch {
    return { status: "restricted" };
  }
}

const metas = createLinkCache<Read>(readMeta);

/** The meta of `documentId`, read once per page (what a row shows once it is answered). */
export function readDirectoryMeta(documentId: string): Promise<Read> {
  return metas.get(documentId);
}

/** Test seam: forget every cached read. */
export function clearDirectoryMetaCache(): void {
  metas.clear();
}

/** The meta of the row that links `documentId`. */
export function useDirectoryMeta(documentId: string | null): DirectoryMeta {
  const active = linkLayerActive();
  const answer = useLinkCache(metas, active ? documentId : null);
  if (!active || documentId === null) return { status: "none" };
  return answer ?? { status: "loading" };
}

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** A meta date in the reader's locale, or null when it is absent or unreadable. */
export function metaDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : DAY.format(date);
}
