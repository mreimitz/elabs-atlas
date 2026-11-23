/**
 * DG-96 P2 — the `tree` layout family: a tidy tree (TB and LR) and a radial variant (a mind map)
 * for the tree kind. Contracts: the scene src/spec/flow-spec/tree.ts, the geometry and attachment
 * src/spec/flow-spec/tree-layout.ts. Deterministic and React-free.
 *
 * - Pass 1: the hierarchy from `TreeNodeData.parent` / `sibling` (tree-model.ts).
 * - Pass 2: placement and parent → child links (tree-place.ts): tidy with d3-hierarchy along the
 *   breadth axis and one band per depth, or radial wedges and rings.
 * - Pass 3: cross links over the fixed cards; they never move a card, so a scene lays out
 *   identically with and without them. Tidy: orthogonal routes through the channels between
 *   depth bands (tree-channel.ts); radial: one smooth cubic each (tree-route.ts).
 *
 * Modules: `tree-model.ts` (constants, card estimate, labels, the model, geometry helpers),
 * `tree-place.ts`, `tree-channel.ts` (tidy cross links), `tree-route.ts` (radial cross links, the
 * drawing size), `tree-check.ts` (`checkTreeGeometry`), this file (entry point, attachment and
 * the `LayoutFamily`).
 *
 * Sizes: titles determine one width per depth; descriptions and details determine one height
 * per depth. Both are measured from the complete source before collapsed descendants are hidden.
 * Text widths are recorded under `textWidthKey` so placement uses the same browser metrics.
 *
 * The variant: the shared `DiagramLayoutOptions` has no variant yet, so `layout` reads
 * `treeVariant` from `TreeFamilyOptions` (default `tidy`); the switch-on passes
 * `TreeCompileView.variant` there.
 *
 * Not registered: the switch-on registers it for `tree` with the renderers.
 */
import type { Edge, Node } from "../../compat/flow";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeNodeData,
} from "../../spec/flow-spec/tree";
import type {
  TreeLayout,
  TreeLayoutDirection,
  TreeLayoutVariant,
} from "../../spec/flow-spec/tree-layout";
import type { DiagramLayoutResult } from "../layout-from-spec";
import { textWidthKey } from "../text-measure";
import type {
  FamilyLayoutOptions,
  LayoutFamily,
  LayoutProbe,
  LayoutScene,
  SizeMap,
} from "./index";
import {
  buildTreeModel,
  boundaryPoint,
  sideOf,
  crossLabelText,
  estimateCard,
  estimateTreeMeasure,
  labelWraps,
  probeTreeMeasure,
  TREE_METRICS,
  type TreeScene,
  type TreeTextMeasure,
} from "./tree-model";
import { placeRadial, placeTidy } from "./tree-place";
import { drawingSize, routeCross } from "./tree-route";
import { placeTreeLinkLabels } from "./tree-link-labels";
import { measureTreeCards } from "./tree-card-sizing";
export { measureTreeCards } from "./tree-card-sizing";

export * from "./tree-model";
export {
  placeRadial,
  placeTidy,
  radialAngles,
  tidyBreadth,
  type TidyBands,
  type TreePlacement,
} from "./tree-place";
export { drawingSize, routeCross } from "./tree-route";
export {
  checkTreeGeometry,
  type TreeCheckScene,
  type TreeGeometryIssue,
  type TreeGeometryIssueCode,
} from "./tree-check";

/** What the family reads beyond the shared options: the variant (default `tidy`). */
export type TreeFamilyOptions = FamilyLayoutOptions & {
  treeVariant?: TreeLayoutVariant;
};

/** What `treeFamily.layout()` returns: the attached scene plus the whole tree layout. */
export type TreeLayoutResult = DiagramLayoutResult & { tree: TreeLayout };

export interface TreeLayoutView {
  /** The depth axis of a tidy tree; ignored by radial. Default TB. */
  direction?: TreeLayoutDirection;
  /** Default tidy. */
  variant?: TreeLayoutVariant;
  /** Cross-label widths; the estimate by default. */
  measure?: TreeTextMeasure;
  /** Low-level routing probes may preserve arbitrary boxes; product views use common depth sizing. */
  cardSizing?: "depth" | "individual";
}

/** A card's box: from `sizes` when it has one (the measured box), else the scene node's, else the estimate. */
function cardSize(
  node: Node,
  sizes?: SizeMap,
): { width: number; height: number } {
  const known = sizes?.get(node.id);
  if (known) return known;
  const width = node.measured?.width ?? node.width;
  const height = node.measured?.height ?? node.height;
  if (width !== undefined && height !== undefined) return { width, height };
  return estimateCard((node.data ?? { title: node.id }) as TreeNodeData);
}

/**
 * The tree layout of a compiled scene. `sizes` gives card boxes by node id (a box there wins over one on
 * the scene node); the rest are estimated.
 */
export function layoutTree(
  scene: TreeScene,
  sizes?: SizeMap,
  view: TreeLayoutView = {},
): TreeLayout {
  const variant = view.variant ?? "tidy";
  const direction = variant === "radial" ? "TB" : (view.direction ?? "TB");
  const measure = view.measure ?? estimateTreeMeasure;
  const depthSizes =
    view.cardSizing === "individual"
      ? undefined
      : measureTreeCards(scene, measure);
  const full = buildTreeModel(
    scene,
    (node) =>
      depthSizes
        ? (sizes?.get(node.id) ?? depthSizes.get(node.id)!)
        : cardSize(node, sizes),
    measure,
    variant === "tidy",
  );
  if (depthSizes) {
    const levels = new Map<number, { width: number; height: number }>();
    for (const n of full.nodes) {
      const level = levels.get(n.depth) ?? { width: 0, height: 0 };
      level.width = Math.max(level.width, n.width);
      level.height = Math.max(level.height, n.height);
      levels.set(n.depth, level);
    }
    for (const n of full.nodes) Object.assign(n, levels.get(n.depth));
  }
  // DG-116: a card with a frame grows on its own (its depth's other cards keep their size): as
  // wide as the frame plus padding, and the frame's height (and its gap) below its text. The bands
  // and the breadth spacing follow each card's own box, so the tree re-spaces around it.
  const frames = new Map(
    scene.nodes.flatMap((n) => {
      const frame = (n.data as TreeNodeData).frame;
      return frame ? [[n.id, frame] as const] : [];
    }),
  );
  for (const n of full.nodes) {
    const frame = frames.get(n.id);
    if (!frame) continue;
    n.width = Math.max(
      n.width,
      Math.ceil(frame.width + 2 * TREE_METRICS.CARD_PAD_X),
    );
    n.height = Math.ceil(n.height + TREE_METRICS.FRAME_GAP + frame.height);
  }
  const closed = new Set(
    scene.nodes.filter((n) => n.data.treeCollapsed === true).map((n) => n.id),
  );
  const hidden = new Set<string>();
  for (const n of full.nodes)
    if (n.parent && (closed.has(n.parent.id) || hidden.has(n.parent.id)))
      hidden.add(n.id);
  const visibleScene = {
    nodes: scene.nodes.filter((n) => !hidden.has(n.id)),
    edges: scene.edges.filter(
      (e) => !hidden.has(e.source) && !hidden.has(e.target),
    ),
  };
  const model = hidden.size
    ? buildTreeModel(
        visibleScene,
        (node) => {
          const n = full.byId.get(node.id)!;
          return { width: n.width, height: n.height };
        },
        measure,
        variant === "tidy",
      )
    : full;
  const placement =
    variant === "radial" ? placeRadial(model) : placeTidy(model, direction);
  // Disclosure stays on the branch's outgoing boundary, so opening/closing never detaches
  // its parent link and every child stem meets the same control in tidy mode.
  for (const n of model.nodes) {
    if (!full.byId.get(n.id)?.children.length) continue;
    const geometry = placement.nodes.get(n.id)!;
    const rect = geometry.rect;
    const vector =
      variant === "radial"
        ? {
            x: Math.cos(((geometry.polar?.angle ?? 0) * Math.PI) / 180),
            y: Math.sin(((geometry.polar?.angle ?? 0) * Math.PI) / 180),
          }
        : direction === "LR"
          ? { x: 1, y: 0 }
          : { x: 0, y: 1 };
    const point = boundaryPoint(rect, vector);
    geometry.disclosure = { point, side: sideOf(rect, point, vector) };
  }
  const cross = routeCross(model, placement);
  placeTreeLinkLabels(model, placement, cross.values());
  const links = model.links.map((l) => ({
    id: l.id,
    ...placement.links.get(l.id)!,
  }));
  const crossList = model.cross.map((c) => ({
    id: c.id,
    ...cross.get(c.id)!,
  }));
  return {
    variant,
    direction,
    size: drawingSize(placement.nodes.values(), links, cross.values()),
    ...(placement.center ? { center: placement.center } : {}),
    ...(placement.rings ? { rings: placement.rings } : {}),
    nodes: model.nodes.map((n) => ({
      id: n.id,
      ...placement.nodes.get(n.id)!,
    })),
    links,
    cross: crossList,
  };
}

/** The layout's geometry on the scene: positions and sizes from rects, `data.geometry`, `data.route`. */
export function attachTreeLayout(
  scene: TreeScene,
  layout: TreeLayout,
): { nodes: Node[]; edges: Edge[] } {
  const strip = <T extends { id: string }>(g: T): Omit<T, "id"> => {
    const { id: _id, ...rest } = g;
    void _id;
    return rest;
  };
  const nodes = new Map(layout.nodes.map((n) => [n.id, n]));
  const links = new Map(layout.links.map((l) => [l.id, l]));
  const cross = new Map(layout.cross.map((c) => [c.id, c]));
  return {
    nodes: scene.nodes.map((node): Node => {
      const g = node.type === TREE_NODE_TYPE ? nodes.get(node.id) : undefined;
      if (node.type !== TREE_NODE_TYPE) return node;
      if (!g) return { ...node, hidden: true };
      return {
        ...node,
        hidden: false,
        position: { x: g.rect.x, y: g.rect.y },
        width: g.rect.width,
        height: g.rect.height,
        data: { ...(node.data as object), geometry: strip(g) },
      };
    }),
    edges: scene.edges.map((edge): Edge => {
      const route =
        edge.type === TREE_LINK_TYPE
          ? links.get(edge.id)
          : edge.type === TREE_CROSS_TYPE
            ? cross.get(edge.id)
            : undefined;
      if (edge.type !== TREE_LINK_TYPE && edge.type !== TREE_CROSS_TYPE)
        return edge;
      if (!route) return { ...edge, hidden: true };
      return {
        ...edge,
        hidden: false,
        data: { ...(edge.data as object), route: strip(route) },
      };
    }),
  };
}

/** Card boxes under node ids, and every cross-label width the layout asks for (file header). */
function measureScene(scene: LayoutScene, probe: LayoutProbe): SizeMap {
  const sizes = new Map<string, { width: number; height: number }>();
  const real = probeTreeMeasure(probe);
  const record: TreeTextMeasure = (role, text) => {
    const width = real(role, text);
    sizes.set(textWidthKey("tree-text", role, text), { width, height: 0 });
    return width;
  };
  for (const [id, size] of measureTreeCards(scene, record)) sizes.set(id, size);
  for (const edge of scene.edges) {
    const label = crossLabelText(edge);
    if (label !== undefined) labelWraps(label, record);
  }
  return sizes;
}

function placeLayout(
  scene: LayoutScene,
  sizes: SizeMap,
  options: { direction: TreeLayoutDirection; treeVariant?: TreeLayoutVariant },
): Promise<TreeLayoutResult> {
  const start = Date.now();
  const measure: TreeTextMeasure = (role, text) =>
    sizes.get(textWidthKey("tree-text", role, text))?.width ??
    estimateTreeMeasure(role, text);
  const tree = layoutTree(scene, sizes, {
    direction: options.direction,
    variant: options.treeVariant ?? "tidy",
    measure,
  });
  const { nodes, edges } = attachTreeLayout(scene, tree);
  return Promise.resolve({
    nodes,
    edges,
    engine: "none",
    ms: Date.now() - start,
    tree,
  });
}

/** Not registered by default: the switch-on registers it for `tree`. */
export const treeFamily: LayoutFamily = {
  id: "tree",
  measure: measureScene,
  layout: (scene, sizes, options) =>
    placeLayout(scene, sizes, options as TreeFamilyOptions),
  relayout: (scene, sizes, options) =>
    placeLayout(scene, sizes, options as TreeFamilyOptions),
  route: (_scene, geometry) => geometry.edges,
  manual: "reorder",
  axes: { direction: true },
};
