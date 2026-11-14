/**
 * DG-283: what a click on a link does (owner decision 2026-10-31).
 *
 * - A plain left click on an Atlas link stays in this window: the hash changes and the app's own
 *   router opens or focuses the Atlas tab (`src/app.tsx`, `modeActions` in `shell/mode-store.ts`).
 *   When the link's address is this page with another hash, the browser's own click already does
 *   exactly that, so the event is left alone: the shell's capture handler (`diagram-shell.tsx`,
 *   which may keep the page while unsaved authoring cannot be written) and the explorer's close
 *   see the native click as before. Only an address the browser would load as a new page (same
 *   origin, `/` or another query, or no hash at all) is prevented and turned into the hash change.
 *   So is every link written for an earlier Atlas address (DG-318, `moved`): whatever address its
 *   anchor carries, the gone host is never loaded.
 * - Ctrl, Cmd, Shift, Alt and middle clicks are the browser's (new tab or window).
 * - An outside link opens a new browser tab with `rel="noopener noreferrer"` (its attributes, see
 *   `outsideLinkAttributes`).
 */
import type { ClassifiedLink, LinkLocation } from "./classify-link";

/** The fields of a mouse event the decision reads (React's and the DOM's both have them). */
export interface LinkClickEvent {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

/** A primary-button click with no modifier: the only click the layer acts on. */
export function isPlainClick(event: LinkClickEvent): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/** The attributes an outside link carries: a new browser tab, with no opener or referrer. */
export const outsideLinkAttributes = {
  target: "_blank",
  rel: "noopener noreferrer",
} as const;

/** The `window.location` parts navigation reads and writes. */
export type NavigationLocation = LinkLocation &
  Pick<Location, "search" | "hash">;

/**
 * Follows a click on an Atlas link in this window. Returns whether the click is the layer's (a
 * plain click on an Atlas link that nothing prevented before); otherwise the browser keeps it.
 */
export function followAtlasLink(
  event: LinkClickEvent,
  link: ClassifiedLink,
  location: NavigationLocation = window.location,
): boolean {
  if (link.kind !== "atlas" || event.defaultPrevented || !isPlainClick(event))
    return false;
  const url = new URL(link.url);
  // The browser's own click changes only the hash: nothing to add. An address without a hash
  // would load the page again, so it is turned into Home.
  if (
    !link.moved &&
    url.hash !== "" &&
    url.pathname === location.pathname &&
    url.search === location.search
  )
    return true;
  event.preventDefault();
  location.hash = link.hash || "#home";
  return true;
}
