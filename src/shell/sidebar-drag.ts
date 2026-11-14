/**
 * DG-153 — the sash's pointer drag as a small state machine, free of the DOM so its lifecycle
 * is testable: a press begins it; moves are batched to one frame, and each frame shows what
 * the pointer asks for (`sashView`: the width or the icon rail); letting go keeps
 * that view, or, for a press that never moved, cancels; a lost pointer or an unmounted sash
 * cancels. `onCancel` always means "show what was there before the press".
 */
import {
  SASH_CLICK_SLOP,
  sameSashView,
  sashView,
  type SashStart,
  type SashView,
} from "./sidebar-width";

export interface SashDragCallbacks {
  /** One frame of a drag: what to show now (called only when it changes). */
  onFrame: (view: SashView) => void;
  /** The pointer was let go: what the drag leaves, the last frame's view at the release point. */
  onRelease: (view: SashView) => void;
  onCancel: (start: SashStart) => void;
  raf?: (callback: () => void) => number;
  caf?: (id: number) => void;
}

export interface SashDrag {
  active: () => boolean;
  begin: (x: number, start: SashStart) => void;
  move: (x: number) => void;
  /** The pointer was released at `x`. */
  finish: (x: number) => void;
  /** The pointer was taken away, or the sash went away mid-drag. */
  cancel: () => void;
}

export function createSashDrag(callbacks: SashDragCallbacks): SashDrag {
  const raf = callbacks.raf ?? ((callback) => requestAnimationFrame(callback));
  const caf = callbacks.caf ?? ((id) => cancelAnimationFrame(id));
  let start: (SashStart & { x: number }) | null = null;
  let shown: SashView | null = null;
  let px = 0;
  let frame = 0;
  const viewAt = (x: number, from: SashStart & { x: number }) =>
    sashView(from.width + (x - from.x), from);
  const stop = () => {
    if (frame) caf(frame);
    frame = 0;
    start = null;
    shown = null;
  };
  return {
    active: () => start !== null,
    begin(x, from) {
      start = { ...from, x };
      shown = { open: true, width: from.width };
      px = x;
    },
    move(x) {
      if (!start) return;
      px = x;
      if (frame) return;
      frame = raf(() => {
        frame = 0;
        if (!start || !shown) return;
        const next = viewAt(px, start);
        if (sameSashView(next, shown)) return;
        shown = next;
        callbacks.onFrame(next);
      });
    },
    finish(x) {
      if (!start) return;
      const from = start;
      const moved = Math.abs(x - from.x) >= SASH_CLICK_SLOP;
      const view = viewAt(x, from);
      stop();
      // A click or double-click on the edge changes nothing, even at the widest.
      if (moved) callbacks.onRelease(view);
      else callbacks.onCancel(from);
    },
    cancel() {
      if (!start) return;
      const from = start;
      stop();
      callbacks.onCancel(from);
    },
  };
}
