/**
 * DG-490: the one cover of an asset, for Home, the Explorer, a tab preview and the search
 * preview, so the same asset looks the same everywhere. `AssetCover` picks the drawing by the
 * listing's kind (`coverKind`):
 *
 * - diagram (and component): the compiled drawing (`DiagramCardPreview`), as before;
 * - document: its first picture, else the miniature first page (`DocumentCoverPage`);
 * - image: the one picture it links, as before;
 * - story: the first slide of the main route through the scene thumbnail, asked only once the
 *   card is visible (`usePreviewVisible`); a story without slides keeps the placeholder;
 * - any other kind: the placeholder glyph.
 *
 * No stored picture and no new endpoint: a story's first slide is the existing thumbnail route,
 * and its sketch (drawn from the text) stands in where no picture comes.
 */
import { useEffect, useState } from "react";
import { DocumentPreviewCover } from "../explorer/explorer-card-preview";
import { assetKind } from "../managed/asset-kinds";
import { isAbort } from "../managed/client";
import type { DocumentKind } from "../managed/guards";
import type { FolderListing } from "../managed/library-collections";
import {
  cardLimiter,
  pictureKey,
  readManagedDocument,
  readManagedSource,
  useManagedCover,
} from "../managed/use-managed-compiled";
import { MapSceneThumbnail } from "../managed/studio-scene-thumbnail";
import { CardSchematic } from "../story-studio/card-schematic";
import {
  coverKind,
  storySlide,
  type StoryFirstSlide,
} from "./asset-cover-model";
import { DiagramCardPreview } from "./diagram-card-preview";
import { CoverFrame, CoverPlaceholder } from "./landing-parts";
import { usePreviewVisible } from "./use-preview-visible";

/** The kind's glyph and word on a cover. */
export function AssetPlaceholder({
  kind,
  compact = false,
}: {
  kind: DocumentKind;
  compact?: boolean;
}) {
  const { icon, label } = assetKind(kind);
  return (
    <div data-cover="glyph" className="h-full">
      <CoverFrame compact={compact}>
        <CoverPlaceholder icon={icon} label={label} compact={compact} />
      </CoverFrame>
    </div>
  );
}

/** A diagram's (component's) cover: its compiled drawing, read once the card is near. */
function DrawingCover({
  listing,
  compact,
}: {
  listing: FolderListing;
  compact: boolean;
}) {
  const { ref, visible } = usePreviewVisible();
  const cover = useManagedCover(listing.id, visible);
  return (
    <div ref={ref} data-cover="drawing">
      <DiagramCardPreview
        compact={compact}
        compiled={cover.status === "ready" ? cover.compiled : null}
        title={listing.title}
        identity={
          cover.document ? pictureKey(cover.document) : `${listing.id}:loading`
        }
        loading={cover.status === "loading"}
      />
    </div>
  );
}

/** Answers kept by story version, so scrolling back asks nothing again. */
const firstSlides = new Map<string, StoryFirstSlide | null>();
const FIRST_SLIDE_LIMIT = 64;

/** Test seam: forget every remembered first slide. */
export function clearStoryCovers(): void {
  firstSlides.clear();
}

type FirstSlideState =
  { status: "loading" } | { status: "ready"; slide: StoryFirstSlide | null };

/** The first slide of a story, read through the cards' limiter once `enabled`. */
function useFirstSlide(
  listing: FolderListing,
  enabled: boolean,
  sceneKey: string | null,
): FirstSlideState {
  const key = `${pictureKey(listing)}#${sceneKey ?? ""}`;
  const [answer, setAnswer] = useState<{
    key: string;
    slide: StoryFirstSlide | null;
  } | null>(null);
  const hit = firstSlides.get(key);
  const have = hit !== undefined || answer?.key === key;
  useEffect(() => {
    if (!enabled || have) return;
    const controller = new AbortController();
    cardLimiter
      .run(
        () => readManagedSource(listing, controller.signal),
        controller.signal,
      )
      .then(
        (source) => {
          const slide = storySlide(source.yaml, sceneKey);
          firstSlides.set(key, slide);
          while (firstSlides.size > FIRST_SLIDE_LIMIT)
            firstSlides.delete(firstSlides.keys().next().value!);
          if (!controller.signal.aborted) setAnswer({ key, slide });
        },
        (error: unknown) => {
          // A story that cannot be read keeps the placeholder, never an error text on a card.
          if (controller.signal.aborted || isAbort(error)) return;
          setAnswer({ key, slide: null });
        },
      );
    return () => controller.abort();
    // `key` stands for the listing's version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, have]);
  if (hit !== undefined) return { status: "ready", slide: hit };
  if (answer?.key === key) return { status: "ready", slide: answer.slide };
  return { status: "loading" };
}

/** A story's cover: its first slide. A reader of the publication only gets the sketch. */
function StoryCover({
  listing,
  compact,
  sceneKey,
}: {
  listing: FolderListing;
  compact: boolean;
  sceneKey: string | null;
}) {
  const { ref, visible } = usePreviewVisible();
  const state = useFirstSlide(listing, visible, sceneKey);
  const slide = state.status === "ready" ? state.slide : null;
  if (!slide)
    return (
      <div
        ref={ref}
        data-cover={state.status === "loading" ? "loading" : "glyph"}
        className="h-full"
      >
        <CoverFrame compact={compact}>
          <CoverPlaceholder
            icon={assetKind("story").icon}
            label={assetKind("story").label}
            compact={compact}
          />
        </CoverFrame>
      </div>
    );
  const sketch = <CardSchematic preview={slide.preview} />;
  return (
    <div ref={ref} data-cover="story" className="h-full">
      <CoverFrame compact={compact}>
        {"headRevisionId" in listing ? (
          <MapSceneThumbnail
            documentId={listing.id}
            revisionId={listing.headRevisionId}
            sceneKey={slide.sceneId}
            sketch={sketch}
          />
        ) : (
          sketch
        )}
      </CoverFrame>
    </div>
  );
}

/** The cover of any asset, drawn by its kind. */
export function AssetCover({
  listing,
  compact = false,
  sceneKey = null,
}: {
  listing: FolderListing;
  compact?: boolean;
  /** A story's slide to show instead of its first (the search preview's matched slide). */
  sceneKey?: string | null;
}) {
  switch (coverKind(listing.kind)) {
    case "diagram":
      return <DrawingCover listing={listing} compact={compact} />;
    case "document":
    case "image":
      return <DocumentPreviewCover listing={listing} compact={compact} />;
    case "story":
      return (
        <StoryCover listing={listing} compact={compact} sceneKey={sceneKey} />
      );
    default:
      return <AssetPlaceholder kind={listing.kind} compact={compact} />;
  }
}

/**
 * The cover of an asset known only by its id (a tab, a result): its listing is read once the
 * cover is near (from memory when read before), the kind's glyph until then.
 */
export function AssetCoverById({
  id,
  kind,
  compact = false,
  sceneKey = null,
}: {
  id: string;
  kind: DocumentKind;
  compact?: boolean;
  sceneKey?: string | null;
}) {
  const { ref, visible } = usePreviewVisible();
  const [listing, setListing] = useState<FolderListing | null>(null);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    readManagedDocument(id, controller.signal).then(
      (doc) => {
        if (!controller.signal.aborted) setListing(doc);
      },
      () => {},
    );
    return () => controller.abort();
  }, [id, visible]);
  return (
    <div ref={ref}>
      {listing ? (
        <AssetCover listing={listing} compact={compact} sceneKey={sceneKey} />
      ) : (
        <AssetPlaceholder kind={kind} compact={compact} />
      )}
    </div>
  );
}
