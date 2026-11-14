/** The detail card's size and scroll caps, shared by every card drawn in a ui `Popover`. */
export const DETAILS_CARD_CLASS =
  "flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[min(calc(100vw-2rem),var(--radix-popover-content-available-width))] flex-col gap-3 overflow-y-auto";

/**
 * DG-114: a diagram's card is wider, for its larger preview; every other cap is shared. DG-285:
 * both stay 16 px clear of each viewport edge (viewport minus 32 px).
 */
export const DETAILS_CARD_WIDE_CLASS =
  "flex max-h-[var(--radix-popover-content-available-height)] w-[30rem] max-w-[min(calc(100vw-2rem),var(--radix-popover-content-available-width))] flex-col gap-3 overflow-y-auto";

/** The cards' widths in pixels (`w-80`, `w-[30rem]`) and their margin from each viewport edge. */
export const DETAILS_CARD_WIDTH = { narrow: 320, wide: 480 } as const;
export const DETAILS_CARD_MARGIN = 16;
/**
 * The gap between a card and its node: the ui `PopoverContent`'s default `sideOffset`, passed
 * explicitly by both cards so the room measured below is the room Radix leaves the card.
 */
export const DETAILS_CARD_OFFSET = 4;

/**
 * DG-285: which side of its node a card opens on, from measured space rather than a phone
 * breakpoint (RS-24). Beside the node when the card fits there whole at its width (Radix flips
 * right to left by itself); otherwise under or over the node, whichever has more room, as wide
 * as the viewport allows, so a phone shows the card at viewport minus 32 px instead of a sliver.
 * The side is chosen here because the card's height is capped to the room on its side, so
 * Radix never flips it vertically: a wide chip near the bottom kept a 129 px card under it.
 * `offset` is the card's gap from the node (`sideOffset`): beside the node, Radix caps the card
 * to the room past that gap, so a node 480 to 483 px from the edge kept a narrowed 476 px card.
 */
export function detailsCardSide(
  node: { left: number; right: number; top: number; bottom: number },
  cardWidth: number,
  viewport: { width: number; height: number },
  offset = 0,
): "right" | "bottom" | "top" {
  const width = Math.min(cardWidth, viewport.width - 2 * DETAILS_CARD_MARGIN);
  const right = viewport.width - node.right - offset - DETAILS_CARD_MARGIN;
  const left = node.left - offset - DETAILS_CARD_MARGIN;
  if (Math.max(right, left) >= width) return "right";
  return node.top > viewport.height - node.bottom ? "top" : "bottom";
}
