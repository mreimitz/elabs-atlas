import type { Edge, Node } from "../compat/flow";
import {
  FLOW_EDGE_TYPE_KEY,
  type DataFlowEdgeData,
  type FlowKind,
  type FlowSecure,
} from "../edges/data-flow-edge-data";
import type { NumberedLabel } from "../edges/label-budget";
import { isZoneNode, type ZoneOwner } from "../nodes/zone-data";
import type { DiagramKind, MessageKind } from "../spec/dialect/types";
import {
  SEQ_MESSAGE_TYPE,
  type SeqMessageData,
} from "../spec/flow-spec/sequence";
import {
  PROC_LANE_TYPE,
  PROC_STEP_TYPE,
  PROC_NEXT_TYPE,
  PROC_ASSOCIATION_TYPE,
  type ProcLaneData,
  type ProcStepData,
} from "../spec/flow-spec/process";
import {
  TREE_NODE_TYPE,
  TREE_LINK_TYPE,
  TREE_CROSS_TYPE,
} from "../spec/flow-spec/tree";
import {
  ERD_ENTITY_TYPE,
  ERD_SCHEMA_TYPE,
  ERD_RELATION_TYPE,
  type ErdEntityData,
  type ErdRelationData,
  type ErdCardinality,
} from "../spec/flow-spec/erd";
import type { ErdEntityGeometry } from "../spec/flow-spec/erd-layout";
import {
  MK_REGION_TYPE,
  MK_ARROW_TYPE,
  MK_ROOT_ID,
} from "../spec/flow-spec/marketecture";
import { isMkElementTile } from "../nodes/marketecture/marketecture-data";
import { STEP_TYPE_LABEL } from "../nodes/process/process-data";
import type { StepType } from "../spec/dialect/types";

/** One legend section — matches `legend:` in the YAML dialect (plan §4). */
export type LegendSection = "owners" | "providers" | "edges";

/** `legend: auto | none | [owners, providers, edges]` (plan §4). */
export type LegendMode = "auto" | "none" | LegendSection[];

/** What a diagram's legend has to explain, derived from what is actually on the canvas. */
export interface LegendSpec {
  owners: ZoneOwner[];
  providers: string[];
  edgeKinds: FlowKind[];
  secure: Exclude<FlowSecure, "none">[];
  hasSteps: boolean;
  /**
   * DG-119 B: the text of every `labelMode: numbered` label on the canvas, by index (one entry
   * per index: equal texts share one). Listed with the edges section. Absent when there are none.
   */
  labels?: NumberedLabel[];
  /** DG-92 S4a2: the message kinds a sequence draws, in first-seen order. Absent elsewhere. */
  messageKinds?: MessageKind[];
  /** DG-94 P4a: the lanes a process draws, in lane order. Absent elsewhere. */
  lanes?: LegendLane[];
  /** Symbols present in the current drawing, including its current lens and collapsed branches. */
  symbols?: LegendSymbol[];
}

export interface LegendSymbol {
  id: string;
  label: string;
  shape:
    | "node"
    | "group"
    | "hierarchy"
    | "cross"
    | "arrow"
    | "association"
    | "branch"
    | "table"
    | "view"
    | "artifact"
    | "replicas"
    | "pk"
    | "fk"
    | "identifying"
    | "cardinality"
    | "step";
  cardinality?: ErdCardinality;
  stepType?: StepType;
}

/** DG-94 P4a: one lane of a process legend: its header's title and icon. */
export interface LegendLane {
  id: string;
  title: string;
  icon?: string;
}

/** What each message kind is called in a sequence legend (the look is `MESSAGE_LOOK`'s). */
export const MESSAGE_KIND_LABEL: Readonly<Record<MessageKind, string>> = {
  sync: "Synchronous call",
  async: "Asynchronous message",
  return: "Return",
  create: "Create",
  destroy: "Destroy",
  self: "Self message",
};

const ALL_SECTIONS: LegendSection[] = ["owners", "providers", "edges"];

function sectionsOf(mode: Exclude<LegendMode, "none">): LegendSection[] {
  return mode === "auto" ? ALL_SECTIONS : mode;
}

/**
 * DG-08 — builds the legend's content from the nodes/edges actually on the canvas, never
 * from a fixed vocabulary: an owner, provider, edge kind, secure value or step only
 * appears once something on the canvas uses it, in first-seen (render) order. `mode`
 * picks which sections run at all — `"none"` short-circuits to `null` before either array
 * is walked, and an array mode leaves out every section it doesn't name (an empty array,
 * not a missing key, in the returned spec).
 *
 * Pure and React-free so it can run in a dev-only assertion (no store, no hooks) and,
 * later, in the DG-10 compiler.
 */
export function buildLegend(
  nodes: readonly Node[],
  edges: readonly Edge[],
  mode: LegendMode,
): LegendSpec | null {
  if (mode === "none") return null;
  const sections = sectionsOf(mode);
  const wantOwners = sections.includes("owners");
  const wantProviders = sections.includes("providers");
  const wantEdges = sections.includes("edges");

  const owners: ZoneOwner[] = [];
  const providers: string[] = [];
  if (wantOwners || wantProviders) {
    for (const node of nodes) {
      if (node.hidden || !isZoneNode(node)) continue;
      if (wantOwners && !owners.includes(node.data.owner))
        owners.push(node.data.owner);
      if (
        wantProviders &&
        node.data.provider &&
        !providers.includes(node.data.provider)
      ) {
        providers.push(node.data.provider);
      }
    }
  }

  const edgeKinds: FlowKind[] = [];
  const secure: Exclude<FlowSecure, "none">[] = [];
  let hasSteps = false;
  const labels = new Map<number, string>();
  if (wantEdges) {
    for (const edge of edges) {
      if (edge.hidden || edge.type !== FLOW_EDGE_TYPE_KEY) continue;
      const data = (edge.data ?? {}) as DataFlowEdgeData;
      const kind = data.kind ?? "data";
      if (!edgeKinds.includes(kind)) edgeKinds.push(kind);
      if (
        data.secure &&
        data.secure !== "none" &&
        !secure.includes(data.secure)
      ) {
        secure.push(data.secure);
      }
      if (
        data.walkthrough ? data.walkthrough.length > 0 : data.step !== undefined
      )
        hasSteps = true;
      // A `beside`/`turn` label that fell back to numbered (DG-119 C) keeps its index on the
      // route, which survives a words-only edit that recompiles the edge data.
      const labelIndex =
        data.labelMode === "numbered"
          ? data.labelIndex
          : data.route?.labelPlaced === "numbered"
            ? data.route.labelIndex
            : undefined;
      if (labelIndex !== undefined && data.label && !labels.has(labelIndex))
        labels.set(labelIndex, data.label);
    }
  }

  return {
    owners,
    providers,
    edgeKinds,
    secure,
    hasSteps,
    ...(labels.size > 0 && {
      labels: [...labels.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, label]) => ({ index, label })),
    }),
  };
}

/**
 * DG-92 S4a2 - a sequence legend: the message kinds actually drawn, in first-seen (message) order.
 * A message the lens leaves out (`hidden`, a return in Compact) is not drawn, so it is not listed.
 * `legend: none` is no legend; an explicit list lists kinds only when it names `edges` (a sequence
 * has no owners or providers); `auto` lists them.
 */
export function buildSequenceLegend(
  edges: readonly Edge[],
  mode: LegendMode,
): LegendSpec | null {
  if (mode === "none") return null;
  const wanted = sectionsOf(mode).includes("edges");
  const present = edges
    .filter((edge) => edge.type === SEQ_MESSAGE_TYPE && !edge.hidden)
    .map((edge) => (edge.data ?? {}) as Partial<SeqMessageData>)
    .filter((data): data is SeqMessageData => data.kind !== undefined)
    .sort((a, b) => a.index - b.index);
  const messageKinds: MessageKind[] = [];
  if (wanted)
    for (const data of present)
      if (!messageKinds.includes(data.kind)) messageKinds.push(data.kind);
  return {
    owners: [],
    providers: [],
    edgeKinds: [],
    secure: [],
    hasSteps: false,
    messageKinds,
  };
}

/**
 * The process lane section, in authored lane order. The per-kind entry point adds the actual
 * step shapes and connections. Explicit `owners` includes lanes; `none` suppresses everything.
 */
export function buildProcessLegend(
  nodes: readonly Node[],
  mode: LegendMode,
): LegendSpec | null {
  if (mode === "none") return null;
  const wanted = sectionsOf(mode).includes("owners");
  const lanes: LegendLane[] = wanted
    ? nodes
        .filter((node) => node.type === PROC_LANE_TYPE && !node.hidden)
        .map((node) => ({ id: node.id, data: node.data as ProcLaneData }))
        .sort((a, b) => a.data.order - b.data.order)
        .map(({ id, data }) => ({
          id,
          title: data.title,
          ...(data.icon ? { icon: data.icon } : {}),
        }))
    : [];
  return {
    owners: [],
    providers: [],
    edgeKinds: [],
    secure: [],
    hasSteps: false,
    lanes,
  };
}

/** Add keys only for symbols actually drawn. Node symbols belong to automatic legends;
 * explicit section lists retain their owners/providers/edges meaning. */
function diagramSymbols(
  kind: DiagramKind,
  nodes: readonly Node[],
  edges: readonly Edge[],
  mode: Exclude<LegendMode, "none">,
): LegendSymbol[] {
  const symbols: LegendSymbol[] = [];
  const add = (symbol: LegendSymbol) => {
    if (!symbols.some((entry) => entry.id === symbol.id)) symbols.push(symbol);
  };
  const visible = nodes.filter((node) => !node.hidden);
  if (mode === "auto")
    for (const node of visible) {
      if (kind === "tree" && node.type === TREE_NODE_TYPE) {
        add({ id: "tree-node", label: "Hierarchy node", shape: "node" });
        if (Number(node.data.childCount) > 0)
          add({
            id: "tree-branch",
            label: "Expand or collapse children",
            shape: "branch",
          });
      }
      if (kind === "marketecture") {
        if (node.type === MK_REGION_TYPE && node.id !== MK_ROOT_ID)
          add({
            id: "region",
            label: "Region groups related capabilities",
            shape: "group",
          });
        if (isMkElementTile(node))
          // DG-417: a title cell is no tile
          add({ id: "tile", label: "Capability or component", shape: "node" });
      }
      if (kind === "process" && node.type === PROC_STEP_TYPE) {
        const { stepType } = node.data as ProcStepData;
        add({
          id: `step-${stepType}`,
          label: STEP_TYPE_LABEL[stepType],
          shape: "step",
          stepType,
        });
      }
      if (kind === "erd") {
        if (node.type === ERD_SCHEMA_TYPE)
          add({ id: "schema", label: "Schema groups tables", shape: "group" });
        if (node.type === ERD_ENTITY_TYPE) {
          const data = node.data as ErdEntityData & {
            geometry?: ErdEntityGeometry;
          };
          const view = data.entityType === "view";
          add({
            id: view ? "view" : "table",
            label: view ? "View" : "Table",
            shape: view ? "view" : "table",
          });
          const drawn = data.geometry
            ? new Set(data.geometry.rows.map((row) => row.column))
            : undefined;
          for (const col of data.columns ?? []) {
            if (drawn && !drawn.has(col.name)) continue;
            if (col.pk) add({ id: "pk", label: "Primary key", shape: "pk" });
            if (col.fk) add({ id: "fk", label: "Foreign key", shape: "fk" });
          }
        }
      }
    }
  if (sectionsOf(mode).includes("edges"))
    for (const edge of edges) {
      if (edge.hidden) continue;
      if (kind === "tree" && edge.type === TREE_LINK_TYPE)
        add({
          id: "hierarchy",
          label: "Parent–child connection",
          shape: "hierarchy",
        });
      if (kind === "tree" && edge.type === TREE_CROSS_TYPE)
        add({
          id: "cross",
          label: "Cross-link between branches",
          shape: "cross",
        });
      if (kind === "marketecture" && edge.type === MK_ARROW_TYPE)
        add({ id: "arrow", label: "Directed connection", shape: "arrow" });
      if (kind === "process" && edge.type === PROC_NEXT_TYPE)
        add({ id: "next", label: "Next step", shape: "arrow" });
      if (kind === "process" && edge.type === PROC_ASSOCIATION_TYPE)
        add({
          id: "association",
          label: "Annotation association",
          shape: "association",
        });
      if (kind === "erd" && edge.type === ERD_RELATION_TYPE) {
        const data = edge.data as ErdRelationData;
        const words: Record<ErdCardinality, string> = {
          one: "Exactly one",
          many: "One or more",
          "zero-one": "Zero or one",
          "zero-many": "Zero or more",
        };
        for (const cardinality of [data.fromCardinality, data.toCardinality])
          if (words[cardinality])
            add({
              id: cardinality,
              label: words[cardinality],
              shape: "cardinality",
              cardinality,
            });
        if (data.identifying)
          add({
            id: "identifying",
            label: "Identifying relationship",
            shape: "identifying",
          });
      }
    }
  // A diagram with a single participant or a standalone architecture node still has a useful key.
  if (
    mode === "auto" &&
    kind === "sequence" &&
    visible.some((node) => node.type === "seq/participant")
  )
    add({
      id: "participant",
      label: "Participant and its lifeline",
      shape: "node",
    });
  if (
    mode === "auto" &&
    kind === "architecture" &&
    visible.some((node) => node.type?.startsWith("arch/") && !isZoneNode(node))
  )
    add({
      id: "component",
      label: "System, actor or component",
      shape: "node",
    });
  // DG-236: the deployment marks, once a drawn node carries them.
  if (mode === "auto" && kind === "architecture") {
    const arch = visible.filter(
      (node) => node.type?.startsWith("arch/") && !isZoneNode(node),
    );
    if (
      arch.some(
        (node) => (node.data.artifacts as unknown[] | undefined)?.length,
      )
    )
      add({
        id: "artifact",
        label: "Artifact and its installed version",
        shape: "artifact",
      });
    if (arch.some((node) => node.data.replicas !== undefined))
      add({
        id: "replicas",
        label: "Replica count (xN)",
        shape: "replicas",
      });
  }
  return symbols;
}

/** Per-kind legend derived from the current canvas. Authored suppression always wins. */
export function buildLegendForKind(
  kind: DiagramKind,
  nodes: readonly Node[],
  edges: readonly Edge[],
  mode: LegendMode,
): LegendSpec | null {
  if (mode === "none") return null;
  const spec =
    kind === "sequence"
      ? buildSequenceLegend(edges, mode)
      : kind === "process"
        ? buildProcessLegend(nodes, mode)
        : kind === "architecture"
          ? buildLegend(nodes, edges, mode)
          : {
              owners: [],
              providers: [],
              edgeKinds: [],
              secure: [],
              hasSteps: false,
            };
  const symbols = diagramSymbols(kind, nodes, edges, mode);
  return symbols.length ? { ...spec!, symbols } : spec;
}
