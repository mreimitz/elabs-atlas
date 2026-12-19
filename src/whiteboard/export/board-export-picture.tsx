/**
 * DG-542: one box of a board as an export draws it, in a PNG, on a PDF page and in the export
 * dialog's preview. The box fills the picture as large as it fits; nothing outside it is drawn:
 * an object wholly outside the box is left out (so its words are not in a PDF's text either) and
 * one that reaches into it is cut at the box's edge. Every placement and picture stands as its
 * neutral placeholder (no tile provider), as on the Story handout (DG-539): an export reads
 * nothing but the board's own version.
 */
import { useId, useMemo, type CSSProperties } from "react";
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";
import type { Scene, SceneItem } from "../scene";
import { BOARD_INK, SceneShape } from "../whiteboard-view";

/** Where an item is drawn: its box, or the rectangle a connector spans. */
export function sceneItemBox(item: SceneItem): Rect {
  if ("box" in item) return item.box;
  const x = Math.min(item.from.x, item.to.x);
  const y = Math.min(item.from.y, item.to.y);
  return {
    x,
    y,
    w: Math.max(item.from.x, item.to.x) - x,
    h: Math.max(item.from.y, item.to.y) - y,
  };
}

/** Whether `a` reaches into `b` (an edge on the other's edge counts). */
const meets = (a: Rect, b: Rect) =>
  a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/** How far inside the box an end with an arrowhead stops when its connector leaves the box. */
export const EDGE_END_INSET = 24;
/** How far inside the box an end without an arrowhead stops when its connector leaves the box. */
export const EDGE_TAIL_INSET = 8;

/**
 * DG-542: a connector that leaves `box` stops inside its edge, so the export shows a clean end
 * instead of a line cut off at the picture's border. An end keeps the arrowhead the connector was
 * drawn with and no other, so its direction reads as authored: an end with a head stops
 * `EDGE_END_INSET` inside, room for the head to stand whole; an end without one stops
 * `EDGE_TAIL_INSET` inside, which keeps a short stub long enough for its label. Only an end outside
 * the box moves; a connector wholly inside is as it was, and one that crosses no part of the inset
 * box keeps its ends and is cut at the edge as before.
 */
export function endInside(item: SceneItem, box: Rect): SceneItem {
  if (item.kind !== "connector") return item;
  const outside = (point: Point) =>
    point.x < box.x ||
    point.x > box.x + box.w ||
    point.y < box.y ||
    point.y > box.y + box.h;
  const fromOut = outside(item.from);
  const toOut = outside(item.to);
  if (!fromOut && !toOut) return item;
  const dx = item.to.x - item.from.x;
  const dy = item.to.y - item.from.y;
  // Liang-Barsky: the part of the line from `from` (t = 0) to `to` (t = 1) inside the box drawn
  // `wanted` in from its edges, or null when the line misses it.
  const span = (wanted: number): readonly [number, number] | null => {
    const inset = Math.min(wanted, box.w / 4, box.h / 4);
    const left = box.x + inset;
    const top = box.y + inset;
    const right = box.x + box.w - inset;
    const bottom = box.y + box.h - inset;
    let enter = 0;
    let leave = 1;
    for (const [p, q] of [
      [-dx, item.from.x - left],
      [dx, right - item.from.x],
      [-dy, item.from.y - top],
      [dy, bottom - item.from.y],
    ] as const) {
      if (p === 0) {
        if (q < 0) return null;
        continue;
      }
      const t = q / p;
      if (p < 0) enter = Math.max(enter, t);
      else leave = Math.min(leave, t);
    }
    return enter < leave ? [enter, leave] : null;
  };
  const inset = (head: boolean) => (head ? EDGE_END_INSET : EDGE_TAIL_INSET);
  const start = fromOut ? span(inset(item.arrowStart))?.[0] : 0;
  const end = toOut ? span(inset(item.arrowEnd))?.[1] : 1;
  if (start === undefined || end === undefined || start >= end) return item;
  const at = (t: number) => ({
    x: item.from.x + t * dx,
    y: item.from.y + t * dy,
  });
  return {
    ...item,
    from: fromOut ? at(start) : item.from,
    to: toOut ? at(end) : item.to,
  };
}

/** The items of `scene` an export of `box` draws, in drawing order. */
export function itemsWithin(scene: Scene, box: Rect): readonly SceneItem[] {
  return scene.items
    .filter((item) => meets(sceneItemBox(item), box))
    .map((item) => endInside(item, box));
}

export function BoardExportPicture({
  scene,
  box,
  className,
  style,
}: {
  readonly scene: Scene;
  readonly box: Rect;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const clip = `board-export-clip-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const items = useMemo(() => itemsWithin(scene, box), [scene, box]);
  return (
    <svg
      data-slot="board-export-picture"
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      preserveAspectRatio="xMidYMid meet"
      className={className}
      style={{ ...BOARD_INK, ...style }}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clip}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {items.map((item) => (
          <SceneShape key={item.id} item={item} />
        ))}
      </g>
    </svg>
  );
}
