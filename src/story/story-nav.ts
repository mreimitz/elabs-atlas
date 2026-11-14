/** Pure story navigation and marker rules (no React, no store), unit-tested. */
import type { ResolvedStory } from "./types";

export const MARKER_SIZE = 24;
export const MARKER_GAP = 6;
/** Room kept at a node's right end for a callout pin, so a pin never covers a marker. */
export const PIN_RESERVE = 32;

export interface PackedMarker {
  /** Index into the node's markers; `more` is the "+n" chip standing for the hidden rest. */
  index: number;
  more?: number;
  left: number;
}

/**
 * Markers of one node as a single row inside its width (never outside it): when they do not all
 * fit, the last cell becomes a "+n" chip for the rest. `left` is relative to the node's left.
 */
export function packMarkers(
  count: number,
  nodeWidth: number,
  reserveRight = PIN_RESERVE,
): PackedMarker[] {
  const cell = MARKER_SIZE + MARKER_GAP;
  const room = Math.max(MARKER_SIZE, nodeWidth - reserveRight - 4);
  const capacity = Math.max(1, Math.floor((room + MARKER_GAP) / cell));
  if (count <= capacity)
    return Array.from({ length: count }, (_, index) => ({
      index,
      left: 4 + index * cell,
    }));
  const shown = Math.max(0, capacity - 1);
  return [
    ...Array.from({ length: shown }, (_, index) => ({
      index,
      left: 4 + index * cell,
    })),
    { index: shown, more: count - shown, left: 4 + shown * cell },
  ];
}

/** Where a callout pin stands on a node: its right end, stacked leftwards, clear of markers. */
export function pinLeft(
  nodeX: number,
  nodeWidth: number,
  index: number,
  halfWidth: number,
): number {
  return nodeX + nodeWidth - 2 * halfWidth - 4 - index * (2 * halfWidth + 6);
}

/** The story index a numbered marker belongs to (the inverse of how markers are numbered). */
export function stepIndexForNumber(
  story: ResolvedStory,
  number: number,
): number | null {
  const index = story.steps.findIndex((step, i) =>
    story.explicit
      ? i + 1 === number
      : Number(step.id.slice("step:".length)) === number,
  );
  return index < 0 ? null : index;
}

/** A click on a view-mode marker starts the story at its step; on the current step it only toggles. */
export function markerClickOutcome(
  current: number | null,
  stepIndex: number | null,
): "start" | "toggle" {
  return stepIndex !== null && current !== stepIndex ? "start" : "toggle";
}

export type MoveOutcome =
  { kind: "go"; index: number } | { kind: "finish" } | { kind: "stay" };

/** Next/previous: past the last step finishes the story (end state); before the first stays. */
export function moveOutcome(
  index: number | null,
  count: number,
  delta: number,
): MoveOutcome {
  const target = (index ?? -1) + delta;
  if (target < 0) return { kind: "stay" };
  if (target >= count) return count > 0 ? { kind: "finish" } : { kind: "stay" };
  return { kind: "go", index: target };
}

/** The last step has played out (or been finished): the caption offers Restart. */
export function storyEnded(state: {
  index: number | null;
  progress: number;
  playing: boolean;
  count: number;
}): boolean {
  return (
    state.index !== null &&
    state.index === state.count - 1 &&
    state.progress >= 1 &&
    !state.playing
  );
}
