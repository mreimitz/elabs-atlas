import { badgeVariants, cn } from "@elabs-ai/components-ui";
import {
  measureProbe,
  type ProbeSize,
  type ProbeSpec,
} from "../layout/measure-probe";
import type { DataFlowEdgeData, FlowKind } from "./data-flow-edge-data";
import { KIND_GLYPH } from "./edge-style";
import { labelBudget, type LabelBudget } from "./label-budget";

/**
 * The label cluster's classes, shared by `EdgeLabelCluster` (which renders them) and
 * `measureLabelCluster` (which measures a probe of the same markup for ELK), so the box ELK
 * reserves is the box that is drawn.
 */
export const CLUSTER_CLASS = {
  count: "text-meta tabular-nums text-muted-foreground",
  column: "grid grid-rows-[1fr_auto_1fr] justify-items-center gap-0.5",
  label:
    "flex max-w-48 items-center justify-center gap-1 text-center text-meta text-foreground whitespace-normal break-words",
  head: "flex items-center gap-1",
  /** Only infrastructure metadata receives a chip; its centre stays on the route. */
  pill: "gap-1.5 rounded-full bg-card text-caption text-foreground shadow-xs",
  protocol: "flex items-center gap-1 font-mono text-code text-muted-foreground",
  /** Plain schedule below the protocol chip; the measured cluster reserves its space. */
  meta: "flex items-center justify-center",
  schedule: "text-meta text-muted-foreground",
  /**
   * DG-119 B: a `short` label's lines (`shortLabelLines`), one row each, never re-wrapped, so
   * the drawn lines are the measured and estimated ones. Also the hover trigger's class.
   */
  short: "flex flex-col items-center",
  shortLine: "block whitespace-nowrap",
  /** DG-119 B: a `numbered` label's circled index, a fixed 16 px circle (`LABEL_INDEX_SIZE`). */
  index:
    "flex size-4 shrink-0 items-center justify-center rounded-full border border-foreground bg-card text-[10px] leading-none font-semibold tabular-nums text-foreground",
} as const;

/** A 12 px lucide glyph (`size={12}`), as a box. */
const GLYPH: ProbeSpec = { className: "block size-3 shrink-0" };

/** What the cluster shows for `data` — the same rules `EdgeLabelCluster` renders by. */
export function clusterParts(data: DataFlowEdgeData, kind: FlowKind) {
  const kindGlyph = KIND_GLYPH[kind] !== undefined;
  // DG-234: an `overview` flow draws one caps token (protocol, else label) and nothing else;
  // a story step keeps its marker on its own layer beside it, as it keeps the protocol chip.
  if (data.labelMode === "overview") {
    const hasLabel = Boolean(data.protocol || data.label);
    return {
      kindGlyph,
      secureGlyph: false,
      protocolGlyph: false,
      hasLabel,
      hasProtocol: false,
      hasPill: false,
      hasHead: hasLabel || kindGlyph,
      hasMeta: false,
    };
  }
  const secureGlyph = data.secure !== undefined && data.secure !== "none";
  const protocolGlyph =
    Boolean(data.protocolCatalog || data.protocolComponent) || secureGlyph;
  const hasStory = data.walkthrough
    ? data.walkthrough.length > 0
    : data.step !== undefined;
  const hasLabel = Boolean(data.label) && !hasStory;
  const hasProtocol = protocolGlyph || Boolean(data.protocol);
  const hasPill = hasProtocol;
  const hasHead = hasLabel || kindGlyph || hasPill;
  const hasMeta = Boolean(data.schedule);
  return {
    kindGlyph,
    secureGlyph,
    protocolGlyph,
    hasLabel,
    hasProtocol,
    hasPill,
    hasHead,
    hasMeta,
  };
}

/** DG-119 B: the label row's text part: the whole label, its `short` lines or its index. */
export function labelTextSpec(
  label: string,
  budget: LabelBudget | undefined,
): ProbeSpec {
  if (budget?.mode === "short")
    return {
      className: CLUSTER_CLASS.short,
      children: budget.lines.map((line) => ({
        className: CLUSTER_CLASS.shortLine,
        children: [line],
      })),
    };
  if (budget?.mode === "numbered")
    return { className: CLUSTER_CLASS.index, children: [String(budget.index)] };
  return { className: "", children: [label] };
}

/** The cluster's rows are `gap-0.5` apart (`CLUSTER_CLASS.column`). */
const CLUSTER_ROW_GAP = 2;

/**
 * DG-119 C: the part of a cluster box of `size` that has ink, as an offset from its top and a
 * height. The column is `[1fr auto 1fr]` (label, protocol chip, schedule) so the chip sits on
 * the route: with no chip and no schedule only the top row is drawn, and the box is that row
 * twice plus two row gaps. Holds for the DOM probe and the estimate alike (same grid).
 */
export function labelInk(
  data: DataFlowEdgeData,
  size: { height: number },
): { dy: number; height: number } {
  const { hasPill, hasMeta } = clusterParts(data, data.kind ?? "data");
  if (hasPill || hasMeta) return { dy: 0, height: size.height };
  return {
    dy: 0,
    height: Math.max(0, (size.height - 2 * CLUSTER_ROW_GAP) / 2),
  };
}

/**
 * The laid-out size of an edge's label cluster (head line + schedule line), or `undefined`
 * when the edge shows no cluster or nothing can be measured (no DOM). Wave-2 review M2: ELK
 * gets this as the edge's label size, so it reserves room for the label and places it.
 */
export function measureLabelCluster(
  data: DataFlowEdgeData,
  groupSize = 1,
): ProbeSize | undefined {
  const probe = labelClusterProbe(data, groupSize);
  return probe ? measureProbe(probe.key, probe.spec) : undefined;
}

/** The probe `measureLabelCluster` measures and its cache key, or `undefined` for no cluster. */
export function labelClusterProbe(
  data: DataFlowEdgeData,
  groupSize = 1,
): { key: string; spec: ProbeSpec } | undefined {
  const kind = data.kind ?? "data";
  const {
    kindGlyph,
    protocolGlyph,
    hasLabel,
    hasProtocol,
    hasPill,
    hasHead,
    hasMeta,
  } = clusterParts(data, kind);
  if (!hasHead && !hasMeta) return undefined;
  const budget = hasLabel ? labelBudget(data) : undefined;
  const head: ProbeSpec[] = [];
  if (hasPill) {
    const pill: (ProbeSpec | string)[] = [];
    if (groupSize > 1)
      pill.push({
        className: CLUSTER_CLASS.count,
        children: [`×${groupSize}`],
      });
    if (hasProtocol) {
      pill.push({
        className: CLUSTER_CLASS.protocol,
        children: [
          ...(protocolGlyph ? [GLYPH] : []),
          ...(data.protocol
            ? [{ className: "", children: [data.protocol] }]
            : []),
        ],
      });
    }
    head.push({
      className: cn(badgeVariants({ variant: "outline" }), CLUSTER_CLASS.pill),
      children: pill,
    });
  }
  const meta: (ProbeSpec | string)[] = [];
  if (data.schedule)
    meta.push({ className: CLUSTER_CLASS.schedule, children: [data.schedule] });
  const column: ProbeSpec = {
    className: CLUSTER_CLASS.column,
    children: [
      {
        className: CLUSTER_CLASS.label,
        children: [
          ...(kindGlyph ? [GLYPH] : []),
          ...(hasLabel ? [labelTextSpec(data.label ?? "", budget)] : []),
          ...(!hasPill && groupSize > 1
            ? [{ className: CLUSTER_CLASS.count, children: [`×${groupSize}`] }]
            : []),
        ],
      },
      { className: CLUSTER_CLASS.head, children: head },
      { className: CLUSTER_CLASS.meta, children: meta },
    ],
  };
  const key = JSON.stringify([
    groupSize,
    data.walkthrough ? data.walkthrough.length > 0 : data.step !== undefined,
    hasLabel ? data.label : undefined,
    hasLabel && budget
      ? budget.mode === "short"
        ? budget.lines
        : budget.index
      : null,
    kindGlyph,
    protocolGlyph,
    data.protocol,
    data.schedule,
    data.labelMode === "overview" ? "overview" : null, // DG-234
  ]);
  return { key: `edge-label:${key}`, spec: column };
}
