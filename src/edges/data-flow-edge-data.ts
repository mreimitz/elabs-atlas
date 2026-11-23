import type { CrosscutFit } from "./crosscut-refit";
import type { Edge } from "../compat/flow";
import type { EdgeStoryStep } from "../story/edge-steps";

/** What a flow carries (plan D12). Each kind has a non-colour second channel — `edge-style.ts`. */
export type FlowKind = "data" | "request" | "access" | "control" | "network";

/** Line pattern of a flow. `control` defaults to `dotted` when no style is given. */
export type FlowLineStyle = "solid" | "dashed" | "dotted";

/** DG-243: how a flow moves: still, one short beam now and then, or a steady soft stream. */
export type FlowAnimation = "none" | "pulse" | "continuous";

/** DG-243: how often a flow's beam travels. */
export type FlowFrequency = "slow" | "medium" | "fast";

/** How a flow is secured; `none` renders no glyph. */
export type FlowSecure = "tls" | "vpn" | "private-link" | "sso" | "none";

/**
 * Arrow direction. `back` keeps the written order (`from: a, to: b`) and only flips the
 * arrowhead (plan §11, "Reverse arrows"); `both` draws a head at each end.
 */
export type FlowDirection = "forward" | "back" | "both";

/** Per-edge `data` of a `DataFlowEdge` — every D12 axis, all optional. */
export interface DataFlowEdgeData extends Record<string, unknown> {
  label?: string;
  layoutRole?: "primary" | "secondary";
  /** DG-119 B: the effective `labelMode` (`label-budget.ts`); absent for `inline`. */
  labelMode?: "short" | "numbered" | "overview"; // DG-234: overview
  /** DG-119 B: a `numbered` label's circled index. */
  labelIndex?: number;
  /**
   * DG-119 C: where the label cluster goes (`layout/label-placement.ts`). Absent: `center`,
   * ELK places it between the ranks. `beside` and `turn` take it out of ELK; Atlas places it
   * next to the route after the layout, or falls back to `numbered` (`route.labelPlaced`).
   */
  labelPlacement?: "center" | "beside" | "turn";
  /** DG-316: written `shareLabel: false`: this flow keeps its own label (`groupFlowLabels`). */
  shareLabel?: false;
  kind?: FlowKind;
  style?: FlowLineStyle;
  /** DG-243: an older alias of `animation` (true: continuous, false: none). */
  animated?: boolean;
  /** DG-243: as written; absent: a `data` flow pulses, every other kind stays still. */
  animation?: FlowAnimation;
  /** DG-243: as written; absent: the `schedule` picks it. */
  frequency?: FlowFrequency;
  secure?: FlowSecure;
  direction?: FlowDirection;
  /** Numbered step (1-based) for a step-through reading of the diagram. */
  step?: number;
  /** Derived from the resolved story; never a YAML flow field. */
  walkthrough?: EdgeStoryStep[];
  /** Mono chip, e.g. `HTTPS 443`, `JDBC`, `Kafka`. */
  protocol?: string;
  protocolRef?: string;
  /** Resolved from the supplied catalog snapshot; never authored in YAML. */
  protocolCatalog?: import("../spec/dialect/catalog-refs").CatalogRefEntry;
  /** Resolved component metadata; its diagram is rendered from the pinned files. */
  protocolComponent?: import("../spec/dialect/protocol").ProtocolFields["protocolComponent"];
  /** Secondary meta text, e.g. `real-time`, `hourly`, `nightly batch`. */
  schedule?: string;
  /**
   * Attach a zone endpoint to the zone's rectangle border (facing the other end)
   * instead of the zone's fixed port. Leaf endpoints always stay on their measured handle.
   */
  floating?: boolean;
  /** Reusable style classes from the dialect's `styles:` block (DG-10 resolves them). */
  classes?: string[];
  /** DG-231: written `emphasis: focal` or an end is focal: accent stroke and arrowhead. */
  focal?: boolean;
  /** DG-231: another flow is focal and this one is not: muted stroke and arrowhead. */
  muted?: boolean;
  /** DG-231: the flow itself writes `emphasis: focal`. */
  emphasis?: "focal";
  /** DG-236: crosses a zone border (link tone) or lies inside one top-level zone (muted). */
  zoneTone?: "cross" | "inner";
  /**
   * Layout-owned (wave-2 review M2): the route ELK computed for this edge, in absolute flow
   * coordinates. Written by `layoutDiagram`/`relayoutVisible`, never by the compiler;
   * `patchGraph` keeps it through a words-only edit. `DataFlowEdge` draws it while its ends
   * still sit on the rendered handles and falls back to a smooth step otherwise.
   */
  route?: DataFlowEdgeRoute;
}

/** A point in absolute flow coordinates. */
export interface RoutePoint {
  x: number;
  y: number;
}

/** ELK's route for one edge: start, bend points and end, plus the placed label box. */
export interface DataFlowEdgeRoute {
  points: RoutePoint[];
  /** The label cluster's box as ELK placed it (top-left corner and size). */
  label?: { x: number; y: number; width: number; height: number };
  /**
   * An end ELK could only route to a zone's border: the zone has its own `direction:`, is laid
   * out separately, and the edge was lifted to it (`decorateElkGraph`). The route stops on
   * that zone's border; `DataFlowEdge` joins it to the handle inside with a short step.
   */
  via?: { source?: string; target?: string };
  /**
   * DG-119 C: how a `beside` or `turn` label was placed (`placeLabels`). `numbered`: no place
   * next to the route was clear, so the flow is drawn as `labelMode: numbered` with
   * `labelIndex` (the same index as any other flow with the same text) and `label` is the
   * circled index's box on the route; `layoutDiagram` also writes both onto the edge data.
   */
  labelPlaced?: "beside" | "turn" | "numbered" | "midpoint";
  labelIndex?: number;
  /** DG-119 C: the part of `label` with ink, the box `placeLabels` checked for collisions. */
  labelInk?: { x: number; y: number; width: number; height: number };
  /**
   * DG-235: where this route bridges another one it crosses (`layout/route-hops.ts`), the
   * centre of each hop in route order. Drawing only: the points above never move for it.
   */
  hops?: RoutePoint[];
  /**
   * DG-232: a flow lifted to a crosscut bar (`crosscut.ts`). `flows`: this flow draws the one
   * route (its `points` as they are, from the content's border to the bar's) for every flow
   * listed; `drawnBy`: another flow draws this one, which draws nothing itself.
   */
  crosscut?: { flows?: string[]; drawnBy?: string };
  /**
   * DG-241: on a crosscut route's drawing flow, what the route was laid out against, so the
   * canvas refits it when a box moves before the next layout (`crosscut-refit.ts`).
   */
  crosscutFit?: CrosscutFit;
  /**
   * DG-316: this flow's equal caption would have been shared with a flow that meets the
   * common box at another place (`captionsApart`): the place it meets the box. It shares
   * only with flows at the same place (`groupFlowLabels`).
   */
  labelApart?: string;
}

/** The edge-type key `DataFlowEdge` is registered under. */
export const FLOW_EDGE_TYPE_KEY = "arch/flow" as const;

/** A `DataFlowEdge` edge object. */
export type DataFlowEdge = Edge<DataFlowEdgeData, typeof FLOW_EDGE_TYPE_KEY>;
