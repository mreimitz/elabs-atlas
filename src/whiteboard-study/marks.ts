/**
 * DG-532 study: the `performance` marks the timing harness (`scripts/tests/whiteboard-timing.mjs`,
 * a later deliverable) reads. Every name starts with `wb-study:`.
 *
 * - `wb-study:route-change`: the page's hash route changed (also once when the study loads,
 *   `detail.initial: true`; a cold open measures from navigation start instead).
 * - `wb-study:select-ready`: the first frame in which the board's objects are drawn and a click
 *   selects (the flow canvas reports its nodes initialized, then one animation frame).
 * - `wb-study:gesture-down`, `wb-study:gesture-first-move`, `wb-study:gesture-last-move`,
 *   `wb-study:gesture-up`: one pointer gesture on the canvas; `detail.kind` is `drag`,
 *   `resize`, `marquee`, `pan`, `stroke` or `erase`. `wb-study:gesture-last-move` carries the time of the last
 *   pointer move (set when the pointer goes up).
 * - `wb-study:gesture` (a measure): first move to last move of that gesture.
 */
export const WB_MARKS = {
  routeChange: "wb-study:route-change",
  selectReady: "wb-study:select-ready",
  gestureDown: "wb-study:gesture-down",
  gestureFirstMove: "wb-study:gesture-first-move",
  gestureLastMove: "wb-study:gesture-last-move",
  gestureUp: "wb-study:gesture-up",
  gesture: "wb-study:gesture",
} as const;

/** The `busy100` plant: blocks the main thread for 100 ms (development builds, named in the URL; `activePlant` is null otherwise). */
function plantedBusyWait(): void {
  if (
    typeof window === "undefined" ||
    !import.meta.env.DEV ||
    new URLSearchParams(window.location.search).get("wb-plant") !== "busy100"
  )
    return;
  const until = performance.now() + 100;
  while (performance.now() < until) {
    // Planted regression: a busy-wait in the gesture path.
  }
}

export type GestureKind =
  "drag" | "resize" | "marquee" | "pan" | "stroke" | "erase";

export function studyMark(
  name: string,
  detail?: Record<string, unknown>,
  startTime?: number,
): void {
  if (typeof performance === "undefined" || !performance.mark) return;
  performance.mark(name, {
    detail,
    ...(startTime === undefined ? {} : { startTime }),
  });
}

let installed = false;

/** Marks every hash route change while the study is loaded; idempotent. */
export function installRouteMarks(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  studyMark(WB_MARKS.routeChange, { initial: true, hash: location.hash });
  window.addEventListener("hashchange", () =>
    studyMark(WB_MARKS.routeChange, { hash: location.hash }),
  );
}

/** One gesture's marks: down, first move, last move, up, and the move-to-move measure. */
export function createGestureMarks() {
  let kind: GestureKind | null = null;
  let firstMove = -1;
  let lastMove = -1;
  return {
    down(next: GestureKind) {
      plantedBusyWait();
      kind = next;
      firstMove = -1;
      lastMove = -1;
      studyMark(WB_MARKS.gestureDown, { kind });
    },
    /** Later code may learn the kind only after the press (a marquee, a resize handle). */
    retag(next: GestureKind) {
      if (kind) kind = next;
    },
    move() {
      if (!kind) return;
      plantedBusyWait();
      const now = performance.now();
      if (firstMove < 0) {
        firstMove = now;
        studyMark(WB_MARKS.gestureFirstMove, { kind });
      }
      lastMove = now;
    },
    up() {
      if (!kind) return;
      if (lastMove >= 0) {
        studyMark(WB_MARKS.gestureLastMove, { kind }, lastMove);
        performance.measure(WB_MARKS.gesture, {
          start: firstMove,
          end: lastMove,
          detail: { kind },
        });
      }
      studyMark(WB_MARKS.gestureUp, { kind });
      kind = null;
    },
  };
}
