/**
 * One scene's picture area, shared by the history's and the compare's tiles and by the compare's
 * full-size view (DG-387): a skeleton while the picture is made, the picture when it comes (a
 * scene the reader may not read is the server's own placeholder picture, at either size), and the
 * studio's sketch card when the service has no picture for it. A sketch card says that it is one
 * (DG-387 milestone 3): with no render service on the deployment (HTTP 503) it says pictures are
 * unavailable there, otherwise that this scene's picture could not be made, so a sketch is never
 * taken for the slide.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Skeleton, Text, cn } from "@elabs-ai/components-ui";
import type { CardPreview } from "../story-studio/card-preview";
import { CardSchematic } from "../story-studio/card-schematic";
import { CARD, CARD_ROWS } from "../story-studio/studio-model";
import type { ThumbnailState } from "./story-thumbnails";

export const SCENE_MEDIA_LABELS = {
  /** HTTP 503: the deployment has no render service. */
  unavailable: "Sketch: pictures are unavailable on this deployment",
  /** Any other failure: this one scene's picture was not made. */
  failed: "Sketch: the picture of this scene could not be made",
} as const;

/** What a picture area shows for a thumbnail state. */
export type SceneShown = "picture" | "sketch" | "loading";

export function sceneShown(state: ThumbnailState): SceneShown {
  return state.status === "ready"
    ? "picture"
    : state.status === "failed"
      ? "sketch"
      : "loading";
}

/** The sentence under a sketch card, or `null` when the area shows no sketch. */
export function sketchNote(state: ThumbnailState): string | null {
  if (state.status !== "failed") return null;
  return state.code === 503
    ? SCENE_MEDIA_LABELS.unavailable
    : SCENE_MEDIA_LABELS.failed;
}

/**
 * The sketch card's band, drawn at the map's own size (292×134, where its boxes and labels fit)
 * and scaled whole into its box, centred, as the map's section miniatures scale it.
 */
export function ScaledSketch({ preview }: { preview: CardPreview }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = size
    ? Math.min(size.width / CARD.width, size.height / CARD_ROWS.preview)
    : 0;
  return (
    <div
      ref={box}
      data-slot="story-scene-sketch"
      className="relative size-full overflow-hidden"
    >
      {size && scale > 0 ? (
        <div
          data-slot="story-scene-sketch-band"
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: CARD.width,
            height: CARD_ROWS.preview,
            transform: `translate(${(size.width - CARD.width * scale) / 2}px, ${(size.height - CARD_ROWS.preview * scale) / 2}px) scale(${scale})`,
          }}
        >
          <CardSchematic preview={preview} />
        </div>
      ) : null}
    </div>
  );
}

/** The picture, the sketch card or the skeleton, filling its (16:9) box. */
export function SceneMedia({
  state,
  preview,
  alt = "",
}: {
  state: ThumbnailState;
  preview: CardPreview;
  /** The picture's text; the tiles name the scene beside it and leave it empty. */
  alt?: string;
}) {
  const shown = sceneShown(state);
  return shown === "picture" && state.status === "ready" ? (
    <img
      src={state.url}
      alt={alt}
      data-slot="story-scene-picture"
      className="size-full object-contain"
    />
  ) : shown === "sketch" ? (
    <ScaledSketch preview={preview} />
  ) : (
    <Skeleton
      data-slot="story-scene-skeleton"
      className="absolute inset-2 rounded-sm"
    />
  );
}

/** The sentence that says a sketch card is one; nothing while there is a picture. */
export function SketchNote({
  state,
  className,
}: {
  state: ThumbnailState;
  className?: string;
}) {
  const note = sketchNote(state);
  if (!note) return null;
  return (
    <Text
      variant="meta"
      tone="muted"
      data-slot="story-scene-sketch-note"
      className={cn("break-words", className)}
    >
      {note}
    </Text>
  );
}
