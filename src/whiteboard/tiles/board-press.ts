/**
 * DG-537: a tap on a board shows buttons when the finger lifts ("Open asset" on the tapped tile),
 * and the browser then sends that tap's `mousedown` and `click` to whatever stands under the finger
 * now. A button that came that way is not pressed by the tap that showed it.
 */
import type { MouseEvent, PointerEvent } from "react";
import { focusBoardOf } from "./board-focus";

/** A tap's own mouse events follow its release at once; a later one is a new press. Read from the
 *  events' own times, so a slow drawing of what the tap changed does not count. */
const FOLLOWS_MS = 500;

/** The handlers of a board's host, on the way down: a button keeps its presses from the board. */
export function createPressGuard() {
  /** The button the last press began on. */
  let pressed: Element | null = null;
  let releasedAt = -Infinity;

  /** The button such an event would press, when the press itself began elsewhere. */
  const cameWithTap = (event: MouseEvent): Element | null => {
    const button = (event.target as Element).closest("button");
    // `detail` 0 is a click of the keyboard or of a screen reader.
    if (!button || event.detail === 0 || button === pressed) return null;
    return event.timeStamp - releasedAt < FOLLOWS_MS ? button : null;
  };

  return {
    onPointerDownCapture(event: PointerEvent) {
      pressed = (event.target as Element).closest("button");
      releasedAt = -Infinity;
    },
    onPointerUpCapture(event: PointerEvent) {
      releasedAt = event.timeStamp;
    },
    onMouseDownCapture(event: MouseEvent) {
      const button = cameWithTap(event);
      if (!button) return;
      // The tap was the board's, so the focus is too.
      event.preventDefault();
      event.stopPropagation();
      focusBoardOf(button);
    },
    onClickCapture(event: MouseEvent) {
      if (!cameWithTap(event)) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
