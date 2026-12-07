/**
 * The boxes the whiteboard's paper surrounds (DG-534): every drawn item's box, a connector's
 * and a stroke's bounds included, in board units, as `dot-halo.ts` expects them. Pure.
 */
import type { HaloRect } from "../ground/dot-halo";
import type { Point } from "../spec/whiteboard-source.mjs";
import { boxOfPoints, type Scene } from "./scene";

function around(points: readonly Point[]): HaloRect | null {
  const box = boxOfPoints(points);
  return box && { x: box.x, y: box.y, width: box.w, height: box.h };
}

/** One box per item; a straight or thin item still gets a box the halo can hug. */
export function sceneHaloRects(scene: Scene): HaloRect[] {
  const rects: HaloRect[] = [];
  for (const item of scene.items) {
    const rect =
      item.kind === "connector"
        ? around([item.from, item.to])
        : item.kind === "ink"
          ? around(item.points)
          : {
              x: item.box.x,
              y: item.box.y,
              width: item.box.w,
              height: item.box.h,
            };
    if (rect) rects.push(rect);
  }
  return rects;
}
