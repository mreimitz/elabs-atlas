/**
 * DG-562: the size a chart sheet is drawn at. A sheet that is given a size (the editor's
 * preview) has it; any other follows the width of the place it stands in, not the screen. It
 * reads its own layout width, which a scaled slide does not change, before the first paint and
 * again whenever it is resized.
 */
import { useLayoutEffect, useRef, useState } from "react";
import type { SheetWidth } from "./chart-sheet-model.mjs";
import { followWidth, type MeasuredSize } from "./chart-sizes.mjs";

export function useSheetWidth(given: SheetWidth | undefined) {
  const ref = useRef<HTMLElement | null>(null);
  const [measured, setMeasured] = useState<SheetWidth>("full");
  useLayoutEffect(() => {
    const node = ref.current;
    if (given || !node) return;
    let last: MeasuredSize | null = null;
    const read = () => {
      last = followWidth(last, node.offsetWidth);
      if (last) setMeasured(last.size);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [given]);
  return [ref, given ?? measured] as const;
}
