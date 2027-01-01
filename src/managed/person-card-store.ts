/**
 * DG-665 — which face is open. At most one on the whole page: its name (the pill) or its card. The
 * timers live here too, so a pointer crossing a row of faces starts one wait, not one per face.
 *
 * Only the face that opens or closes renders again; the others read `null` before and after.
 */
import { useSyncExternalStore } from "react";

/** A face answers a pointer resting on it, or the keyboard's focus, after this long. */
export const NAME_AFTER_MS = 130;
/** The name becomes the card when the pointer stays this much longer. */
export const CARD_AFTER_MS = 650;
/** Time to cross from the face to what it opened. */
const LEAVE_AFTER_MS = 200;

/** The one element a face opens; `layer-stack.ts` knows it by this name. */
export const PERSON_POP_SLOT = "person-pop";

export interface OpenFace {
  readonly id: string;
  readonly mode: "name" | "card";
  /** The card was asked for (a click, a tap, Enter), so the keyboard moves into it. */
  readonly takesFocus: boolean;
}

let open: OpenFace | null = null;
const listeners = new Set<() => void>();
/** The wait before a face opens, and whose it is; the wait before the name becomes the card. */
let waiting: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;
let leaving: ReturnType<typeof setTimeout> | undefined;
/** The card came due while the name was closing: it comes if the pointer is back in time. */
let due = false;

function set(next: OpenFace | null): void {
  open = next;
  listeners.forEach((listener) => listener());
}

function stopWaiting(): void {
  if (waiting) clearTimeout(waiting.timer);
  waiting = null;
}

function stopTimers(): void {
  stopWaiting();
  stopResting();
  stopLeaving();
}

function stopResting(): void {
  clearTimeout(resting);
  resting = undefined;
  due = false;
}

function stopLeaving(): void {
  clearTimeout(leaving);
  leaving = undefined;
}

/** Whether the keyboard is in the open card: it then stays until it is closed. */
function holdsFocus(): boolean {
  return Boolean(
    document.activeElement?.closest(`[data-slot="${PERSON_POP_SLOT}"]`),
  );
}

/** Crossing from the face to its name is still one stay, so a wait that runs goes on. */
function rest(id: string): void {
  if (due) grow(id);
  else
    resting ??= setTimeout(() => {
      resting = undefined;
      if (leaving === undefined) grow(id);
      else due = true;
    }, CARD_AFTER_MS);
}

function grow(id: string): void {
  due = false;
  if (open?.id === id && open.mode === "name")
    set({ id, mode: "card", takesFocus: false });
}

function wait(id: string, then: () => void): void {
  stopWaiting();
  waiting = {
    id,
    timer: setTimeout(() => {
      waiting = null;
      if (holdsFocus()) return;
      stopTimers();
      set({ id, mode: "name", takesFocus: false });
      then();
    }, NAME_AFTER_MS),
  };
}

export const personCard = {
  /** The pointer came onto the face, or onto what it opened. */
  enter(id: string): void {
    // Only its own closing stops: a face brushed on the way out leaves the open one closing.
    if (open?.id !== id) return wait(id, () => rest(id));
    stopLeaving();
    if (open.mode === "name") rest(id);
  },
  /** The pointer left the face or what it opened. */
  leave(id: string): void {
    if (waiting?.id === id) stopWaiting();
    if (open?.id !== id) return;
    stopLeaving();
    leaving = setTimeout(() => {
      leaving = undefined;
      if (!holdsFocus()) personCard.close(id);
    }, LEAVE_AFTER_MS);
  },
  /** The keyboard came to the face: its name, and the card only when asked for. */
  focus(id: string): void {
    if (open?.id !== id) wait(id, () => {});
  },
  /** The keyboard left the face before its name showed. */
  blur(id: string): void {
    if (waiting?.id === id) stopWaiting();
  },
  /** A click, a tap or Enter. */
  openCard(id: string): void {
    stopTimers();
    set({ id, mode: "card", takesFocus: true });
  },
  /** Closes the face `id` opened; another face's stays. */
  close(id: string): void {
    if (waiting?.id === id) stopWaiting();
    if (open?.id !== id) return;
    stopResting();
    stopLeaving();
    set(null);
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the face `id` shows now; `null` while it is closed. */
export function useOpenFace(id: string): OpenFace | null {
  return useSyncExternalStore(
    subscribe,
    () => (open?.id === id ? open : null),
    () => null,
  );
}
