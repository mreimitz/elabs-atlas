import type { CompiledFrame } from "../compose/frame-types";
import type { ProtocolFields } from "../dialect/protocol";
/**
 * DG-94 — the process scene contract: what `compileProcess` (src/spec/compile/compile-process.ts)
 * produces, what the `swimlane-layered` layout family (P2, src/layout/families/
 * swimlane-layered.ts) lays out and what the renderers (P3, src/nodes/process/, src/edges/) draw.
 * Types and type-key constants only; React-free and dependency-free.
 *
 * The scene is a FlowSpec v1 whose nodes are `proc/lane`, `proc/phase` and `proc/step` and whose
 * edges are `proc/next` and `proc/association`. Conventions:
 *
 * - **Ids.** A node's id is its dialect id: the authored `id`, else the id derived from its ref or
 *   title (docs/dialect-v2.md §9.5). Lanes, phases, steps and next edges share one id space, so a
 *   story or note can name any of them by its scene id. A `proc/next` edge's id is its authored
 *   `id`, else `<from>-><to>` (`#2`, `#3` for repeats). A `proc/association` edge's id is
 *   `assoc:<annotation>-><step>`, with `#2`, `#3` added should another scene id already be that
 *   (only an authored id reported bad-id can contain ":"). No two scene ids are ever equal.
 * - **Order.** Nodes are emitted lanes first, then phases, then steps; edges are `proc/next`, then
 *   `proc/association` (annotations in authored order, then their `at` order). Every node and
 *   edge carries `order`: its dense 0-based position among the scene's nodes (edges) of the same
 *   type, in authored order. Entries the dialect dropped (a repeated authored id, a refused edge)
 *   leave no gap, so the `order`s of one type are exactly 0 … n − 1 and a consumer never depends
 *   on array position. Step order is the model order the layout keeps (`considerModelOrder`):
 *   ELK ranks by the edges, and ties and in-layer order follow `order`.
 * - **No containment.** No scene node has a FlowSpec `parent`. A step belongs to one lane AND one
 *   phase (a grid cell), which a tree cannot express, so membership is data (`ProcStepData.lane`,
 *   `.phase`). Lane and phase nodes are bands the family sizes around their steps and the
 *   renderer draws behind them.
 * - **Lanes and phases.** Lanes are bands across the flow axis, side by side in `order` (with
 *   `direction: TB` the flow runs down and lanes are columns left to right; with `LR` the flow
 *   runs right and lanes are rows top to bottom). Phases are bands along the flow axis,
 *   perpendicular to the lanes, in flow order (TB: rows top to bottom; LR: columns left to
 *   right); every step of phase k ranks before every step of phase k + 1. Whenever the scene holds
 *   a `proc/lane` node (`ProcessCompileView.lanes` is not empty), EVERY step node has
 *   `data.lane` naming one (the compiler applies the fallback the dialect reported, see
 *   `ProcStepData.lane`); likewise `data.phase` whenever it holds a `proc/phase` node. Without
 *   lane nodes no step has `lane`: lay the graph out as plain layered in `direction` (TB unless
 *   written).
 * - **Edges.** A `proc/next` edge joins two step nodes, neither an annotation (a self loop is
 *   allowed); a `proc/association` joins an annotation (source) to the step it explains
 *   (target). Both name ports `out` → `in`; the ports are nominal (`PROC_PORTS`): the family
 *   routes orthogonally between whichever sides suit the layout and writes the route, and a
 *   renderer draws from the route rather than from handles. An edge the dialect reported (an
 *   unknown end, an annotation end, an authored id already used) is not in the scene.
 *
 * What the layout needs: the step nodes with `lane`, `phase` and `order`, the `proc/next` edges
 * with `order` (and the associations, to keep an annotation beside its target), the lane and
 * phase nodes with `order`, and `ProcessCompileView.direction` (also `spec.layout.direction`).
 * `ProcessCompileView.lanes` / `.phases` list the band ids in order, the same as the nodes.
 *
 * What the renderers need: `ProcStepData.stepType` picks the shape (terminal for start/end, a
 * rounded task, a diamond for a decision, a small diamond with a marker for a gateway, a
 * document, data, an event circle, an annotation bracket, a subprocess frame), `title`,
 * `icon`, `description` (tooltip and details card), `gateway` (the marker), `ref` and
 * `catalogEntry` (identity), `expand`. On a `proc/next` edge: `label` drawn at the branch origin
 * (Yes / No), `condition` (the guard: drawn as `[condition]` when there is no label, and in the
 * tooltip), `default` (the slash mark at the origin). Lane headers show the lane's `title` and
 * `icon`; phase headers the phase's `title`. Since DG-94 P4a drawing is switched on: the
 * `swimlane-layered` family lays this scene out, the renderers in `src/nodes/process/` and
 * `src/edges/process-edge.tsx` draw it (canvas, live view and offline viewer), and the lane
 * legend and process stories read it.
 *
 * **Subprocess references (DG-94 P4d).** A subprocess whose `ws/` ref resolves and that does not
 * expand is a drill-in: the canvas decorates its React Flow node (`withDrillRefs`), never the
 * scene. A subprocess with `expand: true` naming a process is expanded by the compiler
 * (src/spec/compose/expand-process.ts) with the DG-26 prefixing rule: the host step stays and
 * gets `expanded`; the referenced process's steps follow it as ordinary `proc/step` nodes with
 * ids `<host>.<child id>` (nested: `<host>.<sub>.<id>`), the host's `lane` and `phase`,
 * `expandedFrom` and `inner`; their next edges and annotation links are ordinary edges with
 * `inner`, ids prefixed the same way. The child's `start` and `end` terminals are not drawn: the
 * host leads to what the child's starts led to, and what led to the child's ends leads where
 * the host led. Every id stays unique and every `order` dense, so the layout family needs
 * nothing new; an `inner` entry has no `origin` (read-only, never written back). The fallbacks
 * (skip paths, unconnected starts, unreachable ends, a child of terminals only) and the edge data
 * rule are in docs/dialect-v2.md §9.11 and src/spec/compose/expand-process.ts.
 *
 * Manual layout (DG-94 P4c): under `layout: manual` a step the author dragged carries
 * `ProcStepData.position` (cell-relative, as written); every other step, and every step under
 * auto, carries none. The FlowSpec's `layout.engine` is always `elk` ("laid out by the app"): the
 * family places every step, honouring those positions across the flow within the step's lane.
 */
import type {
  Direction,
  GatewayKind,
  LayoutMode,
  StepType,
} from "../dialect/types";

// ── React Flow type keys ─────────────────────────────────────────────────────────────

export const PROC_LANE_TYPE = "proc/lane";
export const PROC_PHASE_TYPE = "proc/phase";
export const PROC_STEP_TYPE = "proc/step";
export const PROC_NEXT_TYPE = "proc/next";
export const PROC_ASSOCIATION_TYPE = "proc/association";
export const PROCESS_TYPE_KEYS = {
  lane: PROC_LANE_TYPE,
  phase: PROC_PHASE_TYPE,
  step: PROC_STEP_TYPE,
  next: PROC_NEXT_TYPE,
  association: PROC_ASSOCIATION_TYPE,
} as const;

/** The prefix of a `proc/association` edge id: `assoc:<annotation>-><step>`. */
export const PROC_ASSOCIATION_PREFIX = "assoc:";

/**
 * Port names on a `proc/step` node; every edge names both. Nominal: the sides below are the TB
 * defaults, and the family chooses the real attachment side per edge. Lanes and phases have none.
 */
export const PROC_PORTS = {
  out: { direction: "output", side: "bottom" },
  in: { direction: "input", side: "top" },
} as const;
export type ProcPortName = keyof typeof PROC_PORTS;

// ── Node and edge data ───────────────────────────────────────────────────────────────

/** `data` of a `proc/lane` node: one swimlane. */
export type ProcLaneData = {
  /** Header text: authored `title`, else the catalog entry's label, else the id. */
  title: string;
  /** `vendor/name`: authored `icon`, else the catalog entry's icon. Absent: no header icon. */
  icon?: string;
  /** The `ref:` as written: `catalog/…` (a persona or role) or, DG-115, `ws/…` (a diagram it opens). */
  ref?: string;
  /** The catalog entry name (`generic/people/data-engineer`) once the ref resolved. */
  catalogEntry?: string;
  /** Dense 0-based position among the lane nodes, in authored order (across the flow axis). */
  order: number;
};

/** `data` of a `proc/phase` node: one band along the flow axis. */
export type ProcPhaseData = {
  /** Header text: authored `title`, else the id. */
  title: string;
  /** Dense 0-based position among the phase nodes, in authored order (along the flow axis). */
  order: number;
};

/** `data` of a `proc/step` node. */
export type ProcStepData = {
  /** DG-116: the referenced diagram of another kind, drawn read-only in a frame inside. */
  frame?: CompiledFrame;
  /** The shape. */
  stepType: StepType;
  /**
   * Text in the shape: authored `title`, else the catalog entry's label, else the id. Absent
   * only on a `start`, `end` or `gateway` with neither (drawn without text).
   */
  title?: string;
  /** A sentence about the step, for the tooltip and the details card. */
  description?: string;
  /** `vendor/name`: authored `icon`, else the catalog entry's icon. */
  icon?: string;
  /**
   * Lane node id. Set on every step whenever the scene has a lane node: the step's own `lane`;
   * for an annotation without one, its first target's lane; when the lane is missing or unknown
   * (both reported), the first lane. Absent when the scene has no lane node.
   */
  lane?: string;
  /** Phase node id, by the same rule over phase nodes. Absent when the scene has none. */
  phase?: string;
  /** Dense 0-based position among the step nodes, in authored order: the model order. */
  order: number;
  /**
   * The `ref:` as written: `catalog/…` (identity) on any step, `ws/…` only on a subprocess
   * (drill-in, or inline expansion with `expand`; not resolved yet).
   */
  ref?: string;
  /** The catalog entry name once a `catalog/…` ref resolved. */
  catalogEntry?: string;
  /**
   * Only on a subprocess with a `ws/…` ref and `expand: true`: the referenced process is to be
   * drawn inline.
   */
  expand?: true;
  /**
   * DG-94 P4d: on a subprocess whose expansion is drawn (its `ref` resolved to a process within
   * the depth and element bounds): the steps with `expandedFrom` equal to this id follow it.
   */
  expanded?: true;
  /**
   * DG-94 P4d: on a step imported by an expansion: the id of the subprocess step that drew it
   * (the innermost one when expansions nest).
   */
  expandedFrom?: string;
  /**
   * DG-94 P4d: set with `expandedFrom`: the read-only flag an architecture node imported from a
   * referenced diagram carries (never dragged, never written back).
   */
  inner?: true;
  /** Only on a gateway: `exclusive` (the default; one branch) or `parallel` (every branch). */
  gateway?: GatewayKind;
  /**
   * DG-94 P4c, only under `layout: manual`: where the step was dragged, as written — its shape's
   * top-left in px relative to its cell (lane content ∩ phase content); a missing coordinate keeps
   * the automatic one. The family slides the step across the flow to it and keeps its row along
   * the flow (docs/dialect-v2.md §9.10).
   */
  position?: { x?: number; y?: number };
};

/** `data` of a `proc/next` edge (source = `from` step, target = `to` step). */
export type ProcNextData = ProtocolFields & {
  /** Text at the branch origin (Yes / No). */
  label?: string;
  /** The guard this branch is taken under. */
  condition?: string;
  /** The default branch of its source (at most one per source). */
  default?: true;
  /** Story step number as authored (1-based, like an architecture flow's `step`). */
  step?: number;
  /** Dense 0-based position among the next edges, in authored order. */
  order: number;
  /** DG-94 P4d: an edge imported by a subprocess expansion (read-only, never written back). */
  inner?: true;
};

/** `data` of a `proc/association` edge (source = the annotation, target = the step it explains). */
export type ProcAssociationData = ProtocolFields & {
  /**
   * Dense 0-based position among the association edges: annotations in authored order, then
   * their `at` order.
   */
  order: number;
  /** DG-94 P4d: a link imported by a subprocess expansion. */
  inner?: true;
};

/** What `compileProcess` returns beside the FlowSpec. */
export interface ProcessCompileView {
  /** `layout:` as written. Only under `manual` do steps carry `position` (P4c). */
  layout: LayoutMode;
  /** The flow axis: authored `direction`, else TB. Equals `spec.layout.direction`. */
  direction: Direction;
  /** Lane node ids in order across the flow (empty: no lanes, plain layered). */
  lanes: string[];
  /** Phase node ids in flow order (empty: no phases). */
  phases: string[];
  theme?: string;
}
