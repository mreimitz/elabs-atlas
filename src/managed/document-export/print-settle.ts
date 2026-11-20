/**
 * DG-141 step 5: knowing when a print view has finished loading. The view's surface hands every
 * figure draw, story read and part read it starts to `track` (`figures/figure-display.ts`); a
 * read that finishes can show more (an include's text holds more figures), so the view counts as
 * settled once nothing is in flight and nothing new has started for `quiet` checks in a row.
 * Failures count as settled: a figure that fails shows its note, as on the reading page.
 */
export interface SettleTracker {
  track(work: Promise<unknown>): void;
  /** Resolves true once settled, false when `timeout` ms pass first or `signal` aborts. */
  settled(options?: {
    timeout?: number;
    interval?: number;
    quiet?: number;
    signal?: AbortSignal;
  }): Promise<boolean>;
}

export function createSettleTracker(): SettleTracker {
  let inFlight = 0;
  let changes = 0;
  return {
    track(work) {
      inFlight += 1;
      changes += 1;
      const done = () => {
        inFlight -= 1;
        changes += 1;
      };
      work.then(done, done);
    },
    async settled({ timeout = 60_000, interval = 25, quiet = 3, signal } = {}) {
      const deadline = Date.now() + timeout;
      let seen = -1;
      let calm = 0;
      while (Date.now() < deadline) {
        if (signal?.aborted) return false;
        await new Promise((resolve) => setTimeout(resolve, interval));
        if (inFlight === 0 && changes === seen) {
          calm += 1;
          if (calm >= quiet) return true;
        } else {
          calm = 0;
          seen = changes;
        }
      }
      return false;
    },
  };
}

/** What an aborted print rejects with: the signal's reason, or an `AbortError`. */
export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The print was cancelled.", "AbortError");
}

/**
 * `work`, bounded: resolves `{ value }` when it finishes, `null` once `timeout` ms pass first, and
 * rejects with `abortReason(signal)` as soon as `signal` aborts. A wait the browser never ends (an
 * image request that hangs, fonts that never report ready) so cannot hold a print, or the
 * one-print lock, past its time or past a cancel. The work itself goes on; the caller tidies up
 * a late result.
 */
export function within<T>(
  work: Promise<T>,
  timeout: number,
  signal?: AbortSignal,
): Promise<{ value: T } | null> {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    const stop = () => {
      finish();
      reject(abortReason(signal!));
    };
    const timer = setTimeout(
      () => {
        finish();
        resolve(null);
      },
      Math.max(0, timeout),
    );
    signal?.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        finish();
        resolve({ value });
      },
      (error: unknown) => {
        finish();
        reject(error);
      },
    );
  });
}

/**
 * Resolves once nothing under `root` has changed (nodes, attributes, text) for `quiet` ms in a
 * row: an animation that writes its frames to the DOM has ended. Unbounded; callers bound it.
 */
export function domQuiet(root: Node, quiet = 300): Promise<void> {
  return new Promise((resolve) => {
    let timer = setTimeout(done, quiet);
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done, quiet);
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    function done() {
      observer.disconnect();
      resolve();
    }
  });
}

/** DG-170: the longest the print waits for a picture to be told apart from a contract drawing. */
const ILLUSTRATION_WAIT_MS = 10_000;

/**
 * Resolves once every picture under `root` is decided: an `<img>` marked
 * `data-illustration-pending` is still being read to see whether it is a contract SVG (drawn
 * inline, which changes the page's layout). Bounded; a stuck read does not hold the print.
 */
async function illustrationsDecided(root: ParentNode): Promise<void> {
  const until = Date.now() + ILLUSTRATION_WAIT_MS;
  while (
    root.querySelectorAll("[data-illustration-pending]").length > 0 &&
    Date.now() < until
  )
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
}

/**
 * Resolves once `image` has loaded or failed. A failure can put another file in its place: a
 * cover logo that does not load swaps in the pack's logo piece once (`page-art.ts`
 * `pictureFailed`, registered before this wait, so it has run when this wait hears the error).
 * So after an error the picture is looked at once more, on the next task (the browser has started
 * the new request by then): still on the page and still loading, it is waited for `retries` more
 * times (review 2026-11-20, F2). Taken off the page (the swap failed too and the lockup shows),
 * it is settled. No timer of its own: the caller's bound (`within`) covers the second wait too.
 */
function imageSettled(image: HTMLImageElement, retries = 1): Promise<void> {
  if (image.complete) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const heard = (event: Event) => {
      image.removeEventListener("load", heard);
      image.removeEventListener("error", heard);
      if (event.type !== "error" || retries <= 0) return resolve();
      setTimeout(
        () =>
          resolve(
            image.isConnected ? imageSettled(image, retries - 1) : undefined,
          ),
        0,
      );
    };
    image.addEventListener("load", heard);
    image.addEventListener("error", heard);
  });
}

/** Resolves once every image under `root` has loaded or failed (lazy ones are loaded now). */
export async function imagesSettled(root: ParentNode): Promise<void> {
  // Lazy pictures start loading now, so deciding what they are does not wait on scrolling.
  for (const image of Array.from(root.querySelectorAll("img")))
    image.loading = "eager";
  await illustrationsDecided(root);
  await Promise.all(
    Array.from(root.querySelectorAll("img")).map((image) => {
      image.loading = "eager";
      return imageSettled(image);
    }),
  );
}
