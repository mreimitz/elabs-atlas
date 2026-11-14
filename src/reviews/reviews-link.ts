/**
 * DG-215 — links into the Reviews modal. The addresses stay what they were (`#m/reviews`,
 * `#m/review/<id>`, `#m/folder-review/<id>`, DG-76 and DG-181), so a link in a notification, an
 * email or a bookmark keeps working: opened in a tab of its own it lands on the route, which opens
 * the modal over Home (`ReviewsRouteRedirect`). Inside the app, a plain click on such a link opens
 * the modal over the page on screen instead of leaving it (`interceptReviewLinks`).
 *
 * The item's draft named a `#reviews=` parameter; keeping the existing addresses was chosen
 * instead (logged in DG-215), so no link already sent goes stale.
 */
import { parseRoute, toHash, type Route } from "../routes/use-hash";
import type { ReviewSelection } from "./reviews-store";

/** The address of one entry (what Copy link and notifications point at). */
export function reviewHref(selection: ReviewSelection): string {
  return toHash(
    selection.kind === "proposal"
      ? { kind: "managed", view: "review", id: selection.id }
      : { kind: "managed", view: "folder-review", id: selection.id },
  );
}

/**
 * What a route opens in the modal: `undefined` when it is no review route, `null` for the list
 * itself (`#m/reviews`), else the entry.
 */
export function reviewRouteSelection(
  route: Route,
): ReviewSelection | null | undefined {
  if (route.kind !== "managed") return undefined;
  if (route.view === "reviews") return null;
  if (route.view === "review") return { kind: "proposal", id: route.id };
  if (route.view === "folder-review") return { kind: "folder", id: route.id };
  return undefined;
}

/** The modal's view of a hash (`#m/review/<id>`…), or `undefined` for any other page. */
export function reviewHashSelection(
  hash: string,
): ReviewSelection | null | undefined {
  return reviewRouteSelection(parseRoute(hash));
}

export interface LinkClick {
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
}

/**
 * Whether a click on a link to `href` (its attribute, `target` its target) opens the modal in
 * place: a plain primary click on a same-page review link. A modified or middle click opens a
 * new tab as any link does, which then lands on the route.
 */
export function opensReviewsInPlace(
  event: LinkClick,
  href: string | null,
  target: string | null,
): ReviewSelection | null | undefined {
  if (event.defaultPrevented || event.button !== 0) return undefined;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return undefined;
  if (target && target !== "_self") return undefined;
  if (!href || !href.startsWith("#")) return undefined;
  return reviewHashSelection(href);
}

/**
 * Listen for plain clicks on review links anywhere on the page and hand them to `open` instead
 * of following them. Returns the unsubscribe.
 */
export function interceptReviewLinks(
  root: Document,
  open: (selection: ReviewSelection | null) => void,
): () => void {
  const onClick = (event: MouseEvent) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (!link) return;
    const selection = opensReviewsInPlace(
      event,
      link.getAttribute("href"),
      link.getAttribute("target"),
    );
    if (selection === undefined) return;
    event.preventDefault();
    open(selection);
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}
