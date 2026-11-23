import type { CompiledFrame } from "../compose/frame-types";
import type { ProtocolFields } from "../dialect/protocol";
/**
 * DG-96 — the tree scene contract: what `compileTree` (P1, src/spec/compile/compile-tree.ts)
 * produces, what the `tree` layout family (P2, src/layout/families/tree.ts) lays out and what the
 * tree renderers (a later phase, src/nodes/tree/, reusing the node card) draw. Types and type-key
 * constants only; React-free and dependency-free.
 *
 * The scene is a FlowSpec v1 whose nodes are `tree/node` and whose edges are `tree/link` (parent
 * → child, implied by nesting) and `tree/cross` (an authored cross link). Conventions:
 *
 * - **Ids.** A node's id is its dialect id: the authored `id`, else the id derived from its ref or
 *   title (the derived-id rules of the other v2 kinds). Nodes and cross links share one id space,
 *   so a story or note can name any of them by its scene id. A `tree/cross` edge's id is its
 *   authored `id`, else `<from>-><to>` (`#2`, `#3` for repeats). A `tree/link` edge's id is
 *   `link:<parent>-><child>` (`TREE_LINK_PREFIX`); every child has exactly one parent, so it is
 *   unique, and only an authored id reported `bad-id` can contain ":". No two scene ids are ever
 *   equal.
 * - **Order.** Nodes are emitted in preorder: a node, then its children's subtrees in authored
 *   order, roots in authored order. Every node and edge carries `order`: its dense 0-based
 *   position among the scene's nodes (edges) of the same type. `tree/link` order follows the
 *   preorder of the child; `tree/cross` order is authored order. Entries the dialect dropped (a
 *   repeated authored id, a refused cross link) leave no gap, so the `order`s of one type are
 *   exactly 0 … n − 1 and a consumer never depends on array position.
 * - **Hierarchy as data, no containment.** No scene node has a FlowSpec `parent`: a child is drawn
 *   beside its parent, joined by a link, never inside it. `TreeNodeData.parent` names the parent
 *   node, `depth` and `sibling` place it in the hierarchy, and exactly one `tree/link` edge joins
 *   each non-root node to its parent. A subtree is a node plus every node whose `parent` chain
 *   reaches it (what a story step frames).
 * - **Forests.** More than one root is allowed: roots are siblings under an implied, undrawn root
 *   (`sibling` counts among roots). The family lays them out side by side (tidy) or as the first
 *   ring around an empty centre (radial).
 * - **Edges.** A `tree/link` joins a parent (source) to one of its children (target). A
 *   `tree/cross` joins two distinct nodes in any position in the hierarchy; it never affects
 *   placement and is drawn dashed. Both name ports `out` → `in`; the ports are nominal
 *   (`TREE_PORTS`): the family writes each route and a renderer draws from the route rather than
 *   from handles. An edge the dialect reported (an unknown end, a self link, an authored id
 *   already used) is not in the scene.
 *
 * What the layout needs: the node set with `parent`, `depth`, `sibling` and `order`, the box of
 * every node (the node card, DOM-measured in the browser), the `tree/link` edges, the `tree/cross`
 * edges with their `label`, and `TreeCompileView.direction` and `.variant`.
 *
 * Renderers read the title, icon, two-line description, optional detail rows and incoming
 * connection label, plus `ref` / `catalogEntry` identity and `childCount` branch semantics.
 * Both hierarchy and cross links may carry display labels. Disclosure state belongs to the
 * reader's canvas, outside this compiled source contract.
 *
 * The scene carries no positions, under `layout: manual` too; the FlowSpec's `layout.engine` is
 * always `elk` ("laid out by the app").
 */
import type {
  Direction,
  LayoutMode,
  TreeVariant,
  TreeNodeDetail,
} from "../dialect/types";

/** How a tree is drawn: `tidy` (layered by depth along `direction`) or `radial` (a mind map). */
export type { TreeVariant };

// ── React Flow type keys ─────────────────────────────────────────────────────────────

export const TREE_NODE_TYPE = "tree/node";
export const TREE_LINK_TYPE = "tree/link";
export const TREE_CROSS_TYPE = "tree/cross";
export const TREE_TYPE_KEYS = {
  node: TREE_NODE_TYPE,
  link: TREE_LINK_TYPE,
  cross: TREE_CROSS_TYPE,
} as const;

/** The prefix of a `tree/link` edge id: `link:<parent>-><child>`. */
export const TREE_LINK_PREFIX = "link:";

/**
 * Port names on a `tree/node`; every edge names both. Nominal: the sides below are the TB tidy
 * defaults, and the family chooses the real attachment per edge.
 */
export const TREE_PORTS = {
  out: { direction: "output", side: "bottom" },
  in: { direction: "input", side: "top" },
} as const;
export type TreePortName = keyof typeof TREE_PORTS;

// ── Node and edge data ───────────────────────────────────────────────────────────────

/** `data` of a `tree/node` node. */
export type TreeNodeData = {
  /** DG-116: the referenced diagram of another kind, drawn read-only in a frame inside. */
  frame?: CompiledFrame;
  /** Card text: authored `title`, else the catalog entry's label, else the id. */
  title: string;
  /** Optional description: two visible lines with complete text available on interaction. */
  description?: string;
  /** Optional ordered label/value context, plain text only. */
  details?: TreeNodeDetail[];
  /** Incoming connection text, also included in the node's accessible context. */
  linkLabel?: string;
  /** `vendor/name`: authored `icon`, else the catalog entry's icon. Absent: no icon. */
  icon?: string;
  /**
   * The `ref:` as written: `catalog/…` (identity: title and icon) or `ws/…` (drill-in to another
   * diagram; navigates only, never expands inline; not resolved yet).
   */
  ref?: string;
  /** The catalog entry name once a `catalog/…` ref resolved. */
  catalogEntry?: string;
  /** The parent node id. Absent on a root. */
  parent?: string;
  /** 0 on a root, parent's depth + 1 otherwise. */
  depth: number;
  /** Dense 0-based position among the parent's children (among the roots for a root), authored order. */
  sibling: number;
  /** How many children the node has in the scene (0: a leaf). */
  childCount: number;
  /** Dense 0-based preorder position among the node nodes. */
  order: number;
};

/** `data` of a `tree/link` edge (source = parent, target = child). */
export type TreeLinkData = ProtocolFields & {
  /** Optional plain-text label or symbol, never a calculation. */
  label?: string;
  /** Dense 0-based position among the link edges, in the preorder of the child. */
  order: number;
};

/** `data` of a `tree/cross` edge (source = `from` node, target = `to` node). */
export type TreeCrossData = ProtocolFields & {
  /** Text on the link. */
  label?: string;
  /** Dense 0-based position among the cross edges, in authored order. */
  order: number;
};

/** What `compileTree` returns beside the FlowSpec. */
export interface TreeCompileView {
  /** `layout:` as written. The scene carries no positions under either value. */
  layout: LayoutMode;
  /**
   * The depth axis of a tidy tree: authored `direction`, else TB. Equals
   * `spec.layout.direction`. A radial tree ignores it (the dialect reports an authored one).
   */
  direction: Direction;
  /** Authored `variant`, else `tidy`. */
  variant: TreeVariant;
  /** Root node ids in authored order. */
  roots: string[];
  theme?: string;
}
