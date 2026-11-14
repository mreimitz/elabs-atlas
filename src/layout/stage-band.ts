/**
 * DG-233 — the root stages band: where its chevrons sit, from the laid-out nodes alone (each
 * top-level node or zone carries its `rootStage`, compile-arch.ts). The one geometry behind
 * the canvas and viewer layer (`stage-band-layer.tsx`), the fit and export box
 * (`fit-padding.ts` `layoutInk`), the layout sketch and the layout report. React-free, pure.
 *
 * Columns lie along the main flow (x in LR, y in TB). A column with members spans them; the
 * gap between two columns is split evenly between them and the empty columns between them, so
 * the columns tile the band with no gap; an empty first or last column takes
 * `EMPTY_STAGE_LENGTH` before or after the content. The band lies before the content across
 * the flow (above it in LR, left of it in TB), `STAGE_BAND_GAP` away from it.
 */
import type { Edge, Node } from "../compat/flow";
import type { RootStageData } from "../spec/dialect/stages";
import type { LayoutAdvisory } from "./layout-advisories";

/** The band's thickness across the flow: one chevron row in LR, a label column in TB. */
export const STAGE_BAND_THICKNESS = { LR: 40, TB: 132 } as const;
/** Room between the band and the content. */
export const STAGE_BAND_GAP = 28;
/** Room before the first column's content and after the last's. */
export const STAGE_EDGE_PAD = 24;
/** The length along the flow of an empty first or last column. */
export const EMPTY_STAGE_LENGTH = 120;
/** How deep a chevron's point and notch are along the flow. */
export const STAGE_CHEVRON_TIP = 14;

export interface StageBandRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StageBandColumn {
  label: string;
  /** Start and end along the flow (flow units). */
  start: number;
  end: number;
  /** The top-level ids that sit in this column. */
  members: string[];
}

export interface StageBand {
  direction: "LR" | "TB";
  box: StageBandRect;
  columns: StageBandColumn[];
}

const sizeOf = (node: Node) => ({
  width: node.width ?? node.measured?.width ?? 0,
  height: node.height ?? node.measured?.height ?? 0,
});

function rootStageOf(node: Node): RootStageData | undefined {
  const value = (node.data as { rootStage?: unknown } | undefined)?.rootStage;
  if (typeof value !== "object" || value === null) return undefined;
  const { column, labels } = value as { column?: unknown; labels?: unknown };
  return typeof column === "number" && Array.isArray(labels)
    ? (value as RootStageData)
    : undefined;
}

/**
 * The band of `nodes` (top-level positions absolute), or undefined without root stages. The
 * axis follows the compiled direction, or `direction` when the layout ran in another one
 * (`layout_report`, the sketch).
 */
export function stageBand(
  nodes: readonly Node[],
  direction?: "LR" | "TB",
): StageBand | undefined {
  const top = nodes.filter((n) => n.parentId === undefined && !n.hidden);
  let first: RootStageData | undefined;
  for (const node of top) first ??= rootStageOf(node);
  if (!first || !first.labels.length) return undefined;
  direction ??= first.direction === "TB" ? "TB" : "LR";
  const lr = direction === "LR";
  const count = first.labels.length;
  const spans: ({ lo: number; hi: number; members: string[] } | undefined)[] =
    Array.from({ length: count }, () => undefined);
  let acrossLo = Infinity;
  for (const node of top) {
    const { width, height } = sizeOf(node);
    acrossLo = Math.min(acrossLo, lr ? node.position.y : node.position.x);
    const stage = rootStageOf(node);
    if (!stage || stage.column < 0 || stage.column >= count) continue;
    const lo = lr ? node.position.x : node.position.y;
    const hi = lo + (lr ? width : height);
    const span = spans[stage.column];
    if (span) {
      span.lo = Math.min(span.lo, lo);
      span.hi = Math.max(span.hi, hi);
      span.members.push(node.id);
    } else spans[stage.column] = { lo, hi, members: [node.id] };
  }
  const filled = spans.map((span, i) => (span ? i : -1)).filter((i) => i >= 0);
  if (!filled.length) return undefined;
  // Boundaries: bound[c] is where column c starts, bound[c + 1] where it ends.
  const bound: number[] = Array.from({ length: count + 1 }, () => 0);
  const firstFilled = filled[0]!;
  const lastFilled = filled.at(-1)!;
  bound[firstFilled] = spans[firstFilled]!.lo - STAGE_EDGE_PAD;
  for (let c = firstFilled - 1; c >= 0; c--)
    bound[c] = bound[c + 1]! - EMPTY_STAGE_LENGTH;
  bound[lastFilled + 1] = spans[lastFilled]!.hi + STAGE_EDGE_PAD;
  for (let c = lastFilled + 1; c < count; c++)
    bound[c + 1] = bound[c]! + EMPTY_STAGE_LENGTH;
  for (let k = 0; k + 1 < filled.length; k++) {
    const a = filled[k]!;
    const b = filled[k + 1]!;
    const from = spans[a]!.hi;
    const to = spans[b]!.lo;
    // b - a boundaries (a's end … b's start) split the gap evenly.
    const parts = b - a + 1;
    for (let i = 1; i <= b - a; i++)
      bound[a + i] = from + ((to - from) * i) / parts;
  }
  const columns = first.labels.map((label, c) => ({
    label,
    start: bound[c]!,
    end: bound[c + 1]!,
    members: spans[c]?.members ?? [],
  }));
  const thickness = STAGE_BAND_THICKNESS[direction];
  const across = acrossLo - STAGE_BAND_GAP - thickness;
  const start = bound[0]!;
  const length = bound[count]! - start;
  return {
    direction,
    columns,
    box: lr
      ? { x: start, y: across, width: length, height: thickness }
      : { x: across, y: start, width: thickness, height: length },
  };
}

/**
 * One chevron's outline in band-local coordinates (the band box's top-left at 0,0): an arrow
 * shape pointing along the flow, the first one flat at its start.
 */
export function chevronPoints(
  band: StageBand,
  index: number,
): [number, number][] {
  const column = band.columns[index]!;
  const origin = band.direction === "LR" ? band.box.x : band.box.y;
  const a = column.start - origin;
  const b = column.end - origin;
  const tip = Math.min(STAGE_CHEVRON_TIP, (b - a) / 3);
  const t = band.direction === "LR" ? band.box.height : band.box.width;
  const notch = index === 0 ? 0 : tip;
  // Along the flow (u) and across it (v); LR maps u→x, TB maps u→y.
  const uv: [number, number][] = [
    [a, 0],
    [b - tip, 0],
    [b, t / 2],
    [b - tip, t],
    [a, t],
    [a + notch, t / 2],
  ];
  return band.direction === "LR" ? uv : uv.map(([u, v]) => [v, u]);
}

/**
 * `layout_report` advisory `stages.unmet` (info): a flow between two top-level elements (a
 * flow between descendants counts for their top-level elements) whose source column lies after
 * its target's, where one end's stage is written, so the written stage contradicts the flow
 * order. A flow that closes a cycle (found depth first, in edge order) is left out, as the
 * column inference leaves it out (`resolveRootStages`). The patch moves the written end: the
 * target to the source's column, else the source to the target's; a name under named stages,
 * a number from 1 under a count.
 */
export function stagesUnmet(
  nodes: readonly Node[],
  edges: readonly Edge[],
): LayoutAdvisory[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const topOf = (id: string): Node | undefined => {
    let at = byId.get(id);
    for (let guard = 0; at?.parentId !== undefined && guard < 64; guard++)
      at = byId.get(at.parentId);
    return at && at.parentId === undefined && rootStageOf(at) ? at : undefined;
  };
  const lifted: { from: Node; to: Node }[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const from = topOf(edge.source);
    const to = topOf(edge.target);
    if (!from || !to || from === to) continue;
    const key = `${from.id}\u0000${to.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lifted.push({ from, to });
  }
  const out = new Map<string, { to: string; index: number }[]>();
  lifted.forEach(({ from, to }, index) =>
    out.set(from.id, [...(out.get(from.id) ?? []), { to: to.id, index }]),
  );
  const back = new Set<number>();
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const { to, index } of out.get(id) ?? []) {
      const s = state.get(to);
      if (s === 1) back.add(index);
      else if (s === undefined) visit(to);
    }
    state.set(id, 2);
  };
  for (const node of nodes)
    if (node.parentId === undefined && !state.has(node.id)) visit(node.id);
  const found: LayoutAdvisory[] = [];
  const reported = new Set<string>();
  lifted.forEach(({ from, to }, index) => {
    if (back.has(index)) return;
    const a = rootStageOf(from)!;
    const b = rootStageOf(to)!;
    if (a.column <= b.column || (!a.written && !b.written)) return;
    const [fix, column] = b.written ? [to, a.column] : [from, b.column];
    if (reported.has(fix.id)) return;
    reported.add(fix.id);
    const named = (fix.data as { rootStage: RootStageData }).rootStage.labels;
    const counted = named.every((label, i) => label === `${i + 1}`);
    const label = (c: number) => named[c] ?? `${c + 1}`;
    found.push({
      id: `stages.unmet:${fix.id}`,
      rule: "stages.unmet",
      severity: "info",
      target: fix.id,
      message: `\`${from.id}\` (stage ${label(a.column)}) flows into \`${to.id}\` (stage ${label(b.column)}), an earlier stage: the written stage of \`${fix.id}\` contradicts the flow order; ${label(column)} keeps it.`,
      patch: [
        {
          op: "set",
          target: fix.id,
          key: "stage",
          value: counted ? column + 1 : label(column),
        },
      ],
    });
  });
  return found;
}

/** The width of one label character at the band's 12 px semibold type (an estimate). */
export const STAGE_LABEL_CHAR = 7;
/** The clear space between a stage label and its chevron's sides. */
const STAGE_LABEL_PAD = 12;
/** Lines a TB chevron holds; an LR chevron holds one. */
const TB_LABEL_LINES = 3;

/**
 * A stage label as the lines its chevron holds. TB wraps it at word breaks into the chevron's
 * width across (`STAGE_BAND_THICKNESS.TB`), up to three lines; LR keeps one line along the
 * chevron, less its point and notch. Whatever still does not fit ends in "…"; the layer gives
 * the full label as the chevron's SVG title.
 */
export function stageLabelLines(band: StageBand, index: number): string[] {
  const column = band.columns[index]!;
  const tb = band.direction === "TB";
  const room = tb
    ? STAGE_BAND_THICKNESS.TB - 2 * STAGE_LABEL_PAD
    : column.end - column.start - 2 * STAGE_CHEVRON_TIP - 2 * STAGE_LABEL_PAD;
  const chars = Math.max(2, Math.floor(room / STAGE_LABEL_CHAR));
  const most = tb ? TB_LABEL_LINES : 1;
  const words = column.label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (tb && last !== undefined && `${last} ${word}`.length <= chars) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else if (!tb && last !== undefined) lines[0] = `${last} ${word}`;
    else lines.push(word);
  }
  const cut = lines.length > most;
  const kept = lines.slice(0, most);
  const clip = (line: string) => `${line.slice(0, chars - 1).trimEnd()}…`;
  return kept.map((line, i) =>
    line.length > chars || (cut && i === kept.length - 1) ? clip(line) : line,
  );
}
