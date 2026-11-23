/**
 * DG-92 S2 — the `sequence` layout family: a deterministic two-axis grid, not ELK (elkjs has no
 * sequence algorithm, RS-08 section 4). Contract: src/spec/flow-spec/sequence.ts.
 *
 * - x: participants in column order (`data.order`: authored, else first appearance). The gap
 *   between two neighbouring lifelines holds both headers and, for every message that crosses
 *   it, the label box (a message across several gaps shares the deficit between them). A self
 *   message reserves its loop and label right of its lifeline; a side note reserves its width.
 * - y: one row band per drawn message, cumulative. Fragment tabs, branch separators, fragment
 *   closing padding and note bands are gaps between row bands, never inside one.
 * - Activations come from `SequenceCompileView.activations`; arrows end on the bar edge.
 * - A long sequence is cut into sheets only between rows; each continuation reserves a band
 *   (`headerHeight`) at its top for the repeated headers, inside the drawing.
 *
 * `layoutSequence` is pure and deterministic (no clock, no DOM). Text widths come from the
 * `SeqTextMeasure` it is given: `probeMeasure` (the shared offscreen probe, in the browser) or
 * `estimateMeasure` (a per-character estimate, in Node and wherever the probe has no DOM).
 * Registration is not done here: `sequenceFamily` is exported and S4a registers it when
 * `IMPLEMENTED_KINDS` gains "sequence".
 */
import type { Edge, Node } from "../../compat/flow";
import { sequenceActivations } from "../../spec/compile/compile-sequence";
import {
  SEQ_FRAGMENT_TYPE,
  SEQ_MESSAGE_TYPE,
  SEQ_NOTE_TYPE,
  SEQ_PARTICIPANT_TYPE,
  type SeqActivationGeometry,
  type SeqFragmentData,
  type SeqFragmentGeometry,
  type SeqMessageData,
  type SeqMessageGeometry,
  type SeqNoteData,
  type SeqNoteGeometry,
  type SeqParticipantData,
  type SeqParticipantGeometry,
  type SeqPoint,
  type SeqRect,
  type SeqSheetGeometry,
  type SequenceCompileView,
  type SequenceLayout,
} from "../../spec/flow-spec/sequence";
import type { MessageKind } from "../../spec/dialect/types";
import { SEQ_Z } from "../../nodes/sequence/sequence-data"; // stacking order, one table
import type { DiagramLayoutResult } from "../layout-from-spec";
import { measureProbe } from "../measure-probe";
import {
  estimateTextWidth,
  greedyWrap,
  probeTextMeasure,
  textWidthKey,
} from "../text-measure";
import type { LayoutFamily, LayoutProbe, LayoutScene, SizeMap } from "./index";

// ── Constants (CSS px at zoom 1) ─────────────────────────────────────────────────────

export const SEQ_METRICS = {
  /** Room around the drawing. */
  MARGIN: 32,
  HEADER_TOP: 24,
  HEADER_H: 56,
  HEADER_MIN_W: 128,
  HEADER_MAX_W: 240,
  /** Header chrome around the title: glyph and padding. */
  HEADER_CHROME: 60,
  /** DG-116: a frame's room inside a header: side padding and border (`px-3`), and below it. */
  FRAME_SIDE: 26,
  FRAME_BELOW: 10,
  /** DG-116: the expand toggle in the title row of a header with a `ws/` ref (`icon-sm`, gap). */
  FRAME_TOGGLE: 36,
  /** Clear space between two neighbouring headers. */
  HEADER_GAP: 24,
  /** Space between the headers and the first row band. */
  TOP_GAP: 16,
  /** Label text wraps at this width (the chips are added after it). */
  LABEL_MAX: 200,
  LINE_H: 16,
  CHIP_H: 20,
  /** Label box padding (total, both axes). */
  LABEL_PAD: 8,
  /** Space between a label box and its arrow line, and above the box. */
  LABEL_GAP: 6,
  /** Arrow clearance below the line in a row band. */
  ROW_TAIL: 16,
  MIN_ROW_H: 40,
  /** A message with no label: the line sits this far below the row top. */
  BARE_Y: 20,
  LOOP_W: 28,
  LOOP_H: 28,
  /** Clear space a self message keeps between its label and the next lifeline's bar. */
  SELF_CLEAR: 12,
  BAR_W: 10,
  /** Each nesting level shifts the bar right by this much. */
  BAR_STEP: 6,
  /** A bar extends this far above and below the arrows it spans. */
  BAR_PAD: 6,
  BAR_MIN_H: 12,
  DESTROY_HALF: 7,
  TAB_H: 22,
  /** Gap below a tab line before the next nested tab or the first row. */
  START_GAP: 4,
  SEP_H: 24,
  /** Padding between a fragment's last row and its bottom edge, per fragment ending there. */
  END_PAD: 10,
  /** Fragment sides: past the outermost message point of a leaf, and per nesting level. */
  FRAG_PAD_X: 16,
  FRAG_INSET: 10,
  NOTE_MIN_W: 96,
  NOTE_MAX_W: 200,
  NOTE_OVER_MAX_W: 280,
  NOTE_PAD_X: 24,
  NOTE_LINE_H: 16,
  NOTE_PAD_Y: 16,
  NOTE_GAP: 8,
  /** Note beside a lifeline: gap to the lifeline, and the over-two overhang past the lifelines. */
  NOTE_SIDE_GAP: 16,
  NOTE_OVERHANG: 28,
  /** Lifelines run this far past the last row; then the bottom margin. */
  LIFE_TAIL: 20,
  /**
   * Export sheet budget: the height of one sheet's content before a break is looked for. 1600
   * css px is a landscape page at the usual 1000 to 1600 px width, and stays far below
   * `MAX_CANVAS_SIDE / 2` (8192 css px at the 2x export ratio, src/io/export.ts) so a sheet
   * exports at full resolution. Soft limit: the closing tail and the last row may exceed it.
   */
  SHEET_BUDGET: 1600,
  /** Repeated header band on a continuation sheet: the header card plus breathing room. */
  SHEET_HEADER_BAND: 72,
} as const;
const K = SEQ_METRICS;

// ── Text measurement ─────────────────────────────────────────────────────────────────

/** What a piece of text is set in. The probe classes follow the renderers' type roles. */
export type SeqTextRole = "title" | "label" | "mono" | "note" | "tab";

/** Width in px of `text` on one line. */
export type SeqTextMeasure = (role: SeqTextRole, text: string) => number;

const ROLE_BASE: Record<SeqTextRole, number> = {
  title: 7.4,
  label: 6.1,
  mono: 6.6,
  note: 6.1,
  tab: 6.6,
};
/** Deterministic per-character estimate (whole px, rounded up; src/layout/text-measure.ts). */
export const estimateMeasure: SeqTextMeasure = (role, text) =>
  estimateTextWidth(text, ROLE_BASE[role], role === "mono" || role === "tab");

const PROBE_CLASS: Record<SeqTextRole, string> = {
  title: "whitespace-pre text-body font-medium",
  label: "whitespace-pre text-caption",
  mono: "whitespace-pre font-mono text-code",
  note: "whitespace-pre text-caption",
  tab: "whitespace-pre font-mono text-code",
};

/** The browser's own metrics through the shared probe; the estimate where there is no DOM. */
export function probeMeasure(
  probe: LayoutProbe = measureProbe,
): SeqTextMeasure {
  return probeTextMeasure<SeqTextRole>(
    probe,
    "seq",
    (role) => PROBE_CLASS[role],
    estimateMeasure,
  );
}

/** Greedy word wrap; a word longer than `max` keeps its own line. */
function wrap(
  text: string,
  max: number,
  role: SeqTextRole,
  measure: SeqTextMeasure,
): { lines: string[]; widths: number[] } {
  return greedyWrap(text, max, (line) => measure(role, line));
}

// ── Input ────────────────────────────────────────────────────────────────────────────

/**
 * DG-92 S4a2 — how much of the sequence is drawn. `full` draws every message and the activation
 * bars. `compact` leaves out `return` messages and every activation bar: the remaining rows close
 * up, and a fragment that only spanned left-out rows is not drawn. A view option of the layout,
 * never a document edit; the file keeps every message.
 */
export type SequenceLens = "full" | "compact";

export interface SequenceLayoutOptions {
  lens?: SequenceLens;
}

/** The compiled scene as the family reads it; a `FlowSpec` and a React Flow scene both fit. */
export interface SequenceScene {
  nodes: readonly { id: string; type?: string; data?: unknown }[];
  edges: readonly {
    id: string;
    source: string;
    target: string;
    type?: string;
    data?: unknown;
  }[];
}

type Box = { w: number; h: number };
const bearing = (value: number) => Math.ceil(value);

// ── Layout ───────────────────────────────────────────────────────────────────────────

interface Msg {
  id: string;
  index: number;
  source: string;
  target: string;
  data: SeqMessageData;
  /** Label box (text, chips) when the message has one. */
  box?: Box;
}

function labelBox(
  data: SeqMessageData,
  measure: SeqTextMeasure,
): Box | undefined {
  const chips: number[] = [];
  if (data.protocol) chips.push(measure("mono", data.protocol) + 16);
  if (
    data.protocolCatalog ||
    data.protocolComponent ||
    (data.security && data.security !== "none")
  )
    chips.push(22);
  const text = data.label ?? "";
  if (!text && chips.length === 0) return undefined;
  const { lines, widths } = text
    ? wrap(text, K.LABEL_MAX, "label", measure)
    : { lines: [""], widths: [0] };
  const chipsW = chips.reduce((sum, c) => sum + c + 4, 0);
  const last = widths[widths.length - 1] ?? 0;
  const lastLine = chips.length ? last + (text ? 6 : 0) + chipsW : last;
  const rest = widths.slice(0, -1);
  const w = Math.max(lastLine, ...rest, 0) + K.LABEL_PAD;
  const h =
    (lines.length - 1) * K.LINE_H +
    (chips.length ? K.CHIP_H : K.LINE_H) +
    K.LABEL_PAD / 2 +
    2;
  return { w: bearing(w), h };
}

function noteBox(data: SeqNoteData, measure: SeqTextMeasure): Box {
  const max =
    data.side === "over" && data.participants.length > 1
      ? K.NOTE_OVER_MAX_W
      : K.NOTE_MAX_W;
  const inner = max - K.NOTE_PAD_X;
  const { lines, widths } = wrap(data.text, inner, "note", measure);
  const widest = Math.max(...widths, 0);
  return {
    w: Math.max(K.NOTE_MIN_W, bearing(widest + K.NOTE_PAD_X)),
    h: lines.length * K.NOTE_LINE_H + K.NOTE_PAD_Y,
  };
}

const overlap = (a: SeqRect, b: SeqRect, tol = 0) =>
  a.x < b.x + b.width - tol &&
  b.x < a.x + a.width - tol &&
  a.y < b.y + b.height - tol &&
  b.y < a.y + a.height - tol;

/** Lay `scene` out. See the file header; the result's coordinates are absolute (zoom 1). */
export function layoutSequence(
  scene: SequenceScene,
  view: SequenceCompileView,
  measure: SeqTextMeasure = estimateMeasure,
  options: SequenceLayoutOptions = {},
): SequenceLayout {
  const compact = options.lens === "compact";
  /** The bars drawn: none in the compact lens. */
  const spans = compact ? [] : view.activations;
  // ── scene ──
  const dataOf = <T>(node: { data?: unknown }) => (node.data ?? {}) as T;
  const parts = scene.nodes
    .filter((n) => n.type === SEQ_PARTICIPANT_TYPE)
    .map((n) => ({ id: n.id, data: dataOf<SeqParticipantData>(n) }))
    .sort((a, b) => a.data.order - b.data.order);
  const col = new Map(parts.map((p, i) => [p.id, i]));
  const frags = scene.nodes
    .filter((n) => n.type === SEQ_FRAGMENT_TYPE)
    .map((n, scenePos) => ({
      id: n.id,
      scenePos,
      data: dataOf<SeqFragmentData>(n),
    }));
  const notes = scene.nodes
    .filter((n) => n.type === SEQ_NOTE_TYPE)
    .map((n) => ({ id: n.id, data: dataOf<SeqNoteData>(n) }));
  const msgs: Msg[] = scene.edges
    .filter(
      (e) =>
        e.type === SEQ_MESSAGE_TYPE &&
        col.has(e.source) &&
        col.has(e.target) &&
        !(compact && dataOf<SeqMessageData>(e).kind === "return"),
    )
    .map((e) => {
      const data = dataOf<SeqMessageData>(e);
      return {
        id: e.id,
        index: data.index,
        source: e.source,
        target: e.target,
        data,
        box: labelBox(data, measure),
      };
    })
    .sort((a, b) => a.index - b.index);
  const rowOf = new Map(msgs.map((m, r) => [m.index, r]));
  /** Last drawn row at or before message index `i` (-1: none). */
  const rowAtOrBefore = (i: number) => {
    let found = -1;
    msgs.forEach((m, r) => {
      if (m.index <= i) found = r;
    });
    return found;
  };
  /** First drawn row at or after message index `i` (msgs.length: none). */
  const rowAtOrAfter = (i: number) => {
    const found = msgs.findIndex((m) => m.index >= i);
    return found < 0 ? msgs.length : found;
  };

  // ── headers ──
  const headerW = parts.map((p) =>
    Math.max(
      Math.min(
        K.HEADER_MAX_W,
        Math.max(
          K.HEADER_MIN_W,
          measure("title", p.data.title) +
            K.HEADER_CHROME +
            // DG-116: a `ws/` ref's expand toggle sits in the title row.
            (p.data.ref?.startsWith("ws/") ? K.FRAME_TOGGLE : 0),
        ),
      ),
      // DG-116: a frame widens its column (the title keeps its cap).
      p.data.frame ? p.data.frame.width + K.FRAME_SIDE : 0,
    ),
  );
  // DG-116: a frame hangs below the title row inside the header; the lifeline starts under it,
  // and the first row starts under the tallest header, so every message sits on a lifeline.
  const headerH = parts.map((p) =>
    p.data.frame
      ? K.HEADER_H + p.data.frame.height + K.FRAME_BELOW
      : K.HEADER_H,
  );
  const tallest = Math.max(
    K.HEADER_H,
    ...parts.map((p, i) =>
      p.data.createdAt === undefined ? headerH[i]! : K.HEADER_H,
    ),
  );

  // ── x: gaps between neighbouring lifelines ──
  const n = parts.length;
  const gaps = Array.from({ length: Math.max(0, n - 1) }, (_, i) =>
    Math.ceil((headerW[i]! + headerW[i + 1]!) / 2 + K.HEADER_GAP),
  );
  type Need = { a: number; b: number; need: number };
  const needs: Need[] = [];
  for (const m of msgs) {
    const a = col.get(m.source)!;
    const b = col.get(m.target)!;
    const w = m.box?.w ?? 0;
    if (a === b) {
      if (a + 1 < n) {
        const own = spans.find(
          (s) =>
            s.participant === m.source &&
            s.from === m.index &&
            s.to === m.index,
        );
        const neighbourOpen = spans.some(
          (s) =>
            s.participant === parts[a + 1]!.id &&
            s.from <= m.index &&
            m.index <= s.to,
        );
        // bar offset of the self bar, loop, label, clear space, the next bar's left half
        const reach =
          K.BAR_W / 2 +
          (own?.depth ?? 0) * K.BAR_STEP +
          K.LOOP_W +
          6 +
          w +
          K.SELF_CLEAR +
          (neighbourOpen ? K.BAR_W / 2 : 0);
        needs.push({ a, b: a + 1, need: Math.ceil(reach) });
      }
    } else if (w > 0) {
      // A create arrow ends at the created header's near edge, not at its lifeline.
      const created = m.data.kind === "create" ? Math.ceil(headerW[b]! / 2) : 0;
      needs.push({
        a: Math.min(a, b),
        b: Math.max(a, b),
        need: w + 40 + created,
      });
    }
  }
  const noteBoxes = notes.map((nt) => noteBox(nt.data, measure));
  notes.forEach((nt, i) => {
    const c = col.get(nt.data.participants[0] ?? "");
    if (c === undefined) return;
    const w = noteBoxes[i]!.w + K.NOTE_SIDE_GAP + 8;
    if (nt.data.side === "right" && c + 1 < n)
      needs.push({ a: c, b: c + 1, need: w });
    if (nt.data.side === "left" && c > 0)
      needs.push({ a: c - 1, b: c, need: w });
  });
  needs.sort((p, q) => p.b - p.a - (q.b - q.a) || p.a - q.a);
  for (const { a, b, need } of needs) {
    let sum = 0;
    for (let i = a; i < b; i++) sum += gaps[i]!;
    if (sum >= need) continue;
    const share = Math.ceil((need - sum) / (b - a));
    for (let i = a; i < b; i++) gaps[i]! += share;
  }
  const cx: number[] = [];
  parts.forEach((_, i) => cx.push(i === 0 ? 0 : cx[i - 1]! + gaps[i - 1]!));
  const columnWidth = parts.map((_, i) => {
    const near = [gaps[i - 1], gaps[i]].filter(
      (g): g is number => g !== undefined,
    );
    // An outer column has a neighbour on one side only; its box stays as wide as its header so
    // it never reaches past the drawing's margin.
    return Math.max(
      headerW[i]!,
      near.length === 2 ? Math.min(...near) : headerW[i]!,
    );
  });

  // ── y: rows, gaps, sheets ──
  const fragRange = frags.map((f) => ({
    first: rowAtOrAfter(f.data.from),
    last: rowAtOrBefore(f.data.to),
  }));
  const fragLive = frags.map(
    (_, i) => fragRange[i]!.first <= fragRange[i]!.last,
  );
  const byDepthAsc = (a: number, b: number) =>
    frags[a]!.data.depth - frags[b]!.data.depth || a - b;
  const byDepthDesc = (a: number, b: number) =>
    frags[b]!.data.depth - frags[a]!.data.depth || b - a;
  const startsAt = (r: number) =>
    frags
      .map((_, i) => i)
      .filter((i) => fragLive[i] && fragRange[i]!.first === r)
      .sort(byDepthAsc);
  const endsAt = (r: number) =>
    frags
      .map((_, i) => i)
      .filter((i) => fragLive[i] && fragRange[i]!.last === r)
      .sort(byDepthDesc);
  const sepsAt = (r: number) => {
    const out: { frag: number; branch: number }[] = [];
    frags.forEach((f, i) => {
      if (!fragLive[i]) return;
      f.data.branches.forEach((b, branch) => {
        if (
          Math.max(rowAtOrAfter(b.at), fragRange[i]!.first + 1) === r &&
          r <= fragRange[i]!.last
        )
          out.push({ frag: i, branch });
      });
    });
    return out.sort(
      (p, q) => byDepthAsc(p.frag, q.frag) || p.branch - q.branch,
    );
  };
  /** Notes by the drawn row they follow (-1: above the first row). */
  const notesAfter = (r: number) =>
    notes
      .map((nt, i) => ({ nt, i }))
      .filter(({ nt }) =>
        r === -1
          ? nt.data.after === undefined || rowAtOrBefore(nt.data.after) === -1
          : nt.data.after !== undefined && rowAtOrBefore(nt.data.after) === r,
      )
      .map(({ i }) => i);
  const notesH = (r: number) =>
    notesAfter(r).reduce((s, i) => s + noteBoxes[i]!.h + K.NOTE_GAP, 0);

  const lifelineTop0 = K.HEADER_TOP + tallest;
  let cursor = lifelineTop0 + K.TOP_GAP;
  const noteY = new Map<number, number>();
  const placeNotes = (r: number) => {
    for (const i of notesAfter(r)) {
      noteY.set(i, cursor);
      cursor += noteBoxes[i]!.h + K.NOTE_GAP;
    }
  };
  placeNotes(-1);

  const rows: {
    top: number;
    bottom: number;
    y: number;
    loopTop?: number;
    labelTop?: number;
    sheet: number;
  }[] = [];
  const fragTop = new Map<number, number>();
  const fragBottom = new Map<number, number>();
  const sepY = new Map<string, number>();
  const sheets: SeqSheetGeometry[] = [];
  let sheetTop = 0;
  let sheetFirst = -1;
  let rowsOnSheet = 0;

  msgs.forEach((m, r) => {
    const lh = m.box?.h ?? 0;
    const self = m.data.kind === "self";
    const create = m.data.kind === "create";
    const starts = startsAt(r);
    const seps = sepsAt(r);
    let bandH: number;
    let yOff: number;
    if (self) {
      const inner = Math.max(K.LOOP_H, lh);
      bandH = 8 + inner + 8;
      yOff = 8 + (inner - K.LOOP_H) / 2;
    } else {
      yOff = lh > 0 ? K.LABEL_GAP + lh + K.LABEL_GAP : K.BARE_Y;
      if (create) yOff = Math.max(yOff, K.HEADER_H / 2 + 6);
      bandH = Math.max(
        K.MIN_ROW_H,
        yOff + (create ? K.HEADER_H / 2 + 6 : K.ROW_TAIL),
      );
    }
    const unit =
      seps.length * K.SEP_H +
      starts.length * (K.TAB_H + K.START_GAP) +
      bandH +
      endsAt(r).length * K.END_PAD +
      notesH(r);
    if (rowsOnSheet > 0 && cursor + unit > sheetTop + K.SHEET_BUDGET) {
      sheets.push({
        index: sheets.length,
        top: sheetTop,
        bottom: cursor,
        firstMessage: sheetFirst,
        lastMessage: msgs[r - 1]!.index,
        headerHeight: sheets.length === 0 ? 0 : K.SHEET_HEADER_BAND,
      });
      sheetTop = cursor;
      cursor += K.SHEET_HEADER_BAND;
      sheetFirst = -1;
      rowsOnSheet = 0;
    }
    for (const s of seps) {
      sepY.set(`${s.frag}:${s.branch}`, cursor);
      cursor += K.SEP_H;
    }
    for (const f of starts) {
      fragTop.set(f, cursor);
      cursor += K.TAB_H + K.START_GAP;
    }
    const top = cursor;
    rows.push({
      top,
      bottom: top + bandH,
      y: top + yOff,
      ...(self && {
        loopTop: top + yOff,
        labelTop: top + 8 + (Math.max(K.LOOP_H, lh) - lh) / 2,
      }),
      sheet: sheets.length,
    });
    if (sheetFirst === -1) sheetFirst = m.index;
    rowsOnSheet++;
    cursor = top + bandH;
    endsAt(r).forEach((f, j) =>
      fragBottom.set(f, cursor + (j + 1) * K.END_PAD),
    );
    cursor += endsAt(r).length * K.END_PAD;
    placeNotes(r);
  });
  if (msgs.length === 0) cursor += K.MIN_ROW_H;
  const lifeEnd = cursor + K.LIFE_TAIL;
  const height = lifeEnd + K.MARGIN;
  sheets.push({
    index: sheets.length,
    top: sheetTop,
    bottom: height,
    firstMessage: sheetFirst,
    lastMessage: msgs.length ? msgs[msgs.length - 1]!.index : -1,
    headerHeight: sheets.length === 0 ? 0 : K.SHEET_HEADER_BAND,
  });

  // ── participants ──
  const yOfIndex = (index: number) => rows[rowOf.get(index) ?? -1]?.y;
  const headers = parts.map((p, i) => {
    const w = headerW[i]!;
    const created =
      p.data.createdAt !== undefined ? yOfIndex(p.data.createdAt) : undefined;
    const y = created !== undefined ? created - K.HEADER_H / 2 : K.HEADER_TOP;
    return {
      x: cx[i]! - w / 2,
      y,
      width: w,
      height: headerH[i]!,
    } satisfies SeqRect;
  });
  const participants: SeqParticipantGeometry[] = parts.map((p, i) => {
    const header = headers[i]!;
    const destroyY =
      p.data.destroyedAt !== undefined
        ? yOfIndex(p.data.destroyedAt)
        : undefined;
    const lifelineTop = header.y + header.height;
    const end = destroyY ?? lifeEnd;
    return {
      id: p.id,
      order: p.data.order,
      x: cx[i]!,
      columnWidth: columnWidth[i]!,
      header,
      lifelineTop,
      lifelineHeight: Math.max(0, end - lifelineTop),
      ...(destroyY !== undefined && { destroyY }),
    };
  });
  const partIndex = new Map(parts.map((p, i) => [p.id, i]));

  // ── activation bars ──
  const kindAt = new Map(
    msgs.map((m) => [m.index, m.data.kind] as [number, MessageKind]),
  );
  const bars: SeqActivationGeometry[] = spans.map((span) => {
    const i = partIndex.get(span.participant) ?? 0;
    const x = cx[i]! - K.BAR_W / 2 + span.depth * K.BAR_STEP;
    const fromRow = rows[rowOf.get(span.from) ?? -1];
    const toRow = rows[rowOf.get(span.to) ?? -1];
    const base = {
      participant: span.participant,
      depth: span.depth,
      from: span.from,
      to: span.to,
    };
    if (!fromRow || !toRow) {
      return {
        ...base,
        rect: {
          x,
          y: participants[i]!.lifelineTop,
          width: K.BAR_W,
          height: K.BAR_MIN_H,
        },
      };
    }
    if (
      span.from === span.to &&
      kindAt.get(span.from) === "self" &&
      fromRow.loopTop !== undefined
    ) {
      return {
        ...base,
        rect: { x, y: fromRow.loopTop, width: K.BAR_W, height: K.LOOP_H },
      };
    }
    const created = kindAt.get(span.from) === "create";
    const top = created ? participants[i]!.lifelineTop : fromRow.y - K.BAR_PAD;
    const destroyed =
      kindAt.get(span.to) === "destroy" &&
      participants[i]!.destroyY === toRow.y;
    const bottom = destroyed ? toRow.y : toRow.y + K.BAR_PAD;
    return {
      ...base,
      rect: {
        x,
        y: top,
        width: K.BAR_W,
        height: Math.max(K.BAR_MIN_H, bottom - top),
      },
    };
  });
  const barsOf = (id: string) => bars.filter((b) => b.participant === id);

  // ── messages ──
  const geoOf = new Map<string, SeqMessageGeometry>();
  const messages: SeqMessageGeometry[] = msgs.map((m, r) => {
    const row = rows[r]!;
    const a = col.get(m.source)!;
    const b = col.get(m.target)!;
    const self = a === b;
    const dir = b >= a ? 1 : -1;
    const lh = m.box?.h ?? 0;
    const edge = (
      side: 1 | -1,
      bar: SeqActivationGeometry | undefined,
      i: number,
    ) =>
      bar ? (side === 1 ? bar.rect.x + bar.rect.width : bar.rect.x) : cx[i]!;
    const covering = (id: string) =>
      barsOf(id)
        .filter((s) => s.from <= m.index && m.index <= s.to)
        .sort((p, q) => q.depth - p.depth)[0];
    let points: SeqPoint[];
    let loop: SeqMessageGeometry["loop"];
    let labelBox: SeqRect | undefined;
    if (self) {
      const own = barsOf(m.source).find(
        (s) => s.from === m.index && s.to === m.index,
      );
      const x0 = own ? own.rect.x + own.rect.width : cx[a]!;
      const y0 = row.loopTop ?? row.y;
      points = [
        { x: x0, y: y0 },
        { x: x0 + K.LOOP_W, y: y0 },
        { x: x0 + K.LOOP_W, y: y0 + K.LOOP_H },
        { x: x0, y: y0 + K.LOOP_H },
      ];
      loop = { width: K.LOOP_W, height: K.LOOP_H };
      if (m.box)
        labelBox = {
          x: x0 + K.LOOP_W + 6,
          y: row.labelTop ?? y0,
          width: m.box.w,
          height: lh,
        };
    } else {
      const opened = barsOf(m.target).find((s) => s.from === m.index);
      const closing = bars.find(
        (s, k) => s.participant === m.source && spans[k]?.closedBy === m.index,
      );
      const fromBar =
        m.data.kind === "return"
          ? (closing ?? covering(m.source))
          : covering(m.source);
      const toBar =
        m.data.kind === "sync" || m.data.kind === "create"
          ? (opened ?? covering(m.target))
          : covering(m.target);
      let x1 = edge(dir as 1 | -1, fromBar, a);
      let x2 = edge(-dir as 1 | -1, toBar, b);
      if (m.data.kind === "create")
        x2 = dir === 1 ? headers[b]!.x : headers[b]!.x + headers[b]!.width;
      if (m.data.kind === "destroy") x2 = cx[b]! - dir * K.DESTROY_HALF;
      if (m.data.kind === "destroy" || m.data.kind === "create") x1 = x1 + 0;
      points = [
        { x: x1, y: row.y },
        { x: x2, y: row.y },
      ];
      if (m.box) {
        const mid = (x1 + x2) / 2;
        labelBox = {
          x: mid - m.box.w / 2,
          y: row.y - K.LABEL_GAP - lh,
          width: m.box.w,
          height: lh,
        };
      }
    }
    const geo: SeqMessageGeometry = {
      id: m.id,
      index: m.index,
      rowTop: row.top,
      rowBottom: row.bottom,
      y: row.loopTop ?? row.y,
      points,
      ...(loop && { loop }),
      ...(labelBox && { labelBox }),
      sheet: row.sheet,
    };
    geoOf.set(m.id, geo);
    return geo;
  });

  // ── fragments (children first for x, then scene order out) ──
  const tabW = frags.map((f) => measure("tab", f.data.type) + 20);
  const frameX: { left: number; right: number }[] = new Array(frags.length);
  for (let i = frags.length - 1; i >= 0; i--) {
    const f = frags[i]!;
    let left = Infinity;
    let right = -Infinity;
    messages.forEach((g, r) => {
      if (g.index < f.data.from || g.index > f.data.to) return;
      void r;
      for (const p of g.points) {
        left = Math.min(left, p.x - K.FRAG_PAD_X);
        right = Math.max(right, p.x + K.FRAG_PAD_X);
      }
      if (g.labelBox) {
        left = Math.min(left, g.labelBox.x - 8);
        right = Math.max(right, g.labelBox.x + g.labelBox.width + 8);
      }
    });
    // A participant created inside the frame draws its header there too.
    parts.forEach((q, k) => {
      const at = q.data.createdAt;
      if (at === undefined || at < f.data.from || at > f.data.to) return;
      left = Math.min(left, headers[k]!.x - K.FRAG_PAD_X / 2);
      right = Math.max(
        right,
        headers[k]!.x + headers[k]!.width + K.FRAG_PAD_X / 2,
      );
    });
    if (!Number.isFinite(left)) {
      const c = cx[0] ?? 0;
      left = c - K.FRAG_PAD_X;
      right = c + K.FRAG_PAD_X;
    }
    frags.forEach((c, j) => {
      if (c.data.parent !== f.id || (compact && !fragLive[j])) return;
      left = Math.min(left, frameX[j]!.left - K.FRAG_INSET);
      right = Math.max(right, frameX[j]!.right + K.FRAG_INSET);
    });
    const titleW = f.data.title ? measure("label", f.data.title) + 8 : 0;
    let minW = tabW[i]! + titleW + 24;
    for (const b of f.data.branches)
      if (b.title) minW = Math.max(minW, measure("label", b.title) + 32);
    right = Math.max(right, left + minW);
    frameX[i] = { left, right };
  }
  const fragments: SeqFragmentGeometry[] = [];
  frags.forEach((f, i) => {
    const live = fragLive[i]!;
    // Compact: a fragment that only spanned left-out rows is not drawn at all.
    if (compact && !live) return;
    const top = live ? (fragTop.get(i) ?? lifelineTop0) : lifelineTop0;
    const bottom = live ? (fragBottom.get(i) ?? top) : top;
    const rect: SeqRect = {
      x: frameX[i]!.left,
      y: top,
      width: frameX[i]!.right - frameX[i]!.left,
      height: bottom - top,
    };
    const startRow = live ? fragRange[i]!.first : 0;
    fragments.push({
      id: f.id,
      depth: f.data.depth,
      rect,
      tab: { x: rect.x, y: rect.y, width: tabW[i]!, height: K.TAB_H },
      ...(f.data.title && {
        titleAnchor: { x: rect.x + tabW[i]! + 8, y: rect.y + 4 },
      }),
      separators: f.data.branches.map((b, branch) => {
        const y = sepY.get(`${i}:${branch}`) ?? bottom;
        return {
          y,
          ...(b.title && { titleAnchor: { x: rect.x + 8, y: y + 4 } }),
        };
      }),
      sheet: rows[startRow]?.sheet ?? 0,
    });
  });

  // ── notes ──
  const noteGeos: SeqNoteGeometry[] = notes.map((nt, i) => {
    const box = noteBoxes[i]!;
    const ids = nt.data.participants.filter((id) => col.has(id));
    const cols = ids.map((id) => cx[col.get(id)!]!);
    const lo = Math.min(...cols);
    const hi = Math.max(...cols);
    let x: number;
    let width = box.w;
    if (nt.data.side === "left") x = lo - K.NOTE_SIDE_GAP - box.w;
    else if (nt.data.side === "right") x = hi + K.NOTE_SIDE_GAP;
    else {
      width = Math.max(box.w, hi - lo + 2 * K.NOTE_OVERHANG);
      x = (lo + hi) / 2 - width / 2;
    }
    const y = noteY.get(i) ?? lifelineTop0;
    const row = rowAtOrBefore(nt.data.after ?? -1);
    return {
      id: nt.id,
      rect: { x, y, width, height: box.h },
      sheet: rows[Math.max(0, row)]?.sheet ?? 0,
    };
  });

  // ── assemble, then shift so the leftmost thing sits at MARGIN ──
  const layout: SequenceLayout = {
    width: 0,
    height,
    participants,
    activations: bars,
    messages,
    fragments,
    notes: noteGeos,
    sheets,
  };
  let minX = Infinity;
  let maxX = -Infinity;
  const see = (x: number) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  };
  const seeRect = (r: SeqRect) => {
    see(r.x);
    see(r.x + r.width);
  };
  participants.forEach((p) => {
    seeRect(p.header);
    see(p.x - p.columnWidth / 2);
    see(p.x + p.columnWidth / 2);
  });
  bars.forEach((b) => seeRect(b.rect));
  messages.forEach((g) => {
    g.points.forEach((p) => see(p.x));
    if (g.labelBox) seeRect(g.labelBox);
  });
  fragments.forEach((f) => seeRect(f.rect));
  noteGeos.forEach((nt) => seeRect(nt.rect));
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
  }
  const dx = K.MARGIN - minX;
  shiftX(layout, dx);
  layout.width = Math.max(maxX + dx + K.MARGIN, 2 * K.MARGIN);
  return layout;
}

/** Move every x in `layout` by `dx` (in place). */
function shiftX(layout: SequenceLayout, dx: number): void {
  const rect = (r: SeqRect) => void (r.x += dx);
  const point = (p: SeqPoint) => void (p.x += dx);
  for (const p of layout.participants) {
    p.x += dx;
    rect(p.header);
  }
  for (const b of layout.activations) rect(b.rect);
  for (const g of layout.messages) {
    g.points.forEach(point);
    if (g.labelBox) rect(g.labelBox);
  }
  for (const f of layout.fragments) {
    rect(f.rect);
    rect(f.tab);
    if (f.titleAnchor) point(f.titleAnchor);
    for (const s of f.separators) if (s.titleAnchor) point(s.titleAnchor);
  }
  for (const nt of layout.notes) rect(nt.rect);
}

// ── Geometry check ───────────────────────────────────────────────────────────────────

export interface SequenceGeometryIssue {
  code:
    | "label-overlap"
    | "label-fragment-overlap"
    | "note-label-overlap"
    | "header-overlap"
    | "label-header-overlap"
    | "label-crosses-lifeline"
    | "box-outside-drawing"
    | "activation-gap";
  message: string;
  /** Ids of what collides (messages, fragments, notes, participants). */
  ids: string[];
}

/**
 * Overlaps and uncovered message ends in a laid-out sequence. A fragment's text areas are the
 * tab, the title band right of it, and each separator's band. Empty: nothing collides.
 */
export function checkSequenceGeometry(
  layout: SequenceLayout,
): SequenceGeometryIssue[] {
  const issues: SequenceGeometryIssue[] = [];
  const add = (
    code: SequenceGeometryIssue["code"],
    message: string,
    ...ids: string[]
  ) => issues.push({ code, message, ids });
  const labelled = layout.messages.filter((m) => m.labelBox);
  for (let i = 0; i < labelled.length; i++)
    for (let j = i + 1; j < labelled.length; j++)
      if (overlap(labelled[i]!.labelBox!, labelled[j]!.labelBox!))
        add(
          "label-overlap",
          `labels of ${labelled[i]!.id} and ${labelled[j]!.id} overlap`,
          labelled[i]!.id,
          labelled[j]!.id,
        );

  for (const f of layout.fragments) {
    const right = f.rect.x + f.rect.width;
    const areas: SeqRect[] = [f.tab];
    if (f.titleAnchor)
      areas.push({
        x: f.titleAnchor.x,
        y: f.rect.y,
        width: right - f.titleAnchor.x,
        height: SEQ_METRICS.TAB_H,
      });
    for (const s of f.separators)
      areas.push({
        x: s.titleAnchor ? s.titleAnchor.x : f.rect.x,
        y: s.y,
        width: s.titleAnchor ? right - s.titleAnchor.x : f.rect.width,
        height: s.titleAnchor ? SEQ_METRICS.SEP_H : 1,
      });
    for (const m of labelled)
      if (areas.some((a) => overlap(a, m.labelBox!)))
        add(
          "label-fragment-overlap",
          `label of ${m.id} overlaps text of ${f.id}`,
          m.id,
          f.id,
        );
  }

  for (const nt of layout.notes)
    for (const m of labelled)
      if (overlap(nt.rect, m.labelBox!))
        add(
          "note-label-overlap",
          `${nt.id} overlaps the label of ${m.id}`,
          nt.id,
          m.id,
        );

  const ps = layout.participants;
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++)
      if (overlap(ps[i]!.header, ps[j]!.header))
        add(
          "header-overlap",
          `headers of ${ps[i]!.id} and ${ps[j]!.id} overlap`,
          ps[i]!.id,
          ps[j]!.id,
        );

  // A label never sits on a participant header (a created header shares its arrow's row).
  for (const m of labelled)
    for (const q of ps)
      if (overlap(m.labelBox!, q.header))
        add(
          "label-header-overlap",
          `label of ${m.id} overlaps the header of ${q.id}`,
          m.id,
          q.id,
        );

  // A label never crosses a lifeline (or one of its bars) the message does not connect and its
  // arrow does not pass over. The owners of the ends are the nearest lifelines.
  for (const m of labelled) {
    const box = m.labelBox!;
    const xs = m.points.map((pt) => pt.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const nearest = (x: number) =>
      [...ps].sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0]?.id;
    const ends = new Set([
      nearest(m.points[0]!.x),
      nearest(m.points[m.points.length - 1]!.x),
    ]);
    for (const q of ps) {
      if (ends.has(q.id) || (q.x > lo && q.x < hi)) continue;
      const alive =
        box.y + box.height > q.lifelineTop &&
        box.y < q.lifelineTop + q.lifelineHeight;
      if (!alive) continue;
      const bars = layout.activations.filter(
        (b) => b.participant === q.id && overlap(b.rect, box),
      );
      if ((q.x > box.x && q.x < box.x + box.width) || bars.length > 0)
        add(
          "label-crosses-lifeline",
          `label of ${m.id} crosses the lifeline of ${q.id}`,
          m.id,
          q.id,
        );
    }
  }

  // Every participant node box lies inside the drawing, and the drawing keeps its margins.
  let minX = Infinity;
  let maxX = -Infinity;
  const see = (r: SeqRect) => {
    minX = Math.min(minX, r.x);
    maxX = Math.max(maxX, r.x + r.width);
  };
  for (const q of ps) {
    const box = {
      x: q.x - q.columnWidth / 2,
      y: q.header.y,
      width: q.columnWidth,
      height: q.lifelineTop + q.lifelineHeight - q.header.y,
    };
    see(box);
    see(q.header);
    if (
      box.x < 0 ||
      box.y < 0 ||
      box.x + box.width > layout.width ||
      box.y + box.height > layout.height
    )
      add("box-outside-drawing", `the box of ${q.id} leaves the drawing`, q.id);
  }
  for (const f of layout.fragments) see(f.rect);
  for (const nt of layout.notes) see(nt.rect);
  for (const b of layout.activations) see(b.rect);
  for (const m of layout.messages) {
    if (m.labelBox) see(m.labelBox);
    for (const pt of m.points) see({ x: pt.x, y: pt.y, width: 0, height: 0 });
  }
  if (Number.isFinite(minX)) {
    if (Math.abs(minX - SEQ_METRICS.MARGIN) > 0.51)
      add(
        "box-outside-drawing",
        `the left margin is ${minX}, not ${SEQ_METRICS.MARGIN}`,
      );
    if (layout.width - maxX < SEQ_METRICS.MARGIN - 0.51)
      add(
        "box-outside-drawing",
        `the right margin is ${layout.width - maxX}, under ${SEQ_METRICS.MARGIN}`,
      );
  }

  // Every message end sits on a bar edge when a bar spans its y, else on the lifeline, a
  // created header's edge, or a destroy X.
  const tol = 0.51;
  const near = (a: number, b: number) => Math.abs(a - b) <= tol;
  for (const m of layout.messages) {
    const ends = [m.points[0]!, m.points[m.points.length - 1]!];
    for (const p of ends) {
      const onHeader = ps.some(
        (q) =>
          p.y >= q.header.y - tol &&
          p.y <= q.header.y + q.header.height + tol &&
          (near(p.x, q.header.x) || near(p.x, q.header.x + q.header.width)),
      );
      if (onHeader) continue;
      const owner = [...ps].sort(
        (a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x),
      )[0];
      if (!owner) continue;
      const atX =
        owner.destroyY !== undefined &&
        near(p.y, owner.destroyY) &&
        Math.abs(p.x - owner.x) <= SEQ_METRICS.DESTROY_HALF + tol;
      if (atX) continue;
      const spanning = layout.activations.filter(
        (b) =>
          b.participant === owner.id &&
          p.y >= b.rect.y - tol &&
          p.y <= b.rect.y + b.rect.height + tol,
      );
      const ok =
        spanning.length === 0
          ? near(p.x, owner.x)
          : spanning.some(
              (b) => near(p.x, b.rect.x) || near(p.x, b.rect.x + b.rect.width),
            );
      if (!ok)
        add(
          "activation-gap",
          `an end of ${m.id} is not on ${owner.id}'s activation or lifeline`,
          m.id,
          owner.id,
        );
    }
  }
  return issues;
}

// ── The family ───────────────────────────────────────────────────────────────────────

/** The view a sequence scene implies: the activations are a pure function of the messages. */
function viewOf(scene: LayoutScene): SequenceCompileView {
  const messages = scene.edges
    .filter((e) => e.type === SEQ_MESSAGE_TYPE)
    .map((e) => {
      const data = (e.data ?? {}) as SeqMessageData;
      return {
        from: e.source,
        to: e.target,
        kind: data.kind,
        index: data.index,
      };
    })
    .sort((a, b) => a.index - b.index);
  return {
    activations: sequenceActivations(messages),
    layout: "auto",
    messageKinds: [],
  };
}

/**
 * The layout of a sequence scene as the canvas draws it (the same measure, the same activations),
 * for a reader outside the family: the export asks it for the sheets and the header boxes.
 */
export function layoutSequenceScene(
  scene: SequenceScene,
  lens: SequenceLens = "full",
  measure: SeqTextMeasure = probeMeasure(),
): SequenceLayout {
  return layoutSequence(
    scene,
    viewOf({ nodes: scene.nodes as Node[], edges: scene.edges as Edge[] }),
    measure,
    { lens },
  );
}

const widthKey = (role: SeqTextRole, text: string) =>
  textWidthKey("seq-text", role, text);

/**
 * `measure` records every text width the layout will ask for into the `SizeMap` (string keys,
 * `width` only), so `layout` (which gets no probe) reads the very same numbers. A missing key
 * falls back to the estimate.
 */
function measureScene(scene: LayoutScene, probe: LayoutProbe): SizeMap {
  const real = probeMeasure(probe);
  const sizes = new Map<string, { width: number; height: number }>();
  layoutSequence(scene, viewOf(scene), (role, text) => {
    const width = real(role, text);
    sizes.set(widthKey(role, text), { width, height: 0 });
    return width;
  });
  return sizes;
}

function placeLayout(
  scene: LayoutScene,
  sizes: SizeMap,
  lens: SequenceLens = "full",
): DiagramLayoutResult {
  const start = Date.now();
  const compact = lens === "compact";
  const sequence = layoutSequence(
    scene,
    viewOf(scene),
    (role, text) =>
      sizes.get(widthKey(role, text))?.width ?? estimateMeasure(role, text),
    { lens },
  );
  const ms = Date.now() - start;
  const part = new Map(sequence.participants.map((p) => [p.id, p]));
  const frag = new Map(sequence.fragments.map((f) => [f.id, f]));
  const note = new Map(sequence.notes.map((nt) => [nt.id, nt]));
  const msg = new Map(sequence.messages.map((m) => [m.id, m]));

  const nodes: Node[] = scene.nodes.map((node) => {
    const p = part.get(node.id);
    if (p && node.type === SEQ_PARTICIPANT_TYPE) {
      const height = p.lifelineTop + p.lifelineHeight - p.header.y;
      return {
        ...node,
        position: { x: p.x - p.columnWidth / 2, y: p.header.y },
        width: p.columnWidth,
        height,
        data: {
          ...node.data,
          geometry: {
            ...p,
            activations: sequence.activations.filter(
              (a) => a.participant === p.id,
            ),
          },
        },
      };
    }
    const f = frag.get(node.id);
    // Compact leaves out a fragment that only spanned left-out rows: no geometry, not drawn.
    if (!f && compact && node.type === SEQ_FRAGMENT_TYPE)
      return { ...node, hidden: true };
    if (f && node.type === SEQ_FRAGMENT_TYPE)
      return {
        ...node,
        ...(node.hidden && { hidden: false }),
        position: { x: f.rect.x, y: f.rect.y },
        width: f.rect.width,
        height: f.rect.height,
        zIndex: SEQ_Z.fragment,
        data: { ...node.data, geometry: f },
      };
    const nt = note.get(node.id);
    if (nt && node.type === SEQ_NOTE_TYPE)
      return {
        ...node,
        position: { x: nt.rect.x, y: nt.rect.y },
        width: nt.rect.width,
        height: nt.rect.height,
        zIndex: SEQ_Z.note,
        data: { ...node.data, geometry: nt },
      };
    return node;
  });
  const edges: Edge[] = scene.edges.map((edge) => {
    const g = msg.get(edge.id);
    if (edge.type !== SEQ_MESSAGE_TYPE) return edge;
    // Compact: a return has no row; React Flow does not render a hidden edge.
    if (!g) return compact ? { ...edge, hidden: true } : edge;
    const { id: _id, index: _index, ...route } = g;
    void _id;
    void _index;
    return {
      ...edge,
      ...(edge.hidden && { hidden: false }),
      data: { ...edge.data, route },
    };
  });
  return { nodes, edges, engine: "none", ms, sequence };
}

/** Not registered by default: S4a registers it for `sequence` when the kind is implemented. */
export const sequenceFamily: LayoutFamily = {
  id: "sequence",
  measure: measureScene,
  layout: async (scene, sizes, options) =>
    placeLayout(scene, sizes, options?.sequenceLens),
  relayout: async (scene, sizes, options) =>
    placeLayout(scene, sizes, options?.sequenceLens),
  route: (_scene, geometry) => geometry.edges,
  manual: "reorder",
  axes: { direction: false },
};
