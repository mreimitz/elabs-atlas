/**
 * DG-226 milestone 5 (story map): the hosted map's `sceneThumbnail` extension. Each readable
 * scene card's preview band shows the thumbnail service's picture of that scene on the document's
 * head revision (the saved draft, the "last build state"; unsaved edits show the last saved
 * picture and a scene not yet saved gets a 404 and its sketch).
 *
 * - Across revisions a card keeps its last picture until the next one is ready (`nextBand`).
 * - The card asks only when its band is near the viewport, through the page's one queue (two
 *   renders at once, `history/story-thumbnails.ts`); the picture's URL is revoked when the card
 *   goes or the revision changes.
 * - Loading is the band's own skeleton; any failure (503 without a render service, 404, network,
 *   a non-image answer) is the sketch card of the scene's own data, never an error text.
 * - The map never asks for a restricted scene (`PreviewBand`), so none is requested here.
 */
import { Skeleton } from "@elabs-ai/components-ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import type { StoryScene } from "../../server/managed/story-envelope.mjs";
import { usePreviewVisible } from "../home/use-preview-visible";
import {
  createThumbnailSlot,
  thumbnailQueue,
  type ThumbnailState,
} from "../history/story-thumbnails";
import { sceneFace } from "../story-studio/card-preview";
import { CardSchematic } from "../story-studio/card-schematic";
import type {
  StudioContext,
  StudioExtensions,
} from "../story-studio/extensions";

/** The band is 292 px wide; the service snaps this up to the width it draws. */
export const MAP_THUMBNAIL_WIDTH = 480;

/** What a card's preview band draws. */
export type Band =
  { kind: "skeleton" } | { kind: "picture"; url: string } | { kind: "sketch" };

/**
 * The band's one decision. `settled` is what the card last settled on (an earlier revision's
 * picture or sketch). While a newer request is pending the card keeps it, so a save flashes
 * neither a skeleton nor a blank; the skeleton is only for a card that has never settled. When a
 * request settles its result wins: a picture is the picture; a failure is the sketch, unless the
 * card already has a picture, which it keeps (the last good state, P36).
 */
export function nextBand(settled: Band | null, state: ThumbnailState): Band {
  if (state.status === "ready") return { kind: "picture", url: state.url };
  if (state.status === "failed")
    return settled?.kind === "picture" ? settled : { kind: "sketch" };
  return settled ?? { kind: "skeleton" };
}

type Slot = ReturnType<typeof createThumbnailSlot>;

/**
 * One card's picture with stale-while-revalidate: a new revision's slot asks while the settled
 * band stays; when the new picture is ready it swaps in and only then is the old URL revoked (the
 * old slot's `dispose`, after the commit), also on unmount. The slot on screen is recorded the
 * moment it is ready, so a revision change in the same batch never disposes it. History tiles
 * keep `useSceneThumbnail` as it is.
 */
function useMapThumbnail(
  documentId: string,
  revisionId: string,
  scene: string,
) {
  const { ref, visible } = usePreviewVisible();
  const [state, setState] = useState<ThumbnailState>({ status: "idle" });
  const [settled, setSettled] = useState<Band | null>(null);
  const current = useRef<Slot | null>(null);
  const shownSlot = useRef<Slot | null>(null);
  const retired = useRef<Slot[]>([]);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    setState({ status: "idle" });
    const next: Slot = createThumbnailSlot(
      thumbnailQueue(),
      { documentId, revisionId, scene, width: MAP_THUMBNAIL_WIDTH },
      (value) => {
        setState(value);
        if (value.status === "ready") {
          // On screen from now on: a later cleanup must not dispose it.
          if (shownSlot.current) retired.current.push(shownSlot.current);
          shownSlot.current = next;
        }
        if (value.status === "ready" || value.status === "failed")
          setSettled((previous) => nextBand(previous, value));
      },
    );
    current.current = next;
    if (visibleRef.current) next.show();
    return () => {
      // A slot that is not on screen goes now; the one on screen goes after its successor shows.
      if (shownSlot.current !== next) next.dispose();
      if (current.current === next) current.current = null;
    };
  }, [documentId, revisionId, scene]);
  useEffect(() => {
    if (visible) current.current?.show();
  }, [visible]);
  // After a swap has been committed the previous pictures' slots are released (URLs revoked).
  useEffect(() => {
    for (const slot of retired.current.splice(0)) slot.dispose();
  }, [settled, state]);
  useEffect(
    () => () => {
      for (const slot of retired.current.splice(0)) slot.dispose();
      shownSlot.current?.dispose();
      shownSlot.current = null;
    },
    [],
  );
  return { ref, band: nextBand(settled, state) };
}

/** The sketch card of the scene's own data; parses the story only when it is drawn. */
function SceneSketch({
  scene,
  context,
}: {
  scene: StoryScene;
  context: StudioContext;
}) {
  const slides = useMemo(
    () => parsePresentation(context.text).slides,
    [context.text],
  );
  return (
    <CardSchematic
      preview={sceneFace(context.model, slides, scene, false).preview}
    />
  );
}

/**
 * One scene's picture with its sketch as the fallback: the map's card band, and (DG-490) a story
 * card's cover, which passes the first slide's own sketch.
 */
export function MapSceneThumbnail({
  documentId,
  revisionId,
  sceneKey,
  sketch,
}: {
  documentId: string;
  revisionId: string;
  sceneKey: string;
  sketch: ReactNode;
}) {
  const { ref, band } = useMapThumbnail(documentId, revisionId, sceneKey);
  return (
    <div
      ref={ref}
      data-slot="studio-card-thumbnail"
      data-thumbnail={
        band.kind === "picture"
          ? "picture"
          : band.kind === "sketch"
            ? "sketch"
            : "loading"
      }
      className="absolute inset-0"
    >
      {band.kind === "picture" ? (
        <img
          src={band.url}
          alt=""
          data-slot="studio-card-picture"
          className="size-full object-contain"
        />
      ) : band.kind === "sketch" ? (
        sketch
      ) : (
        <Skeleton
          data-slot="studio-card-skeleton"
          className="absolute inset-3 rounded-sm"
        />
      )}
    </div>
  );
}

/** The `sceneThumbnail` extension for the story map of this document's head revision. */
export function studioSceneThumbnail(
  documentId: string,
  revisionId: string,
): Pick<StudioExtensions, "sceneThumbnail"> {
  return {
    sceneThumbnail(scene, context) {
      if (!scene.id) return null;
      return (
        <MapSceneThumbnail
          key={scene.id}
          documentId={documentId}
          revisionId={revisionId}
          sceneKey={scene.id}
          sketch={<SceneSketch scene={scene} context={context} />}
        />
      );
    },
  };
}
