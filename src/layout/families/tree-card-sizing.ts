/** Full-document tree card sizing. Body content affects height, never the width of a depth. */
import type { TreeNodeData } from "../../spec/flow-spec/tree";
import { drillRefOf } from "../../interaction/drill-refs";
import { greedyWrap } from "../text-measure";
import {
  buildTreeModel,
  estimateTreeMeasure,
  TREE_METRICS,
  TREE_TEXT,
  type TreeScene,
  type TreeTextMeasure,
} from "./tree-model";

export interface TreeCardMetrics {
  paddingX: number;
  paddingY: number;
  gap: number;
  detailGap: number;
  titleLine: number;
  bodyLine: number;
  minWidth: number;
  maxWidth: number;
}
export const DEFAULT_TREE_CARD_METRICS: TreeCardMetrics = {
  paddingX: TREE_METRICS.CARD_PAD_X,
  paddingY: TREE_METRICS.CARD_PAD_Y,
  gap: 8,
  detailGap: 4,
  titleLine: TREE_TEXT.title.lineHeight,
  bodyLine: 16,
  minWidth: TREE_METRICS.CARD_MIN_W,
  maxWidth: TREE_METRICS.CARD_MAX_W,
};

/** CSS break-words can split a token; count those fragments without making a card wider. */
function lines(
  text: string,
  width: number,
  role: "title" | "body",
  measure: TreeTextMeasure,
) {
  const available = Math.max(1, width);
  return Math.max(
    1,
    greedyWrap(text, available, (s) => measure(role, s)).widths.reduce(
      (count, w) => count + Math.max(1, Math.ceil(w / available)),
      0,
    ),
  );
}

/** Measure all source nodes, including descendants of closed branches, before any filtering. */
export function measureTreeCards(
  scene: TreeScene,
  measure: TreeTextMeasure = estimateTreeMeasure,
  metrics: TreeCardMetrics = DEFAULT_TREE_CARD_METRICS,
): Map<string, { width: number; height: number }> {
  const model = buildTreeModel(
    scene,
    () => ({ width: 1, height: 1 }),
    measure,
    false,
  );
  const data = new Map(scene.nodes.map((n) => [n.id, n.data as TreeNodeData]));
  const byDepth = new Map<
    number,
    { title: number; chrome: number; width: number; height: number }
  >();
  const chrome = (d: TreeNodeData) =>
    (d.icon ? TREE_METRICS.ICON_SIZE + metrics.gap : 0) +
    // DG-116: the drill mark and the expand toggle beside it.
    (drillRefOf(d) ? 2 * (TREE_METRICS.ICON_SIZE + metrics.gap) : 0);
  for (const node of model.nodes) {
    const d = data.get(node.id)!;
    const level = byDepth.get(node.depth) ?? {
      title: 0,
      chrome: 0,
      width: 0,
      height: 0,
    };
    level.title = Math.max(level.title, measure("title", d.title || node.id));
    level.chrome = Math.max(level.chrome, chrome(d));
    byDepth.set(node.depth, level);
  }
  for (const level of byDepth.values())
    level.width = Math.min(
      metrics.maxWidth,
      Math.max(
        metrics.minWidth,
        Math.ceil(level.title + level.chrome + 2 * metrics.paddingX),
      ),
    );
  for (const node of model.nodes) {
    const d = data.get(node.id)!;
    const level = byDepth.get(node.depth)!;
    const inner = level.width - 2 * metrics.paddingX;
    let height = Math.max(
      lines(d.title || node.id, inner - chrome(d), "title", measure) *
        metrics.titleLine,
      d.icon || drillRefOf(d) ? TREE_METRICS.ICON_SIZE : 0,
    );
    if (d.description?.trim())
      height +=
        metrics.gap +
        Math.min(2, lines(d.description, inner, "body", measure)) *
          metrics.bodyLine;
    if (d.details?.length) {
      height +=
        metrics.gap +
        d.details.reduce(
          (sum, detail, index) =>
            sum +
            lines(`${detail.label}: ${detail.value}`, inner, "body", measure) *
              metrics.bodyLine +
            (index ? metrics.detailGap : 0),
          0,
        );
    }
    level.height = Math.max(
      level.height,
      Math.ceil(height + 2 * metrics.paddingY),
    );
  }
  return new Map(
    model.nodes.map((node) => {
      const { width, height } = byDepth.get(node.depth)!;
      return [node.id, { width, height }];
    }),
  );
}
