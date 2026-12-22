/**
 * DG-484 step 6 (RS-38 contract 4 section 6a): draws a tab's finding. Every occurrence of the
 * words in the shown asset is registered as the `atlas-find` highlight and the current one as
 * `atlas-find-current` (CSS Custom Highlight API; styled in `src/index.css`, under
 * `data-find-marks` on the page's root, set while marks show). Nothing is written into the asset's
 * DOM or the source, so saving, undo and the editors' content models are untouched.
 * Where `CSS.highlights` is missing the asset still lands on the finding, without marks.
 *
 * The ranges are recomputed when the asset's DOM changes, at most once per frame. The landing
 * waits until the asset is drawn and still (its own landing on a section, an element or a slide
 * has run), then makes the first finding inside the route's target (`targetOf`, the part the
 * row showed) the current one, else the first in view, else the first, and brings it into view
 * with 24 px above it.
 *
 * DG-520: the text of an open shadow root (a story's slide) is marked too, so each shadow root
 * found under the asset is observed as the asset is, and the walks up cross to its host.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  findRanges,
  hiddenInside,
  landingIndex,
  openShadowRoots,
  parentAcross,
  type FindTarget,
} from "./ranges";
import { findActions, findStore, type FindSession } from "./find-store";

export const FIND_HIGHLIGHT = "atlas-find";
export const FIND_CURRENT_HIGHLIGHT = "atlas-find-current";
/** On the page's root while marks show: the marks' styles in `src/index.css` apply under it. */
const FIND_MARKS_ATTRIBUTE = "data-find-marks";

/** The asset is still for this long before the landing picks the current finding. */
const LAND_QUIET_MS = 200;
/** The landing runs at the latest this long after the first finding is drawn. */
const LAND_LATEST_MS = 2000;
/** Space kept above a finding brought into view. */
const REVEAL_ABOVE_PX = 24;

interface HighlightRegistry {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => { priority: number };

/** The page's highlight registry and `Highlight`, or `null` where the API is missing. */
function highlightApi(): {
  registry: HighlightRegistry;
  Highlight: HighlightCtor;
} | null {
  const registry = (
    globalThis.CSS as { highlights?: HighlightRegistry } | undefined
  )?.highlights;
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return registry && Highlight ? { registry, Highlight } : null;
}

function clearHighlights(): void {
  const api = highlightApi();
  api?.registry.delete(FIND_HIGHLIGHT);
  api?.registry.delete(FIND_CURRENT_HIGHLIGHT);
  document.documentElement.removeAttribute(FIND_MARKS_ATTRIBUTE);
}

function paint(ranges: readonly Range[], current: number): void {
  const api = highlightApi();
  if (!api) return;
  if (ranges.length === 0) {
    clearHighlights();
    return;
  }
  document.documentElement.setAttribute(FIND_MARKS_ATTRIBUTE, "");
  const others = ranges.filter((_, index) => index !== current);
  api.registry.set(FIND_HIGHLIGHT, new api.Highlight(...others));
  const currentRange = ranges[current];
  if (currentRange) {
    const highlight = new api.Highlight(currentRange);
    highlight.priority = 1;
    api.registry.set(FIND_CURRENT_HIGHLIGHT, highlight);
  } else api.registry.delete(FIND_CURRENT_HIGHLIGHT);
}

/** The nearest ancestor of `node` that scrolls vertically, or `null` (a canvas). */
function scrollerOf(node: Node): HTMLElement | null {
  let element: Element | null =
    node.nodeType === 1
      ? (node as Element)
      : (node.parentElement ??
        (node.parentNode as { host?: Element } | null)?.host ??
        null);
  while (element && element !== document.body) {
    const { overflowY } = getComputedStyle(element);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      element.scrollHeight > element.clientHeight + 1
    )
      return element as HTMLElement;
    element = parentAcross(element);
  }
  return null;
}

/**
 * Bring `range` into view with room above it, scrolling only its own scroller (never
 * `scrollIntoView`, which also scrolls the clipped shell around the pane).
 */
function reveal(range: Range): void {
  const scroller = scrollerOf(range.startContainer);
  if (!scroller) return;
  const rect = range.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  if (rect.top >= box.top + REVEAL_ABOVE_PX && rect.bottom <= box.bottom)
    return;
  scroller.scrollTo({
    top: scroller.scrollTop + rect.top - box.top - REVEAL_ABOVE_PX,
    behavior: "instant",
  });
}

/** Whether `range` is wholly inside the part of `root` on screen. */
function inView(range: Range, root: HTMLElement): boolean {
  const rect = range.getBoundingClientRect();
  const scroller = scrollerOf(range.startContainer);
  const box = (scroller ?? root).getBoundingClientRect();
  const view = root.getBoundingClientRect();
  return (
    rect.top >= Math.max(box.top, view.top) &&
    rect.bottom <= Math.min(box.bottom, view.bottom) &&
    rect.left >= view.left &&
    rect.right <= view.right
  );
}

/** Whether every mutation is inside a part never marked (the find bar's own count). */
function onlySkipped(records: readonly MutationRecord[]): boolean {
  return records.every((record) => {
    const element =
      record.target.nodeType === 1
        ? (record.target as Element)
        : record.target.parentElement;
    return Boolean(element?.closest("[data-find-skip]"));
  });
}

export interface FindMarks {
  /** Findings shown in the asset. */
  count: number;
  /** The current finding's index (0 based). */
  current: number;
  /** Go to the next (1) or previous (-1) finding, wrapping, and bring it into view. */
  step(delta: 1 | -1): void;
}

/**
 * Draw the finding of the tab at `path` inside `root`. `targetOf` names the part the route
 * points at (a section, a focused element), read when the landing runs.
 */
export function useFindMarks(
  root: HTMLElement | null,
  path: string | null,
  session: FindSession | null,
  targetOf: () => FindTarget | null = () => null,
): FindMarks {
  const targetRef = useRef(targetOf);
  targetRef.current = targetOf;
  const [count, setCount] = useState(0);
  const [current, setCurrentShown] = useState(0);
  const rangesRef = useRef<Range[]>([]);
  const currentRef = useRef(0);
  const words = session?.words;
  const sessionSerial = session?.serial ?? null;

  useEffect(() => {
    if (!root || path === null || !words || words.length === 0) {
      rangesRef.current = [];
      currentRef.current = 0;
      setCount(0);
      setCurrentShown(0);
      clearHighlights();
      return;
    }
    const asset = root;
    let frame = 0;
    let quiet = 0;
    let latest = 0;
    let stopped = false;

    const stored = () => findStore.get().byPath[path]?.current ?? null;

    const show = (ranges: Range[], index: number) => {
      rangesRef.current = ranges;
      currentRef.current = index;
      setCount(ranges.length);
      setCurrentShown(index);
      paint(ranges, index);
    };

    const land = () => {
      window.clearTimeout(quiet);
      window.clearTimeout(latest);
      quiet = 0;
      latest = 0;
      if (stopped || stored() !== null) return;
      const ranges = rangesRef.current;
      if (ranges.length === 0) return;
      const index = landingIndex(ranges, targetRef.current(), (range) =>
        inView(range, root),
      );
      findActions.setCurrent(path, index);
      show(ranges, index);
      const range = ranges[index];
      if (range) reveal(range);
    };

    const waitToLand = () => {
      if (stored() !== null || rangesRef.current.length === 0) return;
      window.clearTimeout(quiet);
      quiet = window.setTimeout(land, LAND_QUIET_MS);
      if (!latest) latest = window.setTimeout(land, LAND_LATEST_MS);
    };

    const compute = () => {
      frame = 0;
      if (stopped) return;
      observeShadows();
      const previous = rangesRef.current[currentRef.current];
      const hidden = new Map<Element, boolean>();
      const ranges = findRanges(root, words).filter(
        (range) =>
          range.getClientRects().length > 0 &&
          !hiddenInside(range, root, window, hidden),
      );
      let index = previous
        ? ranges.findIndex(
            (range) =>
              range.startContainer === previous.startContainer &&
              range.startOffset === previous.startOffset,
          )
        : -1;
      if (index < 0)
        index = Math.min(stored() ?? 0, Math.max(0, ranges.length - 1));
      show(ranges, index);
      waitToLand();
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(compute);
    };

    const observer = new MutationObserver((records) => {
      if (!onlySkipped(records)) schedule();
    });
    const watched = { childList: true, characterData: true, subtree: true };
    observer.observe(root, watched);
    // A shadow root's changes do not reach an observer of its host's tree: each one found is
    // observed as well (a slide fills its shadow root after its host is drawn).
    const observed = new WeakSet<ShadowRoot>();
    function observeShadows() {
      for (const shadow of openShadowRoots(asset))
        if (!observed.has(shadow)) {
          observed.add(shadow);
          observer.observe(shadow, watched);
        }
    }
    // The asset's own landing scrolls: the landing waits until it is still.
    const onScroll = () => {
      if (stored() === null) waitToLand();
    };
    root.addEventListener("scroll", onScroll, true);
    rangesRef.current = [];
    currentRef.current = stored() ?? 0;
    compute();

    return () => {
      stopped = true;
      observer.disconnect();
      root.removeEventListener("scroll", onScroll, true);
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(quiet);
      window.clearTimeout(latest);
      clearHighlights();
    };
    // `sessionSerial` restarts the landing when the same words are started again.
  }, [root, path, words, sessionSerial]);

  const step = useCallback(
    (delta: 1 | -1) => {
      const ranges = rangesRef.current;
      if (path === null || ranges.length === 0) return;
      const index =
        (currentRef.current + delta + ranges.length) % ranges.length;
      findActions.setCurrent(path, index);
      currentRef.current = index;
      setCurrentShown(index);
      paint(ranges, index);
      const range = ranges[index];
      if (range) reveal(range);
    },
    [path],
  );

  return { count, current, step };
}
