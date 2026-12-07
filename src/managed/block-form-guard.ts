/**
 * DG-165 part 6: the block page's unsaved-changes guard, kept apart from React so it is testable
 * with a stand-in window. DG-536: a whiteboard with images on their way arms it too.
 *
 * While the draft is unsaved (`dirty()`), a move to another route of this page is held before it
 * happens, and `ask(target)` lets the page offer Keep editing or Discard:
 * - a click on a same-document link (Back to document, a sidebar row) is cancelled in the
 *   capture phase on `document`, before the link is followed or the app's own click handlers run;
 * - where the browser has the Navigation API, its cancelable `navigate` event holds every other
 *   fragment change too (the browser's own Back and Forward, the app's `navigate()`, a script, a
 *   typed address);
 * - without it (Firefox, Safari) the move cannot be cancelled, so the guard answers `hashchange`
 *   in the capture phase on `window`, which runs before the app's route listeners (a capture
 *   listener on its target runs first): it stops the event there, so the app never draws the new
 *   route, puts the address back on this page (a new history entry, so Back asks again) and asks.
 * Closing or reloading the tab asks the browser's own question (as `guardUnload` does for the
 * other editors). `leave(target)` is the Discard answer: that move goes through.
 *
 * A bubble-phase `hashchange` listener instead cannot work: the app's route listeners on
 * `window`, added earlier, run first and draw the new route (and the page, with its draft, goes).
 */

interface Listening {
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface LeaveGuardWindow extends Listening {
  location: { hash: string; href: string };
  document: Listening;
  /** The session history, where the browser has it (a new entry restores the address). */
  history?: { pushState(data: unknown, unused: string, url?: string): void };
  /** The Navigation API, where the browser has it. */
  navigation?: Listening;
}

export interface LeaveGuard {
  /** Goes to `target` without asking (the draft is discarded). */
  leave(target: string): void;
  disarm(): void;
}

/** What the guard reads of a Navigation API `navigate` event. */
interface NavigateEventLike extends Event {
  hashChange?: boolean;
  destination?: { url?: string };
}

// Added and removed with one options object: Node's EventTarget does not match a bare `true`.
const CAPTURE = { capture: true } as const;

/** What the guard reads of a `hashchange` event. */
interface HashChangeEventLike extends Event {
  newURL?: string;
}

/** The fragment `href` goes to when it stays in this document; null when it leaves it. */
function sameDocumentHash(href: string, base: string): string | null {
  try {
    const from = new URL(base);
    const to = new URL(href, from);
    if (
      to.origin !== from.origin ||
      to.pathname !== from.pathname ||
      to.search !== from.search
    )
      return null;
    return to.hash;
  } catch {
    return null;
  }
}

/** The link a click follows, when the browser would follow it in this tab. */
function followedLink(event: Event): string | null {
  const click = event as MouseEvent;
  if (
    click.defaultPrevented ||
    (click.button ?? 0) !== 0 ||
    click.metaKey ||
    click.ctrlKey ||
    click.shiftKey ||
    click.altKey
  )
    return null;
  const from = click.target as { closest?: (selector: string) => unknown };
  const anchor =
    typeof from?.closest === "function"
      ? (from.closest("a[href]") as Element | null)
      : null;
  if (!anchor || anchor.hasAttribute("download")) return null;
  const target = anchor.getAttribute("target");
  if (target && target !== "_self") return null;
  return anchor.getAttribute("href");
}

export function armLeaveGuard({
  win,
  here,
  within = (target) => target === here,
  dirty,
  ask,
}: {
  win: LeaveGuardWindow;
  /** The guarded page's own hash. */
  here: string;
  /** DG-536: the moves that stay on the page, when there are others than `here`. */
  within?: (target: string) => boolean;
  dirty: () => boolean;
  ask: (target: string) => void;
}): LeaveGuard {
  let allowed: string | null = null;
  /** Whether a move to `target` is held (and asked about). */
  const holds = (target: string | null): target is string =>
    target !== null && !within(target) && dirty();

  const onClick = (event: Event) => {
    const href = followedLink(event);
    const target =
      href === null ? null : sameDocumentHash(href, win.location.href);
    if (!holds(target)) return;
    event.preventDefault();
    // React's handlers sit below `document`: a row's own navigate() does not run either.
    event.stopPropagation();
    ask(target);
  };
  const onNavigate = (event: Event) => {
    const navigation = event as NavigateEventLike;
    if (!navigation.cancelable || !navigation.hashChange) return;
    const url = navigation.destination?.url;
    const target =
      typeof url === "string" ? sameDocumentHash(url, win.location.href) : null;
    if (target !== null && target === allowed) {
      allowed = null;
      return;
    }
    if (!holds(target)) return;
    event.preventDefault();
    ask(target);
  };
  /** Set while the guard's own `location.hash = here` (no history API) is yet to be heard. */
  let restoring = false;
  const onHashChange = (event: Event) => {
    const url = (event as HashChangeEventLike).newURL;
    const target = sameDocumentHash(
      typeof url === "string" ? url : win.location.href,
      win.location.href,
    );
    if (restoring && target === here) {
      restoring = false;
      event.stopImmediatePropagation();
      return;
    }
    if (target !== null && target === allowed) {
      allowed = null;
      return;
    }
    if (!holds(target)) return;
    // The address has changed but nothing has seen it: hide it from the app and put it back.
    event.stopImmediatePropagation();
    if (win.history) win.history.pushState(null, "", here);
    else {
      restoring = true;
      win.location.hash = here;
    }
    ask(target);
  };
  const onBeforeUnload = (event: Event) => {
    if (dirty()) event.preventDefault();
  };
  win.document.addEventListener("click", onClick, CAPTURE);
  win.navigation?.addEventListener("navigate", onNavigate);
  if (!win.navigation)
    win.addEventListener("hashchange", onHashChange, CAPTURE);
  win.addEventListener("beforeunload", onBeforeUnload);
  return {
    leave(target) {
      allowed = target;
      win.location.hash = target;
    },
    disarm() {
      win.document.removeEventListener("click", onClick, CAPTURE);
      win.navigation?.removeEventListener("navigate", onNavigate);
      if (!win.navigation)
        win.removeEventListener("hashchange", onHashChange, CAPTURE);
      win.removeEventListener("beforeunload", onBeforeUnload);
    },
  };
}
