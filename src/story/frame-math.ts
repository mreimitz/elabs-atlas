/** Pure story camera framing: the union of what a step shows, fitted into the free pane. */
export interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Pane pixels covered by chrome (caption bar, legend, title block) that the frame must avoid. */
export interface FrameInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export interface FrameViewport {
  x: number;
  y: number;
  zoom: number;
}
/** Room above a node for its step marker or callout pin (a 24 px mark over a 12 px stem). */
export const STORY_MARK_RISE = 36;
/** Below this zoom a follow step pans along its flows instead of showing the whole union. */
export const FOLLOW_READABLE_ZOOM = 0.5;

export interface FrameOptions {
  /** Flow units of context added around the union (a collapsed zone shown with its surroundings). */
  context?: number;
  /** An upper zoom for this frame, below the canvas limit. */
  maxZoom?: number;
  /** When the whole union would fit only below this zoom, hold it and centre on `focus`. */
  readableZoom?: number;
  focus?: readonly FrameRect[];
}
/** The least zoom at which a step's whole-diagram frame is still readable. */
export const STORY_READABLE_ZOOM = 0.5;
/** A step on a collapsed zone never magnifies the card past this. */
export const STORY_COLLAPSED_MAX_ZOOM = 0.8;
/**
 * A step whose target stands in folded (a collapsed zone's card) shows the card with this share
 * of its larger side as context all round (`FrameOptions.context`).
 */
export const STORY_COLLAPSED_CONTEXT = 0.75;

/**
 * The insets that keep a frame clear of every overlay (pane px, pane-relative rects). Each overlay
 * is cleared from its top/bottom or left/right edge, whichever side it is nearer, in the way that
 * leaves the larger free area (all combinations are tried). `base` is the minimum on every side.
 */
export function overlayInsets(
  pane: { width: number; height: number },
  overlays: readonly FrameRect[],
  base = 16,
  gap = 12,
): FrameInsets {
  const valid = overlays.filter(
    (o) => o.width > 0 && o.height > 0 && Number.isFinite(o.x + o.y),
  );
  let best: FrameInsets = { top: base, right: base, bottom: base, left: base };
  let bestArea = -Infinity;
  for (let mask = 0; mask < 1 << valid.length; mask += 1) {
    const i = { top: base, right: base, bottom: base, left: base };
    valid.forEach((o, n) => {
      const horizontal = (mask >> n) & 1;
      if (horizontal) {
        if (o.x + o.width / 2 < pane.width / 2)
          i.left = Math.max(i.left, o.x + o.width + gap);
        else i.right = Math.max(i.right, pane.width - o.x + gap);
      } else if (o.y + o.height / 2 < pane.height / 2)
        i.top = Math.max(i.top, o.y + o.height + gap);
      else i.bottom = Math.max(i.bottom, pane.height - o.y + gap);
    });
    const w = pane.width - i.left - i.right;
    const h = pane.height - i.top - i.bottom;
    const area = Math.max(0, w) * Math.max(0, h);
    if (area > bestArea) {
      bestArea = area;
      best = i;
    }
  }
  return best;
}

export function unionRects(rects: readonly FrameRect[]): FrameRect | null {
  const valid = rects.filter(
    (r) =>
      Number.isFinite(r.x) &&
      Number.isFinite(r.y) &&
      Number.isFinite(r.width) &&
      Number.isFinite(r.height),
  );
  if (!valid.length) return null;
  const left = Math.min(...valid.map((r) => r.x));
  const top = Math.min(...valid.map((r) => r.y));
  const right = Math.max(...valid.map((r) => r.x + r.width));
  const bottom = Math.max(...valid.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * What a step frames, in flow units: the union of `rects`, widened by `context` on every side.
 * DG-138: a step figure is cropped to this box; the camera fits it into the pane.
 */
export function storyFrameBox(
  rects: readonly FrameRect[],
  options: Pick<FrameOptions, "context"> = {},
): FrameRect | null {
  const box = unionRects(rects);
  if (!box || !options.context) return box;
  const c = options.context;
  return {
    x: box.x - c,
    y: box.y - c,
    width: box.width + 2 * c,
    height: box.height + 2 * c,
  };
}

/**
 * The viewport that centres the union of `rects` in the part of the pane the chrome leaves
 * free, with `padding` px around it, at the largest zoom that fits, within the limits.
 */
export function storyFrameViewport(
  rects: readonly FrameRect[],
  pane: { width: number; height: number },
  insets: FrameInsets,
  limits: { minZoom: number; maxZoom: number },
  padding = 32,
  options: FrameOptions = {},
): FrameViewport | null {
  let box = storyFrameBox(rects, options);
  if (!box) return null;
  // Keep measured reading space intact. A wide documentation column can legitimately take
  // more than 37.5% of a narrow pane; clipping that inset puts targets behind its prose.
  // Only fall back when chrome leaves no drawable room at all.
  const axis = (
    before: number,
    after: number,
    size: number,
  ): [number, number] => {
    if (before + after < size - 2 * padding) return [before, after];
    const scale =
      Math.max(0, size - 2 * padding - 1) / Math.max(before + after, 1);
    return [before * scale, after * scale];
  };
  const [left, right] = axis(insets.left, insets.right, pane.width);
  const [top, bottom] = axis(insets.top, insets.bottom, pane.height);
  const freeW = pane.width - left - right;
  const freeH = pane.height - top - bottom;
  const fit = Math.min(
    (freeW - 2 * padding) / Math.max(box.width, 1),
    (freeH - 2 * padding) / Math.max(box.height, 1),
  );
  const ceiling = Math.min(limits.maxZoom, options.maxZoom ?? Infinity);
  let zoom = Math.min(ceiling, Math.max(limits.minZoom, fit));
  const readable = options.readableZoom;
  const focus =
    readable && zoom < readable ? unionRects(options.focus ?? []) : null;
  if (readable && focus) {
    // Too small to read: hold the readable zoom and centre on the first target instead.
    // Readability never overrides keeping the focused target clear of the chrome.
    zoom = Math.min(
      readable,
      ceiling,
      (freeW - 2 * padding) / Math.max(focus.width, 1),
      (freeH - 2 * padding) / Math.max(focus.height, 1),
    );
    zoom = Math.max(limits.minZoom, zoom);
    box = focus;
  }
  return {
    zoom,
    x: left + freeW / 2 - (box.x + box.width / 2) * zoom,
    y: top + freeH / 2 - (box.y + box.height / 2) * zoom,
  };
}
