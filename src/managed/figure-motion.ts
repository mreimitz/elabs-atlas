/**
 * DG-285 (RS-24 "Signature interaction: document figure to diagram"): the 240 ms shared-figure
 * motion. As a figure's Atlas link is followed with a plain click (`figure-return-source.ts`),
 * a copy of the figure's picture (already on the reader's screen) is laid over the page at the
 * figure's bounds. Once the opened diagram's canvas has drawn its first node, the copy travels to
 * the canvas's bounds and fades, so the same picture seems to become the diagram.
 *
 * The motion is an enhancement, never a step navigation waits for: the link is followed at once
 * and the copy never takes a pointer or the focus. It moves only the copy, by transform and
 * opacity (no canvas is resized). When the diagram cannot be shown (it is missing, denied or
 * failed, the address moved on, or it takes longer than `WAIT_MS`), the copy fades where it is:
 * the stable crossfade the spec names, so no picture of one document is carried onto another's
 * failure. Under reduced motion (`motion.ts`), or in a hidden page, nothing is laid over.
 */
import { prefersReducedMotion, readMotion } from "../motion";
import { parseRoute } from "../routes/use-hash";
import { managedDocumentId } from "../state/managed-path";

/** The motion's duration (RS-24 "Motion": figure to diagram). */
export const FIGURE_MOTION_MS = 240;
/** The copy's slot, for the walk and the tests. */
export const FIGURE_MOTION_SLOT = "figure-motion";
/** How long the copy waits for the opened canvas before it fades in place. */
export const FIGURE_MOTION_WAIT_MS = 1200;

const GHOST_SELECTOR = `[data-slot="${FIGURE_MOTION_SLOT}"]`;
const LIGHTBOX_PICTURE = '[data-slot="figure-lightbox-picture"] img';
const FAILURE_SELECTOR = '[data-slot="open-failure"]';

function visibleArea(element: Element): number {
  const box = element.getBoundingClientRect();
  const width = Math.min(box.right, window.innerWidth) - Math.max(box.left, 0);
  const height =
    Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
  return width > 0 && height > 0 ? width * height : 0;
}

function largestVisible<T extends Element>(elements: Iterable<T>): T | null {
  let best: T | null = null;
  let bestArea = 0;
  for (const element of elements) {
    const area = visibleArea(element);
    if (area > bestArea) {
      best = element;
      bestArea = area;
    }
  }
  return best;
}

/**
 * The picture the person followed the link from: the expanded figure's, when the link is in
 * the expanded figure (`lightbox`), else the figure's own drawn picture.
 */
export function figurePictureOf(
  figure: Element,
  lightbox: Element | null,
): HTMLImageElement | null {
  if (lightbox) {
    const shown = largestVisible(
      lightbox.querySelectorAll<HTMLImageElement>(LIGHTBOX_PICTURE),
    );
    if (shown) return shown;
  }
  return largestVisible(figure.querySelectorAll<HTMLImageElement>("img"));
}

/** The opened diagram's drawn canvas, once it shows a node; null before then. */
function openedCanvas(targetPath: string): HTMLElement | null {
  const id = managedDocumentId(targetPath);
  if (!id) return null;
  const view = Array.from(
    document.querySelectorAll("[data-managed-document-id]"),
  ).find((element) => element.getAttribute("data-managed-document-id") === id);
  if (!view) return null;
  const canvases = Array.from(
    view.querySelectorAll<HTMLElement>(".react-flow"),
  ).filter((canvas) => canvas.querySelector(".react-flow__node"));
  return largestVisible(canvases);
}

function stillOpening(targetPath: string): boolean {
  const route = parseRoute(window.location.hash);
  return route.kind === "doc" && route.path === targetPath;
}

/** Removes a copy left by an earlier open (a second click before the first one landed). */
function clearGhosts(): void {
  for (const ghost of document.querySelectorAll(GHOST_SELECTOR)) ghost.remove();
}

/**
 * Lays the copy of `picture` over the page and, once `targetPath`'s canvas is drawn, carries it
 * there; returns a function that removes it at once. Does nothing under reduced motion.
 */
export function startFigureMotion(
  picture: HTMLImageElement,
  targetPath: string,
): () => void {
  if (prefersReducedMotion() || document.visibilityState === "hidden")
    return () => {};
  const from = picture.getBoundingClientRect();
  const src = picture.currentSrc || picture.src;
  if (!src || from.width <= 0 || from.height <= 0) return () => {};
  clearGhosts();
  const ghost = document.createElement("div");
  ghost.setAttribute("data-slot", FIGURE_MOTION_SLOT);
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("data-diagram-export", "exclude");
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    pointerEvents: "none",
    zIndex: "60",
    transformOrigin: "0 0",
    willChange: "transform, opacity",
    borderRadius: getComputedStyle(picture).borderRadius,
    overflow: "hidden",
  });
  const copy = document.createElement("img");
  copy.src = src;
  copy.alt = "";
  copy.draggable = false;
  Object.assign(copy.style, {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "contain",
  });
  ghost.append(copy);
  document.body.append(ghost);

  let frame = 0;
  let done = false;
  const started = performance.now();
  const startedAt = window.location.hash;
  // A browser may follow the link after the click's task: Firefox's first frames mostly still see
  // the old address. That is not the address moving on, so it counts once it has reached the
  // target or gone somewhere else.
  let followed = false;
  const remove = () => {
    done = true;
    cancelAnimationFrame(frame);
    ghost.remove();
  };
  const play = (keyframes: Keyframe[], duration: number) => {
    done = true;
    if (typeof ghost.animate !== "function") {
      ghost.remove();
      return;
    }
    const animation = ghost.animate(keyframes, {
      duration,
      easing: readMotion().ease,
      fill: "forwards",
    });
    animation.onfinish = () => ghost.remove();
    animation.oncancel = () => ghost.remove();
  };
  // The stable fallback: the copy fades where it is.
  const fade = () => play([{ opacity: 1 }, { opacity: 0 }], readMotion().fast);
  // The shared bounds: the copy, kept in its proportions, takes the canvas's centre and fit.
  const fly = (to: DOMRect) => {
    const scale = Math.min(to.width / from.width, to.height / from.height);
    const dx = to.left + (to.width - from.width * scale) / 2 - from.left;
    const dy = to.top + (to.height - from.height * scale) / 2 - from.top;
    play(
      [
        { transform: "translate(0px, 0px) scale(1)", opacity: 1 },
        { opacity: 1, offset: 0.5 },
        {
          transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
          opacity: 0,
        },
      ],
      FIGURE_MOTION_MS,
    );
  };
  const wait = () => {
    if (done) return;
    if (prefersReducedMotion()) return remove();
    const opening = stillOpening(targetPath);
    followed ||= opening;
    const canvas = opening ? openedCanvas(targetPath) : null;
    if (canvas) return fly(canvas.getBoundingClientRect());
    if (
      (!opening && (followed || window.location.hash !== startedAt)) ||
      document.querySelector(FAILURE_SELECTOR) ||
      performance.now() - started > FIGURE_MOTION_WAIT_MS
    )
      return fade();
    frame = requestAnimationFrame(wait);
  };
  frame = requestAnimationFrame(wait);
  return remove;
}
