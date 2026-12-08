/**
 * DG-535: the one drawn outline of a stored stroke, shared by the reader, the editor and every
 * export of the board view. The outline is in the stroke's own coordinates, so moving a stroke
 * only moves its transform and the path is computed once for each points array.
 */
import { inkOutline } from "../../spec/whiteboard-ink.mjs";
import type { Brush } from "../../spec/whiteboard-source.mjs";

const paths = new WeakMap<readonly number[][], Map<string, string>>();

export function inkPath(
  points: readonly number[][],
  brush: Brush,
  width: number,
): string {
  let styles = paths.get(points);
  if (!styles) paths.set(points, (styles = new Map()));
  const key = `${brush} ${width}`;
  let path = styles.get(key);
  if (path === undefined)
    styles.set(key, (path = inkOutline(points, brush, width)));
  return path;
}

/** A highlighter lets what is under it show. */
export const inkOpacity = (brush: Brush): number =>
  brush === "highlighter" ? 0.4 : 1;
