import { protocolData } from "../../spec/dialect/protocol";
import type { ProtocolData } from "../../edges/protocol-label-size";
/**
 * DG-93 D1 — the `lane-grid` layout family: an in-house box model for authored marketecture
 * (D2) and the visual lens (D3), not ELK (RS-08 section 4). Bottom-up intrinsic sizes from the
 * shared text estimate, top-down flex/grid distribution, absolute rects; arrows straight or
 * single-bend orthogonal between nearest sides. Pure, React-free and deterministic.
 *
 * Modules: `lane-grid-model.ts` (document and geometry contracts, constants),
 * `lane-grid-layout.ts` (the engine, `layoutLaneGrid`), `lane-grid-check.ts`
 * (`checkLaneGridGeometry`), `lane-grid-plan.ts` (the plan pre-pass and its trace, with
 * `lane-grid-roles.ts` for DG-121 region roles), this file (scene encoding and the
 * `LayoutFamily`).
 *
 * Scene attachment contract (what `laneGridFamily.layout` reads and writes):
 * - Read: every scene node whose `data.laneGrid` is a `LaneGridSceneItem` is part of the
 *   document. Its `parentId` names the containing region node; siblings keep scene order. The
 *   node id is the item id (an `id` inside `data.laneGrid` is ignored). Exactly one region
 *   without a parent is the root; several parentless items are wrapped in an implicit vertical
 *   `stack` with id `LANE_GRID_IMPLICIT_ROOT` (no node, no geometry written for it). The root
 *   item may carry `sheet`. Every scene edge whose source and target are both lane-grid nodes
 *   is an arrow; `data.laneGrid` may give `label` and `route` (else a string `edge.label`).
 * - Write: each laid-out node gets `position` relative to whatever node its `parentId` names
 *   (React Flow's convention): a lane-grid parent's laid-out rect, or a foreign parent's
 *   absolute origin (its `position` plus its ancestors'), so the node is drawn exactly at its
 *   absolute geometry. Foreign parents are kept, never stripped; no `parentId` means absolute.
 *   It also gets `width`, `height`, and
 *   `data.geometry`: its `LaneGridRegionBox`, `LaneGridTileBox` or `LaneGridTextBox`, in
 *   absolute drawing coordinates (a renderer subtracts `geometry.rect.x/y`; for a tile the
 *   node box is `geometry.outer`, so above-badges stay inside the node). Each routed edge gets
 *   `data.route`: its `LaneGridArrowRoute` (absolute points and label anchor). Other nodes and
 *   edges pass through unchanged. `engine` is `"none"`.
 * - `measure` records nothing: text is sized by the shared estimate, so canvas, Node tests and
 *   the exported viewer lay out identically. `layoutLaneGridScene` returns the full
 *   `LaneGridLayout` (sheet fit, connectors) for readers outside the family (export).
 *
 * Not registered by default: D2 registers it for `marketecture` when that kind switches on; D3
 * calls `layoutLaneGrid` directly for the lens.
 */
import type { Edge, Node } from "../../compat/flow";
import type { DiagramLayoutResult } from "../layout-from-spec";
import type { LayoutFamily, LayoutScene } from "./index";
import { layoutLaneGrid } from "./lane-grid-layout";
import { planLaneGrid } from "./lane-grid-plan";
import type { LaneGridSheetOptions } from "./lane-grid-sheet";
import type { LayoutPlanTrace } from "../layout-plan";
import type {
  LaneGridArrow,
  LaneGridBadge,
  LaneGridCaption,
  LaneGridChild,
  LaneGridDocument,
  LaneGridLayout,
  LaneGridOverrides,
  LaneGridRegion,
  LaneGridRouteKind,
  LaneGridSheet,
  LaneGridSheetIntent,
  LaneGridTile,
} from "./lane-grid-model";

export * from "./lane-grid-model";
export {
  applyLaneGridOverrides,
  layoutLaneGrid,
  wrapText,
} from "./lane-grid-layout";
export {
  planLaneGrid,
  laneGridRuleId,
  type LaneGridPlan,
} from "./lane-grid-plan";
export {
  applyLaneGridSheet,
  type LaneGridSheetOptions,
  type LaneGridSheetPlan,
} from "./lane-grid-sheet";
export {
  applyLaneGridTileIntent,
  type LaneGridTileIntentPlan,
} from "./lane-grid-tile-intent";
export {
  applyLaneGridRoles,
  type LaneGridRoleDefaults,
  type LaneGridRolePlan,
} from "./lane-grid-roles";
export {
  checkLaneGridGeometry,
  type LaneGridGeometryIssue,
} from "./lane-grid-check";

/**
 * What a scene node carries in `data.laneGrid`: the item without its children (the root region
 * may add `sheet` and, DG-121, `sheetIntent`).
 */
export type LaneGridSceneItem =
  | (Omit<LaneGridRegion, "children" | "id"> & {
      id?: string;
      sheet?: LaneGridSheet;
      sheetIntent?: LaneGridSheetIntent;
    })
  | (Omit<LaneGridTile, "id"> & { id?: string })
  | (Omit<LaneGridCaption, "id"> & { id?: string })
  | (Omit<LaneGridBadge, "id"> & { id?: string });

/** What a scene edge may carry in `data.laneGrid`. */
export interface LaneGridSceneArrow {
  label?: string;
  route?: LaneGridRouteKind;
  /** DG-417: `both` draws a head at each end (renderer data; the route is the same). */
  direction?: "both";
}

/** Id of the stack that wraps several parentless scene items. */
export const LANE_GRID_IMPLICIT_ROOT = "@lane-grid-root";

const sceneItem = (node: Node): LaneGridSceneItem | undefined => {
  const value = (node.data as { laneGrid?: unknown } | undefined)?.laneGrid;
  return value && typeof value === "object"
    ? (value as LaneGridSceneItem)
    : undefined;
};

/** Rebuild the document a scene encodes (see the attachment contract above); null if it holds no lane-grid node. */
export function laneGridDocumentFromScene(
  scene: LayoutScene,
): LaneGridDocument | null {
  const items = new Map<string, { node: Node; item: LaneGridSceneItem }>();
  for (const node of scene.nodes) {
    const found = sceneItem(node);
    if (!found || items.has(node.id)) continue;
    // DG-116: an expanded `ws/` ref's frame takes its space in the tile or region.
    const frame = (node.data as { frame?: { width: number; height: number } })
      ?.frame;
    const item =
      frame && (found.item === "tile" || found.item === "region")
        ? { ...found, frameSize: { width: frame.width, height: frame.height } }
        : found;
    items.set(node.id, { node, item });
  }
  if (!items.size) return null;
  const childrenOf = new Map<string | null, string[]>();
  for (const { node } of items.values()) {
    const parent =
      node.parentId && items.get(node.parentId)?.item.item === "region"
        ? node.parentId
        : null;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node.id]);
  }
  const build = (id: string, trail: Set<string>): LaneGridChild => {
    const { item } = items.get(id)!;
    if (item.item !== "region") return { ...item, id } as LaneGridChild;
    const { sheet: _sheet, sheetIntent: _intent, ...region } = item;
    void _sheet;
    void _intent;
    const next = new Set(trail).add(id);
    return {
      ...region,
      id,
      children: (childrenOf.get(id) ?? [])
        .filter((child) => !next.has(child))
        .map((child) => build(child, next)),
    };
  };
  const tops = childrenOf.get(null) ?? [];
  const only = tops.length === 1 ? items.get(tops[0]!)!.item : undefined;
  const root: LaneGridRegion =
    only?.item === "region"
      ? (build(tops[0]!, new Set()) as LaneGridRegion)
      : {
          item: "region",
          type: "stack",
          id: LANE_GRID_IMPLICIT_ROOT,
          children: tops.map((id) => build(id, new Set())),
        };
  const rootItem = only?.item === "region" ? only : undefined;
  const arrows: LaneGridArrow[] = scene.edges
    .filter((edge) => items.has(edge.source) && items.has(edge.target))
    .map((edge) => {
      const data = (edge.data as { laneGrid?: LaneGridSceneArrow } | undefined)
        ?.laneGrid;
      const label =
        data?.label ??
        (typeof edge.label === "string" ? edge.label : undefined);
      return {
        ...protocolData((edge.data as ProtocolData) ?? {}),
        id: edge.id,
        from: edge.source,
        to: edge.target,
        ...(label ? { label } : {}),
        ...(data?.route ? { route: data.route } : {}),
        // DG-427: a two-way arrow between neighbours reserves its minimum length.
        ...(data?.direction === "both" ? { direction: "both" as const } : {}),
      };
    });
  return {
    root,
    arrows,
    ...(rootItem && "sheet" in rootItem && rootItem.sheet
      ? { sheet: rootItem.sheet }
      : {}),
    ...(rootItem && "sheetIntent" in rootItem && rootItem.sheetIntent
      ? { sheetIntent: rootItem.sheetIntent }
      : {}),
  };
}

/** The full layout of a scene, for readers outside the family (sheet fit, connectors, export). */
export function layoutLaneGridScene(
  scene: LayoutScene,
  overrides?: LaneGridOverrides,
  options?: LaneGridSheetOptions,
): LaneGridLayout | null {
  return planAndLayoutScene(scene, overrides, options)?.layout ?? null;
}

/**
 * DG-117: the scene's document through the plan pre-pass (`planLaneGrid`), then the engine.
 * `plan` is region id → the defaults and written fields applied. `options.defaultSheet` is the
 * sheet intent of a scene whose root writes none (default `LANE_GRID_DEFAULT_SHEET`).
 */
export function planAndLayoutScene(
  scene: LayoutScene,
  overrides?: LaneGridOverrides,
  options?: LaneGridSheetOptions,
): { layout: LaneGridLayout; plan: LayoutPlanTrace } | null {
  const doc = laneGridDocumentFromScene(scene);
  if (!doc) return null;
  const planned = planLaneGrid(doc, options);
  return {
    layout: layoutLaneGrid(planned.document, { overrides }),
    plan: planned.trace,
  };
}

/** Write a layout back onto the scene (see the attachment contract above). */
export function attachLaneGridGeometry(
  scene: LayoutScene,
  layout: LaneGridLayout,
): { nodes: Node[]; edges: Edge[] } {
  const geometry = new Map<
    string,
    {
      box: object;
      rect: { x: number; y: number; width: number; height: number };
    }
  >();
  for (const box of layout.regions)
    if (box.id !== LANE_GRID_IMPLICIT_ROOT && !geometry.has(box.id))
      geometry.set(box.id, { box, rect: box.rect });
  for (const box of layout.tiles)
    if (!geometry.has(box.id)) geometry.set(box.id, { box, rect: box.outer });
  for (const box of [...layout.captions, ...layout.badges])
    if (!geometry.has(box.id)) geometry.set(box.id, { box, rect: box.rect });
  const routes = new Map(layout.arrows.map((route) => [route.id, route]));
  const sceneById = new Map(scene.nodes.map((node) => [node.id, node]));
  /** Where React Flow draws a node's origin: laid-out rect, else its position plus its parents'. */
  const absoluteOf = (
    id: string,
    trail: Set<string> = new Set(),
  ): { x: number; y: number } => {
    const node = sceneById.get(id);
    const placed = geometry.get(id);
    if (node && placed && sceneItem(node))
      return { x: placed.rect.x, y: placed.rect.y };
    if (!node || trail.has(id)) return { x: 0, y: 0 };
    trail.add(id);
    const up = node.parentId
      ? absoluteOf(node.parentId, trail)
      : { x: 0, y: 0 };
    return { x: up.x + node.position.x, y: up.y + node.position.y };
  };
  const nodes = scene.nodes.map((node) => {
    const placed = geometry.get(node.id);
    if (!placed || !sceneItem(node)) return node;
    const origin = node.parentId
      ? absoluteOf(node.parentId, new Set([node.id]))
      : { x: 0, y: 0 };
    return {
      ...node,
      position: {
        x: placed.rect.x - origin.x,
        y: placed.rect.y - origin.y,
      },
      width: placed.rect.width,
      height: placed.rect.height,
      data: { ...node.data, geometry: placed.box },
    };
  });
  const edges = scene.edges.map((edge) => {
    const route = routes.get(edge.id);
    return route ? { ...edge, data: { ...edge.data, route } } : edge;
  });
  return { nodes, edges };
}

function placeScene(scene: LayoutScene): DiagramLayoutResult {
  const start = Date.now();
  const planned = planAndLayoutScene(scene);
  if (!planned)
    return { nodes: scene.nodes, edges: scene.edges, engine: "none", ms: 0 };
  const { nodes, edges } = attachLaneGridGeometry(scene, planned.layout);
  return {
    nodes,
    edges,
    engine: "none",
    ms: Date.now() - start,
    plan: planned.plan,
  };
}

/**
 * Not registered by default (see the file header). `manual: "reorder"`: a drag may reorder
 * children within one region and resize region weights (`LaneGridOverrides`), never free xy.
 * `axes.direction: false`: the file's LR/TB does not apply; each region has its own direction.
 */
export const laneGridFamily: LayoutFamily = {
  id: "lane-grid",
  measure: () => new Map(),
  layout: async (scene) => placeScene(scene),
  relayout: async (scene) => placeScene(scene),
  route: (_scene, geometry) => geometry.edges,
  manual: "reorder",
  axes: { direction: false },
};
