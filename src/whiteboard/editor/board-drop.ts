/**
 * DG-537: the whiteboard canvas as a drop target. React free. It knows nothing about what is
 * dropped: each kind of payload is one entry of a list (`DropPayload`), asked in order, and the
 * first one that matches the drag's types owns it. Atlas documents are one entry
 * (`atlas-drop.ts`); files from the computer are another (`file-drop.ts`, DG-536).
 *
 * While a drag is over the canvas the payload says what to show (`DropPreview`): the outlines of
 * the tiles a drop would place, or a frame around the whole pane with a hint. `null` means the
 * drop is not allowed: the event is then left alone, so the browser shows its not-allowed cursor
 * and never fires `drop`. Nothing is written before the drop, and the camera never moves.
 *
 * The preview leaves in the event the drag leaves with: `dragleave` out of the canvas (Escape
 * fires it too), `drop`, and `dragend` anywhere in the window.
 */
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";

/** What the canvas shows while a drag is over it; boxes are in board units. */
export type DropPreview =
  | {
      readonly kind: "tiles";
      readonly tiles: readonly { readonly box: Rect; readonly name: string }[];
    }
  | { readonly kind: "pane"; readonly hint: string };

export interface DropPayload {
  /** The payload's name in tests and in the preview's markup. */
  readonly id: string;
  /** What the cursor says; it must be one the drag's source allows. */
  readonly effect: "move" | "copy";
  /** Whether a drag with these `dataTransfer.types` is this payload's. */
  matches(types: readonly string[]): boolean;
  /**
   * What a drop at `point` (board units) would do, or null when it is not allowed. Browsers hide
   * the dragged data until the drop, so this may read only the types and the page's own state.
   */
  preview(point: Point): DropPreview | null;
  /** The drop itself; called only where `preview` allowed it. */
  drop(transfer: DataTransfer, point: Point): void;
}

/** The parts of a DOM drag event this module reads. */
export interface DropEvent {
  readonly dataTransfer: DataTransfer | null;
  readonly clientX: number;
  readonly clientY: number;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface BoardDrop {
  /** `dragenter` and `dragover`. */
  over(event: DropEvent): void;
  /** `dragleave`; `inside`: the pointer only went to another element of the canvas. */
  leave(inside: boolean): void;
  drop(event: DropEvent): void;
  /** The drag ended anywhere in the window. */
  end(): void;
}

export function createBoardDrop({
  payloads,
  toBoard,
  show,
  dropped,
}: {
  payloads: readonly DropPayload[];
  /** A client point in board units. */
  toBoard(clientX: number, clientY: number): Point;
  /** Shows a preview of a drop at `point` (board units), or takes it away. */
  show(preview: DropPreview | null, point: Point | null): void;
  /** Runs after a drop was taken (the canvas takes the focus). */
  dropped?(): void;
}): BoardDrop {
  const ownerOf = (event: DropEvent) => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    return payloads.find((payload) => payload.matches(types)) ?? null;
  };
  return {
    over(event) {
      const payload = ownerOf(event);
      const point = toBoard(event.clientX, event.clientY);
      const preview = payload?.preview(point) ?? null;
      show(preview, point);
      if (!payload || !preview) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = payload.effect;
    },
    leave(inside) {
      if (!inside) show(null, null);
    },
    drop(event) {
      show(null, null);
      const payload = ownerOf(event);
      if (!payload) return;
      // Ours even when it is refused: the browser must not open or insert it.
      event.preventDefault();
      event.stopPropagation();
      const point = toBoard(event.clientX, event.clientY);
      if (!payload.preview(point)) return;
      payload.drop(event.dataTransfer!, point);
      dropped?.();
    },
    end: () => show(null, null),
  };
}
