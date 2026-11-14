import { visualTextWidth } from "./text-width";
import { artifactsExtraHeight, DEPLOYED_WIDTH } from "../nodes/arch-deployment";
import {
  LABEL_INDEX_SIZE,
  labelBudget,
  type BudgetLabelMode,
} from "../edges/label-budget";

/**
 * DG-117 — a deterministic, DOM-free size estimate, so the architecture layout runs in Node
 * (managed server, quality harness) with the same inputs on every run. In the browser the
 * layout measures real nodes and `measureLabelCluster` probes real markup; here nothing is
 * measured.
 *
 * `estimateNodeSize` reproduces the harness `stubSize` exactly (zone 400x300, note 180x80,
 * leaf `min(260, 96 + 6 * title)` wide, 72 high, composite 120 high), so geometry hashes
 * stay stable. `estimateLabelCluster` approximates `measureLabelCluster` with
 * `visualTextWidth`: the label wraps greedily at the 192 px cap (`max-w-48`), 16 px per
 * line; a protocol chip adds 24 px side padding, a 12 px glyph and 6 px gaps and is 24 px
 * high; a schedule is a 14 px line; rows are 2 px apart. It is an estimate, not a measure.
 *
 * DG-119 B: a `short` or `numbered` label is cut by `labelBudget` (`edges/label-budget.ts`),
 * the rule the drawn cluster and its probe use: `short` is its lines (the widest line wide, one
 * 16 px line each, never re-wrapped), `numbered` is the 16 px circled index.
 */

export interface EstimateNode {
  id: string;
  type?: string;
  data?: { title?: unknown } & Record<string, unknown>;
}

/** The fields of `DataFlowEdgeData` the cluster size depends on. */
export interface EstimateLabel {
  label?: string;
  labelMode?: BudgetLabelMode;
  labelIndex?: number;
  kind?: string;
  secure?: string;
  protocol?: string;
  protocolCatalog?: unknown;
  protocolComponent?: unknown;
  schedule?: string;
  step?: number;
  walkthrough?: readonly unknown[];
}

export interface EstimateSize {
  width: number;
  height: number;
}

export function estimateNodeSize(node: EstimateNode): EstimateSize {
  const title = String(node.data?.title ?? node.id);
  if (node.type === "arch/zone") return { width: 400, height: 300 };
  if (node.type === "arch/note") return { width: 180, height: 80 };
  const width = Math.min(260, 96 + 6 * title.length);
  const height = node.type === "arch/composite" ? 120 : 72;
  // DG-236: a node with artifacts is at least as wide as the deployed icon look and as tall as
  // its chip stack adds (arch-deployment.ts); a node without them keeps the harness size.
  const artifacts = node.data?.artifacts;
  const count = Array.isArray(artifacts) ? artifacts.length : 0;
  if (count > 0 && node.type !== "arch/composite")
    return {
      width: Math.max(width, DEPLOYED_WIDTH.icon),
      height: height + artifactsExtraHeight(count),
    };
  return { width, height };
}

const LABEL_CAP = 192;
const GLYPH = 12;
const GAP_GLYPH = 4;
const LINE = 16;
const META_LINE = 14;
const PILL_HEIGHT = 24;
const PILL_PAD = 24;
const PILL_GAP = 6;
const ROW_GAP = 2;

const sum = (values: readonly number[], gap: number) =>
  values.reduce((a, b) => a + b, 0) + gap * Math.max(0, values.length - 1);

/** Greedy wrap at `cap`; a word wider than `cap` breaks by character. */
function wrap(text: string, cap: number): { width: number; lines: number } {
  let lines = 1;
  let line = 0;
  let widest = 0;
  const space = visualTextWidth(" ");
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = visualTextWidth(word);
    if (line > 0 && line + space + w <= cap) {
      line += space + w;
    } else if (w <= cap) {
      if (line > 0) lines++;
      line = w;
    } else {
      if (line > 0) lines++;
      line = 0;
      for (const char of word) {
        const c = visualTextWidth(char);
        if (line + c > cap) {
          widest = Math.max(widest, line);
          lines++;
          line = 0;
        }
        line += c;
      }
    }
    widest = Math.max(widest, line);
  }
  return { width: Math.min(cap, widest), lines };
}

/** Size of a connection label cluster, or `undefined` when the edge shows none. */
export function estimateLabelCluster(
  data: EstimateLabel,
  groupSize = 1,
): EstimateSize | undefined {
  const kindGlyph = data.kind === "access" || data.kind === "control";
  // DG-234: an `overview` flow draws one caps token and no chip or schedule (`clusterParts`).
  const overview = data.labelMode === "overview";
  const secureGlyph =
    !overview && data.secure !== undefined && data.secure !== "none";
  const protocolGlyph =
    !overview &&
    (Boolean(data.protocolCatalog || data.protocolComponent) || secureGlyph);
  const hasStory = data.walkthrough
    ? data.walkthrough.length > 0
    : data.step !== undefined;
  const hasLabel = overview
    ? Boolean(data.protocol || data.label)
    : Boolean(data.label) && !hasStory;
  const hasPill = !overview && (protocolGlyph || Boolean(data.protocol));
  const hasMeta = !overview && Boolean(data.schedule);
  if (!hasLabel && !kindGlyph && !hasPill && !hasMeta) return undefined;

  const count = groupSize > 1 ? visualTextWidth(`×${groupSize}`) : 0;

  // Label row: glyph, text and (without a pill) the group count, wrapped at the cap.
  const parts: number[] = [];
  if (kindGlyph) parts.push(GLYPH);
  let lines = 1;
  const budget = hasLabel ? labelBudget(data) : undefined;
  if (budget?.mode === "short") {
    parts.push(Math.max(...budget.lines.map(visualTextWidth)));
    lines = budget.lines.length;
  } else if (budget?.mode === "numbered") {
    parts.push(LABEL_INDEX_SIZE);
  } else if (hasLabel) {
    const wrapped = wrap(data.label!, LABEL_CAP);
    parts.push(wrapped.width);
    lines = wrapped.lines;
  }
  if (!hasPill && count) parts.push(count);
  const label =
    parts.length > 0
      ? {
          width: Math.min(LABEL_CAP, sum(parts, GAP_GLYPH)),
          height: lines * LINE,
        }
      : { width: 0, height: 0 };

  // Head row: the protocol chip, with the group count in front.
  let pill = { width: 0, height: 0 };
  if (hasPill) {
    const chip: number[] = [];
    if (protocolGlyph) chip.push(GLYPH);
    if (data.protocol) chip.push(visualTextWidth(data.protocol));
    const inner: number[] = [];
    if (count) inner.push(count);
    if (chip.length > 0) inner.push(sum(chip, GAP_GLYPH));
    pill = { width: sum(inner, PILL_GAP) + PILL_PAD, height: PILL_HEIGHT };
  }

  const meta = hasMeta
    ? { width: visualTextWidth(data.schedule!), height: META_LINE }
    : { width: 0, height: 0 };

  const width = Math.max(label.width, pill.width, meta.width);
  // The grid is `[1fr auto 1fr]`: the outer rows are equal, so both take the taller one.
  const outer = Math.max(label.height, meta.height);
  return { width, height: outer * 2 + pill.height + ROW_GAP * 2 };
}

/** Each node with `width`, `height` and `measured` set from `estimateNodeSize`. */
export function sizeNodesEstimated<T extends EstimateNode>(
  nodes: readonly T[],
): (T & { width: number; height: number; measured: EstimateSize })[] {
  return nodes.map((node) => {
    const { width, height } = estimateNodeSize(node);
    return { ...node, width, height, measured: { width, height } };
  });
}
