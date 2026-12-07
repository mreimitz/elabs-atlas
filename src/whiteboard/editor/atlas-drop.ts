/**
 * DG-537: rows of the Explorer and the sidebar as a payload of the board's drop target. A
 * document becomes a tile of its kind's default size, centred on the pointer; a drag that carries
 * a multi-selection becomes a row of them. A folder is nothing a board can show, and a board is
 * not placed on itself: those are left out of a selection, and alone they are not allowed.
 *
 * The outline reads the page's own drag (`currentDrag`), because browsers hide the data until the
 * drop. The drop trusts the payload only when it names that same row (`droppedItem`), so a
 * drag from another window places nothing.
 */
import {
  MANAGED_DRAG_TYPE,
  currentDrag,
  currentDragGroup,
  decodeDrag,
  type DragItem,
} from "../../managed/drop-move";
import type { MoveTarget } from "../../managed/move-destinations";
import type { Point } from "../../spec/whiteboard-source.mjs";
import type { BoardAssets } from "./board-assets";
import type { DropPayload } from "./board-drop";
import { tileRow, tileSize, type PlacedAsset } from "./placement";

/** One dragged document, with the name the outline shows. */
export interface DraggedAsset extends PlacedAsset {
  readonly name: string;
}

/** The documents a drag would place on the board `selfId`, in the order they were dragged. */
export function draggedAssets(
  item: DragItem | null,
  group: readonly MoveTarget[] | null,
  assets: Pick<BoardAssets, "selfId"> | undefined,
): DraggedAsset[] {
  if (!item) return [];
  return (group ?? [item])
    .filter(
      (dragged) => dragged.kind === "document" && dragged.id !== assets?.selfId,
    )
    .map((dragged) => ({
      assetId: dragged.id,
      name: dragged.name,
      kind: dragged.documentKind ?? null,
    }));
}

export function atlasPayload({
  assets,
  place,
}: {
  assets(): BoardAssets | undefined;
  place(items: readonly PlacedAsset[], at: Point): void;
}): DropPayload {
  const dragged = () =>
    draggedAssets(currentDrag(), currentDragGroup(), assets());
  return {
    id: "atlas",
    // The document stays where it is in the library; a document's row allows a copy (`startDrag`).
    effect: "copy",
    matches: (types) => types.includes(MANAGED_DRAG_TYPE),
    preview(point) {
      const items = dragged();
      if (items.length === 0) return null;
      const known = assets();
      for (const item of items)
        if (item.kind === "image") known?.prepareAspect(item.assetId);
      const boxes = tileRow(
        items.map((item) =>
          tileSize(item.kind, known?.aspectOf(item.assetId) ?? null),
        ),
        point,
      );
      return {
        kind: "tiles",
        tiles: items.map((item, i) => ({ box: boxes[i]!, name: item.name })),
      };
    },
    drop(transfer, point) {
      const payload = decodeDrag(transfer.getData(MANAGED_DRAG_TYPE));
      const current = currentDrag();
      if (
        !payload ||
        payload.id !== current?.id ||
        payload.kind !== current.kind
      )
        return;
      place(
        dragged().map(({ assetId, kind }) => ({ assetId, kind })),
        point,
      );
    },
  };
}
