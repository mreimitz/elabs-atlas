import type { Edge, Node } from "../../compat/flow";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeCrossData,
  type TreeLinkData,
  type TreeNodeData,
} from "../../spec/flow-spec/tree";
import type {
  TreeCrossRoute,
  TreeLinkRoute,
  TreeNodeGeometry,
} from "../../spec/flow-spec/tree-layout";

/**
 * DG-96 T1 — what the tree renderers draw from: the compiled `Tree*Data` (src/spec/flow-spec/
 * tree.ts) plus the geometry the `tree` layout family attaches (src/spec/flow-spec/
 * tree-layout.ts). Coordinates in `geometry` and `route` are absolute flow pixels.
 *
 * A `tree/node` without `geometry` is a card before its first layout: it renders at its natural
 * size (the box the canvas measures and the family lays out), so `geometry` is optional here.
 *
 * `decorateTreeGraph` is the one place a tree scene becomes interactive React Flow objects:
 * accessible names, focus, selection and drag flags, stacking. The dev gallery calls it; the
 * scene-to-React-Flow step of the switch-on will too. React-free.
 */
export type TreeCardNodeData = TreeNodeData & {
  geometry?: TreeNodeGeometry;
  /** Canvas-only reader preference; never authored or persisted in YAML. */
  treeCollapsed?: boolean;
} & Record<string, unknown>;
export type TreeLinkEdgeData = TreeLinkData & {
  route?: TreeLinkRoute;
} & Record<string, unknown>;
export type TreeCrossEdgeData = TreeCrossData & {
  route?: TreeCrossRoute;
  /** Set by `decorateTreeGraph`: the link in words, for the tooltip. */
  name?: string;
} & Record<string, unknown>;

export type TreeCardNode = Node<TreeCardNodeData, "tree/node">;
export type TreeLinkEdge = Edge<TreeLinkEdgeData, "tree/link">;
export type TreeCrossEdge = Edge<TreeCrossEdgeData, "tree/cross">;

// ── Words ────────────────────────────────────────────────────────────────────────────

/** The tree renderers' strings, in one place (`conventions/i18n-strings`). */
export const TREE_UI = {
  root: "root",
  branch: "branch",
  leaf: "leaf",
  children: (n: number) => (n === 1 ? "1 child" : `${n} children`),
  depth: (d: number) => `depth ${d}`,
  parent: (name: string) => `in ${name}`,
  expand: (name: string) => `Expand branch ${name}`,
  collapse: (name: string) => `Collapse branch ${name}`,
  incoming: (label: string) => `Incoming connection: ${label}`,
  cross: (from: string, to: string, label?: string) =>
    label
      ? `${from} to ${to}, cross link: ${label}`
      : `${from} to ${to}, cross link`,
} as const;

/**
 * What a name calls a node: its title, else (an empty or blank title, an icon-only card) its id,
 * so no name ever loses the node.
 */
export function treeNodeName(data: { title?: string }, id: string): string {
  const title = data.title?.trim();
  return title ? title : id;
}

/** A cross link's label when it has one to show: trimmed, and absent when blank. */
export function treeCrossLabel(data: { label?: unknown }): string | undefined {
  const label = typeof data.label === "string" ? data.label.trim() : "";
  return label ? label : undefined;
}

/**
 * The node object's `ariaLabel`: "Analytics, branch, 4 children, in Cloud platform, depth 1",
 * "Settings, leaf, in Platform services, depth 2", "Cloud platform, root, 5 children". The links are
 * hidden from assistive technology, so a non-root card names its parent (`parentName`): two
 * "Settings" leaves under different parents never sound alike. A root says `root` and no parent
 * or depth; a node with a blank title is called by its id. The description follows as a
 * sentence, so a keyboard user hears the full text even when the visible excerpt is clamped.
 */
export function treeNodeAriaLabel(
  data: Pick<
    TreeNodeData,
    "title" | "depth" | "childCount" | "description" | "linkLabel"
  >,
  id: string,
  parentName?: string,
): string {
  const role =
    data.depth === 0
      ? TREE_UI.root
      : data.childCount > 0
        ? TREE_UI.branch
        : TREE_UI.leaf;
  const name = [
    treeNodeName(data, id),
    role,
    data.childCount > 0 ? TREE_UI.children(data.childCount) : "",
    data.depth > 0 && parentName ? TREE_UI.parent(parentName) : "",
    data.depth > 0 ? TREE_UI.depth(data.depth) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const incoming = data.depth > 0 ? data.linkLabel?.trim() : undefined;
  const description = data.description?.trim();
  return [name, incoming ? TREE_UI.incoming(incoming) : "", description]
    .filter(Boolean)
    .join(". ");
}

// ── Stacking and flags ───────────────────────────────────────────────────────────────

/**
 * Stacking, bottom to top: parent → child links (0), cross links (1), cards (2). Cross-link
 * labels sit at z 1000 like every edge label, above both kinds of link; the family never puts a
 * label over a card, so they never cover one.
 */
export const TREE_Z = { link: 0, cross: 1, node: 2 } as const;

/**
 * DG-96 T4: a card leaves `draggable` unset, so the canvas's own `nodesDraggable` decides (false in
 * view mode, presenting, the live view, a drill-down, a preview and the published viewer, true
 * when editing). A drag there only ever reorders siblings: `layout/use-tree-reorder.ts` holds the
 * card to its siblings' axis, hides its links while it moves, puts it back and writes an order,
 * never a position. Setting `draggable: true` here would override a read-only canvas.
 */
export const TREE_NODE_DEFAULTS = {
  zIndex: TREE_Z.node,
} as const;

/**
 * React Flow names a non-focusable edge `role="img"` with an `aria-label` (its own "Edge from …"
 * when none is set), and renders both BEFORE spreading `domAttributes`. A parent → child link only
 * repeats what the two cards' names already say (role, children, depth), so it is hidden from
 * assistive technology: `aria-hidden`, a presentation role, and React Flow's label and role
 * description removed through `domAttributes`. xyflow's type omits `aria-label`; the intersection
 * adds exactly it (the process bands do the same for nodes).
 */
type LinkDomAttributes = NonNullable<Edge["domAttributes"]> & {
  "aria-label": undefined;
};
/** Merged into each link's own `domAttributes`, in a fresh object per edge. */
export const TREE_LINK_DOM_ATTRIBUTES: Readonly<LinkDomAttributes> =
  Object.freeze({
    "aria-hidden": "true",
    "aria-label": undefined,
    "aria-roledescription": undefined,
  });

/**
 * A parent → child link's React Flow flags: below the cross links (`TREE_Z.link`), never a tab
 * stop (`focusable: false`), never selectable, and `presentation` as its role. These flags alone
 * do not hide it: `decorateTreeGraph` also drops its `ariaLabel` and merges
 * `TREE_LINK_DOM_ATTRIBUTES` last into its `domAttributes`, after removing any role, tab index or
 * name an upstream step put there, so the link is `aria-hidden` and nameless whatever came before.
 * A cross link is authored, so it is a named tab stop (`TREE_CROSS_DEFAULTS`).
 */
export const TREE_LINK_DEFAULTS = {
  zIndex: TREE_Z.link,
  focusable: false,
  selectable: false,
  ariaRole: "presentation",
} as const;
export const TREE_CROSS_DEFAULTS = {
  zIndex: TREE_Z.cross,
  focusable: true,
} as const;

/** DOM attributes that would give a link a role, a tab stop or a name; removed from upstream. */
const NAMING_ATTRIBUTES = [
  "role",
  "tabIndex",
  "title",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-description",
  "aria-roledescription",
] as const;

/** `attributes` without `NAMING_ATTRIBUTES` (a fresh object; nothing when there were none). */
function withoutNaming(
  attributes: Edge["domAttributes"],
): Partial<NonNullable<Edge["domAttributes"]>> {
  if (!attributes) return {};
  const out: Record<string, unknown> = { ...attributes };
  for (const key of NAMING_ATTRIBUTES) delete out[key];
  return out as Partial<NonNullable<Edge["domAttributes"]>>;
}

/**
 * The one place a tree scene becomes interactive React Flow objects: every card's and cross
 * link's `ariaLabel`, the focus, selection and drag flags and `zIndex` (`TREE_Z`), and links
 * hidden from assistive technology; a cross link also gets `data.name` (its words, for the
 * tooltip). Call it on nodes and edges that already carry their geometry and route. Other node
 * and edge types pass through unchanged. Pure: it returns new objects.
 */
export function decorateTreeGraph(
  nodes: readonly Node[],
  edges: readonly Edge[],
): { nodes: Node[]; edges: Edge[] } {
  const names = new Map<string, string>();
  for (const node of nodes)
    if (node.type === TREE_NODE_TYPE)
      names.set(node.id, treeNodeName(node.data as TreeNodeData, node.id));
  const nameOf = (id: string) => names.get(id) ?? id;
  // A parent the graph does not hold (a partial graph) is left unnamed, never called by its id.
  const parentOf = (data: TreeNodeData) =>
    data.parent === undefined ? undefined : names.get(data.parent);
  const outNodes = nodes.map((node): Node => {
    if (node.type !== TREE_NODE_TYPE) return node;
    return {
      ...node,
      ...TREE_NODE_DEFAULTS,
      ariaLabel: treeNodeAriaLabel(
        node.data as TreeNodeData,
        node.id,
        parentOf(node.data as TreeNodeData),
      ),
    };
  });
  const outEdges = edges.map((edge): Edge => {
    if (edge.type === TREE_LINK_TYPE) {
      const { ariaLabel: dropped, ...rest } = edge;
      void dropped;
      return {
        ...rest,
        ...TREE_LINK_DEFAULTS,
        domAttributes: {
          ...withoutNaming(edge.domAttributes),
          ...TREE_LINK_DOM_ATTRIBUTES,
        },
      };
    }
    if (edge.type === TREE_CROSS_TYPE) {
      const name = TREE_UI.cross(
        nameOf(edge.source),
        nameOf(edge.target),
        treeCrossLabel((edge.data ?? {}) as TreeCrossData),
      );
      return {
        ...edge,
        ...TREE_CROSS_DEFAULTS,
        ariaLabel: name,
        data: { ...edge.data, name },
      };
    }
    return edge;
  });
  return { nodes: outNodes, edges: outEdges };
}
