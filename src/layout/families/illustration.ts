/**
 * DG-174 — the `illustration` layout family. An illustration places its own elements (`at`, on
 * the 8 px grid; docs/dialect-v2.md §14) and is drawn whole as one figure node, so the family has
 * nothing to arrange: the figure stands at the origin at the size the compile drew it
 * (`IllustrationFigureData.width/height`). No edges (arrows are inside the drawing), no direction
 * and nothing to drag. Pure; no DOM.
 */
import {
  ILLUSTRATION_FIGURE_TYPE,
  type IllustrationFigureData,
} from "../../spec/flow-spec/illustration";
import type { LayoutFamily, LayoutScene, SizeMap } from "./index";

const sizeOf = (data: unknown): { width: number; height: number } => {
  const d = data as Partial<IllustrationFigureData> | undefined;
  const width = Number(d?.width);
  const height = Number(d?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : 1,
    height: Number.isFinite(height) && height > 0 ? height : 1,
  };
};

function measure(scene: LayoutScene): SizeMap {
  return new Map(
    scene.nodes
      .filter((n) => n.type === ILLUSTRATION_FIGURE_TYPE)
      .map((n) => [n.id, sizeOf(n.data)]),
  );
}

async function place(scene: LayoutScene, sizes: SizeMap) {
  const started = Date.now();
  const nodes = scene.nodes.map((n) => {
    const size = sizes.get(n.id) ?? sizeOf(n.data);
    return { ...n, position: { x: 0, y: 0 }, ...size };
  });
  return {
    nodes,
    edges: [...scene.edges],
    engine: "none" as const,
    ms: Date.now() - started,
  };
}

export const illustrationFamily: LayoutFamily = {
  id: "illustration",
  measure,
  layout: (scene, sizes) => place(scene, sizes),
  relayout: (scene, sizes) => place(scene, sizes),
  route: (_scene, geometry) => geometry.edges,
  manual: "none",
  axes: { direction: false },
};
