/**
 * DG-540: the part of a board a document's `::whiteboard` figure shows, by the camera rule of a
 * walkthrough step (`src/spec/whiteboard-steps.mjs` `stepCamera`): a frame or a step gets a
 * tenth of its size on each side, a named area or a rectangle is exact. An excerpt shows the box
 * that holds all its steps, and lists them in the order written. The whole board is its saved
 * overview, as the board opens. A scope the board no longer has is `removed`; a reader sees the
 * figure's removed state. Pure, so it is tested without a browser.
 */
import type { BoardScope } from "../spec/whiteboard-embed-scope.mjs";
import type { Rect, WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { stepCamera } from "../spec/whiteboard-steps.mjs";
import { stepName } from "./walkthrough";

export interface EmbedCropStep {
  readonly id: string;
  /** The step's title, or the name of what it shows. */
  readonly name: string;
  /** "" when it has none. */
  readonly caption: string;
}

export type EmbedCrop =
  | {
      readonly removed: false;
      /** What the figure shows; null for an empty board. */
      readonly box: Rect | null;
      /** A `steps:` scope's steps in the order written (one: no number); empty for the others. */
      readonly steps: readonly EmbedCropStep[];
    }
  | { readonly removed: true };

const REMOVED: EmbedCrop = Object.freeze({ removed: true });

function union(boxes: readonly Rect[]): Rect {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The crop of `scope` (null: the whole board) on `board`, whose overview `home` is the scene's
 * (`Scene.home`: the saved overview, else everything drawn).
 */
export function embedCrop(
  board: WhiteboardBoard,
  home: Rect | null,
  scope: BoardScope | null | undefined,
): EmbedCrop {
  if (!scope) return { removed: false, box: home, steps: [] };
  if (scope.type === "rect")
    return { removed: false, box: { ...scope.rect }, steps: [] };
  if (scope.type === "area") {
    const area = board.areas.find(({ name }) => name === scope.name);
    return area
      ? { removed: false, box: { ...area.rect }, steps: [] }
      : REMOVED;
  }
  if (scope.type === "frame") {
    const frame = board.objects.find(({ id }) => id === scope.id);
    const box =
      frame?.type === "frame"
        ? stepCamera(board, { view: { frame: scope.id } })
        : null;
    return box ? { removed: false, box, steps: [] } : REMOVED;
  }
  const shown: { step: WhiteboardBoard["steps"][number]; box: Rect }[] = [];
  for (const id of scope.ids) {
    const step = board.steps.find((entry) => entry.id === id);
    const box = step ? stepCamera(board, step) : null;
    if (step && box) shown.push({ step, box });
  }
  // A step taken off the board leaves the excerpt; all of them gone, the excerpt is removed.
  if (!shown.length) return REMOVED;
  return {
    removed: false,
    box: union(shown.map(({ box }) => box)),
    steps: shown.map(({ step }) => ({
      id: step.id,
      name: stepName(board, step),
      caption: step.caption,
    })),
  };
}
