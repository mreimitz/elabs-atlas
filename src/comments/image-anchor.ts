/**
 * DG-218 — `rect` anchors on an Image asset's picture. A rect's fractions (0 to 1) are of the
 * picture's own pixels: `x: 0.25` starts a quarter of its natural width from its left edge, so
 * the anchor names the same pixels at any size it is drawn. The page draws the picture
 * `object-contain` in its element, letterboxed inside the element's box; these map between the
 * anchor and the pixels drawn on screen. Pure and React-free.
 */
import { areaOfRectAnchor, rectAnchorOf, type SheetBox } from "./model";
import type { MarkTarget, MarkThread } from "./marks/types";

type RectAnchor = { kind: "rect"; x: number; y: number; w: number; h: number };

/** The element an Image asset's picture is commented on in (`image-comments.tsx`). */
export const PICTURE_SELECTOR = "[data-comment-picture]";

/** The whole picture: what Shift+C, or Enter in comment mode, comments on. */
export const WHOLE_PICTURE: RectAnchor = {
  kind: "rect",
  x: 0,
  y: 0,
  w: 1,
  h: 1,
};

export interface Size {
  width: number;
  height: number;
}

/**
 * Where an `object-contain` picture's pixels are drawn inside its element's box (`frame`, in
 * any coordinates): scaled to fit whole and centred. `null` while either size is unknown.
 */
export function containedBox(frame: SheetBox, natural: Size): SheetBox | null {
  if (
    frame.width <= 0 ||
    frame.height <= 0 ||
    natural.width <= 0 ||
    natural.height <= 0
  )
    return null;
  const scale = Math.min(
    frame.width / natural.width,
    frame.height / natural.height,
  );
  const width = natural.width * scale;
  const height = natural.height * scale;
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  };
}

/** A marked area (same coordinates as `picture`, the drawn pixels) as a rect anchor, clipped
 * to the picture; `null` when none of it is on the picture. */
export function imageAnchorOf(
  area: SheetBox,
  picture: SheetBox,
): RectAnchor | null {
  return rectAnchorOf(area, picture) as RectAnchor | null;
}

/** The pixels of the picture itself a rect anchor names. */
export function anchorPixels(anchor: RectAnchor, natural: Size): SheetBox {
  return areaOfRectAnchor(anchor, {
    x: 0,
    y: 0,
    width: natural.width,
    height: natural.height,
  });
}

/** The threads that have a place on the picture (rect anchors), each as a frame over its area. */
export function imageTargets(
  threads: readonly MarkThread[],
  picture: SheetBox,
): MarkTarget[] {
  const targets: MarkTarget[] = [];
  for (const thread of threads)
    if (thread.anchor.kind === "rect")
      targets.push({
        thread,
        kind: "frame",
        box: areaOfRectAnchor(thread.anchor, picture),
      });
  return targets;
}

/** The box a drag spans between two corners, in either direction. */
export function boxBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
): SheetBox {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}
