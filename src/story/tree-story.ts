/**
 * DG-96 T3 — stories over a tree diagram. React-free.
 *
 * - `resolveTreeStory` builds the `ResolvedStory` the step player and camera already read. An
 *   authored step steps through its targets in written order: a node target lights that node's
 *   whole SUBTREE (the node and every node whose `parent` chain reaches it, with the links between
 *   them); a cross-link target lights itself and its two ends. Several targets light the union.
 *   Callouts pin to a node, which they light. Target ids were checked by the dialect
 *   (`unknown-story-target`, validate-tree.ts), so an id the scene does not hold is skipped here,
 *   never reported twice. A tree has no walk-through without an authored story.
 * - `treeCameraFrame` is the box the story camera frames for a step: every lit card, every lit
 *   link's route and every lit cross link's route and label. `null` when the step names nothing
 *   laid out (the camera then frames the lit nodes, as before).
 */
import type { ArchDiagram } from "../spec/dialect/types";
import type { FlowSpec } from "../spec/flow-spec/types";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeNodeData,
} from "../spec/flow-spec/tree";
import {
  isFiniteRect,
  routeLabelBox,
  routePoints,
} from "../layout/route-geometry";
import type { ResolvedStory, ResolvedStoryStep } from "./types";
import { CALLOUT_PIN_HALF_WIDTH, CALLOUT_PIN_HEIGHT } from "./sequence-story";

/** The step player's default length of one step, as for architecture stories. */
const DEFAULT_DURATION = 8;

type SceneNode = { id: string; type?: string; data?: unknown };
type SceneEdge = { id: string; type?: string; source: string; target: string };

/**
 * Every node of `id`'s subtree in preorder (the node first), from `parent` links; the links
 * inside it. An id the scene does not hold gives nothing.
 */
export function treeSubtree(
  id: string,
  nodes: readonly SceneNode[],
  edges: readonly SceneEdge[] = [],
): { nodeIds: string[]; linkIds: string[] } {
  const children = new Map<string, string[]>();
  let known = false;
  for (const node of nodes) {
    if (node.type !== TREE_NODE_TYPE) continue;
    if (node.id === id) known = true;
    const parent = (node.data as Partial<TreeNodeData> | undefined)?.parent;
    if (parent === undefined) continue;
    const list = children.get(parent) ?? [];
    list.push(node.id);
    children.set(parent, list);
  }
  if (!known) return { nodeIds: [], linkIds: [] };
  const nodeIds: string[] = [];
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue; // defensive: a hand-built cycle never loops
    seen.add(next);
    nodeIds.push(next);
    const kids = children.get(next) ?? [];
    for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]!);
  }
  const linkIds = edges
    .filter(
      (e) =>
        e.type === TREE_LINK_TYPE && seen.has(e.source) && seen.has(e.target),
    )
    .map((e) => e.id);
  return { nodeIds, linkIds };
}

export function resolveTreeStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const nodeIds = new Set(
    spec.nodes.filter((n) => n.type === TREE_NODE_TYPE).map((n) => n.id),
  );
  const cross = new Map(
    spec.edges.filter((e) => e.type === TREE_CROSS_TYPE).map((e) => [e.id, e]),
  );
  const steps: ResolvedStoryStep[] = [];
  for (const [index, authored] of (ast.story?.steps ?? []).entries()) {
    const into: ResolvedStoryStep = {
      id: `story:${index}`,
      title: authored.title,
      duration: authored.duration ?? DEFAULT_DURATION,
      camera: "fit",
      nodeIds: [],
      edgeIds: [],
      callouts: [],
      follow: [],
    };
    if (authored.text !== undefined) into.text = authored.text;
    for (const target of authored.targets) {
      const link = cross.get(target);
      if (link) {
        into.edgeIds.push(link.id);
        into.nodeIds.push(link.source, link.target);
      } else if (nodeIds.has(target)) {
        const sub = treeSubtree(target, spec.nodes, spec.edges);
        into.nodeIds.push(...sub.nodeIds);
        into.edgeIds.push(...sub.linkIds);
      }
    }
    for (const callout of authored.callouts) {
      if (!nodeIds.has(callout.at)) continue;
      into.nodeIds.push(callout.at);
      into.callouts.push({ at: callout.at, text: callout.text });
    }
    into.nodeIds = [...new Set(into.nodeIds)];
    into.edgeIds = [...new Set(into.edgeIds)];
    steps.push(into);
  }
  return { explicit: ast.story !== undefined, steps, issues: [] };
}

// ── Camera ───────────────────────────────────────────────────────────────────────────

export interface TreeFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

type GeometryNode = {
  id: string;
  type?: string;
  hidden?: boolean;
  data?: Record<string, unknown>;
};
type RouteEdge = {
  id: string;
  type?: string;
  hidden?: boolean;
  data?: Record<string, unknown>;
};

/**
 * The flow-coordinate box of a tree story step: the lit cards' rects (`geometry.rect`), each
 * callout pin standing on its card's top edge (`StoryCallouts`, as for a process or sequence),
 * the lit links' and cross links' routes and the cross links' labels. `null` when nothing named
 * carries tree geometry.
 */
export function treeCameraFrame(
  step: Pick<ResolvedStoryStep, "nodeIds" | "edgeIds"> &
    Partial<Pick<ResolvedStoryStep, "callouts">>,
  nodes: readonly GeometryNode[],
  edges: readonly RouteEdge[],
): TreeFrame | null {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const add = (r: unknown) => {
    if (!isFiniteRect(r)) return;
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  };
  const lit = new Set(step.nodeIds);
  const pinned = new Set((step.callouts ?? []).map((callout) => callout.at));
  for (const node of nodes) {
    if (node.hidden || node.type !== TREE_NODE_TYPE) continue;
    if (!lit.has(node.id) && !pinned.has(node.id)) continue;
    const rect = (node.data?.geometry as { rect?: unknown } | undefined)?.rect;
    if (lit.has(node.id)) add(rect);
    if (pinned.has(node.id) && isFiniteRect(rect))
      add({
        x: rect.x + rect.width / 2 - CALLOUT_PIN_HALF_WIDTH,
        y: rect.y - CALLOUT_PIN_HEIGHT,
        width: 2 * CALLOUT_PIN_HALF_WIDTH,
        height: CALLOUT_PIN_HEIGHT,
      });
  }
  const litEdges = new Set(step.edgeIds);
  for (const edge of edges) {
    if (!litEdges.has(edge.id) || edge.hidden) continue;
    if (edge.type !== TREE_LINK_TYPE && edge.type !== TREE_CROSS_TYPE) continue;
    const route = edge.data?.route as { label?: unknown } | undefined;
    for (const p of routePoints(route) ?? [])
      add({ x: p.x, y: p.y, width: 0, height: 0 });
    add(routeLabelBox(route?.label));
  }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
