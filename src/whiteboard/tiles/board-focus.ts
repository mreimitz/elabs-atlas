/**
 * DG-537: the keyboard focus of the buttons drawn over a board. They come and go with a tile's
 * access, the pointer and the selection, so the focus goes back to the board, never to the page.
 */

/** Gives the focus to the board (the read view's or the editor's canvas) a button stands on. */
export function focusBoardOf(button: Element): void {
  button
    .closest<HTMLElement>(
      '[data-slot="whiteboard-editor"], [data-slot="whiteboard-view"]',
    )
    ?.focus({ preventScroll: true });
}

/** A button's `ref`: when it goes away with the focus on it, the board takes the focus. */
export function keepFocusOnBoard(button: HTMLElement | null) {
  return () => {
    if (button && button === document.activeElement) focusBoardOf(button);
  };
}
