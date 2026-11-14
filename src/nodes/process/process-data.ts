import type { Edge, Node } from "../../compat/flow";
import type { StepType } from "../../spec/dialect/types";
import {
  PROC_ASSOCIATION_TYPE,
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
  type ProcAssociationData,
  type ProcLaneData,
  type ProcNextData,
  type ProcPhaseData,
  type ProcStepData,
} from "../../spec/flow-spec/process";
import type {
  ProcAssociationRoute,
  ProcLaneGeometry,
  ProcNextRoute,
  ProcPhaseGeometry,
  ProcStepGeometry,
} from "../../spec/flow-spec/process-layout";
import {
  procAssociationAriaLabel,
  procNextAriaLabel,
} from "../../edges/process-edge-style";

/**
 * DG-94 P3 — what the process renderers draw from: the compiled `Proc*Data` plus the geometry
 * the `swimlane-layered` family attaches (src/spec/flow-spec/process-layout.ts). Every
 * coordinate inside `geometry` and `route` is absolute flow pixels; a node renderer subtracts
 * its own `position` (which equals `geometry.rect`'s corner) to draw in node-local space.
 */
export type ProcStepNodeData = ProcStepData & {
  geometry: ProcStepGeometry;
} & Record<string, unknown>;
export type ProcLaneNodeData = ProcLaneData & {
  geometry: ProcLaneGeometry;
} & Record<string, unknown>;
export type ProcPhaseNodeData = ProcPhaseData & {
  geometry: ProcPhaseGeometry;
} & Record<string, unknown>;
export type ProcNextEdgeData = ProcNextData & {
  route: ProcNextRoute;
} & Record<string, unknown>;
export type ProcAssociationEdgeData = ProcAssociationData & {
  route: ProcAssociationRoute;
} & Record<string, unknown>;

export type ProcStepNode = Node<ProcStepNodeData, "proc/step">;
export type ProcLaneNode = Node<ProcLaneNodeData, "proc/lane">;
export type ProcPhaseNode = Node<ProcPhaseNodeData, "proc/phase">;
export type ProcNextEdge = Edge<ProcNextEdgeData, "proc/next">;
export type ProcAssociationEdge = Edge<
  ProcAssociationEdgeData,
  "proc/association"
>;

/** Words for the step types: the accessible name's prefix. */
export const STEP_TYPE_LABEL: Record<StepType, string> = {
  start: "Start",
  end: "End",
  task: "Task",
  decision: "Decision",
  gateway: "Gateway",
  document: "Document",
  data: "Data",
  event: "Event",
  annotation: "Annotation",
  subprocess: "Subprocess",
};

/**
 * The type word of a step: its `STEP_TYPE_LABEL`, with a gateway's kind ("Gateway, parallel").
 * The one place that logic lives; step names and edge endpoints both read it.
 */
export function stepTypeWord(data: {
  stepType: StepType;
  gateway?: "exclusive" | "parallel";
}): string {
  return data.stepType === "gateway"
    ? `Gateway, ${data.gateway ?? "exclusive"}`
    : STEP_TYPE_LABEL[data.stepType];
}

/**
 * "Task: Qualify lead, Sales lane, Intake phase" for the node object's `ariaLabel`. A step with
 * no title is named by its type word alone ("Start, Sales lane"). The lane and phase come last,
 * each only when the file declares it.
 */
export function procStepAriaLabel(
  data: {
    stepType: StepType;
    title?: string;
    gateway?: "exclusive" | "parallel";
  },
  where: { lane?: string; phase?: string } = {},
): string {
  const type = stepTypeWord(data);
  return [
    data.title ? `${type}: ${data.title}` : type,
    where.lane ? `${where.lane} lane` : "",
    where.phase ? `${where.phase} phase` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** What an edge calls a step: its title, else its type word ("Start", "Gateway, parallel"). */
export const procStepName = (data: {
  stepType: StepType;
  title?: string;
  gateway?: "exclusive" | "parallel";
}): string => data.title ?? stepTypeWord(data);

/**
 * DG-94 P4d: the words of an inline expansion, in accessible names and tooltips. An imported
 * step is read-only (drawn from the referenced process, never edited here).
 */
export const PROC_EXPANSION_UI = {
  part: (host: string) =>
    `part of the expanded subprocess “${host}”, read-only`,
  expanded: "expanded inline: its steps follow it",
  tooltip: (host: string) =>
    `Part of the expanded subprocess “${host}”. Read-only: edit it in its own diagram.`,
};

/**
 * Stacking, bottom to top: phases (-2), lanes (-1), steps (0), edges (1; their labels sit at
 * z 1000 like every edge label).
 */
export const PROC_Z = { phase: -2, lane: -1, step: 0, edge: 1 } as const;

/**
 * Bands are backdrops: not selectable, not focusable, not draggable, no pointer events, so a
 * click or Tab always reaches a step; and role-less (`presentation`, with React Flow's own
 * `aria-label` / `aria-roledescription` / `aria-describedby` removed), so a band wrapper carries no invalid
 * ARIA. Their titles reach assistive technology through each step's name (`procStepAriaLabel`).
 */
/**
 * The canvas shell names every node from `data.title` unless `ariaLabel` is set
 * (`defaultNodeAriaLabel`, inside the published `CanvasShell`, with no switch to skip
 * non-focusable nodes), and React Flow renders `aria-label={node.ariaLabel}` BEFORE spreading
 * `domAttributes`. So the only way to leave a band nameless without wrapping the shell for every
 * diagram kind is an explicit `undefined` `aria-label` in `domAttributes`, spread over the
 * default. xyflow's `domAttributes` type omits that key; the intersection below adds exactly it,
 * so no cast is needed. (An `ariaLabel: ""` would render an empty `aria-label` instead.) The
 * browser script asserts the result on the real canvas.
 */
type BandDomAttributes = NonNullable<Node["domAttributes"]> & {
  "aria-label": undefined;
};
const BAND_DOM_ATTRIBUTES: BandDomAttributes = {
  "aria-label": undefined,
  "aria-roledescription": undefined,
  "aria-describedby": undefined,
};

const BAND_DEFAULTS = {
  draggable: false,
  selectable: false,
  focusable: false,
  ariaRole: "presentation",
  domAttributes: BAND_DOM_ATTRIBUTES,
} as const;

/**
 * DG-94 P4c: a step leaves `draggable` unset, so the canvas's own `nodesDraggable` decides (true
 * only on an editable canvas; false in view mode, presenting, the live view, a drill-down and the
 * published viewer). A drag there slides the step within its lane (`layout/use-process-drag.ts`).
 * Setting `draggable: true` here would override a read-only canvas.
 */
export const PROC_NODE_DEFAULTS = {
  phase: { ...BAND_DEFAULTS, zIndex: PROC_Z.phase },
  lane: { ...BAND_DEFAULTS, zIndex: PROC_Z.lane },
  /**
   * DG-115 (owner 2026-10-27): a lane with a reference is one tab stop with a name, for its card
   * and (a `ws/` ref) its drill-in. Its body still takes no pointer events: only the title strip
   * does (`LaneNode`), and the focus ring is drawn there, never around the whole band.
   */
  referencedLane: {
    draggable: false,
    selectable: false,
    focusable: true,
    zIndex: PROC_Z.lane,
    className: "outline-none",
  },
  step: { zIndex: PROC_Z.step },
} as const;

/** DG-115: a lane whose `ref` gives it a card or a drill-in. */
export const laneIsReferenced = (data: unknown): boolean =>
  typeof (data as { ref?: unknown } | undefined)?.ref === "string";

export const PROC_EDGE_DEFAULTS = {
  zIndex: PROC_Z.edge,
  focusable: true,
} as const;

/**
 * The one place a process scene becomes interactive React Flow objects: it sets every node's and
 * edge's `ariaLabel`, `selectable`, `focusable`, `draggable` and `zIndex`, and makes the bands
 * inert (`PROC_NODE_DEFAULTS`). The scene-to-React-Flow step (P4a) and the dev gallery both call
 * it, on nodes and edges that already carry their geometry and route. Other node types pass
 * through unchanged. Pure: it returns new objects.
 */
export function decorateProcessGraph(
  nodes: readonly Node[],
  edges: readonly Edge[],
): { nodes: Node[]; edges: Edge[] } {
  // One id-to-title lookup for every lane and phase, built once.
  const titles = new Map(
    nodes.map((n) => [n.id, (n.data as { title?: string } | undefined)?.title]),
  );
  const titleOf = (id: string | undefined) =>
    id === undefined ? undefined : titles.get(id);
  const steps = new Map(
    nodes
      .filter((n) => n.type === PROC_STEP_TYPE)
      .map((n) => [n.id, n.data as unknown as ProcStepData]),
  );
  const nameOf = (id: string) => {
    const data = steps.get(id);
    return data ? procStepName(data) : id;
  };
  const outNodes = nodes.map((node): Node => {
    if (node.type === PROC_LANE_TYPE && laneIsReferenced(node.data))
      return {
        ...node,
        ...PROC_NODE_DEFAULTS.referencedLane,
        ariaLabel: `${titleOf(node.id) ?? node.id} lane`,
        style: { ...node.style, pointerEvents: "none" },
      };
    if (node.type === PROC_LANE_TYPE || node.type === PROC_PHASE_TYPE) {
      const { ariaLabel: dropped, ...rest } = node;
      void dropped;
      return {
        ...rest,
        ...(node.type === PROC_LANE_TYPE
          ? PROC_NODE_DEFAULTS.lane
          : PROC_NODE_DEFAULTS.phase),
        style: { ...node.style, pointerEvents: "none" },
      };
    }
    if (node.type === PROC_STEP_TYPE) {
      const data = node.data as unknown as ProcStepData;
      const name = procStepAriaLabel(data, {
        lane: titleOf(data.lane),
        phase: titleOf(data.phase),
      });
      // DG-94 P4d: an imported step says whose expansion it is part of, and never moves.
      const host =
        data.expandedFrom !== undefined
          ? steps.get(data.expandedFrom)
          : undefined;
      return {
        ...node,
        ...(host
          ? { data: { ...node.data, hostTitle: procStepName(host) } }
          : {}),
        ...PROC_NODE_DEFAULTS.step,
        // DG-94 P4c/P4d: an imported step is read-only, so it never drags (on any canvas).
        ...(data.inner ? { draggable: false } : {}),
        // A nested host is both: imported from its parent's expansion and expanded itself.
        ariaLabel: [
          name,
          data.expandedFrom !== undefined
            ? PROC_EXPANSION_UI.part(
                host ? procStepName(host) : data.expandedFrom,
              )
            : "",
          data.expanded ? PROC_EXPANSION_UI.expanded : "",
        ]
          .filter(Boolean)
          .join("; "),
      };
    }
    return node;
  });
  const outEdges = edges.map((edge): Edge => {
    if (edge.type === PROC_NEXT_TYPE) {
      return {
        ...edge,
        ...PROC_EDGE_DEFAULTS,
        ariaLabel: procNextAriaLabel(
          nameOf(edge.source),
          nameOf(edge.target),
          (edge.data ?? {}) as ProcNextData,
        ),
      };
    }
    if (edge.type === PROC_ASSOCIATION_TYPE) {
      return {
        ...edge,
        ...PROC_EDGE_DEFAULTS,
        ariaLabel: procAssociationAriaLabel(
          nameOf(edge.source),
          nameOf(edge.target),
        ),
      };
    }
    return edge;
  });
  return { nodes: outNodes, edges: outEdges };
}
