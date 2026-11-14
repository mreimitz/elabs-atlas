/**
 * DG-214 change marks, one definition for every compare: the colour of an added, a changed and a
 * removed thing, as the outline a compare draws on it (a diagram's node or flow in
 * `managed/revision-preview.tsx`, a story's scene tile in `history/story-scene-tiles.tsx`), as
 * the badge that names it (the Visual tab's legend, the Structured tab's rows, a story's scene
 * rows) and as the colour of its count (the review's summary tiles). The current mark is drawn thicker. A leaf module (only a type import, no package), so
 * each of those reads it without importing the others.
 *
 * To change a colour, change its `MARK_OUTLINE` line (the classes are literal so Tailwind finds
 * them), its `COMPARE_BADGE` variant and its `COMPARE_TEXT` together. Owner decision 2026-11-07 (DG-226 review):
 * green added (success), amber changed (warning), red removed (destructive, dashed), in every
 * version compare; changed was the theme's primary before, which is green in the pack's theme, the same as
 * added.
 */
import type { ChangeKind } from "./compare-data";

/**
 * The outline (and a flow's stroke) of each change, on a `data-compare-mark` descendant. A flow's
 * stroke is only its visible line (`.react-flow__edge-path`: not the hidden focus layers, not the
 * hit area). Its paint is inline, so the class is important; the underscores are escaped because
 * Tailwind reads a bare `_` in an arbitrary variant as a space.
 */
const MARK_OUTLINE: Record<ChangeKind, string> = {
  added: String.raw`[&_[data-compare-mark=added]]:outline-success [&_[data-compare-mark=added]_.react-flow\_\_edge-path]:stroke-success!`,
  changed: String.raw`[&_[data-compare-mark=changed]]:outline-warning [&_[data-compare-mark=changed]_.react-flow\_\_edge-path]:stroke-warning!`,
  removed: String.raw`[&_[data-compare-mark=removed]]:outline-destructive [&_[data-compare-mark=removed]]:outline-dashed [&_[data-compare-mark=removed]_.react-flow\_\_edge-path]:stroke-destructive!`,
};

/** The badge variant that names each change, in the colour of its outline. */
export const COMPARE_BADGE: Record<
  ChangeKind,
  "success" | "warning" | "destructive"
> = {
  added: "success",
  changed: "warning",
  removed: "destructive",
};

/** The text colour of each change's count (the compare review's summary tiles). */
export const COMPARE_TEXT: Record<ChangeKind, string> = {
  added: "text-success-text",
  changed: "text-warning-text",
  removed: "text-destructive",
};

/** Put on a compare's container: outlines every `data-compare-mark` in it, the current thicker. */
export const COMPARE_MARK_CLASS = [
  "[&_[data-compare-mark]]:outline-2 [&_[data-compare-mark]]:outline-offset-2",
  MARK_OUTLINE.added,
  MARK_OUTLINE.changed,
  MARK_OUTLINE.removed,
  // Two attributes, so it outranks the one-attribute width above wherever Tailwind sorts it.
  "[&_[data-compare-mark][data-compare-current]]:outline-4",
].join(" ");
