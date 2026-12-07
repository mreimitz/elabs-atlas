/**
 * DG-537: what the editor needs to know about the Atlas assets placed on a board, as one small
 * seam (`EditorHost.assets`). A source's kind and whether it may be opened are the tiles'
 * (`EditorHost.tiles`). The hosted page's answers are in `managed-board-assets.ts`; a test passes its own.
 */
import type { ComponentType } from "react";
import type { AtlasLink } from "./atlas-links";
import type { PlacedAsset } from "./placement";

export interface BoardAssets {
  /** The board's own document, which cannot be placed on itself. */
  readonly selfId: string | null;
  /** An image's width over its height, when its picture has been read; never waits. */
  aspectOf(assetId: string): number | null;
  /** Starts reading an image's picture, so that `aspectOf` can answer by the time of the drop. */
  prepareAspect(assetId: string): void;
  /**
   * What pasted links name, an image's aspect read as well; null when one of them is nothing this
   * person can place. Without it a pasted link is text.
   */
  readLinks?(
    links: readonly AtlasLink[],
    signal: AbortSignal,
  ): Promise<readonly PlacedAsset[] | null>;
  /** The dialog that chooses an asset or a story's scene; without it neither is offered. */
  readonly Picker?: ComponentType<BoardPickerProps>;
}

/** What the picker is asked for: an asset to place, or the scene of a story on the board. */
export interface BoardPickerProps {
  /** The board's own document: never offered. */
  selfId: string | null;
  /** Only the scene of this story is chosen, from the one it shows now (null: the whole story). */
  story?: { assetId: string; scene: string | null };
  /** An asset became the choice, before it is confirmed. */
  onSelect?: (asset: PlacedAsset) => void;
  /** The confirmed asset; `part` is the chosen scene, absent for the whole asset. */
  onPick: (asset: PlacedAsset) => void;
  onClose: () => void;
  /** The dialog has closed, by any way: the board takes the focus. */
  onCloseAutoFocus: (event: Event) => void;
}
