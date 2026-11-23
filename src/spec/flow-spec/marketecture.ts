import type { CompiledFrame } from "../compose/frame-types";
import type { ProtocolFields } from "../dialect/protocol";
/**
 * DG-93 — the marketecture scene contract: what `compileMarketecture`
 * (src/spec/compile/compile-marketecture.ts) produces and what the renderers (D2b,
 * src/nodes/marketecture/) and the `lane-grid` layout family (D1,
 * src/layout/families/lane-grid.ts) read. Types and type-key constants only; React-free.
 *
 * The scene is a FlowSpec v1 whose nodes are `mk/region`, `mk/tile`, `mk/caption` and
 * `mk/badge` and whose edges are `mk/arrow`. It is exactly D1's scene attachment contract:
 *
 * - **Ids.** A node's id is its item id: the authored `id`, else the id derived from its ref,
 *   label, title or kind (docs/dialect-v2.md §8.5). An arrow's id is its authored `id`, else
 *   `<from>-><to>` (`#2`, `#3` for repeats). The file's root is one extra `mk/region` node with
 *   id `MK_ROOT_ID`: an invisible vertical `stack` holding the top-level `regions` in order.
 *   Generated ids contain "@" or ">" and never collide with an authored id.
 * - **Nesting.** Every node but the root has a FlowSpec `parent` (React Flow `parentId`): the
 *   region it sits in. Siblings keep document order (the flattened list is pre-order). A region
 *   is a container; tiles, captions and badges are leaves.
 * - **`data.laneGrid`.** Every node carries D1's `LaneGridSceneItem`: the item without `id` and
 *   `children`, with every authored layout value and the catalog-supplied copy already applied
 *   (`label`, `caption`, `icon`). `laneGridDocumentFromScene(toReactFlow(spec))` rebuilds the
 *   document the file describes; `layoutLaneGrid` lays it out. The root carries no `sheet`: the
 *   Slide lens (D2b) sets `sheet: { aspect: 16 / 9 }` on the root node's `data.laneGrid` at view
 *   time, which D1 reads from the root item.
 * - **Arrows.** Every `mk/arrow` edge joins two `mk/region` / `mk/tile` nodes, leaves port
 *   `out` and enters port `in` (nominal: D1 routes between the nearest sides and writes
 *   `data.route`), and carries `data.laneGrid` (`label`, `route`). Arrows the dialect reported
 *   (an unknown or caption/badge end, an end inside the other, the same end twice) are not in
 *   the scene.
 *
 * Renderer-side data D2b needs beyond `data.laneGrid`, after the family laid the scene out:
 * `data.geometry` (D1's `LaneGridRegionBox`, `LaneGridTileBox` or `LaneGridTextBox`, absolute
 * coordinates; the node box is `geometry.rect`, or `geometry.outer` for a tile) and, on an
 * edge, `data.route` (`LaneGridArrowRoute`). Chevrons of a `connector: chevron` row are in
 * `LaneGridLayout.connectors` (`layoutLaneGridScene`), not in the scene. `data.catalogEntry`
 * names the catalog entry a `catalog/…` ref resolved to (for the details card);
 * `data.laneGrid.ref` keeps the ref as written, so a `ws/…` ref is the drill-in target (D4b).
 */
import type {
  LaneGridSceneArrow,
  LaneGridSceneItem,
} from "../../layout/families/lane-grid";
import type { LayoutMode } from "../dialect/types";

// ── React Flow type keys ─────────────────────────────────────────────────────────────

export const MK_REGION_TYPE = "mk/region";
export const MK_TILE_TYPE = "mk/tile";
export const MK_CAPTION_TYPE = "mk/caption";
export const MK_BADGE_TYPE = "mk/badge";
export const MK_ARROW_TYPE = "mk/arrow";
export const MARKETECTURE_TYPE_KEYS = {
  region: MK_REGION_TYPE,
  tile: MK_TILE_TYPE,
  caption: MK_CAPTION_TYPE,
  badge: MK_BADGE_TYPE,
  arrow: MK_ARROW_TYPE,
} as const;

/** Id of the root `mk/region` (an invisible `stack` of the file's top-level regions). */
export const MK_ROOT_ID = "@marketecture";

/** Port names on `mk/region` and `mk/tile`; every arrow names both. Captions and badges have none. */
export const MK_PORTS = {
  out: { direction: "output", side: "right" },
  in: { direction: "input", side: "left" },
} as const;
export type MkPortName = keyof typeof MK_PORTS;

// ── Node and edge data ───────────────────────────────────────────────────────────────

type SceneItemOf<K extends string> = Extract<LaneGridSceneItem, { item: K }>;

/** `data` of an `mk/region` node. */
export type MkRegionData = {
  laneGrid: SceneItemOf<"region">;
  /** The catalog entry name once a `catalog/…` ref resolved. */
  catalogEntry?: string;
  /** DG-116: set while its `ws/` ref to another kind's diagram is drawn in a frame. */
  frame?: CompiledFrame;
};
/** `data` of an `mk/tile` node. `laneGrid.label` is always set (authored, catalog, ref tail or id). */
export type MkTileData = {
  laneGrid: SceneItemOf<"tile">;
  catalogEntry?: string;
  /** DG-116: set while its `ws/` ref to another kind's diagram is drawn in a frame. */
  frame?: CompiledFrame;
};
/** `data` of an `mk/caption` node. */
export type MkCaptionData = { laneGrid: SceneItemOf<"caption"> };
/** `data` of an `mk/badge` node. */
export type MkBadgeData = { laneGrid: SceneItemOf<"badge"> };
/** `data` of an `mk/arrow` edge (source = `from`, target = `to`). */
export type MkArrowData = ProtocolFields & { laneGrid: LaneGridSceneArrow };

/** What the compiler returns beside the scene. */
export type MarketectureCompileView = {
  layout: LayoutMode;
  theme?: string;
};
