/** Measured hierarchy labels share the route geometry in the canvas and published viewer. */
import type {
  TreeCrossRoute,
  TreePoint,
  TreeRect,
} from "../../spec/flow-spec/tree-layout";
import {
  cubicAt,
  labelBlock,
  rectsOverlap,
  type TreeModel,
} from "./tree-model";
import type { TreePlacement } from "./tree-place";

export function placeTreeLinkLabels(
  model: TreeModel,
  placement: TreePlacement,
  cross: Iterable<TreeCrossRoute>,
): void {
  const obstacles: TreeRect[] = [...placement.nodes.values()].flatMap(
    (node) => [
      node.rect,
      ...(node.disclosure
        ? [
            {
              x: node.disclosure.point.x - 14,
              y: node.disclosure.point.y - 14,
              width: 28,
              height: 28,
            },
          ]
        : []),
    ],
  );
  for (const route of cross) if (route.label) obstacles.push(route.label.box);
  for (const link of model.links) {
    if (!link.label) continue;
    const route = placement.links.get(link.id)!;
    const text = {
      ...link.label,
      width: link.label.width + 12,
      height: link.label.height + 6,
    };
    const samples: TreePoint[] = [];
    for (const t of [0.5, 0.6, 0.4, 0.7, 0.3, 0.8, 0.2]) {
      if (route.curve) samples.push(cubicAt(route.points, t));
      else {
        const a = route.points.at(-2)!;
        const b = route.points.at(-1)!;
        samples.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    let chosen: ReturnType<typeof labelBlock> | undefined;
    let anchor: TreePoint | undefined;
    for (let ring = 0; !chosen && ring <= 12; ring++) {
      // Offset only when no on-route position clears every card, disclosure and earlier label.
      // A bounded local search keeps work predictable; a leader preserves association.
      const offsets =
        ring === 0
          ? [{ x: 0, y: 0 }]
          : [
              { x: 0, y: ring * 20 },
              { x: 0, y: -ring * 20 },
              { x: ring * 20, y: 0 },
              { x: -ring * 20, y: 0 },
            ];
      for (const offset of offsets) {
        for (const point of samples) {
          const block = labelBlock(text, {
            x: point.x + offset.x,
            y: point.y + offset.y,
          });
          if (
            block.box.x < 0 ||
            block.box.y < 0 ||
            obstacles.some((box) => rectsOverlap(block.box, box, 6))
          )
            continue;
          chosen = block;
          if (ring) anchor = point;
          break;
        }
        if (chosen) break;
      }
    }
    if (!chosen) {
      const right = obstacles.reduce(
        (max, box) => Math.max(max, box.x + box.width),
        0,
      );
      anchor = samples[0]!;
      chosen = labelBlock(text, {
        x: right + 20 + text.width / 2,
        y: Math.max(text.height / 2 + 8, anchor.y),
      });
    }
    route.label = chosen;
    if (anchor) route.labelAnchor = anchor;
    obstacles.push(chosen.box);
  }
}
