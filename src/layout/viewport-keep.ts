/** The camera comparisons the layout hook decides re-framing with (pure, testable in Node). */
import type { Viewport } from "@xyflow/react";

/** The same view, give or take rounding: half a pixel of pan, 0.01 % of zoom. */
export function sameViewport(a: Viewport, b: Viewport): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.zoom - b.zoom) < 1e-4 * Math.max(a.zoom, b.zoom)
  );
}

/**
 * DG-95 E5 refine 3: whether a late re-layout (faces that missed the priming timeout) leaves the
 * camera alone: when the person moved it since the last fit. Not moved (or never fitted): fit.
 */
export function keepReaderView(
  current: Viewport,
  lastFit: Viewport | undefined,
): boolean {
  return lastFit !== undefined && !sameViewport(current, lastFit);
}

/**
 * DG-95 E5 refine 4: whether the full-layout run starting for (`key`, `source`) is the late
 * re-layout scheduled in `pending`. Only that exact run keeps the reader's view; a run for another
 * key or source (or none scheduled) is an ordinary layout. The caller clears `pending` right
 * after, so the decision belongs to one run and nothing else reads it.
 */
export function claimLateRelayout(
  pending: { key: string | number; source: string } | null,
  key: string | number,
  source: string,
): boolean {
  return pending !== null && pending.key === key && pending.source === source;
}
