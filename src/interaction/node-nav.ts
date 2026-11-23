/**
 * Arrow-key navigation between canvas nodes (QA 2026-10-07): from the focused node, a plain
 * arrow moves focus and selection to the nearest node lying in that direction. Pure geometry,
 * no React or DOM, so it is unit-tested directly.
 */

export type ArrowDirection =
  "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export interface NavBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** A zone or lane: a rectangle other nodes sit in. Only a target when no node lies that way. */
  container?: boolean;
}

export function isArrowKey(key: string): key is ArrowDirection {
  return (
    key === "ArrowUp" ||
    key === "ArrowDown" ||
    key === "ArrowLeft" ||
    key === "ArrowRight"
  );
}

/** The parts of a keydown `nodeTakesArrow` reads. */
export interface NodeArrowEvent {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * Whether a plain arrow on a focused node moves to the nearest node (and is kept from every
 * other listener). Not in a story scene (DG-442): there the four arrows always move the story
 * (DG-412), so a reader or presenter who clicked a node can still go on with the arrows.
 */
export function nodeTakesArrow(
  event: NodeArrowEvent,
  options: { readonly onNode: boolean; readonly storyScene: boolean },
): boolean {
  return (
    !options.storyScene &&
    options.onNode &&
    isArrowKey(event.key) &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

/**
 * The id of the nearest box in `direction` from `from`, or null when none lies that way. A box
 * counts only when its centre is strictly past the origin's centre along the arrow; the score
 * is the distance along the arrow plus twice the sideways offset, so a node straight ahead
 * beats a nearer one far off to the side.
 */
export function nearestInDirection(
  from: NavBox,
  candidates: readonly NavBox[],
  direction: ArrowDirection,
): string | null {
  // Nodes first: a zone's centre usually lies "ahead" of a node inside it, so scoring them
  // together made ArrowDown from a node pick its own parent zone (live 2026-10-07). A zone
  // that contains the origin is never a target; any other zone only when no node lies ahead.
  const contains = (box: NavBox) =>
    box.x <= from.x &&
    box.y <= from.y &&
    box.x + box.width >= from.x + from.width &&
    box.y + box.height >= from.y + from.height;
  return (
    nearestOf(
      from,
      candidates.filter((box) => !box.container),
      direction,
    ) ??
    nearestOf(
      from,
      candidates.filter((box) => box.container && !contains(box)),
      direction,
    )
  );
}

function nearestOf(
  from: NavBox,
  candidates: readonly NavBox[],
  direction: ArrowDirection,
): string | null {
  const cx = from.x + from.width / 2;
  const cy = from.y + from.height / 2;
  let best: { id: string; score: number } | null = null;
  for (const box of candidates) {
    if (box.id === from.id) continue;
    const dx = box.x + box.width / 2 - cx;
    const dy = box.y + box.height / 2 - cy;
    const along =
      direction === "ArrowRight"
        ? dx
        : direction === "ArrowLeft"
          ? -dx
          : direction === "ArrowDown"
            ? dy
            : -dy;
    if (along <= 0) continue;
    const across =
      direction === "ArrowLeft" || direction === "ArrowRight" ? dy : dx;
    const score = along + 2 * Math.abs(across);
    if (best === null || score < best.score) best = { id: box.id, score };
  }
  return best?.id ?? null;
}
