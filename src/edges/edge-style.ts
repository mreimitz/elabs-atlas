import type { LucideIcon } from "lucide-react";
import { Cable, Cog, Fingerprint, KeyRound, Lock, Shield } from "lucide-react";
import { FLOW_EDGE_DEFAULTS, MarkerType } from "../compat/flow";
import type { EdgeMarker } from "@xyflow/react";
import type {
  DataFlowEdgeData,
  FlowDirection,
  FlowKind,
  FlowLineStyle,
  FlowSecure,
} from "./data-flow-edge-data";

/**
 * Pure kind → look maps for `DataFlowEdge` (plan D12). React-free apart from the Lucide
 * glyph references, so the DG-10 compiler can import `edgeMarkers`/`edgeAriaLabel`
 * without rendering anything.
 *
 * DG-242 (owner decision 2026-10-25): every kind draws in ONE neutral gray at ONE thin width;
 * kinds differ by arrowhead and dash only, never by colour or weight:
 * - `data`    — closed arrowhead, solid line
 * - `request` — open arrowhead, solid line
 * - `access`  — open arrowhead, dashed line when no style is given (+ its key glyph)
 * - `control` — closed arrowhead, dotted line when no style is given (+ its cog glyph)
 * - `network` — no arrowhead at all, solid line
 * Every flow also draws a small open circle where it leaves (`flowEndMarks`).
 */

/** SVG dash pattern per line style. */
export const DASH: Record<FlowLineStyle, string | undefined> = {
  solid: undefined,
  dashed: "6 4",
  dotted: "2 3",
};

/** Arrowhead shape per kind; `network` has none. */
export const MARKER_TYPE: Record<FlowKind, MarkerType | undefined> = {
  data: MarkerType.ArrowClosed,
  request: MarkerType.Arrow,
  access: MarkerType.Arrow,
  control: MarkerType.ArrowClosed,
  network: undefined,
};

/**
 * DG-242 — the one resting stroke of every architecture flow: `--flow-edge`, a neutral gray (no
 * hue) in both shipped themes, the lightest that still keeps 3:1 on the canvas, zone and card fills
 * (WCAG 1.4.11; `network` has no arrowhead, so its stroke is all there is). This closes the
 * DG-07 gap where the blue-tinted `--flow-edge` was 2.95:1 on `--surface-muted` in the pack's light theme
 * (docs/findings/DG-07-edge-primitives.md). The strong ink of `access` and the
 * `--muted-foreground` of `network` are gone: colour no longer tells a kind.
 *
 * `FlowEdgePath` paints its stroke as an INLINE style (`flow-edge-path.tsx`, the `BaseEdge`
 * `style` prop), so a `stroke-*` utility class on the path is overridden and never shows — the
 * paint has to go through its `stroke` prop.
 */
export const FLOW_STROKE = "var(--flow-edge)";

/** Stroke paint per kind: the one flow gray for every kind (DG-242). */
export const KIND_STROKE: Record<FlowKind, string> = {
  data: FLOW_STROKE,
  request: FLOW_STROKE,
  access: FLOW_STROKE,
  control: FLOW_STROKE,
  network: FLOW_STROKE,
};

/**
 * DG-231 — `emphasis: focal`: a flow touching a focal element takes the accent (`--primary`,
 * the theme's brand green in light and dark); once any flow is focal every other flow is
 * muted (`--flow-edge-weak`). Token references only, so both themes follow.
 */
export const FOCAL_STROKE = "var(--primary)";
export const MUTED_STROKE = "var(--flow-edge-weak)";

/**
 * The stroke of a flow: the accent when focal, the muted rung when another flow is focal, else
 * the one flow gray. DG-242 (owner decision 2026-10-25) removed DG-236's zone tone (`--link`
 * across zones, `--muted-foreground` inside one): where a flow's ends lie no longer changes its
 * colour, and nothing else draws it.
 */
export function flowStroke(
  kind: FlowKind,
  data?: { focal?: boolean; muted?: boolean },
): string {
  if (data?.focal) return FOCAL_STROKE;
  if (data?.muted) return MUTED_STROKE;
  return KIND_STROKE[kind];
}

/**
 * DG-242 — the one thin width of every architecture flow, in px: the flow default
 * (`FLOW_EDGE_DEFAULTS.strokeWidth`), which is also the resting width the PNG/SVG export puts
 * back (`io/export.ts` `unselect`), so the picture and the canvas draw the same line. The DG-20
 * width rungs (`network` thinner, `access` thicker) are gone: weight no longer tells a kind.
 * `DataFlowEdge` and the legend's swatch both read it.
 */
export const FLOW_STROKE_WIDTH = FLOW_EDGE_DEFAULTS.strokeWidth;

/** Stroke width per kind: the one flow width for every kind (DG-242). */
export const KIND_STROKE_WIDTH: Record<FlowKind, number> = {
  data: FLOW_STROKE_WIDTH,
  request: FLOW_STROKE_WIDTH,
  access: FLOW_STROKE_WIDTH,
  control: FLOW_STROKE_WIDTH,
  network: FLOW_STROKE_WIDTH,
};

/**
 * DG-20 — marker size in user space, so a head is the same 8 px whatever the stroke rung
 * (React Flow's arrow is drawn in a 20-unit box, 8 units tall; with `strokeWidth` units the
 * head scaled with the stroke and stayed small at fit zoom, harvest H-91).
 */
const MARKER_SIZE = 20;

/** Title-cased kind word for sighted UI copy (the legend); `edgeAriaLabel` keeps its own
 *  lowercase "data flow …" sentence, unaffected by this map. */
export const KIND_LABEL: Record<FlowKind, string> = {
  data: "Data",
  request: "Request",
  access: "Access",
  control: "Control",
  network: "Network",
};

/** Glyph a kind always shows in its label cluster (its non-colour channel), if any. */
export const KIND_GLYPH: Partial<Record<FlowKind, LucideIcon>> = {
  access: KeyRound,
  control: Cog,
};

/**
 * Glyph per `secure` value; `none` has none. m6: `sso` was `Key`, near-identical to
 * `access`'s always-on `KeyRound` at 12–14 px (both plain key silhouettes) — `Fingerprint`
 * is unambiguous at the same size.
 */
export const SECURE_GLYPH: Record<Exclude<FlowSecure, "none">, LucideIcon> = {
  tls: Lock,
  vpn: Shield,
  "private-link": Cable,
  sso: Fingerprint,
};

/** Words for the accessible name — the glyphs are `aria-hidden`. */
export const SECURE_WORDS: Record<Exclude<FlowSecure, "none">, string> = {
  tls: "TLS",
  vpn: "VPN",
  "private-link": "Private Link",
  sso: "SSO",
};

/**
 * The line style a kind draws when no `style` is written: `control` dotted, and (DG-242) `access`
 * dashed, so that with one stroke colour and width `access` still differs from `request` (both
 * draw the open arrowhead) by its dash.
 */
export const KIND_LINE_STYLE: Record<FlowKind, FlowLineStyle> = {
  data: "solid",
  request: "solid",
  access: "dashed",
  control: "dotted",
  network: "solid",
};

/** Effective line style: explicit `style`, else the kind's own (`KIND_LINE_STYLE`). */
export function resolveLineStyle(
  kind: FlowKind,
  style: FlowLineStyle | undefined,
): FlowLineStyle {
  return style ?? KIND_LINE_STYLE[kind];
}

/**
 * Dash to paint for the effective style. DG-243: motion never changes the line; a moving flow
 * keeps its own pattern and the particle layer draws its beam. The second argument is no longer
 * read (the legend still passes it).
 */
export function resolveDash(
  lineStyle: FlowLineStyle,
  _animated?: boolean,
): string | undefined {
  return DASH[lineStyle];
}

/** One end of a flow's drawn route: where it leaves (`source`) or arrives (`target`). */
export type FlowEnd = "source" | "target";

/**
 * DG-242 — what a flow draws at its two ends (owner decision 2026-10-25): a small open circle
 * where it leaves and a small arrowhead where it arrives. `forward` leaves its `source` end,
 * `back` its `target` end (its arrowhead stands at the source); `both` has an arrowhead at each
 * end and no circle; `network` draws no arrowhead, only the circle where it leaves.
 * `edgeMarkers` places the heads from the same rule; `DataFlowEdge` draws the circle
 * (`FlowSourceDot`) at the `dot` end of the route it draws.
 */
export function flowEndMarks(
  kind: FlowKind = "data",
  direction: FlowDirection = "forward",
): { dot?: FlowEnd; heads: FlowEnd[] } {
  const heads: FlowEnd[] = !MARKER_TYPE[kind]
    ? []
    : direction === "both"
      ? ["source", "target"]
      : direction === "back"
        ? ["source"]
        : ["target"];
  if (direction === "both") return { heads };
  return { dot: direction === "back" ? "target" : "source", heads };
}

/**
 * The `markerStart`/`markerEnd` EDGE-OBJECT fields for a flow. React Flow builds the
 * `<marker>` defs — and the `url(#…)` strings `DataFlowEdge` receives as
 * `props.markerStart`/`props.markerEnd` — from these objects, never from the edge
 * component, so the compiler (DG-10) and the gallery fixture both spread this into the
 * edge. The marker `color` is the kind's stroke TOKEN reference: React Flow writes it as
 * an inline `style.stroke`/`style.fill` on the marker's polyline, where `var(--…)`
 * resolves against the theme. Without it React Flow falls back to its
 * `defaultMarkerColor` prop, a literal grey that follows no theme.
 */
export function edgeMarkers(
  kind: FlowKind = "data",
  direction: FlowDirection = "forward",
  emphasis?: { focal?: boolean; muted?: boolean }, // DG-231
): { markerStart?: EdgeMarker; markerEnd?: EdgeMarker } {
  const type = MARKER_TYPE[kind];
  if (!type) return {};
  const marker: EdgeMarker = {
    type,
    color: flowStroke(kind, emphasis),
    markerUnits: "userSpaceOnUse",
    width: MARKER_SIZE,
    height: MARKER_SIZE,
  };
  const { heads } = flowEndMarks(kind, direction);
  return {
    ...(heads.includes("target") ? { markerEnd: marker } : null),
    ...(heads.includes("source") ? { markerStart: marker } : null),
  };
}

/**
 * The edge's accessible name, for the edge object's `ariaLabel` (React Flow puts it on
 * the focusable `g.react-flow__edge`). Carries every channel the picture carries —
 * kind, direction, security, protocol, schedule, step — as words.
 */
export function edgeAriaLabel(
  source: string,
  target: string,
  data: DataFlowEdgeData = {},
): string {
  const kind = data.kind ?? "data";
  const direction = data.direction ?? "forward";
  const arrow =
    direction === "both"
      ? `between ${source} and ${target}`
      : direction === "back"
        ? `from ${target} to ${source}`
        : `from ${source} to ${target}`;
  const parts = [
    data.walkthrough
      ? data.walkthrough
          .map((step) => `Walkthrough step ${step.number}: ${step.title}`)
          .join("; ")
      : data.step !== undefined
        ? `Walkthrough step ${data.step}`
        : undefined,
    `${kind} flow ${arrow}`,
    data.label,
    data.protocol,
    data.secure && data.secure !== "none"
      ? `secured by ${SECURE_WORDS[data.secure]}`
      : undefined,
    data.schedule,
  ];
  return parts.filter(Boolean).join(", ");
}
