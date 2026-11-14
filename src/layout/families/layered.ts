/**
 * DG-91 D2 — the `layered` family: today's ELK path, unmoved. It delegates to `layoutDiagram` /
 * `relayoutVisible` (`layout-from-spec.ts`, which calls `planSemanticLayout` and `runElk`) exactly
 * as the canvas called them before the registry existed.
 */
import {
  layoutDiagram,
  relayoutVisible,
  type DiagramLayoutResult,
} from "../layout-from-spec";
import type { LayoutFamily, LayoutScene, SizeMap } from "./index";

/** ELK reads each node's measured box off the scene; the map only reports it. */
function measure(scene: LayoutScene): SizeMap {
  const sizes = new Map<string, { width: number; height: number }>();
  for (const node of scene.nodes) {
    const width = node.measured?.width ?? node.width;
    const height = node.measured?.height ?? node.height;
    if (width !== undefined && height !== undefined)
      sizes.set(node.id, { width, height });
  }
  return sizes;
}

export const layeredFamily: LayoutFamily = {
  id: "layered",
  measure,
  layout: (scene, _sizes, options) =>
    layoutDiagram(scene.nodes, scene.edges, options),
  relayout: (scene, _sizes, options) =>
    relayoutVisible(scene.nodes, scene.edges, options),
  // ELK routes edges during layout, so the routes are already in the geometry's edges.
  route: (_scene, geometry: DiagramLayoutResult) => geometry.edges,
  manual: "free",
  axes: { direction: true },
};
