/** DG-168: the decoration anchors in words, for the catalog's Design shelf and the editor chip. */
import type { DecorationAnchor } from "../../server/managed/document-references.mjs";

export const DECORATION_ANCHOR_LABELS = {
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  "left-middle": "Left, middle",
  "right-middle": "Right, middle",
  top: "Top",
  bottom: "Bottom",
  "behind-next": "Behind the next block",
} as const satisfies Record<DecorationAnchor, string>;
