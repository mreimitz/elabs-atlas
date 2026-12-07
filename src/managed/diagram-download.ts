/**
 * DG-58: a hosted diagram's download (the picture, Copy as PNG, the interactive page), and
 * DG-560 a chart's (the same, and its printed PDF), is
 * recorded on the server and carries where it came from in its own metadata
 * (`src/io/download-stamp.ts`). Owner decision 2026-10-27: no notice on screen, the picture is
 * unchanged, and a record that fails never holds the download back. Markdown documents keep
 * their own export records (`document-export/export-actions.ts`). React-free.
 */
import type { DownloadStamp } from "../io/download-stamp";
import type { CreateDownloadRecordInput, ManagedClient } from "./client";
import type { ShownManagedDocument } from "./document-store";
import type { DocumentKind } from "./guards";
import { publicationLinkUrl } from "./publication-link";

export type DiagramDownloadFormat = CreateDownloadRecordInput["format"];

/** The kinds drawn from their own revision: the server records a download of these only. */
const DRAWN_KINDS: ReadonlySet<DocumentKind> = new Set([
  "diagram",
  "component",
  "catalog-entry",
  "chart",
]);

export interface DiagramDownload {
  documentId: string;
  source: { revisionId: string } | { publicationId: string };
  stamp: DownloadStamp;
}

/**
 * What a download of the shown document records and carries, or `null` when neither a hosted
 * diagram nor a chart is shown (nothing is recorded or stamped). A reader shown a publication downloads that
 * publication; everyone else the last saved revision.
 */
export function diagramDownload(
  shown: ShownManagedDocument | null,
  location: Pick<Location, "origin" | "pathname">,
  now: Date,
): DiagramDownload | null {
  if (!shown || !DRAWN_KINDS.has(shown.document.kind)) return null;
  const { document, head, publication } = shown;
  return {
    documentId: document.id,
    source: publication
      ? { publicationId: publication.id }
      : { revisionId: head.id },
    stamp: {
      title: publication?.title ?? document.title,
      source: publication
        ? publicationLinkUrl(publication.id, location)
        : `${location.origin}${location.pathname}#m/doc/${document.id}`,
      revisionId: publication?.revisionId ?? head.id,
      version: publication
        ? `Published version ${publication.number}`
        : "Latest saved version",
      exportedAt: now.toISOString(),
    },
  };
}

/** Records one download without waiting; a refused or failed record is dropped. */
export function recordDiagramDownload(
  client: Pick<ManagedClient, "createDownloadRecord">,
  download: DiagramDownload,
  format: DiagramDownloadFormat,
): void {
  void client
    .createDownloadRecord(download.documentId, { format, ...download.source })
    .catch(() => {});
}
