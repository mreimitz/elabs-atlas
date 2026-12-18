/**
 * DG-542: one box of a board as an export draws it, in a PNG, on a PDF page and in the export
 * dialog's preview. The box fills the picture as large as it fits; nothing outside it is drawn:
 * an object wholly outside the box is left out (so its words are not in a PDF's text either) and
 * one that reaches into it is cut at the box's edge. Every placement and picture stands as its
 * neutral placeholder (no tile provider), as on the Story handout (DG-539): an export reads
 * nothing but the board's own version.
 */
import { useId, useMemo, type CSSProperties } from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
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

/** The items of `scene` an export of `box` draws, in drawing order. */
export function itemsWithin(scene: Scene, box: Rect): readonly SceneItem[] {
  return scene.items.filter((item) => meets(sceneItemBox(item), box));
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
