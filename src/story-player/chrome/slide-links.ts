/**
 * DG-370: links on a slide in the player (RS-32 plan 3.8, operations contract linkElement).
 *
 * The renderer marks a link with data only (`server/managed/story-render.mjs`, embeds in
 * `slide-embeds.ts`): `data-link-scene="<scene id>"` on linked words (`<a href="#id">`) and on a
 * linked element, `data-link-url="<address>"` on an element linked to a web address. Web words
 * are ordinary anchors that open a new tab with `rel="noopener noreferrer"`.
 *
 * - `markSlideLinks(root)` makes the presented slide's links reachable by keyboard: a scene
 *   anchor joins the Tab order, a linked element becomes `role="link"` with `tabindex="0"`.
 *   Web anchors keep the DG-223b rule (clickable, out of the Tab order; `slide-view.tsx`).
 * - `bindSlideLinks(stage, handlers)` listens on a player's stage, through the slides' shadow
 *   roots (`composedPath`): a click on a scene link, or Enter on a focused one, calls
 *   `handlers.scene(id)` and never navigates the page; an element's web link opens a new tab
 *   without an opener. Enter on any focused link never reaches the player's own keys, so it
 *   cannot also mean Continue.
 */

export const LINK_SCENE_ATTRIBUTE = "data-link-scene";
export const LINK_URL_ATTRIBUTE = "data-link-url";
const LINKED = `[${LINK_SCENE_ATTRIBUTE}], [${LINK_URL_ATTRIBUTE}]`;
const WEB = /^https?:\/\//i;

/** Makes the slide's scene links and linked elements keyboard reachable (the presented slide). */
export function markSlideLinks(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll(LINKED))) {
    el.setAttribute("tabindex", "0");
    if (el.tagName !== "A") el.setAttribute("role", "link");
  }
}

export interface SlideLinkHandlers {
  /** A scene link was activated: `id` is the scene id as authored on the slide. */
  scene(id: string): void;
  /** Opens a web address in a new tab (default `window.open` with noopener). */
  open?(url: string): void;
}

/** The innermost linked element of an event's composed path inside `stage`, or null. */
function linkOf(event: Event, stage: HTMLElement): Element | null {
  for (const node of event.composedPath()) {
    if (node === stage) return null;
    if (
      node instanceof Element &&
      (node.hasAttribute(LINK_SCENE_ATTRIBUTE) ||
        node.hasAttribute(LINK_URL_ATTRIBUTE))
    )
      return node;
  }
  return null;
}

/** The focused element inside the slides' shadow roots, read from the event's path. */
function focusedLink(event: Event, stage: HTMLElement): Element | null {
  const first = event.composedPath()[0];
  if (!(first instanceof Element)) return null;
  const link = linkOf(event, stage);
  return link === first ? link : null;
}

export function bindSlideLinks(
  stage: HTMLElement,
  handlers: SlideLinkHandlers,
): () => void {
  const open =
    handlers.open ??
    ((url: string) => {
      stage.ownerDocument.defaultView?.open(
        url,
        "_blank",
        "noopener,noreferrer",
      );
    });
  const activate = (link: Element, event: Event) => {
    const scene = link.getAttribute(LINK_SCENE_ATTRIBUTE);
    if (scene) {
      event.preventDefault();
      event.stopPropagation();
      handlers.scene(scene);
      return;
    }
    const url = link.getAttribute(LINK_URL_ATTRIBUTE);
    if (url && WEB.test(url) && link.tagName !== "A") {
      event.preventDefault();
      event.stopPropagation();
      open(url);
    }
  };
  const click = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const link = linkOf(event, stage);
    if (link) activate(link, event);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.repeat) return;
    const link = focusedLink(event, stage);
    if (link) {
      activate(link, event);
      return;
    }
    // A focused web anchor follows itself; the player's keys must not also take the Enter.
    const first = event.composedPath()[0];
    if (first instanceof Element && first.matches("a[href]"))
      event.stopPropagation();
  };
  stage.addEventListener("click", click);
  stage.addEventListener("keydown", keydown);
  return () => {
    stage.removeEventListener("click", click);
    stage.removeEventListener("keydown", keydown);
  };
}
