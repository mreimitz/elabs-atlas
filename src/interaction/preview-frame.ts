import type { Edge, Node } from "../compat/flow";
import { drawnFrame, type FitZoomLimits } from "../chrome/fit-padding";
import { routeLabelBox, routePoints } from "../layout/route-geometry";

/** Include returning connections and their labels, which can extend beyond the nodes. */
export function previewFrame(
  nodes: Node[],
  _limits: FitZoomLimits,
  edges: Edge[] = [],
) {
  const frame = drawnFrame(nodes, 0.05);
  if (!frame) return null;
  let { x, y, width, height } = frame.bounds;
  let right = x + width;
  let bottom = y + height;
  const include = (px: number, py: number, w = 0, h = 0) => {
    if (![px, py, w, h].every(Number.isFinite)) return;
    x = Math.min(x, px);
    y = Math.min(y, py);
    right = Math.max(right, px + w);
    bottom = Math.max(bottom, py + h);
  };
  for (const edge of edges) {
    if (edge.hidden) continue;
    const route = edge.data?.route as { label?: unknown } | undefined;
    for (const point of routePoints(route, 1) ?? []) include(point.x, point.y);
    const label = routeLabelBox(route?.label);
    if (label) include(label.x, label.y, label.width, label.height);
  }
  width = right - x;
  height = bottom - y;
  return { ...frame, bounds: { x, y, width, height } };
}
