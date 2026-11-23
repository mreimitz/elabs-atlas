/**
 * DG-93 D4b — drill-in references on the elements of a sequence or marketecture scene (DG-94
 * P4d: and on a process subprocess that does not expand inline)
 * (RS-08 section 5, docs/dialect-v2.md section 8.10). A participant, region or tile whose
 * `ref: ws/…` resolves (any kind) gets the same `data.component` an architecture composite
 * carries, so the canvas's existing Enter / double-click path (`useDrillCamera`) opens it in
 * the read-only nested canvas via `&into=`. The referenced document's kind, title, icon and
 * description ride along for the drill-in mark, and the node's accessible name says it opens.
 *
 * Only the React Flow graph is decorated: the compiled scene, the layout input
 * (`data.laneGrid`) and every rect stay exactly as compiled, so a drill-in never moves a tile.
 * React-free and pure.
 */
import type { ComponentTable } from "../spec/compose/resolver";
import type { DiagramKind } from "../spec/dialect/types";
import { refFileOf } from "../spec/dialect/ids";
import type { ReactFlowGraph } from "../spec/flow-spec";

/** The node types that may carry a drill-in, and where their `ref` sits in `data`. */
const REF_OF: Record<string, (data: Record<string, unknown>) => unknown> = {
  "mk/tile": (data) => (data.laneGrid as { ref?: unknown } | undefined)?.ref,
  "mk/region": (data) => (data.laneGrid as { ref?: unknown } | undefined)?.ref,
  "seq/participant": (data) => data.ref,
  // DG-94 P4d: a subprocess that does not draw its expansion (none asked, another kind, a limit).
  "proc/step": (data) =>
    data.stepType === "subprocess" && data.expanded !== true
      ? data.ref
      : undefined,
  // DG-96 T3: a tree node's `ws/` ref navigates (DG-116: and may also draw in a frame).
  "tree/node": (data) => data.ref,
  // DG-115 (owner 2026-10-27): a lane's and an ERD table's `ws/` ref opens read-only.
  "proc/lane": (data) => data.ref,
  "erd/entity": (data) => data.ref,
};

/** What a drill-in mark and card show about the referenced document. */
export interface DrillRefData {
  /** `components/<path>.yaml`: the workspace file, as an architecture composite names it. */
  component: string;
  componentKind: DiagramKind;
  componentTitle: string;
  componentIcon?: string;
  componentDescription?: string;
}

/** The kind as a reader says it, in a badge or a sentence. */
export const KIND_BADGE: Record<DiagramKind, string> = {
  architecture: "Architecture",
  marketecture: "Marketecture",
  sequence: "Sequence",
  process: "Process",
  erd: "ERD",
  tree: "Tree",
  illustration: "Illustration",
};

/**
 * DG-96 T4 — each kind's own mark (`lucide/<name>`, drawn by `ArchMark`, embedded in every
 * published viewer), for a drill-in mark whose document sets no `icon`: a reader who never sees
 * the tooltip still tells a process from a data model. An architecture keeps the composite's
 * layers mark (node-details.ts).
 */
export const DRILL_KIND_ICON: Record<DiagramKind, string> = {
  architecture: "lucide/layers",
  marketecture: "lucide/layout-dashboard",
  sequence: "lucide/arrow-left-right",
  process: "lucide/workflow",
  erd: "lucide/table",
  tree: "lucide/folder-tree",
  illustration: "lucide/notebook-pen",
};

/** The mark a drill-in draws: the referenced document's own icon, else its kind's. */
export const drillMarkIcon = (
  drill: Pick<DrillRefData, "componentIcon" | "componentKind">,
): string =>
  drill.componentIcon ??
  DRILL_KIND_ICON[drill.componentKind] ??
  "lucide/layers";

export const DRILL_UI = {
  hint: "Press Enter or double-click to open it read-only.",
  aria: (kind: DiagramKind, title: string) =>
    `opens the ${KIND_BADGE[kind].toLowerCase()} diagram “${title}”`,
};

/** The drill-in data of a node `data`, when it carries one (see `withDrillRefs`). */
export function drillRefOf(data: unknown): DrillRefData | undefined {
  const value = data as Partial<DrillRefData> | undefined;
  if (
    !value ||
    typeof value.component !== "string" ||
    typeof value.componentKind !== "string" ||
    typeof value.componentTitle !== "string"
  )
    return undefined;
  return {
    component: value.component,
    componentKind: value.componentKind,
    componentTitle: value.componentTitle,
    ...(value.componentIcon ? { componentIcon: value.componentIcon } : {}),
    ...(value.componentDescription
      ? { componentDescription: value.componentDescription }
      : {}),
  };
}

/**
 * `graph` with every resolvable participant, region and tile `ws/` ref turned into a drill-in.
 * A missing, unreadable, cyclic or too-deep ref is left as compiled: the dialect reports it on
 * the `ref` (`ref-missing`, `ref-invalid`, `ref-cycle`, `ref-depth`). Returns `graph` itself
 * when nothing changes.
 */
export function withDrillRefs(
  graph: ReactFlowGraph,
  components: ComponentTable | undefined,
): ReactFlowGraph {
  if (!components?.size) return graph;
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const read = node.type ? REF_OF[node.type] : undefined;
    const ref = read?.(node.data as Record<string, unknown>);
    const file = typeof ref === "string" ? refFileOf(ref) : undefined;
    const entry = file ? components.get(file) : undefined;
    if (!file || entry?.status !== "ok") return node;
    changed = true;
    const drill: DrillRefData = {
      component: file,
      componentKind: entry.kind,
      componentTitle: entry.title,
      ...(entry.icon ? { componentIcon: entry.icon } : {}),
      ...(entry.description ? { componentDescription: entry.description } : {}),
    };
    const name = (node as { ariaLabel?: string }).ariaLabel;
    return {
      ...node,
      data: { ...node.data, ...drill },
      ...(name !== undefined
        ? {
            ariaLabel: `${name}; ${DRILL_UI.aria(entry.kind, entry.title)}. ${DRILL_UI.hint}`,
          }
        : {}),
    };
  });
  return changed ? { ...graph, nodes } : graph;
}
