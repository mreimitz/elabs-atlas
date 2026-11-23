import {
  protocolLabelSize,
  withProtocolSize,
  PROTOCOL_ROW_GAP,
  type ProtocolData,
} from "../../edges/protocol-label-size";
/**
 * DG-96 P2 — constants, card and label sizing, the scene model and the geometry helpers of the
 * `tree` layout family (src/layout/families/tree.ts). Pure, React-free and deterministic. Every
 * number is a CSS pixel at zoom 1.
 *
 * Card sizes: a `tree/node` is drawn with the node card, so in the browser its box is the
 * DOM-measured one already on the scene node (`measured`, else `width` / `height`). Where there is
 * none (Node tests, a scene not yet rendered) the family estimates the card from its title and
 * icon with the shared per-character estimate (src/layout/text-measure.ts) and the metrics below,
 * which follow the architecture node card (src/nodes/arch-node-variants.ts): 128 px wide at the
 * least (`w-32`, the icon look), 240 px at the most (`w-60`, the card look), 13 px side padding
 * (12 px `p-3` + 1 px border, as measured in the browser), the title in `text-caption font-medium` (13/18 px).
 *
 * Cross-link labels are measured and wrapped here, once (the shared probe in the browser through
 * the family's `measure`, the estimate elsewhere); renderers draw the lines as given.
 */
import type { Edge, Node } from "../../compat/flow";
import { drillRefOf } from "../../interaction/drill-refs";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeCrossData,
  type TreeNodeData,
} from "../../spec/flow-spec/tree";
import type {
  TreePoint,
  TreeRect,
  TreeSide,
  TreeTextBlock,
} from "../../spec/flow-spec/tree-layout";
import type { measureProbe } from "../measure-probe";
import {
  estimateTextWidth,
  greedyWrap,
  probeTextMeasure,
} from "../text-measure";

// ── Text ─────────────────────────────────────────────────────────────────────────────

/** What a piece of tree text is set in: a card title (estimate only) or a cross-link label. */
export type TreeTextRole = "title" | "label" | "body";

/** The font of each role at the default density (components-tokens `text-caption` 13/18 px). */
export const TREE_TEXT = {
  title: { fontSize: 13, lineHeight: 18, fontWeight: 500 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: 500 },
  body: { fontSize: 12, lineHeight: 16, fontWeight: 400 },
} as const satisfies Record<
  TreeTextRole,
  { fontSize: number; lineHeight: number; fontWeight: number }
>;

/** The type-role utilities renderers set, so what is drawn is what the probe measured. */
export const TREE_TEXT_CLASS: Record<TreeTextRole, string> = {
  title: "text-caption font-medium",
  label: "text-caption font-medium",
  body: "text-meta font-normal",
};

/** Width in px of `text` on one line, set in `role`. */
export type TreeTextMeasure = (role: TreeTextRole, text: string) => number;

/** About 0.53 em per average glyph at medium weight (the process family's estimate). */
export const estimateTreeMeasure: TreeTextMeasure = (role, text) =>
  estimateTextWidth(text, TREE_TEXT[role].fontSize * 0.53);

/** The browser's own label widths through the shared probe; the estimate where there is no DOM. */
export function probeTreeMeasure(probe: typeof measureProbe): TreeTextMeasure {
  return probeTextMeasure<TreeTextRole>(
    probe,
    "tree",
    (role) => `whitespace-pre ${TREE_TEXT_CLASS[role]}`,
    estimateTreeMeasure,
  );
}

// ── Metrics ──────────────────────────────────────────────────────────────────────────

export const TREE_METRICS = {
  // The card estimate (the architecture node card's numbers, see the file header).
  CARD_MIN_W: 128,
  CARD_MAX_W: 240,
  /** 12 px padding + 1 px border, as measured on the rendered card (1440 px, light). */
  CARD_PAD_X: 13,
  CARD_PAD_Y: 13,
  /** A card is at least this tall: one title line plus padding (46 with an icon). */
  CARD_MIN_H: 44,
  /** The icon box beside the title, and its gap to the text. */
  ICON_SIZE: 20,
  ICON_GAP: 8,
  /** DG-116: a frame's gap below the card's text. */
  FRAME_GAP: 8,
  // Tidy.
  /** Clear space across the depth axis between two siblings. */
  SIBLING_GAP: 24,
  /** Clear space across the depth axis between two neighbouring subtrees (and two roots). */
  SUBTREE_GAP: 40,
  /** Gap between two layers along the depth axis; the parent's bus runs half-way across. */
  LAYER_GAP_TB: 56,
  /**
   * LR layers sit further apart: wide cards beside each other read as a table otherwise, and a
   * cross-link label up to 84 px wide (plus `LABEL_CLEAR` each side) fits in the channel.
   */
  LAYER_GAP_LR: 96,
  // Radial.
  /** Clear space between any two cards of a radial tree. */
  RADIAL_GAP: 20,
  /** A ring is at least this much further out than the one inside it. */
  RING_STEP_MIN: 96,
  // Cross links.
  /** A cross-link label wraps here (the tidy router also re-wraps it, `labelWraps`). */
  LABEL_MAX: 140,
  /** Width step when a label is re-wrapped wider into fewer lines. */
  LABEL_STEP: 8,
  /** Clear space between a cross-link label and any card or other label. */
  LABEL_CLEAR: 6,
  /** Clear space a cross route keeps from a card it does not join. */
  CROSS_CLEAR: 4,
  // Radial cross links (tree-route.ts).
  /**
   * Direct-curve bends, in order, as multiples of a step (the offset of the curve's midpoint
   * from the straight line): `length × CROSS_BEND_SHARE`, clamped to `CROSS_BEND_MIN` …
   * `CROSS_BEND_MAX`, so no bend is ever larger than 3 × 80 px.
   */
  CROSS_BENDS: [0, 1, -1, 2, -2, 3, -3],
  CROSS_BEND_MIN: 32,
  CROSS_BEND_MAX: 80,
  CROSS_BEND_SHARE: 0.15,
  /**
   * Wide bends, as shares of the link's length, capped at `CROSS_WIDE_MAX` px; taken only when
   * they clear every card and label and stay inside the `CROSS_MARGIN` box.
   */
  CROSS_WIDE_BENDS: [0.3, -0.3, 0.45, -0.45],
  CROSS_WIDE_MAX: 480,
  /** A cross link's controls lie at least this far beyond the side it leaves or enters by. */
  MIN_REACH: 12,
  /** A direct cross curve's controls lie at most this far out along the sides' normals. */
  CROSS_REACH_MAX: 240,
  /**
   * Cross routes and labels stay within this distance past the cards' right and bottom edges
   * (and never below 0), so cross links grow the drawing by at most this much on each axis.
   */
  CROSS_MARGIN: 96,
  // Tidy cross links (the channel router, tree-channel.ts).
  /** Preferred spacing of two cross-link tracks in one channel half, and of two depth-axis runs. */
  TRACK_GAP: 8,
  /** Tracks closer than `TRACK_GAP` when a half needs more; never closer than this. */
  TRACK_MIN: 5,
  /** Two runs within this distance of each other along a channel take different tracks. */
  RUN_GAP: 24,
  /** A cross link's depth-axis run keeps this far from every stem in its channel. */
  STEM_SEP: 8,
  /** A column keeps this far from every card in the bands it crosses. */
  COLUMN_CLEAR: 8,
  /** A cross link's end keeps this far in from its side's corners (a quarter of a short side). */
  END_INSET: 6,
  /** Largest corner radius of a tidy cross link. */
  CORNER_RADIUS: 12,
  /** What a corner costs when the router compares routes, in px of length. */
  CORNER_COST: 24,
  /** Clear space between a cross-link label and any link (tree or cross) it does not sit on. */
  LABEL_LINE_CLEAR: 2,
  // Radial cross links, continued.
  /** Spacing of parallel fanned cross links between two facing sides that overlap. */
  CROSS_FAN_STEP: 10,
  /** Attachment offsets (share of the side's length off its middle) for fanned cross links. */
  CROSS_FANS: [0.3, -0.3, 0.15, -0.15],
  // Every cross link.
  /** The renderer's cross-link arrowhead length (src/nodes/tree/tree-paths.ts `CROSS_HEAD`). */
  CROSS_HEAD: 8,
  /**
   * A cross route leaves and enters a card on a straight run of at least this many px (head
   * length + 4) after its last corner, so the head and the first dash sit on the side's normal.
   */
  CROSS_APPROACH: 12,
  /** An end's tangent over `CROSS_APPROACH` stays within this many degrees of the side's normal. */
  CROSS_END_ANGLE: 25,
  /** Two routes coincide when half of one's inner samples (tidy: its length) lie this close to the other. */
  COINCIDE_TOL: 4,
  /**
   * A cross link's end keeps at least this far (straight-line distance) from every point where a
   * parent → child link attaches to the same card (a tidy stem, a radial link end), so the
   * dashed end never reads as a branch of the solid link.
   */
  STEM_CLEAR: 12,
  /**
   * A cross curve hugs a parent → child link when a stretch of it longer than `HUG_LEN` (measured
   * along the curve) runs within `HUG_TOL` of the link, e.g. a flat S along a parent's bus.
   */
  HUG_TOL: 4,
  HUG_LEN: 24,
  /** Spacing of the dense samples the hug test walks a cubic with (at most 512 samples). */
  HUG_STEP: 4,
  /** Samples per cubic when testing it against cards. */
  CURVE_SAMPLES: 32,
  /** Samples per rounded corner of a tidy cross link. */
  CORNER_SAMPLES: 8,
  /** Cell size of the uniform grid that indexes cards, routes and labels for the router and check. */
  GRID_CELL: 192,
  /** Margin round the whole drawing. */
  PAGE_PAD: 32,
} as const;
const K = TREE_METRICS;

/** Round up to an even whole number, so a centre is a whole pixel. */
// Duplicate of the process family's `even` (swimlane-layered-model.ts); not shared while that file is owned elsewhere.
export const even = (value: number) => {
  const up = Math.ceil(value - 1e-9);
  return up % 2 === 0 ? up : up + 1;
};

/** The estimated card of a node that has no measured box: title wrapped inside 128…240 px. */
export function estimateCard(
  data: Pick<TreeNodeData, "title" | "icon">,
  measure: TreeTextMeasure = estimateTreeMeasure,
): { width: number; height: number } {
  const icon = data.icon ? K.ICON_SIZE + K.ICON_GAP : 0;
  // The in-card drill mark (a 20 px ring after the title, 8 px gap): present when the node's
  // data shows a resolved drill-in, the same test the renderer uses (`drillRefOf`).
  // DG-116: and the expand toggle beside it, the same size.
  const drill = drillRefOf(data) ? 2 * (K.ICON_SIZE + K.ICON_GAP) : 0;
  const textMax = K.CARD_MAX_W - 2 * K.CARD_PAD_X - icon - drill;
  const wrapped = greedyWrap(data.title || " ", textMax, (line) =>
    measure("title", line),
  );
  const textW = Math.max(0, ...wrapped.widths);
  const lines = wrapped.lines.filter(Boolean).length || 1;
  // A wrapped title fills the card (the rendered card is as wide as its box allows).
  const width =
    lines > 1
      ? K.CARD_MAX_W
      : Math.min(
          K.CARD_MAX_W,
          Math.max(K.CARD_MIN_W, even(2 * K.CARD_PAD_X + icon + drill + textW)),
        );
  const textH = Math.max(
    lines * TREE_TEXT.title.lineHeight,
    icon || drill ? K.ICON_SIZE : 0,
  );
  return {
    width,
    height: Math.max(K.CARD_MIN_H, even(2 * K.CARD_PAD_Y + textH)),
  };
}

/** Wrapped text before it is placed. */
export interface TreeWrappedText {
  protocolData?: ProtocolData;
  lines: string[];
  width: number;
  height: number;
  /** An unbreakable token was cut with an ellipsis to fit (tidy last resort only). */
  truncated?: true;
}

/** A cross-link label wrapped at `max` (default `LABEL_MAX`); no empty lines. */
// Duplicate of the process family's `wrapProcText`; not shared while that file is owned elsewhere.
export function wrapLabel(
  text: string,
  measure: TreeTextMeasure,
  max: number = K.LABEL_MAX,
): TreeWrappedText {
  const wrapped = greedyWrap(text, max, (line) => measure("label", line));
  const lines: string[] = [];
  let width = 0;
  wrapped.lines.forEach((line, k) => {
    if (!line) return;
    lines.push(line);
    width = Math.max(width, wrapped.widths[k]!);
  });
  return {
    lines,
    width: Math.ceil(width),
    height: lines.length * TREE_TEXT.label.lineHeight,
  };
}

/** Truncation caps (px) of an unbreakable token: the smallest `maxX` (a 128 px card + `CROSS_MARGIN`) and up. */
const TRUNCATE_CAPS = [0, 1].map((k) => 128 + K.CROSS_MARGIN + 96 * k);
const ELLIPSIS = "…";
/**
 * A truncated wrap has at most this many lines, the most that fit in `CROSS_MARGIN` (the last
 * ends in an ellipsis when lines were dropped). A wrap with fewer lines is never cut short.
 */
const TRUNCATE_LINES = Math.floor(K.CROSS_MARGIN / TREE_TEXT.label.lineHeight);

/**
 * `line` cut to its longest prefix that, with an ellipsis, measures at most `max`. The search
 * runs over code points (never splits a surrogate pair). `keep` appends nothing when `line`
 * already ends in the ellipsis and fits.
 */
function fitWithEllipsis(
  line: string,
  measure: TreeTextMeasure,
  max: number,
  keep = false,
): string {
  if (keep && measure("label", line) <= max) return line;
  const chars = Array.from(keep ? line.slice(0, -ELLIPSIS.length) : line);
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure("label", chars.slice(0, mid).join("") + ELLIPSIS) <= max)
      lo = mid;
    else hi = mid - 1;
  }
  // Never two ellipses in a row: a prefix ending in one (the author's own) loses it.
  let prefix = chars.slice(0, Math.max(1, lo));
  while (prefix.length > 0 && prefix[prefix.length - 1] === ELLIPSIS)
    prefix = prefix.slice(0, -1);
  return prefix.join("") + ELLIPSIS;
}

/**
 * `text` cut to fit a `maxX` × `maxY` box, measuring with `measure`: at most
 * `floor(maxY / lineHeight)` lines (the last ending in an ellipsis when lines are dropped) and
 * every line at most `maxX` wide (a longer one keeps its longest prefix that fits with an
 * ellipsis; below one character plus an ellipsis it keeps one character). `width` is the
 * measured width of the widest line, so a box is never narrower than its text. The same object
 * when nothing needs cutting; otherwise `truncated`.
 */
export function fitTextToBox(
  text: TreeWrappedText,
  measure: TreeTextMeasure,
  maxX: number,
  maxY: number,
): TreeWrappedText {
  if (text.protocolData) {
    const row = protocolLabelSize(text.protocolData)!;
    const plain = {
      lines: text.lines,
      width: Math.max(0, ...text.lines.map((line) => measure("label", line))),
      height: text.lines.length * TREE_TEXT.label.lineHeight,
    };
    return protocolWrapped(
      fitTextToBox(
        plain,
        measure,
        maxX,
        Math.max(
          TREE_TEXT.label.lineHeight,
          maxY - row.height - PROTOCOL_ROW_GAP,
        ),
      ),
      text.protocolData,
    );
  }
  const n = Math.max(1, Math.floor(maxY / TREE_TEXT.label.lineHeight));
  const dropped = text.lines.length > n;
  let cut = dropped;
  const lines = text.lines.slice(0, n).map((line, k, all) => {
    if (dropped && k === all.length - 1) {
      const next = fitWithEllipsis(
        line.endsWith(ELLIPSIS) ? line : line + ELLIPSIS,
        measure,
        maxX,
        true,
      );
      return next;
    }
    if (measure("label", line) <= maxX) return line;
    cut = true;
    return fitWithEllipsis(line, measure, maxX);
  });
  if (!cut) return text;
  const width = Math.max(...lines.map((l) => measure("label", l)));
  return {
    lines,
    width: Math.ceil(width),
    height: lines.length * TREE_TEXT.label.lineHeight,
    truncated: true,
  };
}

/**
 * A label wrapped at `max` whose every line is also at most `max` wide: a line that is one
 * unbreakable token wider than that keeps its longest prefix that fits with an ellipsis (found
 * by binary search through `measure`, so the widths probed are recorded like any other).
 */
function wrapLabelTruncated(
  text: string,
  measure: TreeTextMeasure,
  max: number,
): TreeWrappedText | undefined {
  const wrapped = greedyWrap(text, max, (line) => measure("label", line));
  const lines: string[] = [];
  let width = 0;
  let cut = false;
  wrapped.lines.forEach((line, k) => {
    if (!line) return;
    let w = wrapped.widths[k]!;
    if (w > max) {
      line = fitWithEllipsis(line, measure, max);
      w = Math.min(max, measure("label", line));
      cut = true;
    }
    lines.push(line);
    width = Math.max(width, w);
  });
  if (lines.length > TRUNCATE_LINES) {
    // Too tall for the page: the first lines, the last one ending in an ellipsis.
    lines.length = TRUNCATE_LINES;
    let last = lines[TRUNCATE_LINES - 1]!;
    if (!last.endsWith(ELLIPSIS)) last += ELLIPSIS;
    last = fitWithEllipsis(last, measure, max, true);
    lines[TRUNCATE_LINES - 1] = last;
    width = Math.max(...lines.map((l) => Math.min(max, measure("label", l))));
    cut = true;
  }
  if (!cut) return undefined;
  return {
    lines,
    width: Math.ceil(width),
    height: lines.length * TREE_TEXT.label.lineHeight,
    truncated: true,
  };
}

/**
 * Every wrap of a cross-link label the tidy router may place, the default (`LABEL_MAX`) first,
 * each kept once: narrower, for an LR channel (`LAYER_GAP_LR` − 2 × `LABEL_CLEAR` wide); then
 * wider, in at most two lines (what a TB channel holds) and in one line (the page margin before
 * depth 0), never fewer lines than the text has paragraphs. A text with an unbreakable token
 * wider than `LABEL_MAX`, or no whole wrap fitting the smallest box (`TRUNCATE_CAPS[0]` wide,
 * `CROSS_MARGIN` tall), also gets truncated variants (marked `truncated`: at `LABEL_MAX` and at
 * each cap, at most `TRUNCATE_LINES` lines), which only the router's last resort places.
 * `extra` false (the radial layout) returns one wrap: the default, or, when that is taller than
 * `CROSS_MARGIN` or wider than `LABEL_MAX`, the default cut to `TRUNCATE_LINES` lines of at
 * most `LABEL_MAX` (`truncated`). Deterministic for a given `measure`, which sees
 * every line any wrap measures: the family's `measure` calls this too (`extra` true), so it
 * records every width `layout` asks for.
 */
export function labelWraps(
  text: string,
  measure: TreeTextMeasure,
  extra = true,
): TreeWrappedText[] {
  const out = [wrapLabel(text, measure)];
  // A default wrap taller than `CROSS_MARGIN`, or wider than `LABEL_MAX` (an unbreakable token),
  // is cut to what fits (the radial layout places this one alone; it has no room to grow into,
  // and a label must not leave the drawing).
  const capped =
    out[0]!.lines.length > TRUNCATE_LINES || out[0]!.width > K.LABEL_MAX
      ? wrapLabelTruncated(text, measure, K.LABEL_MAX)
      : undefined;
  if (!extra) return capped ? [capped] : out;
  const add = (w: TreeWrappedText) => {
    if (!out.some((o) => o.lines.join("\n") === w.lines.join("\n")))
      out.push(w);
  };
  add(wrapLabel(text, measure, K.LAYER_GAP_LR - 2 * K.LABEL_CLEAR));
  const one = wrapLabel(text, measure, Infinity);
  const paragraphs = text.split("\n").filter((l) => l.trim()).length;
  const targets = new Set(
    [TRUNCATE_LINES, 2, 1].map((n) => Math.max(n, paragraphs)),
  );
  for (const n of targets) {
    // Fewer lines than paragraphs is impossible, so the target is clamped to the paragraph
    // count (one line per paragraph); no more than the default has is no change.
    if (out[0]!.lines.length <= n) continue;
    // The narrowest width (in `LABEL_STEP` px steps) that wraps into `n` lines or fewer.
    let max = Math.max(K.LABEL_MAX, Math.ceil((one.width * paragraphs) / n));
    let w = wrapLabel(text, measure, max);
    while (w.lines.length > n && max < one.width) {
      max += K.LABEL_STEP;
      w = wrapLabel(text, measure, max);
    }
    add(w);
  }
  // Cutting is needed for a single token wider than a cap, or when no whole wrap fits the
  // smallest box (`TRUNCATE_CAPS[0]` wide, `CROSS_MARGIN` tall): a long label of a few
  // paragraphs always has a wide short wrap and a narrow tall one, and neither fits.
  let widest = 0;
  if (one.width > K.LABEL_MAX)
    for (const token of new Set(text.split(/\s+/).filter(Boolean)))
      widest = Math.max(widest, measure("label", token));
  const none = !out.some(
    (w) => w.width <= TRUNCATE_CAPS[0]! && w.height <= K.CROSS_MARGIN,
  );
  for (const cap of [K.LABEL_MAX, ...TRUNCATE_CAPS]) {
    if (widest <= cap && !none) continue;
    const w = wrapLabelTruncated(text, measure, cap);
    if (w) add(w);
  }
  if (capped) add(capped);
  return out;
}

/** Deterministic work counters of the cross-link routers (tests assert a fixed cap per link). */
export interface TreeRouteWork {
  /** Candidate routes scored (tidy: options with tracks; radial: cubic candidates). */
  candidates: number;
  /** Label placements tried (tidy: one run, pass and wrap each). */
  labelFits: number;
  /** Tidy: items looked at in inner loops (track runs, band cards, stems, grid hits, obstacles). */
  scans: number;
  /** The most any one cross link took. */
  maxCandidates: number;
  maxLabelFits: number;
  maxScans: number;
  /** Tidy: runs committed with no free track (they share one: `cross-coincides`). */
  fullRuns: number;
}

/** A wrapped label centred on `at`. */
export function labelBlock(
  text: TreeWrappedText,
  at: TreePoint,
): TreeTextBlock {
  return {
    lines: [...text.lines],
    box: {
      x: round2(at.x - text.width / 2),
      y: round2(at.y - text.height / 2),
      width: text.width,
      height: text.height,
    },
    fontSize: TREE_TEXT.label.fontSize,
    lineHeight: TREE_TEXT.label.lineHeight,
  };
}

function protocolWrapped(
  text: TreeWrappedText,
  data: ProtocolData,
): TreeWrappedText {
  return protocolLabelSize(data)
    ? { ...withProtocolSize(data, text), protocolData: data }
    : text;
}

/**
 * The label text of a scene edge that the family places: a `tree/cross` edge's non-blank
 * `label`. The layout and `measure` both select labels here, so the widths `measure` records are
 * exactly the ones the layout asks for.
 */
export function crossLabelText(
  edge: Pick<Edge, "type" | "data">,
): string | undefined {
  if (edge.type !== TREE_CROSS_TYPE) return undefined;
  const label = (edge.data as Partial<TreeCrossData> | undefined)?.label;
  return typeof label === "string" && label.trim() ? label : undefined;
}

// ── The scene model ──────────────────────────────────────────────────────────────────

/** The React Flow nodes and edges of a compiled tree scene (src/spec/flow-spec/tree.ts). */
export interface TreeScene {
  nodes: Node[];
  edges: Edge[];
}

export interface TreeModelNode {
  id: string;
  parent?: TreeModelNode;
  depth: number;
  sibling: number;
  order: number;
  children: TreeModelNode[];
  width: number;
  height: number;
}

export interface TreeModelEdge {
  id: string;
  source: string;
  target: string;
  label?: TreeWrappedText;
}

export interface TreeModel {
  /** Roots in `sibling` order. */
  roots: TreeModelNode[];
  /** Every node, preorder (roots in order, children in `sibling` order). */
  nodes: TreeModelNode[];
  byId: ReadonlyMap<string, TreeModelNode>;
  /** `tree/link` edges whose source is the target's parent. */
  links: TreeModelEdge[];
  /**
   * `tree/cross` edges between two distinct nodes, in `order`. `label` is the default wrap,
   * `labels` every wrap (`labelWraps`, the default first).
   */
  cross: Array<
    TreeModelEdge & { label?: TreeWrappedText; labels?: TreeWrappedText[] }
  >;
  maxDepth: number;
  /** The text measure the labels were wrapped with (the router cuts a label with it). */
  measure: TreeTextMeasure;
}

const num = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/**
 * The hierarchy of a scene: `data.parent` makes the tree (an unknown parent or a parent cycle
 * makes a root), children and roots sort by `sibling` then `order`, depth is recomputed from the
 * parent chain. `sizeOf` gives each card's box.
 */
export function buildTreeModel(
  scene: TreeScene,
  sizeOf: (node: Node) => { width: number; height: number },
  measure: TreeTextMeasure,
  extraWraps = true,
): TreeModel {
  const sceneNodes = scene.nodes.filter((n) => n.type === TREE_NODE_TYPE);
  const byId = new Map<string, TreeModelNode>();
  const parentOf = new Map<string, string>();
  sceneNodes.forEach((node, k) => {
    const data = (node.data ?? {}) as Partial<TreeNodeData>;
    const size = sizeOf(node);
    byId.set(node.id, {
      id: node.id,
      depth: 0,
      sibling: num(data.sibling, k),
      order: num(data.order, k),
      children: [],
      width: size.width,
      height: size.height,
    });
    if (typeof data.parent === "string") parentOf.set(node.id, data.parent);
  });
  // Linear parent resolution: walk each unresolved chain upwards once. A node whose parent is
  // unknown becomes a root; in a cycle, the node whose parent is already on the walk is the cut
  // point and becomes a root. Every other node keeps its parent, so one bad entry never
  // detaches its descendants.
  const state = new Map<string, 1 | 2>(); // 1: on the current walk, 2: resolved
  for (const start of byId.values()) {
    if (state.has(start.id)) continue;
    const walk: TreeModelNode[] = [];
    let at: TreeModelNode | undefined = start;
    while (at && !state.has(at.id)) {
      state.set(at.id, 1);
      walk.push(at);
      const parentId = parentOf.get(at.id);
      const parent = parentId === undefined ? undefined : byId.get(parentId);
      if (!parent) break; // a root, or an unknown parent: a root
      if (state.get(parent.id) === 1) break; // a cycle: `at` is the cut point
      at = parent;
    }
    const top = walk[walk.length - 1]!;
    for (const node of walk) {
      state.set(node.id, 2);
      if (node === top) {
        // The walk's last node: attached only when it stopped at an already resolved parent.
        const parentId = parentOf.get(node.id);
        const parent = parentId === undefined ? undefined : byId.get(parentId);
        if (
          parent &&
          parent !== node &&
          state.get(parent.id) === 2 &&
          !walk.includes(parent)
        )
          node.parent = parent;
      } else node.parent = byId.get(parentOf.get(node.id)!);
    }
  }
  const bySibling = (a: TreeModelNode, b: TreeModelNode) =>
    a.sibling - b.sibling || a.order - b.order || (a.id < b.id ? -1 : 1);
  const roots: TreeModelNode[] = [];
  for (const node of byId.values())
    (node.parent ? node.parent.children : roots).push(node);
  roots.sort(bySibling);
  // Preorder with an explicit stack: a deep chain must not overflow the call stack.
  const nodes: TreeModelNode[] = [];
  let maxDepth = 0;
  const stack: TreeModelNode[] = [...roots].reverse();
  for (const root of roots) root.depth = 0;
  while (stack.length) {
    const node = stack.pop()!;
    maxDepth = Math.max(maxDepth, node.depth);
    nodes.push(node);
    node.children.sort(bySibling);
    for (let k = node.children.length - 1; k >= 0; k--) {
      const child = node.children[k]!;
      child.depth = node.depth + 1;
      stack.push(child);
    }
  }

  const links: TreeModelEdge[] = [];
  const cross: TreeModel["cross"] = [];
  const crossEdges: Array<{ edge: Edge; order: number }> = [];
  scene.edges.forEach((edge, k) => {
    if (edge.type === TREE_LINK_TYPE) {
      if (byId.get(edge.target)?.parent?.id === edge.source)
        links.push({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          ...((typeof edge.data?.label === "string" &&
            edge.data.label.trim()) ||
          protocolLabelSize(edge.data ?? {})
            ? {
                label: protocolWrapped(
                  typeof edge.data?.label === "string" && edge.data.label.trim()
                    ? fitTextToBox(
                        labelWraps(edge.data.label, measure, false)[0]!,
                        measure,
                        160,
                        36,
                      )
                    : { lines: [], width: 0, height: 0 },
                  edge.data ?? {},
                ),
              }
            : {}),
        });
    } else if (
      edge.type === TREE_CROSS_TYPE &&
      edge.source !== edge.target &&
      byId.has(edge.source) &&
      byId.has(edge.target)
    )
      crossEdges.push({
        edge,
        order: num((edge.data as Partial<TreeCrossData>)?.order, k),
      });
  });
  crossEdges
    .sort((a, b) => a.order - b.order)
    .forEach(({ edge }) => {
      const text = crossLabelText(edge);
      const labels =
        text !== undefined
          ? labelWraps(text, measure, extraWraps).map((label) =>
              protocolWrapped(label, edge.data ?? {}),
            )
          : protocolLabelSize(edge.data ?? {})
            ? [
                protocolWrapped(
                  { lines: [], width: 0, height: 0 },
                  edge.data ?? {},
                ),
              ]
            : undefined;
      cross.push({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(labels ? { label: labels[0]!, labels } : {}),
      });
    });
  return { roots, nodes, byId, links, cross, maxDepth, measure };
}

// ── Geometry helpers ─────────────────────────────────────────────────────────────────

export const round2 = (value: number) => Math.round(value * 100) / 100;

export const centreOf = (r: TreeRect): TreePoint => ({
  x: r.x + r.width / 2,
  y: r.y + r.height / 2,
});

/** Whether two rects overlap once each is grown by `slack` on every side (touching is not). */
export const rectsOverlap = (a: TreeRect, b: TreeRect, slack = 0) =>
  a.x - slack < b.x + b.width + slack &&
  b.x - slack < a.x + a.width + slack &&
  a.y - slack < b.y + b.height + slack &&
  b.y - slack < a.y + a.height + slack;

/** The side of `r` that `p` (a boundary point) lies on; at a corner, the one `dir` leaves by. */
export function sideOf(r: TreeRect, p: TreePoint, dir?: TreePoint): TreeSide {
  const d = [
    ["top", Math.abs(p.y - r.y)],
    ["bottom", Math.abs(p.y - (r.y + r.height))],
    ["left", Math.abs(p.x - r.x)],
    ["right", Math.abs(p.x - (r.x + r.width))],
  ] as const;
  const near = d.filter(([, e]) => e <= 0.01).map(([side]) => side);
  if (near.length === 1) return near[0]!;
  if (near.length > 1 && dir) {
    const horizontal = Math.abs(dir.x) >= Math.abs(dir.y);
    const pick = near.find((side) =>
      horizontal
        ? side === "left" || side === "right"
        : side === "top" || side === "bottom",
    );
    if (pick) return pick;
  }
  return [...d].sort((a, b) => a[1] - b[1])[0]![0];
}

/** The outward unit normal of a side. */
export const NORMAL: Record<TreeSide, TreePoint> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Where the ray from the centre of `r` along `dir` leaves `r`. */
export function boundaryPoint(r: TreeRect, dir: TreePoint): TreePoint {
  const c = centreOf(r);
  const tx = dir.x === 0 ? Infinity : r.width / 2 / Math.abs(dir.x);
  const ty = dir.y === 0 ? Infinity : r.height / 2 / Math.abs(dir.y);
  const t = Math.min(tx, ty);
  if (!Number.isFinite(t)) return { x: c.x, y: r.y + r.height };
  return { x: round2(c.x + dir.x * t), y: round2(c.y + dir.y * t) };
}

/** A point of the cubic Bézier `p` at `t`. */
export function cubicAt(p: readonly TreePoint[], t: number): TreePoint {
  const u = 1 - t;
  const [a, b, c, d] = p as [TreePoint, TreePoint, TreePoint, TreePoint];
  return {
    x:
      u * u * u * a.x +
      3 * u * u * t * b.x +
      3 * u * t * t * c.x +
      t * t * t * d.x,
    y:
      u * u * u * a.y +
      3 * u * u * t * b.y +
      3 * u * t * t * c.y +
      t * t * t * d.y,
  };
}

/** `samples` + 1 points along a cubic, ends included. */
export function sampleCubic(
  p: readonly TreePoint[],
  samples: number = K.CURVE_SAMPLES,
): TreePoint[] {
  return Array.from({ length: samples + 1 }, (_, k) => cubicAt(p, k / samples));
}

/** The exact bounding box of a cubic Bézier (ends and the extrema of each axis). */
export function cubicBounds(p: readonly TreePoint[]): TreeRect {
  const ts = [0, 1];
  for (const axis of ["x", "y"] as const) {
    const [a, b, c, d] = p.map((q) => q[axis]) as [
      number,
      number,
      number,
      number,
    ];
    // B'(t)/3 = (−a + 3b − 3c + d) t² + 2(a − 2b + c) t + (b − a)
    const qa = -a + 3 * b - 3 * c + d;
    const qb = 2 * (a - 2 * b + c);
    const qc = b - a;
    if (Math.abs(qa) < 1e-9) {
      if (Math.abs(qb) > 1e-9) ts.push(-qc / qb);
    } else {
      const disc = qb * qb - 4 * qa * qc;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        ts.push((-qb + s) / (2 * qa), (-qb - s) / (2 * qa));
      }
    }
  }
  const pts = ts.filter((t) => t >= 0 && t <= 1).map((t) => cubicAt(p, t));
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The cubic segments of a `1 + 3k` spline (k ≥ 1); none when its length is not of that form. */
export function splineSegments(points: readonly TreePoint[]): TreePoint[][] {
  if (points.length < 4 || (points.length - 1) % 3 !== 0) return [];
  const out: TreePoint[][] = [];
  for (let i = 0; i + 3 < points.length; i += 3)
    out.push(points.slice(i, i + 4));
  return out;
}

/** Whether a cubic segment is a straight axis-aligned run: all four points on one line. */
export const isAxisRun = (p: readonly TreePoint[]) =>
  p.every((q) => q.x === p[0]!.x) || p.every((q) => q.y === p[0]!.y);

/** The exact bounding box of a spline (of its points when it is not `1 + 3k` long). */
export function splineBounds(points: readonly TreePoint[]): TreeRect {
  const segments = splineSegments(points);
  const boxes = segments.length
    ? segments.map((seg) => cubicBounds(seg))
    : points.map((p) => ({ ...p, width: 0, height: 0 }));
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.width);
    y1 = Math.max(y1, b.y + b.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * A spline as a polyline: a single cubic sampled `CURVE_SAMPLES` times (as `routePolyline`);
 * a longer spline with each straight axis-aligned run as its two ends and every other segment
 * (a rounded corner) sampled `CORNER_SAMPLES` times.
 */
export function splinePolyline(points: readonly TreePoint[]): TreePolyline {
  if (points.length === 4) return routePolyline({ points, curve: true });
  const segments = splineSegments(points);
  if (segments.length === 0) return routePolyline({ points });
  const out: TreePoint[] = [points[0]!];
  for (const seg of segments)
    if (isAxisRun(seg)) out.push(seg[3]!);
    else out.push(...sampleCubic(seg, K.CORNER_SAMPLES).slice(1));
  return routePolyline({ points: out });
}

/** Whether the segment a→b passes through the interior of `r` grown by `slack`. */
export function segmentHitsRect(
  a: TreePoint,
  b: TreePoint,
  r: TreeRect,
  slack = 0,
): boolean {
  const x0 = r.x - slack;
  const y0 = r.y - slack;
  const x1 = r.x + r.width + slack;
  const y1 = r.y + r.height + slack;
  // Liang–Barsky clipping against the open rect.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-12) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (
    !clip(-dx, a.x - x0) ||
    !clip(dx, x1 - a.x) ||
    !clip(-dy, a.y - y0) ||
    !clip(dy, y1 - a.y)
  )
    return false;
  if (t1 - t0 <= 1e-9) return false;
  // Strictly inside somewhere (not just along the border).
  const m = { x: a.x + dx * ((t0 + t1) / 2), y: a.y + dy * ((t0 + t1) / 2) };
  return (
    m.x > x0 + 1e-6 && m.x < x1 - 1e-6 && m.y > y0 + 1e-6 && m.y < y1 - 1e-6
  );
}

/** A route as a polyline (a cubic sampled), with its bounding box. */
export interface TreePolyline {
  points: TreePoint[];
  box: TreeRect;
}

export function routePolyline(route: {
  points: readonly TreePoint[];
  curve?: boolean;
}): TreePolyline {
  const points =
    route.curve && route.points.length === 4
      ? sampleCubic(route.points)
      : [...route.points];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { points, box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } };
}

const segmentDistance = (p: TreePoint, a: TreePoint, b: TreePoint) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t =
    len > 0
      ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
      : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/**
 * Whether `p` lies within `tol` of segment a→b: `segmentDistance(p, a, b) <= tol`, with the cheap
 * rejection first (a point outside the segment's box grown by `tol` is farther than `tol`).
 */
const nearSegment = (p: TreePoint, a: TreePoint, b: TreePoint, tol: number) => {
  if (
    (p.x < a.x - tol && p.x < b.x - tol) ||
    (p.x > a.x + tol && p.x > b.x + tol) ||
    (p.y < a.y - tol && p.y < b.y - tol) ||
    (p.y > a.y + tol && p.y > b.y + tol)
  )
    return false;
  return segmentDistance(p, a, b) <= tol;
};

/**
 * Whether route `a` would be drawn over route `b`: at least half of `a`'s inner points (its ends
 * left out) lie within `COINCIDE_TOL` of `b`.
 */
export function routesCoincide(a: TreePolyline, b: TreePolyline): boolean {
  if (!rectsOverlap(a.box, b.box, K.COINCIDE_TOL)) return false;
  const inner = a.points.slice(2, -2);
  if (inner.length === 0) return false;
  const tol = K.COINCIDE_TOL;
  const { x, y, width, height } = b.box;
  // Stop as soon as more than half the points are known to be far.
  const allowedFar = inner.length - Math.ceil(inner.length / 2);
  let far = 0;
  for (const p of inner) {
    let near = false;
    if (
      p.x >= x - tol &&
      p.x <= x + width + tol &&
      p.y >= y - tol &&
      p.y <= y + height + tol
    )
      for (let k = 1; k < b.points.length && !near; k++)
        near = nearSegment(p, b.points[k - 1]!, b.points[k]!, tol);
    if (!near && ++far > allowedFar) return false;
  }
  return true;
}

/**
 * Whether a sampled curve that starts or ends on `r` passes through `r`'s interior beyond its
 * attachment point: any segment between its inner samples (the first and last left out) inside
 * `r` shrunk by half a pixel.
 */
export const curveReenters = (samples: readonly TreePoint[], r: TreeRect) =>
  polylineHitsRect(samples.slice(1, -1), r, -0.5);

/** Whether a polyline passes through the interior of `r` grown by `slack`. */
export const polylineHitsRect = (
  points: readonly TreePoint[],
  r: TreeRect,
  slack = 0,
) =>
  points.some((p, k) => k > 0 && segmentHitsRect(points[k - 1]!, p, r, slack));

// ── Stems and hugs ───────────────────────────────────────────────────────────────────

/**
 * Where parent → child links attach, by card id: every link's first point (on its parent) and
 * last point (on its child). A tidy parent's links share one stem point.
 */
export function linkAttachments(
  links: Iterable<{
    source: string;
    target: string;
    points: readonly TreePoint[];
  }>,
): Map<string, TreePoint[]> {
  const out = new Map<string, TreePoint[]>();
  const add = (id: string, p: TreePoint | undefined) => {
    if (!p) return;
    const list = out.get(id) ?? out.set(id, []).get(id)!;
    if (!list.some((q) => q.x === p.x && q.y === p.y)) list.push(p);
  };
  for (const l of links) {
    add(l.source, l.points[0]);
    add(l.target, l.points[l.points.length - 1]);
  }
  return out;
}

/** The distance from `p` to the nearest of `points` (Infinity when there is none). */
export const nearestDistance = (
  p: TreePoint,
  points: readonly TreePoint[] | undefined,
) =>
  (points ?? []).reduce(
    (best, q) => Math.min(best, Math.hypot(p.x - q.x, p.y - q.y)),
    Infinity,
  );

/** Dense samples of a cubic, about `HUG_STEP` px apart (32 … 512 samples). */
export function denseCubic(p: readonly TreePoint[]): TreePoint[] {
  let polygon = 0;
  for (let k = 1; k < p.length; k++)
    polygon += Math.hypot(p[k]!.x - p[k - 1]!.x, p[k]!.y - p[k - 1]!.y);
  const n = Math.max(
    K.CURVE_SAMPLES,
    Math.min(512, Math.ceil(polygon / K.HUG_STEP)),
  );
  return sampleCubic(p, n);
}

/**
 * The longest stretch of the sampled curve `samples` (its length along the samples) that runs
 * within `HUG_TOL` of the polyline `b`. A curve crossing `b` stays near it for a few pixels only;
 * one running along it (a flat S on a parent's bus) for much longer.
 */
export function longestHug(
  samples: readonly TreePoint[],
  b: TreePolyline,
  stopAbove = Infinity,
): number {
  const tol = K.HUG_TOL;
  const { x, y, width, height } = b.box;
  let best = 0;
  let run = -1; // -1: the previous sample was not near
  for (let k = 0; k < samples.length; k++) {
    const p = samples[k]!;
    let near = false;
    if (
      p.x >= x - tol &&
      p.x <= x + width + tol &&
      p.y >= y - tol &&
      p.y <= y + height + tol
    )
      for (let j = 1; j < b.points.length && !near; j++)
        near = nearSegment(p, b.points[j - 1]!, b.points[j]!, tol);
    if (!near) run = -1;
    else {
      run =
        run < 0
          ? 0
          : run + Math.hypot(p.x - samples[k - 1]!.x, p.y - samples[k - 1]!.y);
      best = Math.max(best, run);
      if (best > stopAbove) return best;
    }
  }
  return best;
}

/** Whether the sampled curve hugs `b` (see `longestHug`); stops at the first stretch long enough. */
export const curveHugs = (samples: readonly TreePoint[], b: TreePolyline) =>
  longestHug(samples, b, K.HUG_LEN) > K.HUG_LEN;

/** The part of segment p→q inside the closed box, as parameters [t0, t1]; none when it misses. */
function clipToBox(
  p: TreePoint,
  q: TreePoint,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): [number, number] | undefined {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [d, lo, hi, at] of [
    [dx, x0, x1, p.x],
    [dy, y0, y1, p.y],
  ] as const) {
    if (Math.abs(d) < 1e-12) {
      if (at < lo || at > hi) return undefined;
      continue;
    }
    let a = (lo - at) / d;
    let b = (hi - at) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return undefined;
  }
  return [t0, t1];
}

/**
 * How much of the polyline `a` runs within `tol` of the polyline `b`: the total length and the
 * longest unbroken stretch, walking `a` in steps of at most `HUG_STEP` px wherever it comes into
 * `b`'s box grown by `tol` (so a long axis-aligned route costs only where it is near `b`).
 */
export function nearStretch(
  a: readonly TreePoint[],
  b: TreePolyline,
  tol: number,
): { total: number; longest: number } {
  const x0 = b.box.x - tol;
  const y0 = b.box.y - tol;
  const x1 = b.box.x + b.box.width + tol;
  const y1 = b.box.y + b.box.height + tol;
  const isNear = (p: TreePoint) => {
    for (let j = 1; j < b.points.length; j++)
      if (segmentDistance(p, b.points[j - 1]!, b.points[j]!) <= tol)
        return true;
    return (
      b.points.length === 1 &&
      Math.hypot(p.x - b.points[0]!.x, p.y - b.points[0]!.y) <= tol
    );
  };
  let total = 0;
  let longest = 0;
  let run = 0;
  let prev: TreePoint | undefined; // the previous sample, when it was near
  for (let k = 1; k < a.length; k++) {
    const p = a[k - 1]!;
    const q = a[k]!;
    const clip = clipToBox(p, q, x0, y0, x1, y1);
    if (!clip) {
      prev = undefined;
      run = 0;
      continue;
    }
    const [t0, t1] = clip;
    if (t0 > 0) {
      prev = undefined;
      run = 0;
    }
    const len = Math.hypot(q.x - p.x, q.y - p.y) * (t1 - t0);
    const n = Math.max(1, Math.ceil(len / K.HUG_STEP));
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      const s = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      if (!isNear(s)) {
        prev = undefined;
        run = 0;
        continue;
      }
      if (prev) {
        const dl = Math.hypot(s.x - prev.x, s.y - prev.y);
        total += dl;
        run += dl;
        longest = Math.max(longest, run);
      }
      prev = s;
    }
    if (t1 < 1) {
      prev = undefined;
      run = 0;
    }
  }
  return { total, longest };
}

/** The length of a polyline. */
/**
 * The spline from its first point, walked by arc length (about half a pixel a step, so a long
 * curve never jumps 100 px in one parameter step): every sample that starts within `length` px of
 * the first point, with its unit tangent and its arc length so far.
 */
function walkSpline(
  pts: readonly TreePoint[],
  length: number,
): Array<{ p: TreePoint; tan: TreePoint; s: number }> {
  const out: Array<{ p: TreePoint; tan: TreePoint; s: number }> = [];
  let s = 0;
  for (let i = 0; i + 3 < pts.length && s < length - 1e-6; i += 3) {
    const seg = pts.slice(i, i + 4) as [
      TreePoint,
      TreePoint,
      TreePoint,
      TreePoint,
    ];
    const [a, b, c, d] = seg;
    const deriv = (t: number) => {
      const u = 1 - t;
      return {
        x:
          3 *
          (u * u * (b.x - a.x) + 2 * u * t * (c.x - b.x) + t * t * (d.x - c.x)),
        y:
          3 *
          (u * u * (b.y - a.y) + 2 * u * t * (c.y - b.y) + t * t * (d.y - c.y)),
      };
    };
    let t = 0;
    let prev = a;
    // The unit tangent at `t`. At a zero derivative (a control on the end point) the tangent is
    // the first nonzero offset at t = 0, and the forward direction of the curve itself for t > 0.
    const tangentAt = (at: number) => {
      const v = deriv(at);
      const speed = Math.hypot(v.x, v.y);
      if (speed >= 1e-6)
        return { tan: { x: v.x / speed, y: v.y / speed }, speed };
      let tan = { x: 0, y: 0 };
      if (at === 0) {
        const q = [b, c, d].find(
          (r) => Math.hypot(r.x - a.x, r.y - a.y) > 1e-9,
        );
        if (q) {
          const len = Math.hypot(q.x - a.x, q.y - a.y);
          tan = { x: (q.x - a.x) / len, y: (q.y - a.y) / len };
        }
      } else {
        // Forward along the curve; where forward cannot move (at t = 1, or a hair below it where
        // every forward difference clamps to 1 and moves by under 1e-9) backward, which is the
        // direction the curve arrives by.
        const here = cubicAt(seg, at);
        search: for (const sign of [1, -1]) {
          for (const dt of [1e-3, 1e-2, 1e-1]) {
            const q = cubicAt(seg, Math.max(0, Math.min(1, at + sign * dt)));
            const len = Math.hypot(q.x - here.x, q.y - here.y);
            if (len > 1e-9) {
              tan = {
                x: (sign * (q.x - here.x)) / len,
                y: (sign * (q.y - here.y)) / len,
              };
              break search;
            }
          }
        }
      }
      return { tan, speed: 1e-6 };
    };
    while (s < length - 1e-6) {
      const { tan, speed } = tangentAt(t);
      out.push({ p: cubicAt(seg, t), tan, s });
      if (t >= 1) break;
      // Half a pixel of arc, but never more than 1/64 of the parameter: a near-zero handle must
      // not jump the whole 12 px window in one step.
      const t1 = Math.min(1, t + Math.min(1 / 64, Math.max(0.5 / speed, 1e-4)));
      const q = cubicAt(seg, t1);
      const step = Math.hypot(q.x - prev.x, q.y - prev.y);
      if (s + step >= length - 1e-6) {
        // The window ends inside this step: bisect for the exact point at `length`.
        let lo = t;
        let hi = t1;
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          const r = cubicAt(seg, mid);
          if (s + Math.hypot(r.x - prev.x, r.y - prev.y) < length) lo = mid;
          else hi = mid;
        }
        out.push({ p: cubicAt(seg, hi), tan: tangentAt(hi).tan, s: length });
        return out;
      }
      t = t1;
      s += step;
      prev = q;
    }
  }
  return out;
}

/**
 * Tidy: the straight length of the route's first (`atEnd` false) or last run, measured on its
 * spline segments from that end to the first rounded corner (every segment collinear and in the
 * one direction). A route that is straight throughout returns its whole length.
 */
export function endStraightLength(
  points: readonly TreePoint[],
  atEnd: boolean,
): number {
  const pts = atEnd ? [...points].reverse() : [...points];
  let len = 0;
  let dir: TreePoint | undefined;
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const [a, b, c, d] = pts.slice(i, i + 4) as [
      TreePoint,
      TreePoint,
      TreePoint,
      TreePoint,
    ];
    const l = Math.hypot(d.x - a.x, d.y - a.y);
    if (l < 1e-9) continue;
    const u = { x: (d.x - a.x) / l, y: (d.y - a.y) / l };
    const off = (q: TreePoint) =>
      Math.abs((q.x - a.x) * u.y - (q.y - a.y) * u.x);
    if (off(b) > 0.02 || off(c) > 0.02) break;
    if (dir && dir.x * u.x + dir.y * u.y < 0.9999) break;
    dir = u;
    len += l;
  }
  return len;
}

/**
 * Whether a cross route's end meets its card cleanly: along the first (`atEnd` false) or last
 * `CROSS_APPROACH` px of the spline, measured by arc length, the tangent stays within
 * `CROSS_END_ANGLE` of the outward normal of the side the end lies on and the curve stays out of
 * the card's interior. `tidy` also needs the straight run at that end (`endStraightLength`) to
 * be at least `CROSS_APPROACH`, measured on the spline segments.
 */
export function crossEndClean(
  points: readonly TreePoint[],
  rect: TreeRect,
  atEnd: boolean,
  tidy = false,
): boolean {
  const pts = atEnd ? [...points].reverse() : [...points];
  const p0 = pts[0]!;
  const heading = pts
    .slice(1, 4)
    .find((q) => Math.hypot(q.x - p0.x, q.y - p0.y) > 1e-9);
  const side = sideOf(
    rect,
    p0,
    heading && { x: heading.x - p0.x, y: heading.y - p0.y },
  );
  const n = NORMAL[side];
  const limit = Math.cos((K.CROSS_END_ANGLE * Math.PI) / 180);
  if (tidy && endStraightLength(points, atEnd) < K.CROSS_APPROACH - 0.02)
    return false;
  const inner = {
    x: rect.x + 0.5,
    y: rect.y + 0.5,
    width: rect.width - 1,
    height: rect.height - 1,
  };
  for (const { p, tan, s } of walkSpline(pts, K.CROSS_APPROACH)) {
    if (tan.x * n.x + tan.y * n.y < limit - 1e-9) return false;
    if (
      s > 0 &&
      p.x > inner.x &&
      p.x < inner.x + inner.width &&
      p.y > inner.y &&
      p.y < inner.y + inner.height
    )
      return false;
  }
  return true;
}

/** Whether a spline crosses itself (a loop): any two non-adjacent samples' segments cross properly. */
export function curveLoops(points: readonly TreePoint[]): boolean {
  const poly: TreePoint[] = [];
  for (let i = 0; i + 3 < points.length; i += 3) {
    const seg = points.slice(i, i + 4);
    for (let k = i === 0 ? 0 : 1; k <= 32; k++) poly.push(cubicAt(seg, k / 32));
  }
  const side = (a: TreePoint, b: TreePoint, c: TreePoint) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    for (let j = i + 2; j + 1 < poly.length; j++) {
      const c = poly[j]!;
      const d = poly[j + 1]!;
      if (
        Math.max(c.x, d.x) < x0 ||
        Math.min(c.x, d.x) > x1 ||
        Math.max(c.y, d.y) < y0 ||
        Math.min(c.y, d.y) > y1
      )
        continue;
      const s1 = side(a, b, c);
      const s2 = side(a, b, d);
      const s3 = side(c, d, a);
      const s4 = side(c, d, b);
      if (s1 * s2 < 0 && s3 * s4 < 0) return true;
    }
  }
  return false;
}

export const polylineLength = (points: readonly TreePoint[]) =>
  points.reduce(
    (sum, p, k) =>
      k === 0
        ? 0
        : sum + Math.hypot(p.x - points[k - 1]!.x, p.y - points[k - 1]!.y),
    0,
  );

// ── A uniform grid ───────────────────────────────────────────────────────────────────

/**
 * A uniform grid of boxes (`GRID_CELL` px cells) for "what could touch this box" queries, so the
 * router and the check test a curve against nearby cards and routes only. An item may be inserted
 * under several boxes (a polyline under each segment's box); a query reports each item once.
 */
export class TreeGrid {
  private readonly cells = new Map<number, number[]>();
  private stamp: number[] = [];
  private run = 0;
  constructor(private readonly cell: number = K.GRID_CELL) {}

  private range(box: TreeRect, slack: number) {
    const c = this.cell;
    return [
      Math.floor((box.x - slack) / c),
      Math.floor((box.y - slack) / c),
      Math.floor((box.x + box.width + slack) / c),
      Math.floor((box.y + box.height + slack) / c),
    ] as const;
  }

  /** Files item `id` (a dense index from 0) under every cell `box` grown by `slack` covers. */
  insert(id: number, box: TreeRect, slack = 0) {
    const [x0, y0, x1, y1] = this.range(box, slack);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const key = cx * 2 ** 21 + cy;
        const list = this.cells.get(key);
        if (!list) this.cells.set(key, [id]);
        else if (list[list.length - 1] !== id) list.push(id);
      }
    while (this.stamp.length <= id) this.stamp.push(0);
  }

  /** Starts a query: `collect` calls until the next `begin` report each item once. */
  begin() {
    this.run += 1;
  }

  /** Pushes onto `out` every item filed under a cell that `box` grown by `slack` covers. */
  collect(box: TreeRect, slack: number, out: number[]) {
    const [x0, y0, x1, y1] = this.range(box, slack);
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const list = this.cells.get(cx * 2 ** 21 + cy);
        if (list)
          for (const id of list)
            if (this.stamp[id] !== this.run) {
              this.stamp[id] = this.run;
              out.push(id);
            }
      }
  }

  /** The items near `box` grown by `slack` (one query). */
  near(box: TreeRect, slack = 0): number[] {
    const out: number[] = [];
    this.begin();
    this.collect(box, slack, out);
    return out;
  }

  /** The items near any segment of `points`, each segment's box grown by `slack` (one query). */
  nearPolyline(points: readonly TreePoint[], slack = 0): number[] {
    const out: number[] = [];
    this.begin();
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1]!;
      const b = points[k]!;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      this.collect(
        { x, y, width: Math.max(a.x, b.x) - x, height: Math.max(a.y, b.y) - y },
        slack,
        out,
      );
    }
    return out;
  }

  /** Files a polyline under each of its segments' boxes. */
  insertPolyline(id: number, points: readonly TreePoint[], slack = 0) {
    if (points.length === 1)
      this.insert(id, { ...points[0]!, width: 0, height: 0 }, slack);
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1]!;
      const b = points[k]!;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      this.insert(
        id,
        { x, y, width: Math.max(a.x, b.x) - x, height: Math.max(a.y, b.y) - y },
        slack,
      );
    }
  }
}
