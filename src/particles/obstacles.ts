/** A node card's box in flow coordinates. */
export interface Obstacle {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The slice of a live React Flow node `cardObstacles` reads. */
export interface ObstacleNode {
  type?: string;
  hidden?: boolean;
  measured?: { width?: number; height?: number };
  internals: { positionAbsolute: { x: number; y: number } };
}

/**
 * Boxes the particles must not be drawn over: every visible node that is NOT a zone. The
 * particle canvas sits above the nodes layer (so a zone's fill cannot hide a particle where
 * its edge line shows), which means a card has to be cut out by hand. `isZone` says which
 * node types are frames rather than cards.
 */
export function cardObstacles(
  nodes: Iterable<ObstacleNode>,
  isZone: (node: ObstacleNode) => boolean,
): Obstacle[] {
  const out: Obstacle[] = [];
  for (const node of nodes) {
    const width = node.measured?.width;
    const height = node.measured?.height;
    if (node.hidden || isZone(node) || !width || !height) continue;
    const { x, y } = node.internals.positionAbsolute;
    out.push({ x, y, width, height });
  }
  return out;
}

/** Whether the point `(x, y)`, grown by `pad`, touches any obstacle. */
export function hitsObstacle(
  obstacles: readonly Obstacle[],
  x: number,
  y: number,
  pad = 0,
): boolean {
  for (const o of obstacles)
    if (
      x >= o.x - pad &&
      x <= o.x + o.width + pad &&
      y >= o.y - pad &&
      y <= o.y + o.height + pad
    )
      return true;
  return false;
}
