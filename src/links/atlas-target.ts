/**
 * DG-283: what an Atlas link's icon and card show, from reads the reader may already make.
 *
 * - A hosted document: the author read, or (only when that is refused) its current publication
 *   (`readDocumentOrPublished`, as the document page reads it). Its kind gives the icon and the
 *   type; the card adds the folder's name (from the folders the app has loaded, else one folder
 *   read) and a summary (a diagram's `description`, a Markdown document's front matter
 *   `description`, else its `subtitle`). Neither read answering is one `unavailable` result,
 *   whatever the reason (missing, refused, failed), so the card and icon reveal neither the
 *   target's existence nor its type, as the server's not-found policy does.
 * - A catalog entry: the catalog the app already loads (`catalogService`).
 * - Any other Atlas page (Home, Settings, Reviews, …): its name only.
 *
 * Every document is read once per page however often it is linked, at most four at a time
 * (`link-cache.ts`); the folder and summary are read only when a card opens.
 */
import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import { catalogService } from "../catalog/catalog-service";
import { kindIcon, kindLabel, referenceIcon } from "../managed/asset-kinds";
import {
  readFrontMatter,
  readYamlText,
} from "../managed/document-front-matter";
import type { DocumentKind, ManagedRevision } from "../managed/guards";
import {
  publishedDocumentView,
  readDocumentOrPublished,
} from "../managed/published-read";
import { knownFolders, managedClient, managedNavStore } from "../managed/store";
import type { AtlasTarget } from "./classify-link";
import { createLinkCache, useLinkCache } from "./link-cache";
import { LINK_LABELS } from "./link-labels";

/** The generic Atlas icon: an unknown, unavailable or non-asset target (the registry's, DG-286). */
export const ATLAS_LINK_ICON: LucideIcon = referenceIcon("atlas");

export interface DocumentBrief {
  status: "ready";
  id: string;
  kind: DocumentKind;
  title: string;
  folderId: string;
  /** The revision a reader sees: the head for an author, else the published revision. */
  revision: () => Promise<ManagedRevision | null>;
}
export type BriefResult = DocumentBrief | { status: "unavailable" };

export interface DocumentDetails {
  folder: string | null;
  summary: string | null;
}

const UNAVAILABLE = { status: "unavailable" } as const;

async function readBrief(id: string): Promise<BriefResult> {
  const client = managedClient();
  try {
    const read = await readDocumentOrPublished(client, id);
    if (read.source === "head") {
      const { document } = read;
      return {
        status: "ready",
        id,
        kind: document.kind,
        title: document.title,
        folderId: document.folderId,
        revision: () =>
          client.getRevision(id, document.headRevisionId).catch(() => null),
      };
    }
    const { document, head } = publishedDocumentView(read.published);
    return {
      status: "ready",
      id,
      kind: document.kind,
      title: document.title,
      folderId: document.folderId,
      revision: () => Promise.resolve(head),
    };
  } catch {
    return UNAVAILABLE;
  }
}

const briefs = createLinkCache<BriefResult>(readBrief);

const MARKDOWN_KINDS: ReadonlySet<DocumentKind> = new Set([
  "doc",
  "story",
  "story-template",
]);

const summaryText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, 600)
    : typeof value === "number"
      ? String(value)
      : null;

/** A document's summary from its text: `description`, else (Markdown) `subtitle`. */
export function summaryOf(kind: DocumentKind, text: string): string | null {
  if (MARKDOWN_KINDS.has(kind)) {
    const { value } = readFrontMatter(text);
    return summaryText(value?.description) ?? summaryText(value?.subtitle);
  }
  return summaryText(readYamlText(text).value?.description);
}

async function folderName(folderId: string): Promise<string | null> {
  const known = knownFolders(managedNavStore.get()).find(
    (folder) => folder.id === folderId,
  );
  if (known) return known.name;
  try {
    return (await managedClient().getFolder(folderId)).value.name;
  } catch {
    return null;
  }
}

const details = createLinkCache<DocumentDetails | null>(async (id) => {
  const brief = await briefs.get(id);
  if (brief.status !== "ready") return null;
  const [folder, revision] = await Promise.all([
    folderName(brief.folderId),
    brief.revision(),
  ]);
  return {
    folder,
    summary: revision ? summaryOf(brief.kind, revision.yaml) : null,
  };
});

/**
 * DG-285: the name of a document's folder alone (no revision read), for a referenced diagram's
 * card and its usage lines. `null` when the document or its folder cannot be read.
 */
const folders = createLinkCache<string | null>(async (id) => {
  const brief = await briefs.get(id);
  return brief.status === "ready" ? folderName(brief.folderId) : null;
});

/** The cached read of one linked document (shared with the Preview modal). */
export const documentBrief = (id: string): Promise<BriefResult> =>
  briefs.get(id);

/** Test seam: forget every cached document read. */
export function clearAtlasTargetCache(): void {
  briefs.clear();
  details.clear();
  folders.clear();
}

/**
 * The folder `documentId` sits in (DG-285): `undefined` while it is read (or for `null`), `null`
 * when it cannot be read, whatever the reason, so nothing is said about an unreadable document.
 */
export function useDocumentFolder(
  documentId: string | null,
): string | null | undefined {
  return useLinkCache(folders, documentId);
}

/**
 * The title and kind of `documentId` from the reader's own read (DG-285): `undefined` while it is
 * read (or for `null`), `null` when it cannot be read.
 */
export function useDocumentBrief(
  documentId: string | null,
): Pick<DocumentBrief, "title" | "kind"> | null | undefined {
  const brief = useLinkCache(briefs, documentId);
  if (brief === undefined) return undefined;
  return brief.status === "ready"
    ? { title: brief.title, kind: brief.kind }
    : null;
}

/** What an Atlas link's icon and card draw. */
export type AtlasCardModel =
  | { status: "loading"; icon: LucideIcon }
  | { status: "unavailable"; icon: LucideIcon }
  | {
      status: "ready";
      icon: LucideIcon;
      /** The asset kind, for a hosted document. */
      kind?: DocumentKind;
      type: string;
      title: string;
      folder: string | null;
      summary: string | null;
      /** False while the folder and summary are still being read. */
      complete: boolean;
    };

const readCatalog = () => catalogService.state();
const noSubscription = () => () => {};

/**
 * The model of `target`'s icon (`withDetails` false: one cached document read) or card
 * (`withDetails` true: also the folder and the summary).
 */
export function useAtlasTarget(
  target: AtlasTarget,
  withDetails: boolean,
): AtlasCardModel {
  const documentId = target.kind === "document" ? target.id : null;
  const brief = useLinkCache(briefs, documentId);
  const more = useLinkCache(
    details,
    withDetails && brief?.status === "ready" ? documentId : null,
  );
  // Only a catalog link follows the catalog's loading.
  const catalog = useSyncExternalStore(
    target.kind === "catalog" ? catalogService.subscribe : noSubscription,
    readCatalog,
    readCatalog,
  );
  if (target.kind === "page")
    return {
      status: "ready",
      icon: ATLAS_LINK_ICON,
      type: LINK_LABELS.page,
      title: target.name ?? LINK_LABELS.pages[target.page],
      folder: null,
      summary: null,
      complete: true,
    };
  if (target.kind === "catalog") {
    const entry = catalogService.get(target.name);
    if (!entry)
      return catalog.loaded
        ? { status: "unavailable", icon: ATLAS_LINK_ICON }
        : { status: "loading", icon: ATLAS_LINK_ICON };
    return {
      status: "ready",
      icon: kindIcon("catalog-entry"),
      kind: "catalog-entry",
      type: kindLabel("catalog-entry"),
      title: entry.label,
      folder: entry.folder ?? entry.vendor,
      summary: entry.description?.trim() || null,
      complete: true,
    };
  }
  if (!brief) return { status: "loading", icon: ATLAS_LINK_ICON };
  if (brief.status !== "ready")
    return { status: "unavailable", icon: ATLAS_LINK_ICON };
  return {
    status: "ready",
    icon: kindIcon(brief.kind),
    kind: brief.kind,
    type: kindLabel(brief.kind),
    title: brief.title,
    folder: more?.folder ?? null,
    summary: more?.summary ?? null,
    complete: !withDetails || more !== undefined,
  };
}
