/**
 * DG-96 — the tree layout contract: the geometry the `tree` layout family (P2,
 * src/layout/families/tree.ts) attaches to the compiled tree scene (src/spec/flow-spec/tree.ts)
 * and the tree renderers (a later phase, src/nodes/tree/, src/edges/) draw. Types only;
 * React-free and dependency-free.
 *
 * Conventions used everywhere below:
 * - Coordinates are flow coordinates in CSS pixels at zoom 1. The origin (0, 0) is the top-left
 *   corner of the whole drawing; x grows right, y grows down. Every coordinate is absolute.
 * - A `TreeRect` is `{ x, y, width, height }` with (x, y) its top-left corner.
 * - Ids are the scene's node and edge ids, so geometry joins to the scene by `id`.
 * - Node boxes come from the family's `measure` (the DOM-measured node card in the browser, a
 *   deterministic estimate in Node); the family never resizes a card. Cross-link label text is
 *   measured and wrapped once, by the family; renderers draw `lines` exactly as given, at
 *   `fontSize` / `lineHeight`, inside `box`; they never re-wrap.
 *
 * Variants:
 * - **tidy** — a layered tidy tree along `direction`. With `TB` depth grows downwards and
 *   siblings run left to right in `sibling` order; with `LR` depth grows rightwards and siblings
 *   run top to bottom. Every depth is one layer: the nodes of one depth share one band along the
 *   depth axis, sized by the largest card at that depth; cards align to their band's near edge
 *   (TB top, LR left). A parent is centred across its
 *   children's span; subtrees never overlap and keep a gap. Links are orthogonal elbows: parent
 *   side → half-way into the gap between the layers → across → child side (TB: bottom → top;
 *   LR: right → left), so siblings share their parent's bus.
 * - **radial** — a mind map. A single root sits at `center`; with several roots the centre is
 *   empty and the roots form the first ring. Depth d sits on ring `rings[d]` (radius of the card
 *   centres); siblings follow `sibling` order clockwise within their parent's wedge, and wedges
 *   are sized by subtree weight. Ring radii grow until no two cards overlap. `direction` is
 *   ignored. Links are smooth cubic curves from the parent's boundary towards the child's.
 *
 * Cross links are routed after placement over the fixed geometry and never move a node. Tidy
 * cross links run orthogonally through the empty channels between depth bands and the empty gaps
 * between subtrees, with rounded corners (each straight run and each corner is a cubic), never
 * through a card, never along a tree link, and never landing on a link attachment. Radial cross
 * links are one smooth cubic between the two cards' boundaries, bent away from the straight line
 * where that keeps it clear of other cards, as before.
 *
 * Attachment (what `treeFamily.layout()` returns, a `DiagramLayoutResult` with the scene's node
 * and edge ids):
 * - `tree/node` node: `position` and size from `geometry.rect`; `data` is the compiled
 *   `TreeNodeData` plus `geometry: TreeNodeGeometry`.
 * - `tree/link` edge: `data` is the compiled `TreeLinkData` plus `route: TreeLinkRoute`.
 * - `tree/cross` edge: `data` is the compiled `TreeCrossData` plus `route: TreeCrossRoute`.
 * - The whole layout rides on the result as `tree: TreeLayout`, for export sizing, story framing
 *   and checks. Until the kind switches on, the family returns it as
 *   `DiagramLayoutResult & { tree: TreeLayout }` and does not edit the shared result type; the
 *   switch-on adds the optional field there.
 *
 * Renderers subtract their node's `position` to draw in node-local space. Edge renderers draw
 * `route.points` directly in flow coordinates and ignore React Flow's computed endpoints; tree
 * nodes render invisible, non-connectable handles named `out` and `in` (`TREE_PORTS`) so React
 * Flow creates every edge without warnings.
 */

export type TreePoint = { x: number; y: number };
export type TreeRect = { x: number; y: number; width: number; height: number };
export type TreeSide = "top" | "right" | "bottom" | "left";
export type TreeLayoutDirection = "TB" | "LR";
export type TreeLayoutVariant = "tidy" | "radial";

/** Measured, pre-wrapped text. */
export type TreeTextBlock = {
  lines: string[];
  box: TreeRect;
  fontSize: number;
  lineHeight: number;
};

export type TreeNodeGeometry = {
  /** The card's box. */
  rect: TreeRect;
  /** 0 on a root; equals the scene's `TreeNodeData.depth`. */
  depth: number;
  /** View-only branch disclosure at the outgoing boundary, also present when closed. */
  disclosure?: { point: TreePoint; side: TreeSide };
  /**
   * Radial only: the card centre in polar form around `TreeLayout.center`. `angle` in degrees,
   * clockwise from +x (0 = right, 90 = down), in [0, 360); `radius` equals `rings[depth]`.
   */
  polar?: { angle: number; radius: number };
};

export type TreeLinkRoute = {
  /** Optional measured hierarchy label, clear of cards and branch controls. */
  label?: TreeTextBlock;
  /** A short leader to the route, only when a crowded radial label needs an offset. */
  labelAnchor?: TreePoint;
  /**
   * `curve: false` (tidy): an orthogonal polyline, every segment horizontal or vertical, first
   * point on the parent's boundary at `sourceSide`, last on the child's at `targetSide`.
   * `curve: true` (radial): exactly four points, a cubic Bézier `[start, control1, control2,
   * end]`, start on the parent's boundary and end on the child's.
   */
  points: TreePoint[];
  curve: boolean;
  /** Tidy only. */
  sourceSide?: TreeSide;
  /** Tidy only. */
  targetSide?: TreeSide;
};

export type TreeCrossRoute = {
  /**
   * A cubic spline: `1 + 3k` points (k ≥ 1). Each consecutive `[p(3i), p(3i+1), p(3i+2),
   * p(3i+3)]` is one cubic segment, so renderers draw `M p0 C p1 p2 p3 C …`. It starts on the
   * source card's boundary and ends on the target's. Radial routes use k = 1.
   */
  points: TreePoint[];
  /**
   * The label sits on the route's longest straight run (tidy) or at the curve's midpoint
   * (radial), clear of every card. It is drawn on an opaque pill filling `box`, so it may cover
   * tree-link lines but never cards.
   */
  label?: TreeTextBlock;
};

export type TreeLayout = {
  variant: TreeLayoutVariant;
  /** The depth axis (tidy); `TB` and unused for radial. */
  direction: TreeLayoutDirection;
  /** The whole drawing, cross-link curves and labels included. */
  size: { width: number; height: number };
  /** Radial only: the centre every ring is around. */
  center?: TreePoint;
  /** Radial only: `rings[d]` is the radius of the card centres at depth d (0 for a single root). */
  rings?: number[];
  nodes: Array<{ id: string } & TreeNodeGeometry>;
  links: Array<{ id: string } & TreeLinkRoute>;
  cross: Array<{ id: string } & TreeCrossRoute>;
};
