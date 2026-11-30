/**
 * DG-153 (owner 2026-10-17: "why don't you show a preview in the preview section of the card?"):
 * the covers of explorer cards that are not drawings.
 *
 * - A Markdown document: its first Atlas picture (`card-preview-text.ts`), filling the cover; with
 *   none, a page miniature (its title and first lines as plain text).
 * - An Image asset: the one picture its version links.
 * - A Media picture (DG-157): the picture itself.
 *
 * Each picture is read through the same content route the document's own view uses for what the
 * person may read: the head revision for whoever reads the draft, the current publication for a
 * reader of the published version only (the listing tells them apart, as `readManagedSource`
 * does). Reads start only once the card nears the viewport, and they queue behind the drawings'
 * covers on the same two-at-a-time limiter (`cardLimiter`), so a large folder never fetches all
 * at once. While loading the cover shows the kind's glyph; after a failure too (no error text on
 * a card). Every answer is remembered by version, so scrolling back asks nothing again.
 *
 * Covers carry `data-cover`: `loading`, `glyph`, `image` or `excerpt` (the browser walk's
 * markers).
 */
import { useEffect, useState } from "react";
import {
  documentCoverInfo,
  documentCoverParts,
  type DocumentCoverInfo,
} from "../home/asset-cover-model";
import { DocumentCoverPage } from "../home/document-cover";
import { CoverFrame, CoverPlaceholder } from "../home/landing-parts";
import { usePreviewVisible } from "../home/use-preview-visible";
import { assetKind } from "../managed/asset-kinds";
import type { DocumentKind } from "../managed/guards";
import { isAbort, type ManagedClient } from "../managed/client";
import {
  assetUrlFor,
  documentAssetUrl,
  type AssetSource,
} from "../managed/document-assets";
import { workspaceImageDrawing } from "../managed/document-asset-images-extension";
import type { ResolvedImage } from "../managed/document-embeds";
import { mediaPictureUrl, type MediaItem } from "../managed/document-media";
import {
  linkedImage,
  pictureAddress,
  type PictureSource,
} from "../managed/image-asset-page";
import type { FolderListing } from "../managed/library-collections";
import { useDocumentMedia } from "../managed/media-store";
import { managedClient } from "../managed/store";
import {
  cardLimiter,
  pictureKey,
  readManagedSource,
} from "../managed/use-managed-compiled";
import { markdownCardImages, markdownExcerpt } from "./card-preview-text";

/** What a non-drawing cover shows once loaded. */
export type CardPreview =
  | { kind: "image"; src: string }
  | { kind: "excerpt"; text: string; info: DocumentCoverInfo }
  /** Nothing to show (an Image asset that links no single picture): the kind's glyph. */
  | { kind: "none" };

type CardPreviewState =
  | { status: "loading" }
  | { status: "ready"; preview: CardPreview }
  | { status: "error" };

/** How many answers stay in memory (one per document version). */
export const CARD_PREVIEW_CACHE_LIMIT = 64;

const previews = new Map<string, CardPreview>();

function remembered(key: string): CardPreview | undefined {
  const hit = previews.get(key);
  if (hit) {
    previews.delete(key);
    previews.set(key, hit);
  }
  return hit;
}

function remember(key: string, preview: CardPreview): void {
  previews.delete(key);
  previews.set(key, preview);
  while (previews.size > CARD_PREVIEW_CACHE_LIMIT)
    previews.delete(previews.keys().next().value!);
}

/** Test seam: forget every remembered cover. */
export function clearCardPreviews(): void {
  previews.clear();
}

/** The content route of a Markdown document's attached images, for this version. */
export function cardAssetSource(listing: FolderListing): AssetSource {
  return "headRevisionId" in listing
    ? { kind: "document", revisionId: listing.headRevisionId }
    : { kind: "publication", publicationId: listing.publicationId };
}

/** The version of an Image asset whose linked picture the card shows. */
export function cardPictureSource(listing: FolderListing): PictureSource {
  return "headRevisionId" in listing
    ? {
        kind: "revision",
        documentId: listing.id,
        revisionId: listing.headRevisionId,
      }
    : { kind: "publication", publicationId: listing.publicationId };
}

async function workspaceImages(
  listing: FolderListing,
  signal: AbortSignal,
  client: ManagedClient,
): Promise<readonly ResolvedImage[]> {
  const references =
    "headRevisionId" in listing
      ? await client.documentReferences(
          listing.id,
          listing.headRevisionId,
          "live",
          signal,
        )
      : await client.publicationReferences(
          listing.publicationId,
          "live",
          signal,
        );
  return references.images ?? [];
}

/**
 * A Markdown document's cover: its first Atlas picture that resolves, else its miniature. An
 * attached image needs no request beyond the text; an Image asset's picture needs the text's
 * references (one request, only when such an image comes first).
 */
export async function loadMarkdownPreview(
  listing: FolderListing,
  signal: AbortSignal,
  client: ManagedClient = managedClient(),
): Promise<CardPreview> {
  const { yaml: text } = await readManagedSource(listing, signal, client);
  const source = cardAssetSource(listing);
  let resolved: ReadonlyMap<string, ResolvedImage> | null = null;
  for (const image of markdownCardImages(text)) {
    if (image.kind === "asset") {
      try {
        return { kind: "image", src: assetUrlFor(source, image.assetId) };
      } catch {
        continue;
      }
    }
    if (resolved === null) {
      try {
        const entries = await workspaceImages(listing, signal, client);
        resolved = new Map(entries.map((entry) => [entry.reference, entry]));
      } catch (error) {
        if (isAbort(error)) throw error;
        resolved = new Map();
      }
    }
    const drawing = workspaceImageDrawing(
      resolved.get(image.reference),
      image.alt,
    );
    if (drawing?.kind === "picture") return { kind: "image", src: drawing.src };
  }
  return {
    kind: "excerpt",
    text: markdownExcerpt(text, { title: listing.title }),
    // DG-490: the design and kind the text names, read from the text already loaded.
    info: documentCoverInfo(text),
  };
}

/** An Image asset's cover: the one picture its version links. */
export async function loadImagePreview(
  listing: FolderListing,
  signal: AbortSignal,
  client: ManagedClient = managedClient(),
): Promise<CardPreview> {
  const source = cardPictureSource(listing);
  const assets =
    source.kind === "revision"
      ? await client.revisionImages(
          source.documentId,
          source.revisionId,
          signal,
        )
      : source.kind === "publication"
        ? await client.publicationImages(source.publicationId, signal)
        : [];
  const image = linkedImage(assets);
  const src = image ? pictureAddress(source, image) : null;
  return src ? { kind: "image", src } : { kind: "none" };
}

/**
 * A document card's cover, loaded through the cards' limiter once `enabled` (near the
 * viewport). A remembered answer for the same version shows at once, also off screen.
 */
export function useCardPreview(
  listing: FolderListing,
  enabled: boolean,
): CardPreviewState {
  const kind = listing.kind;
  const key = `${kind}:${pictureKey(listing)}`;
  const [answer, setAnswer] = useState<{
    key: string;
    state: CardPreviewState;
  } | null>(null);
  const hit = remembered(key);
  const latest = answer?.key === key ? answer.state : null;
  const wanted = enabled && !hit && latest?.status !== "error";
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const load = kind === "image" ? loadImagePreview : loadMarkdownPreview;
    cardLimiter
      .run(() => load(listing, controller.signal), controller.signal)
      .then(
        (preview) => {
          remember(key, preview);
          if (!controller.signal.aborted)
            setAnswer({ key, state: { status: "ready", preview } });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setAnswer({ key, state: { status: "error" } });
        },
      );
    return () => controller.abort();
    // `key` stands for the listing's kind and version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wanted]);
  if (hit) return { status: "ready", preview: hit };
  return latest ?? { status: "loading" };
}

/** A picture filling the cover; the card's title names it, so it is decoration here. */
function CoverImage({ src, onError }: { src: string; onError: () => void }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={onError}
      className="absolute inset-0 size-full object-cover"
    />
  );
}

/** The page miniature (DG-490): the design's cover band with kind and title, then the first lines. */
function CoverExcerpt({
  title,
  assetKindId,
  preview,
  compact,
}: {
  title: string;
  assetKindId: DocumentKind;
  preview: Extract<CardPreview, { kind: "excerpt" }>;
  compact: boolean;
}) {
  return (
    <DocumentCoverPage
      compact={compact}
      parts={documentCoverParts({
        title,
        assetKindId,
        info: preview.info,
        text: preview.text,
      })}
    />
  );
}

/** The cover of a Markdown document or an Image asset, as its card or the details card shows it. */
export function DocumentPreviewCover({
  listing,
  compact = false,
}: {
  listing: FolderListing;
  compact?: boolean;
}) {
  const { ref, visible } = usePreviewVisible();
  const state = useCardPreview(listing, visible);
  const [broken, setBroken] = useState<string | null>(null);
  const { icon, label } = assetKind(listing.kind);
  const preview = state.status === "ready" ? state.preview : null;
  const shown =
    preview?.kind === "image" && preview.src === broken ? null : preview;
  const cover =
    shown?.kind === "image"
      ? "image"
      : shown?.kind === "excerpt"
        ? "excerpt"
        : state.status === "loading"
          ? "loading"
          : "glyph";
  return (
    <div ref={ref} className="h-full" data-cover={cover}>
      <CoverFrame compact={compact}>
        {shown?.kind === "image" ? (
          <CoverImage src={shown.src} onError={() => setBroken(shown.src)} />
        ) : shown?.kind === "excerpt" ? (
          <CoverExcerpt
            title={listing.title}
            assetKindId={listing.kind}
            preview={shown}
            compact={compact}
          />
        ) : (
          <CoverPlaceholder icon={icon} label={label} compact={compact} />
        )}
      </CoverFrame>
    </div>
  );
}

/**
 * The address a Media picture is shown with (as the details card's preview): a picture the
 * listing's revision links goes through that revision; before the listing is known, without one.
 */
export function mediaCoverUrl(
  revisionId: string | undefined,
  item: Pick<MediaItem, "assetId" | "linkedInHead">,
): string | null {
  try {
    return revisionId === undefined
      ? documentAssetUrl(item.assetId)
      : mediaPictureUrl({ revisionId }, item);
  } catch {
    return null;
  }
}

/** A Media picture's cover: the picture, fetched once the card nears the viewport. */
export function MediaItemCover({
  documentId,
  item,
  label,
  icon,
  compact = false,
}: {
  documentId: string;
  item: MediaItem;
  /** The glyph's word while loading or after a failure ("Picture"). */
  label: string;
  icon: Parameters<typeof CoverPlaceholder>[0]["icon"];
  compact?: boolean;
}) {
  const { ref, visible } = usePreviewVisible();
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (visible) setSeen(true);
  }, [visible]);
  const revisionId = useDocumentMedia(documentId).listing?.revisionId;
  const src = mediaCoverUrl(revisionId, item);
  const [broken, setBroken] = useState<string | null>(null);
  const shown = seen && src !== null && src !== broken ? src : null;
  return (
    <div
      ref={ref}
      className="h-full"
      data-cover={shown ? "image" : seen ? "glyph" : "loading"}
    >
      <CoverFrame compact={compact}>
        {shown ? (
          <CoverImage src={shown} onError={() => setBroken(shown)} />
        ) : (
          <CoverPlaceholder icon={icon} label={label} large compact={compact} />
        )}
      </CoverFrame>
    </div>
  );
}
