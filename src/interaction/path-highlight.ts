/**
 * Path highlight (owner decision 2026-10-07): selecting a node lights its whole path, every
 * node and connection reachable by following connections upstream and downstream, transitively.
 * Pure and React-free: `pathFrom` walks the graph, `withPathClasses` turns the walk into class
 * names, and the CSS in index.css (`.hl-*`) draws them.
 *
 * Rulings:
 * - The path is the selected node's ancestors plus its descendants. Two walks, one per
 *   direction, never one undirected walk: a sibling that merely shares a source with the
 *   selection is not on its path.
 * - Open zones are frames, never faded and never outlined by the path, even when an edge ends
 *   on one. A folded zone is a node: its proxy edges are ordinary edges and it highlights.
 * - Hidden edges (inside a folded zone) do not carry the walk; their proxies do.
 */
import type { Edge, Node } from "@xyflow/react";
import { isZoneNode } from "../nodes/zone-data";

export const HL_SELECTED = "hl-selected";
export const HL_PATH = "hl-path";
export const HL_FADED = "hl-faded";

export interface PathGraph {
  edges: readonly Pick<Edge, "id" | "source" | "target" | "hidden">[];
}

export interface Path {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

function reach(
  start: string,
  edges: PathGraph["edges"],
  from: "source" | "target",
  to: "source" | "target",
  into: Path & { nodes: Set<string>; edges: Set<string> },
): void {
  const next = new Map<string, typeof edges>();
  for (const edge of edges) {
    if (edge.hidden) continue;
    next.set(edge[from], [...(next.get(edge[from]) ?? []), edge]);
  }
  const seen = new Set([start]);
  const queue = [start];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const edge of next.get(id) ?? []) {
      into.edges.add(edge.id);
      into.nodes.add(edge[to]);
      if (seen.has(edge[to])) continue;
      seen.add(edge[to]);
      queue.push(edge[to]);
    }
  }
}

/** The path through `selectedId`, or null when it is not a node of the graph with a wire. */
export function pathFrom(
  selectedId: string | null,
  graph: PathGraph & { nodes?: readonly Pick<Node, "id">[] },
): Path | null {
  if (selectedId === null) return null;
  if (graph.nodes && !graph.nodes.some((n) => n.id === selectedId)) return null;
  const path = {
    nodes: new Set<string>([selectedId]),
    edges: new Set<string>(),
  };
  reach(selectedId, graph.edges, "target", "source", path); // upstream
  reach(selectedId, graph.edges, "source", "target", path); // downstream
  return path;
}

function join(
  base: string | undefined,
  add: string | null,
): string | undefined {
  const rest = (base ?? "")
    .split(" ")
    .filter((c) => c && !c.startsWith("hl-"))
    .join(" ");
  const out = [rest, add].filter(Boolean).join(" ");
  return out === "" ? undefined : out;
}

/**
 * `nodes` and `edges` carrying the path's classes (and none of an earlier path's). Unchanged
 * items keep their identity. With no path, or while `suspended` (a story step plays), all
 * classes are removed.
 */
export function withPathClasses<N extends Node, E extends Edge>(
  nodes: readonly N[],
  edges: readonly E[],
  selectedId: string | null,
  suspended = false,
): { nodes: readonly N[]; edges: readonly E[] } {
  const path = suspended ? null : pathFrom(selectedId, { nodes, edges });
  const apply = <T extends { className?: string }>(
    item: T,
    cls: string | null,
  ): T => {
    const className = join(item.className, cls);
    return className === item.className ? item : { ...item, className };
  };
  return {
    nodes: nodes.map((n) => {
      if (!path) return apply(n, null);
      if (n.id === selectedId) return apply(n, HL_SELECTED);
      if (path.nodes.has(n.id))
        return apply(n, isZoneNode(n) && !n.data.collapsed ? null : HL_PATH);
      return apply(n, isZoneNode(n) && !n.data.collapsed ? null : HL_FADED);
    }),
    edges: edges.map((e) =>
      apply(e, !path ? null : path.edges.has(e.id) ? HL_PATH : HL_FADED),
    ),
  };
}

/** Edge labels live outside the edge's own element; their `data-edge-id` joins them to it. */
export function pathLabelCss(onPath: ReadonlySet<string>): string {
  const id = (e: string) => `[data-edge-id="${e.replace(/["\\]/g, "\\$&")}"]`;
  const keep = [...onPath].map(id);
  return (
    `[data-path-hl] .react-flow__edgelabel-renderer [data-edge-id]{opacity:.3}` +
    (keep.length
      ? `[data-path-hl] .react-flow__edgelabel-renderer :is(${keep.join(",")}){opacity:1}`
      : "")
  );
}
