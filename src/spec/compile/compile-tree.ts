import { planKindFrames } from "../compose/frames";
import type { FrameInputs } from "../compose/frame-types";
import type { ComponentTable } from "../compose/resolver";
import { protocolData, PROTOCOL_FLOW_FIELDS } from "../dialect/protocol";
/**
 * DG-96 — `compileTree(ast)`: a `kind: tree` AST → the tree scene (FlowSpec v1 with `tree/node`
 * nodes and `tree/link` / `tree/cross` edges; contract in src/spec/flow-spec/tree.ts), which the
 * `tree` layout family (P2) reads unchanged. Total: never throws, and skips what the dialect stage
 * already reported (a node with an authored id already used, with everything below it; cross
 * links with an unknown end, a self link or an authored id already used), so one mistake is
 * reported once. The hierarchy comes from `resolveTree` (validate-tree.ts), the same resolver the
 * validator reports from. React-free.
 *
 * The canvas uses it only once `IMPLEMENTED_KINDS` includes "tree" (the switch is
 * `compilesAsTree` in src/spec/check-text.ts, flipped by the switch-on phase); until then a tree
 * file compiles through `compileArch` from its shared keys.
 */
import type { ArchIssue } from "../dialect/issues";
import {
  DEFAULT_TREE_VARIANT,
  type ArchDiagram,
  type TreeSpec,
} from "../dialect/types";
import { resolveTree } from "../dialect/validate-tree";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  TREE_PORTS,
  type TreeCompileView,
  type TreeCrossData,
  type TreeLinkData,
  type TreeNodeData,
} from "../flow-spec/tree";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";

export interface TreeCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: TreeCompileView;
  /**
   * FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path: a node's own path
   * (`nodes[0].children[1]`), a link's child's path (the nesting implies it), a cross link's path
   * (`cross[2]`).
   */
  origin: Record<string, string>;
}

const EMPTY: TreeSpec = {
  nodes: [],
  cross: [],
  variant: DEFAULT_TREE_VARIANT,
};

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

export function compileTree(
  ast: ArchDiagram,
  components?: ComponentTable,
  inputs?: FrameInputs, // DG-116
): TreeCompileResult {
  const plan = planKindFrames(ast, components, inputs);
  const tree = ast.tree ?? EMPTY;
  const resolved = resolveTree(tree);
  const nodes: FlowSpecNode[] = [];
  const edges: FlowSpecEdge[] = [];
  const origin: Record<string, string> = {};

  for (const node of resolved.nodes) {
    const { spec } = node;
    const data: TreeNodeData = compact({
      title: spec.title ?? spec.id,
      description: spec.description,
      details: spec.details,
      linkLabel: spec.linkLabel,
      icon: spec.icon,
      ref: spec.ref,
      catalogEntry: spec.catalogEntry,
      frame: plan.frames.get(spec.id),
      parent: node.parent,
      depth: node.depth,
      sibling: node.sibling,
      childCount: node.childCount,
      order: node.order,
    });
    origin[`nodes[${nodes.length}]`] = spec.path;
    // No FlowSpec `parent`: a child is drawn beside its parent, never inside it.
    nodes.push({ id: spec.id, type: TREE_NODE_TYPE, data });
  }

  const nodesById = new Map(resolved.nodes.map(({ spec }) => [spec.id, spec]));
  for (const link of resolved.links) {
    origin[`edges[${edges.length}]`] = link.path;
    edges.push({
      id: link.id,
      source: link.parent,
      target: link.child,
      sourcePort: "out",
      targetPort: "in",
      type: TREE_LINK_TYPE,
      data: compact({
        ...protocolData(nodesById.get(link.child) ?? {}),
        order: link.order,
        label: link.label,
      }) satisfies TreeLinkData,
    });
  }
  for (const { spec, order } of resolved.cross) {
    const data: TreeCrossData = compact({
      ...protocolData(spec),
      label: spec.label,
      order,
    });
    origin[`edges[${edges.length}]`] = spec.path;
    edges.push({
      id: spec.id,
      source: spec.from,
      target: spec.to,
      sourcePort: "out",
      targetPort: "in",
      type: TREE_CROSS_TYPE,
      data,
    });
  }

  const view: TreeCompileView = compact({
    layout: ast.layout,
    direction: ast.direction,
    variant: tree.variant,
    roots: resolved.roots,
    theme: ast.theme,
  });
  const spec: FlowSpec = compact({
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    kind: ast.kind,
    title: ast.title,
    description: ast.description,
    documentation: ast.documentation,
    // `elk` means "laid out by the app": a tree node carries no position, under manual too.
    layout: { engine: "elk" as const, direction: ast.direction },
    nodes,
    edges,
  });
  return { issues: plan.issues, spec, view, origin };
}

// ── FlowSpec definitions (the pure half of a future tree registry) ─────────────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: TREE_NODE_TYPE,
    kind: "node",
    label: "Tree node",
    // `details` is a list of records, checked by the dialect (no FlowField array kind).
    fields: fields({
      title: { kind: "string", required: true },
      description: { kind: "string" },
      linkLabel: { kind: "string" },
      icon: { kind: "string" },
      ref: { kind: "string" },
      frame: { kind: "object" }, // DG-116
      catalogEntry: { kind: "string" },
      parent: { kind: "string" },
      depth: { kind: "number", required: true },
      sibling: { kind: "number", required: true },
      childCount: { kind: "number", required: true },
      order: { kind: "number", required: true },
    }),
    targets: TREE_PORTS,
  },
  {
    id: TREE_LINK_TYPE,
    kind: "edge",
    label: "Link",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      order: { kind: "number", required: true },
      label: { kind: "string" },
    }),
  },
  {
    id: TREE_CROSS_TYPE,
    kind: "edge",
    label: "Cross link",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      label: { kind: "string" },
      order: { kind: "number", required: true },
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on a tree scene. */
export const TREE_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
