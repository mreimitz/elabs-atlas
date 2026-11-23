import { framePlan } from "../compose/frames";
import type { FrameInputs } from "../compose/frame-types";
import { protocolData, PROTOCOL_FLOW_FIELDS } from "../dialect/protocol";
/**
 * DG-94 — `compileProcess(ast)`: a `kind: process` AST → the process scene (FlowSpec v1 with
 * `proc/*` nodes and edges; contract in src/spec/flow-spec/process.ts), which the
 * `swimlane-layered` family (P2) reads unchanged. Total: never throws, and skips what the dialect
 * stage already reported (a second entry with an authored id already used, next edges with an
 * unknown or annotation end or an authored id already used, annotation links to an unknown step),
 * so one mistake is reported once. Lanes and phases come from `resolveProcess`
 * (validate-process.ts), the same resolver the validator reports from. React-free.
 *
 * The canvas uses it only once `IMPLEMENTED_KINDS` includes "process" (the switch is
 * `compilesAsProcess` in src/spec/check-text.ts, flipped by P4a); until then a process file
 * compiles through `compileArch` from its shared keys.
 */
import type { ArchIssue } from "../dialect/issues";
import {
  UNTITLED_STEP_TYPES,
  type ArchDiagram,
  type ProcessSpec,
} from "../dialect/types";
import { resolveProcess } from "../dialect/validate-process";
// DG-94 P4d
import type { ComponentTable } from "../compose/resolver";
import { expandProcess, markExpansion } from "../compose/expand-process";
import {
  PROC_ASSOCIATION_TYPE,
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_PORTS,
  PROC_STEP_TYPE,
  type ProcAssociationData,
  type ProcessCompileView,
  type ProcLaneData,
  type ProcNextData,
  type ProcPhaseData,
  type ProcStepData,
} from "../flow-spec/process";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";

export interface ProcessCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: ProcessCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`steps[1]`, `next[2]`, `steps[4].at`). */
  origin: Record<string, string>;
}

const EMPTY: ProcessSpec = { lanes: [], phases: [], steps: [], next: [] };

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

export function compileProcess(
  ast: ArchDiagram,
  components?: ComponentTable, // DG-94 P4d: subprocess expansion
  inputs?: FrameInputs, // DG-116
): ProcessCompileResult {
  // DG-116: a subprocess naming another kind is drawn in a frame (one budget with the expansion).
  const plan = components?.size
    ? framePlan(ast, components, inputs)
    : undefined;
  const resolved = expandProcess(
    resolveProcess(ast.process ?? EMPTY),
    components,
    plan?.hooks,
  );
  const nodes: FlowSpecNode[] = [];
  const edges: FlowSpecEdge[] = [];
  const origin: Record<string, string> = {};

  resolved.lanes.forEach((lane, order) => {
    const data: ProcLaneData = compact({
      title: lane.title ?? lane.id,
      icon: lane.icon,
      ref: lane.ref,
      catalogEntry: lane.catalogEntry,
      order,
    });
    origin[`nodes[${nodes.length}]`] = lane.path;
    nodes.push({ id: lane.id, type: PROC_LANE_TYPE, data });
  });
  resolved.phases.forEach((phase, order) => {
    const data: ProcPhaseData = { title: phase.title ?? phase.id, order };
    origin[`nodes[${nodes.length}]`] = phase.path;
    nodes.push({ id: phase.id, type: PROC_PHASE_TYPE, data });
  });
  for (const { spec: step, order, lane, phase } of resolved.steps) {
    const data: ProcStepData = compact({
      stepType: step.type,
      title:
        step.title ??
        (UNTITLED_STEP_TYPES.includes(step.type) ? undefined : step.id),
      description: step.description,
      icon: step.icon,
      lane,
      phase,
      order,
      ref: step.ref,
      catalogEntry: step.catalogEntry,
      expand: step.expand,
      frame: plan?.frames.get(step.id),
      gateway: step.gateway,
      // DG-94 P4c: a dragged step's position, under layout: manual only (as a node's).
      position:
        ast.layout === "manual" && step.position
          ? { ...step.position }
          : undefined,
    });
    origin[`nodes[${nodes.length}]`] = step.path;
    nodes.push({ id: step.id, type: PROC_STEP_TYPE, data });
  }

  for (const edge of resolved.next) {
    const data: ProcNextData = compact({
      ...protocolData(edge.spec),
      label: edge.spec.label,
      condition: edge.spec.condition,
      default: edge.default ? (true as const) : undefined,
      step: edge.spec.step,
      order: edge.order,
    });
    origin[`edges[${edges.length}]`] = edge.spec.path;
    edges.push({
      id: edge.spec.id,
      source: edge.spec.from,
      target: edge.spec.to,
      sourcePort: "out",
      targetPort: "in",
      type: PROC_NEXT_TYPE,
      data,
    });
  }
  const stepsById = new Map(resolved.steps.map(({ spec }) => [spec.id, spec]));
  for (const link of resolved.associations) {
    origin[`edges[${edges.length}]`] = link.path;
    edges.push({
      id: link.id,
      source: link.annotation,
      target: link.target,
      sourcePort: "out",
      targetPort: "in",
      type: PROC_ASSOCIATION_TYPE,
      data: {
        ...protocolData(stepsById.get(link.annotation) ?? {}),
        order: link.order,
      } satisfies ProcAssociationData,
    });
  }

  // DG-94 P4d: expanded and imported steps marked; imported entries are never written back.
  markExpansion(nodes, edges, origin, resolved);

  const view: ProcessCompileView = compact({
    layout: ast.layout,
    direction: ast.direction,
    lanes: resolved.lanes.map((l) => l.id),
    phases: resolved.phases.map((p) => p.id),
    theme: ast.theme,
  });
  const spec: FlowSpec = compact({
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    kind: ast.kind,
    title: ast.title,
    description: ast.description,
    documentation: ast.documentation,
    // `elk` means "laid out by the app"; under manual a dragged step carries `data.position` (P4c).
    layout: { engine: "elk" as const, direction: ast.direction },
    nodes,
    edges,
  });
  // DG-94 P4d: `expand-limit` comes from this one expansion (check-text.ts positions it).
  return {
    issues: [...resolved.expansionIssues, ...(plan?.issues ?? [])],
    spec,
    view,
    origin,
  };
}

// ── FlowSpec definitions (the pure half of a future process registry) ──────────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: PROC_LANE_TYPE,
    kind: "node",
    label: "Lane",
    fields: fields({
      title: { kind: "string", required: true },
      icon: { kind: "string" },
      ref: { kind: "string" },
      catalogEntry: { kind: "string" },
      order: { kind: "number", required: true },
    }),
  },
  {
    id: PROC_PHASE_TYPE,
    kind: "node",
    label: "Phase",
    fields: fields({
      title: { kind: "string", required: true },
      order: { kind: "number", required: true },
    }),
  },
  {
    id: PROC_STEP_TYPE,
    kind: "node",
    label: "Step",
    fields: fields({
      stepType: { kind: "string", required: true },
      title: { kind: "string" },
      description: { kind: "string" },
      icon: { kind: "string" },
      lane: { kind: "string" },
      phase: { kind: "string" },
      order: { kind: "number", required: true },
      ref: { kind: "string" },
      catalogEntry: { kind: "string" },
      expand: { kind: "boolean" },
      frame: { kind: "object" }, // DG-116
      gateway: { kind: "string" },
      position: { kind: "object" }, // DG-94 P4c
      expanded: { kind: "boolean" }, // DG-94 P4d
      expandedFrom: { kind: "string" },
      inner: { kind: "boolean" },
    }),
    targets: PROC_PORTS,
  },
  {
    id: PROC_NEXT_TYPE,
    kind: "edge",
    label: "Next",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      label: { kind: "string" },
      condition: { kind: "string" },
      default: { kind: "boolean" },
      step: { kind: "number" },
      order: { kind: "number", required: true },
      inner: { kind: "boolean" }, // DG-94 P4d
    }),
  },
  {
    id: PROC_ASSOCIATION_TYPE,
    kind: "edge",
    label: "Association",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      order: { kind: "number", required: true },
      inner: { kind: "boolean" }, // DG-94 P4d
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on a process scene. */
export const PROCESS_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
