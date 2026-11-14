/**
 * DG-284 (RS-24 §4, "Tables"): a document table wider than its column scrolls sideways in the
 * design system's named region (`Table`: focusable and labelled while it overflows), and here
 * shows where more columns are: `data-more-start` / `data-more-end` on the region while there
 * is more to that side (a 16 px edge fade, `index.css`), and on touch, once per table in a
 * session, the line "Scroll to see all columns" under it until the reader scrolls it. The
 * reading views only (`markdown-preview`); a printed page is never marked.
 */
import { Table } from "@elabs-ai/components-ui";
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export const TABLE_SCROLL_LABELS = {
  hint: "Scroll to see all columns",
} as const;

/** The tables whose hint was shown this session, by their header row's words. */
const hinted = new Set<string>();

/** Which sides of a sideways scroller have more to show (1 px of slack). */
export function moreSides(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): { start: boolean; end: boolean } {
  const left = Math.abs(scrollLeft);
  return {
    start: left > 1,
    end: left + clientWidth < scrollWidth - 1,
  };
}

const coarse = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** A document's table: the design system's `Table`, with the affordances above. */
export function DocumentTable({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  const [hint, setHint] = useState(false);
  useLayoutEffect(() => {
    const region = table.current?.parentElement;
    if (
      !region ||
      region.dataset.slot !== "table-scroll-region" ||
      !region.closest('[data-slot="markdown-preview"]')
    )
      return;
    const key = (region.querySelector("thead")?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const update = () => {
      const { start, end } = moreSides(
        region.scrollLeft,
        region.clientWidth,
        region.scrollWidth,
      );
      region.toggleAttribute("data-more-start", start);
      region.toggleAttribute("data-more-end", end);
      if ((start || end) && coarse() && !hinted.has(key)) {
        hinted.add(key);
        setHint(true);
      }
    };
    const scrolled = () => {
      setHint(false);
      update();
    };
    update();
    region.addEventListener("scroll", scrolled, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(region);
    if (region.firstElementChild) observer.observe(region.firstElementChild);
    return () => {
      region.removeEventListener("scroll", scrolled);
      observer.disconnect();
    };
  }, []);
  return (
    <Fragment>
      <Table ref={table}>{children}</Table>
      {hint ? (
        <p
          data-slot="table-scroll-hint"
          className="text-meta text-muted-foreground"
        >
          {TABLE_SCROLL_LABELS.hint}
        </p>
      ) : null}
    </Fragment>
  );
}
