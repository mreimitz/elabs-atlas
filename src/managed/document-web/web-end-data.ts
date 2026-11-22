/**
 * DG-378 (RS-33 contract 4 section 5): what the Web reader's end matter says, from what the page
 * already reads and nothing more: the resolved embeds of the references answer (the assets), the
 * shown document (the colophon, its folder) and the folder's listing, the reader's own authoring
 * views and the published library (`managedNavActions.loadDocuments`), so previous and next only
 * name documents this reader may open, in the folder's order (`sidebarDocuments`). No route of
 * its own: a folder not listed yet is listed in the background, as the reference picker does.
 */
import { useEffect, useMemo } from "react";
import { managedPath } from "../../state/managed-path";
import { toHash } from "../../routes/use-hash";
import { kindLabel } from "../asset-kinds";
import { coverFields } from "../document-export/cover-fields";
import type { DocumentReferences, ResolvedEmbed } from "../document-embeds";
import { useShownManagedDocument } from "../document-store";
import { DOCUMENT_EMBED_LABELS } from "../figures/embed-placeholder";
import { WEB_FIGURE_LABELS } from "../figures/web-figure-frame";
import { sidebarDocuments, type FolderListing } from "../library-collections";
import { managedNavActions, useKnownFolders, useManagedNav } from "../store";
import type {
  WebEndAsset,
  WebEndMatter,
  WebEndNeighbour,
} from "./web-end-matter-view";

export const WEB_END_DATA_LABELS = {
  published: "Published",
  publishedOn: (date: string) => `Published ${date}`,
  updated: (date: string) => `Updated ${date}`,
} as const;

const STATES: Partial<Record<ResolvedEmbed["status"], string>> = {
  published: WEB_END_DATA_LABELS.published,
  draft: WEB_FIGURE_LABELS.draft,
  withdrawn: WEB_FIGURE_LABELS.withdrawn,
};

/**
 * One row per embed the page resolves to a document (a restricted, cyclic or too deep one names
 * none), once per document, in the text's order: its title, its kind, its publication and its
 * state (contract 4 section 5).
 */
export function endAssets(
  embeds: readonly ResolvedEmbed[] | null | undefined,
): WebEndAsset[] | null {
  if (!embeds) return null;
  const seen = new Set<string>();
  const rows: WebEndAsset[] = [];
  for (const embed of embeds) {
    const target = embed.target;
    const state = STATES[embed.status];
    if (!target || !state || seen.has(target.documentId)) continue;
    seen.add(target.documentId);
    rows.push({
      key: target.documentId,
      title: target.title,
      facts: [
        kindLabel(target.kind),
        ...(target.publicationNumber
          ? [WEB_FIGURE_LABELS.publication(target.publicationNumber)]
          : []),
        state,
        ...(target.changedSinceApproval
          ? [DOCUMENT_EMBED_LABELS.changedSinceApproval]
          : []),
      ],
    });
  }
  return rows;
}

/** The documents before and after `id` among the folder's Markdown documents, in its order. */
export function endNeighbours(
  id: string,
  docs: readonly FolderListing[],
  slot: string | undefined,
): { previous: WebEndNeighbour | null; next: WebEndNeighbour | null } {
  const unique = new Map<string, FolderListing>();
  for (const doc of docs)
    if (doc.kind === "doc" && !unique.has(doc.id)) unique.set(doc.id, doc);
  const ordered = sidebarDocuments({ slot } as never, [...unique.values()]);
  const at = ordered.findIndex((doc) => doc.id === id);
  const of = (doc: FolderListing | undefined): WebEndNeighbour | null =>
    doc
      ? {
          title: doc.title,
          href: toHash({ kind: "doc", path: managedPath(doc.id) }),
        }
      : null;
  if (at < 0) return { previous: null, next: null };
  return { previous: of(ordered[at - 1]), next: of(ordered[at + 1]) };
}

/**
 * Previous and next as the page knows them: `undefined` while the folder's listing or the folder
 * itself (its name, its order) has not come yet, or while the listing's first page is being
 * (re)read (`loadDocuments` empties it meanwhile), so the part holds its place (`WebEnd`); null
 * when the folder has no neighbours to name, or its listing failed before the folder came.
 */
export function endNeighbourFacts(
  documentId: string,
  folderId: string | null | undefined,
  listing: { status?: string; items: readonly FolderListing[] } | undefined,
  folder: { name: string; slot?: string } | undefined,
): WebEndMatter["neighbours"] {
  if (!folderId) return null;
  // DG-378 review: a listing that failed never comes; without the folder there is nothing to
  // wait for either, so the part lets go of its place.
  if (listing?.status === "error" && !folder) return null;
  if (!listing || !folder) return undefined;
  if (listing.status === "loading" && !listing.items.length) return undefined;
  if (!listing.items.length) return null;
  return {
    folder: folder.name,
    ...endNeighbours(documentId, listing.items, folder.slot),
  };
}

/**
 * The assets part: the rows of the resolved embeds; `undefined` while the references read is on
 * its way (the part holds its place); null once it has answered without embeds, or failed
 * (DG-378 review: a failed read must not hold the place for good).
 */
export function endAssetsFacts(
  references: DocumentReferences | null,
  settled: boolean,
): WebEndMatter["assets"] {
  if (references?.embeds) return endAssets(references.embeds);
  return settled ? null : undefined;
}

const dateOf = (iso: string | null | undefined): string | null => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime())
    ? coverFields({ frontMatter: null, name: "", exportDate: date }).date
    : null;
};

/**
 * The page's end matter facts, or null off a managed document page. A part whose answer has not
 * come yet is `undefined` (the assets before the references, previous and next before the
 * folder's listing, everything before the page's document), so the end matter holds its place
 * from the first paint (`WebEnd`).
 */
export function useWebEndMatter(
  path: string | null | undefined,
  references: DocumentReferences | null,
  /** Whether the references read has answered (`useDocumentReferencesState`). */
  settled = false,
): WebEndMatter | null {
  const shown = useShownManagedDocument(path ?? null);
  const folderId = shown?.document.folderId ?? null;
  const listing = useManagedNav((state) =>
    folderId ? state.documents[folderId] : undefined,
  );
  const folders = useKnownFolders();
  useEffect(() => {
    if (folderId && !listing)
      void managedNavActions.loadDocuments(folderId, false, {
        background: true,
      });
  }, [folderId, listing]);
  return useMemo(() => {
    if (!path) return null;
    const sectionHref = (section: string) =>
      toHash({ kind: "doc", path, section });
    const assets = endAssetsFacts(references, settled);
    if (!shown)
      return {
        place: path,
        assets,
        neighbours: undefined,
        colophon: undefined,
        sectionHref,
      };
    const { document, head, publication } = shown;
    const folder = folders.find((f) => f.id === document.folderId);
    const published = dateOf(publication?.createdAt);
    const updated = dateOf(head.createdAt);
    return {
      place: path,
      assets,
      neighbours: endNeighbourFacts(
        document.id,
        document.folderId,
        listing,
        folder,
      ),
      colophon: publication
        ? [
            ...(published ? [WEB_END_DATA_LABELS.publishedOn(published)] : []),
            WEB_FIGURE_LABELS.publication(publication.number),
          ].join(" · ")
        : updated
          ? WEB_END_DATA_LABELS.updated(updated)
          : null,
      sectionHref,
    };
  }, [shown, path, references, settled, listing, folders]);
}
