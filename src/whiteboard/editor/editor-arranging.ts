import type { GeometryPatch } from "../../spec/whiteboard-geometry.mjs";
import type { Point } from "../../spec/whiteboard-source.mjs";
import type { TidyPlan } from "../../spec/whiteboard-precision-edit.mjs";

export {
  addConnectedShape,
  applyTidy,
  canTidySelection,
  planTidy,
  type ConnectedDirection,
  type TidyLayout,
  type TidyPlan,
} from "../../spec/whiteboard-precision-edit.mjs";

/** Interpolates the committed move through ordinary scene geometry, including bound connectors. */
export function prepareTidyMotion(plan: TidyPlan) {
  const moving = plan.board.objects.flatMap((object) => {
    const target = plan.patches.get(object.id);
    return target ? [{ object, target }] : [];
  });
  return (progress: number): ReadonlyMap<string, GeometryPatch> => {
    const at = (from: Point, to: Point): Point => ({
      x: from.x + (to.x - from.x) * progress,
      y: from.y + (to.y - from.y) * progress,
    });
    const patches = new Map<string, GeometryPatch>();
    for (const { object, target } of moving) {
      if ("box" in object && "box" in target)
        patches.set(object.id, {
          box: { ...object.box, ...at(object.box, target.box) },
        });
      else if (object.type === "ink" && "at" in target)
        patches.set(object.id, {
          at: at(object.at, target.at),
          points: object.points,
        });
      else if (
        object.type === "connector" &&
        !("box" in target || "at" in target)
      )
        patches.set(object.id, {
          ...(target.from && "point" in object.from
            ? { from: { point: at(object.from.point, target.from.point) } }
            : {}),
          ...(target.to && "point" in object.to
            ? { to: { point: at(object.to.point, target.to.point) } }
            : {}),
        });
    }
    return patches;
  };
}
