/**
 * DG-374 fix round 3 (RS-33 contract 2 section 3): the height a block whose drawing arrives in
 * parts keeps on a repeat visit: a story chapter (one placeholder until its story is read, then a
 * frame per step with its text and callouts) and the Web masthead (its title and trust strip come
 * with the page's document). While `holding`, the block keeps at least the height it was last
 * drawn at, when it is drawn at the same width again (within a pixel); once it is whole it holds
 * nothing and its drawn box is remembered (`rememberFigureBox`) at every resize. Without a
 * remembered box, or at another width, nothing is held: the block draws as it comes.
 */
import { useLayoutEffect, useState, type RefObject } from "react";
import { rememberFigureBox, rememberedFigureSize } from "./figure-size-memory";

export function useRememberedBox(
  ref: RefObject<Element | null>,
  key: string | null,
  holding: boolean,
  /**
   * The width the block is about to be drawn at, when its caller knows it before its own layout
   * does (a figure whose block takes its track only once the figure reports it); null: not known
   * yet, so nothing is held; undefined: the block's own drawn width.
   */
  drawnWidth?: number | null,
): number | null {
  const [held, setHeld] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !key) {
      setHeld(null);
      return;
    }
    if (holding) {
      const known = rememberedFigureSize(key);
      const width =
        drawnWidth === undefined
          ? element.getBoundingClientRect().width
          : (drawnWidth ?? 0);
      setHeld(
        known && width > 0 && Math.abs(known.width - width) <= 1
          ? known.height
          : null,
      );
      return;
    }
    setHeld(null);
    const read = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) rememberFigureBox(key, { width, height });
    };
    read();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [ref, key, holding, drawnWidth]);
  return holding ? held : null;
}
