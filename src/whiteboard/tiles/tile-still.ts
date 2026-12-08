/**
 * DG-537: waits for a chart drawn off the screen, counted in the page's animation frames.
 *
 * A chart sizes its plot when the browser reports its box, and some forms (stacked bars) grow their
 * marks frame by frame even on paper. A hidden page gets neither: its markup stands still while the
 * plot is empty. So only time in which frames arrive counts here. While the page is hidden a wait simply rests; it goes on
 * with the first frame after the return, and an abort ends it at once, also while hidden.
 */

/** Nothing changed for this long: the chart stands. */
export const QUIET_MS = 250;
/** A chart that never rests is taken as it is. */
export const LONGEST_MS = 5_000;
/** The most one frame counts: after a longer gap the page was hidden or busy. */
const FRAME_MS = 50;

/** The time of the next frame the page shows. */
export function nextFrame(signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    let request = 0;
    const stop = () => {
      cancelAnimationFrame(request);
      reject(signal.reason);
    };
    const ask = () => {
      request = requestAnimationFrame((time) => {
        // A browser may still give a page just hidden a frame.
        if (document.visibilityState === "hidden") {
          ask();
          return;
        }
        signal.removeEventListener("abort", stop);
        resolve(time);
      });
    };
    signal.addEventListener("abort", stop, { once: true });
    ask();
  });
}

/**
 * Asks `find` once per frame until it answers; null once `limit` milliseconds of shown time passed.
 * `find` gets the shown time so far.
 */
export async function inFrames<T>(
  find: (shown: number) => T | null,
  limit: number,
  signal: AbortSignal,
): Promise<T | null> {
  let shown = 0;
  let last = await nextFrame(signal);
  for (;;) {
    const found = find(shown);
    if (found !== null) return found;
    if (shown >= limit) return null;
    const now = await nextFrame(signal);
    shown += Math.min(now - last, FRAME_MS);
    last = now;
  }
}

/** Resolves once `element` is drawn and no longer changes. */
export async function standsStill(
  element: Element,
  signal: AbortSignal,
): Promise<void> {
  let before = "";
  let since = 0;
  await inFrames(
    (shown) => {
      for (const animation of element.getAnimations?.({ subtree: true }) ??
        []) {
        try {
          animation.finish();
        } catch {
          // One without an end has no last picture.
        }
      }
      const now = element.outerHTML;
      if (now !== before) {
        before = now;
        since = shown;
        return null;
      }
      return shown - since >= QUIET_MS ? true : null;
    },
    LONGEST_MS,
    signal,
  );
}

/**
 * The first try of `draw` that succeeds, or that fails on a page seen all the while. A drawing with
 * a limit on the clock also spends it unseen, so a failure with the page hidden at any time says
 * nothing: it is drawn anew once the page is shown.
 */
export async function drawnSeen<T>(
  draw: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  for (;;) {
    let hidden = document.visibilityState === "hidden";
    const hide = () => {
      hidden = true;
    };
    document.addEventListener("visibilitychange", hide);
    try {
      return await draw();
    } catch (error) {
      if (!hidden) throw error;
    } finally {
      document.removeEventListener("visibilitychange", hide);
    }
    await nextFrame(signal);
  }
}

/** `work`, or the abort as soon as it comes: what `work` still waits for holds nobody up. */
export async function orAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
