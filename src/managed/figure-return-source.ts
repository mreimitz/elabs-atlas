/**
 * DG-285 (RS-24 A18): the reader's side of a figure's return path (`interaction/figure-return.ts`).
 *
 * As a figure's Atlas link is followed with a plain click (its "Open in Atlas", in the text or
 * in the expanded figure), the reader notes the document's address and title, which figure it
 * is (its number among the drawn figures, and its embed offsets) and the diagram it opens. When
 * the person comes back, the reading place is brought back by `reading-anchor.ts`; this gives
 * the figure's link the focus, without scrolling, once it is drawn. A figure no longer in the
 * document is looked for by its number; when that is gone too nothing takes the focus (the
 * reading place's own fallback says what changed).
 */
import { useEffect, type RefObject } from "react";
import { isPlainClick } from "../links/link-navigation";
import { parseRoute } from "../routes/use-hash";
import { externalDocument } from "../state/external-documents";
import {
  noteFigureOpen,
  takeFigureArrival,
  type FigureSource,
} from "../interaction/figure-return";
import { figurePictureOf, startFigureMotion } from "./figure-motion";

/** A drawn figure: a diagram's, or a story's (its steps). */
export const FIGURE_SELECTOR =
  '[data-slot="document-figure"], [data-slot="story-figure"]';
const LIGHTBOX_SELECTOR = '[data-slot="figure-lightbox"]';
/** How long a return waits for the figure's link to be drawn (its picture loading). */
const FOCUS_WAIT_MS = 5000;

/** The drawn figures of `root` in reading order, a figure inside another counted once. */
export function figuresOf(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FIGURE_SELECTOR)).filter(
    (figure) => !figure.parentElement?.closest(FIGURE_SELECTOR),
  );
}

/** A figure's identity: the embed offsets from the outermost include in, joined with "/". */
export function figureKeyOf(figure: HTMLElement, root: Element): string | null {
  const offsets: string[] = [];
  const own = figure.querySelector("[data-embed-offset]");
  let at: Element | null = own ?? figure;
  while (at && at !== root && root.contains(at)) {
    const offset = at.getAttribute("data-embed-offset");
    if (offset !== null) offsets.unshift(offset);
    at = at.parentElement?.closest("[data-embed-offset]") ?? null;
  }
  return offsets.length ? offsets.join("/") : null;
}

/** The Atlas document a link opens in this page, or null for any other link. */
function linkTarget(anchor: HTMLAnchorElement): string | null {
  let url: URL;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return null;
  }
  if (
    url.origin !== window.location.origin ||
    url.pathname !== window.location.pathname ||
    url.search !== window.location.search ||
    !url.hash
  )
    return null;
  const route = parseRoute(url.hash);
  return route.kind === "doc" ? route.path : null;
}

/** The figure in `root` with a link to `target` (the expanded figure's own is portaled out). */
function figureLinkingTo(root: Element, target: string): HTMLElement | null {
  return (
    figuresOf(root).find((figure) =>
      Array.from(figure.querySelectorAll<HTMLAnchorElement>("a[href]")).some(
        (anchor) => linkTarget(anchor) === target,
      ),
    ) ?? null
  );
}

/**
 * What a click on `event.target` would note, read from the reader `root` showing `sourceHash`;
 * null when it is not a plain click on a figure's Atlas link.
 */
export function figureSourceOf(
  event: Pick<
    MouseEvent,
    | "target"
    | "button"
    | "metaKey"
    | "ctrlKey"
    | "shiftKey"
    | "altKey"
    | "defaultPrevented"
    | "preventDefault"
  >,
  root: Element,
  sourceHash: string,
): FigureSource | null {
  if (!isPlainClick(event)) return null;
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>(
    "a[href]",
  );
  if (!anchor) return null;
  const targetPath = linkTarget(anchor);
  const sourcePath = parseRoute(sourceHash);
  if (!targetPath || sourcePath.kind !== "doc" || !sourcePath.path) return null;
  if (targetPath === sourcePath.path) return null;
  let figure: HTMLElement | null = null;
  if (root.contains(anchor)) figure = anchor.closest(FIGURE_SELECTOR);
  else if (anchor.closest(LIGHTBOX_SELECTOR))
    figure = figureLinkingTo(root, targetPath);
  if (!figure || !root.contains(figure)) return null;
  const number = figuresOf(root).indexOf(
    figure.closest(FIGURE_SELECTOR) ?? figure,
  );
  return {
    sourceHash,
    sourcePath: sourcePath.path,
    title: externalDocument(sourcePath.path).title?.trim() || null,
    figure: number >= 0 ? number + 1 : null,
    figureKey: figureKeyOf(figure, root),
    targetPath,
  };
}

/** The link of the figure a return names, in `root`: by its identity, else by its number. */
export function returnedFigureLink(
  root: Element,
  source: Pick<FigureSource, "figure" | "figureKey" | "targetPath">,
): HTMLAnchorElement | null {
  const figures = figuresOf(root);
  const byKey = source.figureKey
    ? figures.find((figure) => figureKeyOf(figure, root) === source.figureKey)
    : undefined;
  const byNumber = source.figure ? figures[source.figure - 1] : undefined;
  for (const figure of [byKey, byNumber]) {
    const link = figure
      ? Array.from(figure.querySelectorAll<HTMLAnchorElement>("a[href]")).find(
          (anchor) => linkTarget(anchor) === source.targetPath,
        )
      : undefined;
    if (link) return link;
  }
  return null;
}

/**
 * Notes a followed figure link of the reader scrolled in `scroller`, and gives the figure's
 * link the focus when a return comes back to this document once the view is `ready`.
 */
export function useFigureReturnSource(
  scroller: RefObject<HTMLElement | null>,
  { active, ready }: { active: boolean; ready: boolean },
): void {
  useEffect(() => {
    if (!active) return;
    // Capture: noted before the link layer or the browser follows it.
    const onClick = (event: MouseEvent) => {
      const root = scroller.current;
      if (!root) return;
      const source = figureSourceOf(event, root, window.location.hash);
      if (!source) return;
      noteFigureOpen(source);
      // The 240 ms shared-figure motion, laid over the page; the link is followed at once.
      const anchor = (event.target as Element).closest("a[href]");
      const lightbox = anchor?.closest(LIGHTBOX_SELECTOR) ?? null;
      const figure = lightbox
        ? figureLinkingTo(root, source.targetPath)
        : (anchor?.closest(FIGURE_SELECTOR) ?? null);
      const picture = figure ? figurePictureOf(figure, lightbox) : null;
      if (picture) startFigureMotion(picture, source.targetPath);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [scroller, active]);

  useEffect(() => {
    const root = scroller.current;
    if (!active || !ready || !root) return;
    const route = parseRoute(window.location.hash);
    const arrival =
      route.kind === "doc" && route.path ? takeFigureArrival(route.path) : null;
    if (!arrival) return;
    // The figure's link is drawn once its picture is: wait for it a little while.
    const find = () => returnedFigureLink(root, arrival);
    const now = find();
    if (now) {
      now.focus({ preventScroll: true });
      return;
    }
    const observer = new MutationObserver(() => {
      const link = find();
      if (!link) return;
      link.focus({ preventScroll: true });
      stop();
    });
    const timer = setTimeout(() => stop(), FOCUS_WAIT_MS);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
    }
    observer.observe(root, { childList: true, subtree: true });
    return stop;
  }, [scroller, active, ready]);
}
