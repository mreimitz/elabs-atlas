import {
  protocolLabelSize,
  withProtocolSize,
} from "../../edges/protocol-label-size";
/**
 * DG-93 D1 — the `lane-grid` box-model engine: `LaneGridDocument` → `LaneGridLayout`.
 * Contract: ./lane-grid-model.ts. Pure and deterministic: no clock, no DOM, no randomness;
 * integer output; the same document gives byte-identical JSON.
 *
 * 1. Pre-pass over the arrows: `channel` arrows claim channel rows in the horizontal region
 *    that holds both ends; labelled arrows between adjacent siblings reserve gap width (row) or
 *    height (column) for their label.
 * 2. Bottom-up intrinsic sizes from the shared text estimate (`visualTextWidth`); text wraps at
 *    the item's intrinsic width and never re-wraps when stretched.
 * 3. Top-down distribution: weights (proportional, never below intrinsic), gaps, padding,
 *    justify, align, grid tracks, slot rows, hub symmetry. A child is never given less than
 *    its intrinsic size, so nothing overflows by construction.
 * 4. Arrows: straight or single-bend orthogonal between nearest sides, or a channel route.
 * 5. Sheet fit for an aspect.
 */
import {
  LANE_GRID_METRICS,
  LANE_GRID_REGION_DEFAULTS,
  type LaneGridAlign,
  type LaneGridCaption,
  type LaneGridConnector,
  type LaneGridDirection,
  type LaneGridDocument,
  type LaneGridGapBox,
  type LaneGridInsets,
  type LaneGridLayout,
  type LaneGridOverrides,
  type LaneGridRect,
  type LaneGridRegion,
  type LaneGridFrameSize,
  type LaneGridRegionBox,
  type LaneGridSheetFit,
  type LaneGridTextBox,
  type LaneGridTextLine,
  type LaneGridTile,
  type LaneGridTileBox,
} from "./lane-grid-model";
import { routeArrows } from "./lane-grid-route";
import {
  ITEM_HEADER_INSET,
  ITEM_STYLE_GAP,
  itemMetricsOf,
  PRESENTATION_LIST,
  shownTitle,
} from "./lane-grid-items";
import { measureTile, placeTile, type TileShape } from "./lane-grid-tiles";
import {
  commonParent,
  indexDocument,
  rect,
  roundCumulative,
  sum,
  tw,
  twS,
  wrapText,
  type Entry,
  type Item,
} from "./lane-grid-util";

export { wrapText } from "./lane-grid-util";
export { segmentCrosses } from "./lane-grid-route";

const K = LANE_GRID_METRICS;
interface Size {
  w: number;
  h: number;
}
/**
 * Shared slot rows: slot → height and slot → start (relative to a column's content top). With
 * `global` (`alignSlots: "global"`) `starts` stays empty: each column derives its row starts
 * from `heights` and its own gap (`stackSlots`).
 */
interface SlotTable {
  heights: Map<number, number>;
  starts: Map<number, number>;
  global: boolean;
}

/** Apply manual reorder and weight overrides; returns a new document, the input is untouched. */
export function applyLaneGridOverrides(
  doc: LaneGridDocument,
  overrides: LaneGridOverrides = {},
): LaneGridDocument {
  const visit = (region: LaneGridRegion): LaneGridRegion => {
    let children = region.children.map((child) => {
      const weight = overrides.weights?.[child.id];
      const next = weight === undefined ? child : { ...child, weight };
      return next.item === "region" ? visit(next) : next;
    });
    const order = overrides.order?.[region.id];
    if (order) {
      const rank = new Map<string, number>();
      order.forEach((id, index) => {
        if (!rank.has(id)) rank.set(id, index);
      });
      children = children
        .map((child, index) => ({ child, index }))
        .sort(
          (a, b) =>
            (rank.get(a.child.id) ?? order.length) -
              (rank.get(b.child.id) ?? order.length) || a.index - b.index,
        )
        .map(({ child }) => child);
    }
    return { ...region, children };
  };
  return { ...doc, root: visit(doc.root) };
}

// ── Region resolution ────────────────────────────────────────────────────────────────

const directionOf = (region: LaneGridRegion): LaneGridDirection =>
  region.type === "grid"
    ? "row"
    : (region.direction ?? LANE_GRID_REGION_DEFAULTS[region.type].direction);

function insetsOf(region: LaneGridRegion): LaneGridInsets {
  const fallback = LANE_GRID_REGION_DEFAULTS[region.type].padding;
  const padding = region.padding;
  if (typeof padding === "number")
    return { top: padding, right: padding, bottom: padding, left: padding };
  return {
    top: padding?.top ?? fallback,
    right: padding?.right ?? fallback,
    bottom: padding?.bottom ?? fallback,
    left: padding?.left ?? fallback,
  };
}

/**
 * DG-427: the padding on `side` of every region that holds `entry` below `common` (the child of
 * `common` included, `entry`'s own padding not, as it is inside the end's box): the least
 * distance from the end's box to `common`'s gap on that side. Headers are not counted, so it
 * never overstates the distance.
 */
function facingInset(
  common: LaneGridRegion,
  entry: Entry,
  side: keyof LaneGridInsets,
): number {
  const chain = [...entry.path, entry.item];
  const below = chain.slice(chain.indexOf(common) + 1);
  // The end's own padding is inside its box; only the regions around it count.
  return below
    .slice(0, -1)
    .reduce(
      (sum, item) => sum + (item.item === "region" ? insetsOf(item)[side] : 0),
      0,
    );
}

/** Default gap between children: one 16px rhythm for icon-led stacks and panels. */
const defaultGapOf = (region: LaneGridRegion) =>
  itemMetricsOf(region.itemStyle, region.density) &&
  (region.type === "stack" || region.type === "panel")
    ? ITEM_STYLE_GAP
    : LANE_GRID_REGION_DEFAULTS[region.type].gap;
/**
 * A titled band in an icon-led item style puts its title in a column at its left (no title row
 * above the items); the width of that column, else 0.
 */
const sideOf = (region: LaneGridRegion) => {
  const m = itemMetricsOf(region.itemStyle, region.density);
  return m &&
    region.type === "band" &&
    region.title &&
    !region.headerHeight &&
    region.children.length
    ? m.sideW
    : 0;
};
/** Lines of a side title (at most 3) and the column height they need. */
function sideTitle(region: LaneGridRegion) {
  const m = itemMetricsOf(region.itemStyle, region.density)!;
  const lines = wrapText(
    shownTitle(region.title ?? "", m),
    m.sideW - m.sideInset * 2,
    m.sideTitleScale,
  ).slice(0, 3);
  return {
    lines,
    height:
      Math.max(1, lines.length) * m.sideTitleLine +
      (region.icon ? m.sideIcon + 6 : 0) +
      8,
  };
}
const headerOf = (region: LaneGridRegion) =>
  sideOf(region)
    ? 0
    : (region.headerHeight ??
      (region.title
        ? (itemMetricsOf(region.itemStyle, region.density)?.headerH ??
          K.HEADER_H)
        : 0));
const headerWidthOf = (region: LaneGridRegion) => {
  if (!region.title || sideOf(region)) return 0;
  if (region.headerWidth !== undefined) return region.headerWidth;
  const styled = itemMetricsOf(region.itemStyle, region.density);
  return styled
    ? twS(shownTitle(region.title, styled), styled.titleScale) +
        ITEM_HEADER_INSET * 2 +
        (region.icon ? styled.headerIconW : 0)
    : twS(region.title, K.HEADER_TEXT_SCALE) +
        K.HEADER_CHROME_X +
        (region.icon ? K.HEADER_ICON_W : 0);
};
const alignOf = (region: LaneGridRegion, child: Item): LaneGridAlign =>
  child.alignSelf ??
  region.align ??
  LANE_GRID_REGION_DEFAULTS[region.type].align;
const isFlex = (region: LaneGridRegion) => region.type !== "grid";
const isHub = (region: LaneGridRegion) =>
  region.type === "hub" && region.children.length >= 3;

/** DG-121: the cells an item occupies (`span`, an integer >= 1). */
const spanOf = (item: Item): number =>
  Number.isFinite(item.span) ? Math.max(1, Math.floor(item.span!)) : 1;

/**
 * DG-121: where each child of a grid sits with spans: row-major, a child taking `span` tracks
 * (clamped to `columns`) and starting a new row when the current one has too few left. Without
 * spans child `i` sits at row `floor(i / columns)`, column `i % columns`.
 */
function gridCells(children: readonly Item[], columns: number) {
  const cells: { row: number; col: number; span: number }[] = [];
  let row = 0;
  let col = 0;
  for (const child of children) {
    const span = Math.min(spanOf(child), columns);
    if (col + span > columns) {
      row += 1;
      col = 0;
    }
    cells.push({ row, col, span });
    col += span;
  }
  return { cells, rows: cells.length ? row + 1 : 0 };
}
/** Grid tracks: `columns` (default 3), never more than the cells its children take. */
const gridColumnsOf = (region: LaneGridRegion): number => {
  const authored = region.columns ?? K.GRID_COLUMNS;
  const cells = sum(
    region.children.map((child) =>
      Math.min(spanOf(child), Math.max(1, authored)),
    ),
  );
  return Math.max(1, Math.min(authored, cells || 1));
};

/**
 * Regions and the frames of `tile`/`card` stretch; text stretches in width only; pills never.
 * DG-416: under presentation density a chip is a framed tile as well, so it stretches too.
 */
function stretches(item: Item, axis: "x" | "y"): boolean {
  if (item.item === "region") return true;
  if (item.item === "badge") return false;
  if (item.item === "caption") return axis === "x";
  const size = item.size ?? "tile";
  if (size === "chip") return presents(item);
  if (size === "bullet") return axis === "x";
  return true;
}

/**
 * DG-416 (RS-36 A5): a framed item under presentation density (a chip, tile or card) fills its
 * cell on both axes: it takes an equal share of its region's main axis unless it writes a weight,
 * and stretches across unless the region or the item writes an alignment.
 */
function presents(item: Item): boolean {
  return (
    item.item === "tile" &&
    item.density === "presentation" &&
    (item.size ?? "tile") !== "bullet"
  );
}

/**
 * DG-463: the wrapped lines of free text and their line height: slide size under presentation
 * density (`PRESENTATION_LIST`), else the compact caption. Measurement and placement both read
 * it, so a caption is as tall as its wrapped lines.
 */
function captionText(item: LaneGridCaption) {
  if (item.density !== "presentation")
    return {
      lines: wrapText(item.text, K.CAPTION_MAX_W),
      lineH: K.CAPTION_LINE_H,
      width: (text: string) => tw(text),
    };
  const L = PRESENTATION_LIST;
  return {
    lines: wrapText(item.text, L.textMaxW, L.textScale),
    lineH: L.textLine,
    width: (text: string) => twS(text, L.textScale),
  };
}

// ── Engine ───────────────────────────────────────────────────────────────────────────

/** Lay out `doc` (after `overrides`, if any). */
export function layoutLaneGrid(
  input: LaneGridDocument,
  options: { overrides?: LaneGridOverrides } = {},
): LaneGridLayout {
  const doc = options.overrides
    ? applyLaneGridOverrides(input, options.overrides)
    : input;
  const root = doc.root;
  const index = indexDocument(root);
  const arrows = doc.arrows ?? [];

  // 1. Channels and label reservations.
  const channelCount = new Map<LaneGridRegion, number>();
  const channelOf = new Map<
    string,
    { region: LaneGridRegion; row: number; from: number; to: number }
  >();
  for (const arrow of [...arrows]
    .filter((a) => a.route === "channel")
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const a = index.get(arrow.from);
    const b = index.get(arrow.to);
    if (!a || !b || channelOf.has(arrow.id)) continue;
    const common = commonParent(a, b);
    if (
      !common ||
      common.from === common.to ||
      !isFlex(common.region) ||
      directionOf(common.region) !== "row"
    )
      continue;
    const row = channelCount.get(common.region) ?? 0;
    channelCount.set(common.region, row + 1);
    channelOf.set(arrow.id, { ...common, row });
  }
  const reserve = new Map<LaneGridRegion, Map<number, number>>();
  for (const arrow of arrows) {
    const labelled = Boolean(arrow.label || protocolLabelSize(arrow));
    const both = arrow.direction === "both";
    if ((!labelled && !both) || channelOf.has(arrow.id)) continue;
    const a = index.get(arrow.from);
    const b = index.get(arrow.to);
    const common = a && b ? commonParent(a, b) : null;
    if (
      !a ||
      !b ||
      !common ||
      !isFlex(common.region) ||
      Math.abs(common.from - common.to) !== 1
    )
      continue;
    const row = directionOf(common.region) === "row";
    let need = 0;
    if (labelled) {
      const labelSize = withProtocolSize(arrow, {
        width: arrow.label ? Math.min(K.LABEL_MAX_W, tw(arrow.label)) : 0,
        height: arrow.label ? K.LABEL_H : 0,
      });
      need = row
        ? labelSize.width + K.LABEL_GAP_PAD
        : labelSize.height + K.LABEL_GAP_PAD / 2;
    }
    // DG-427: a two-way arrow between neighbours spans the gap plus the padding between each
    // end and it; the gap grows until that is BOTH_ARROW_MIN, so the two heads never overlap.
    if (both) {
      const first = common.from < common.to ? a : b;
      const second = first === a ? b : a;
      const facing = row
        ? facingInset(common.region, first, "right") +
          facingInset(common.region, second, "left")
        : facingInset(common.region, first, "bottom") +
          facingInset(common.region, second, "top");
      need = Math.max(need, K.BOTH_ARROW_MIN - facing);
    }
    const gaps = reserve.get(common.region) ?? new Map<number, number>();
    const at = Math.min(common.from, common.to);
    gaps.set(at, Math.max(gaps.get(at) ?? 0, need));
    reserve.set(common.region, gaps);
  }

  const naturalGapAt = (region: LaneGridRegion, i: number): number => {
    let gap = region.gap ?? defaultGapOf(region);
    gap = Math.max(gap, reserve.get(region)?.get(i) ?? 0);
    if (region.connector === "chevron") gap = Math.max(gap, K.CHEVRON_GAP_MIN);
    return gap;
  };
  /** DG-121: the unpinned gap indices of an `equalGapsAmong` group (both neighbours listed). */
  const equalGroups = new Map<LaneGridRegion, number[]>();
  const equalGroupOf = (region: LaneGridRegion): number[] => {
    const known = equalGroups.get(region);
    if (known) return known;
    const among = new Set(region.equalGapsAmong ?? []);
    const group = among.size
      ? region.children
          .slice(1)
          .flatMap((child, i) =>
            among.has(region.children[i]!.id) &&
            among.has(child.id) &&
            region.gaps?.[i] === undefined
              ? [i]
              : [],
          )
      : [];
    equalGroups.set(region, group);
    return group;
  };
  const gapAt = (region: LaneGridRegion, i: number): number => {
    const pinned = region.gaps?.[i];
    if (pinned !== undefined) return pinned;
    const group = region.equalGapsAmong ? equalGroupOf(region) : [];
    return group.includes(i)
      ? Math.max(...group.map((j) => naturalGapAt(region, j)))
      : naturalGapAt(region, i);
  };
  const gapsOf = (region: LaneGridRegion) =>
    region.children.slice(1).map((_, i) => gapAt(region, i));
  /** The tallest header among a region's region children: the line its channel rows hang from. */
  const sharedHeaderOf = (region: LaneGridRegion) =>
    Math.max(
      0,
      ...region.children.map((c) => (c.item === "region" ? headerOf(c) : 0)),
    );
  /**
   * Channel clearance above an item's content: every child of a region with channel rows
   * reserves, below its own header, the rest of the shared header plus one row per channel, so
   * all their content starts on the same line under the rows (an untitled child included).
   */
  const clearanceOf = (item: Item): number => {
    const parent = parentOf.get(item);
    const rows = parent ? (channelCount.get(parent) ?? 0) : 0;
    if (!parent || !rows) return 0;
    const own = item.item === "region" ? headerOf(item) : 0;
    return Math.max(0, sharedHeaderOf(parent) - own) + rows * K.CHANNEL_ROW_H;
  };
  const parentOf = new Map<Item, LaneGridRegion>();
  const visitParents = (region: LaneGridRegion) => {
    for (const child of region.children) {
      parentOf.set(child, region);
      if (child.item === "region") visitParents(child);
    }
  };
  visitParents(root);

  // DG-116: the band a region's frame takes below its children (a gap above it when it has any).
  const frameBandOf = (region: LaneGridRegion, frame: LaneGridFrameSize) =>
    Math.ceil(frame.height) + (region.children.length ? K.FRAME_GAP : 0);

  // 2. Intrinsic sizes.
  const tileShapes = new Map<LaneGridTile, TileShape>();
  const tileShape = (tile: LaneGridTile): TileShape => {
    const known = tileShapes.get(tile) ?? measureTile(tile);
    tileShapes.set(tile, known);
    return known;
  };

  const sizes = new Map<Item, Size>();
  const slotTables = new Map<LaneGridRegion, SlotTable | null>();
  /**
   * The slot rows a region with `alignSlots` imposes on its vertical children: each slot's
   * height (the tallest child of that slot in any column) and its start. Starts settle in
   * ascending slot order, each the latest of the columns' earliest feasible y for it (after
   * their unslotted children, pinned and label gaps, and the earlier settled slots), so the
   * same slot starts at the same y in every column. `alignSlots: "global"` keeps only the
   * heights: the rows are global, laid out by `stackSlots`.
   */
  const slotTableOf = (region: LaneGridRegion): SlotTable | null => {
    if (slotTables.has(region)) return slotTables.get(region)!;
    let table: SlotTable | null = null;
    if (region.alignSlots && isFlex(region) && directionOf(region) === "row") {
      const columns = region.children.filter(slotColumn) as LaneGridRegion[];
      const heights = new Map<number, number>();
      for (const column of columns)
        for (const child of column.children)
          if (child.slot !== undefined)
            heights.set(
              child.slot,
              Math.max(heights.get(child.slot) ?? 0, measure(child).h),
            );
      const global = region.alignSlots === "global";
      table = { heights, starts: new Map(), global };
      if (!global)
        for (const slot of [...heights.keys()].sort((a, b) => a - b)) {
          let start = 0;
          for (const column of columns) {
            const mains = column.children.map((child) => measure(child).h);
            const earliest = stackSlots(column, mains, table, slot).earliest;
            if (earliest !== null) start = Math.max(start, earliest);
          }
          table.starts.set(slot, start);
        }
    }
    slotTables.set(region, table);
    return table;
  };
  const slotColumn = (item: Item) =>
    item.item === "region" && isFlex(item) && directionOf(item) === "column";
  const slotsFor = (region: LaneGridRegion) => {
    const parent = parentOf.get(region);
    return parent && slotColumn(region) ? slotTableOf(parent) : null;
  };

  function measure(item: Item): Size {
    const known = sizes.get(item);
    if (known) return known;
    const extra = clearanceOf(item);
    let size: Size;
    if (item.item === "caption") {
      const { lines, lineH, width } = captionText(item);
      size = {
        w: Math.max(item.minWidth ?? 0, ...lines.map(width), 0),
        h: Math.max(item.minHeight ?? 0, lines.length * lineH) + extra,
      };
    } else if (item.item === "badge") {
      size = {
        w: Math.max(item.minWidth ?? 0, tw(item.label) + K.BADGE_PAD_X * 2),
        h: Math.max(item.minHeight ?? 0, K.BADGE_H) + extra,
      };
    } else if (item.item === "tile") {
      const shape = tileShape(item);
      size = { w: shape.w, h: shape.h + shape.above + extra };
    } else size = measureRegion(item, extra);
    sizes.set(item, size);
    return size;
  }

  function measureRegion(region: LaneGridRegion, extra: number): Size {
    const pad = insetsOf(region);
    const children = region.children.map(measure);
    let contentW = 0;
    let contentH = 0;
    if (!isFlex(region)) {
      const n = children.length;
      const columns = gridColumnsOf(region);
      const gap = region.gap ?? LANE_GRID_REGION_DEFAULTS.grid.gap;
      const { cells, rows } = gridCells(region.children, columns);
      // A child spanning `k` tracks needs `(w - (k - 1) * gap) / k` of each.
      const colW = Math.max(
        0,
        ...children.map((s, i) =>
          cells[i]!.span === 1
            ? s.w
            : (s.w - (cells[i]!.span - 1) * gap) / cells[i]!.span,
        ),
      );
      contentW = n ? columns * colW + (columns - 1) * gap : 0;
      for (let r = 0; r < rows; r++)
        contentH += Math.max(
          0,
          ...children.filter((_, i) => cells[i]!.row === r).map((s) => s.h),
        );
      contentH += Math.max(0, rows - 1) * gap;
    } else {
      const row = directionOf(region) === "row";
      const mains = children.map((s) => (row ? s.w : s.h));
      const cross = Math.max(0, ...children.map((s) => (row ? s.h : s.w)));
      const slots = row ? null : slotsFor(region);
      const main = slots
        ? stackSlots(region, mains, slots).end
        : flexIntrinsic(region, mains);
      contentW = row ? main : cross;
      contentH = row ? cross : main;
    }
    const side = sideOf(region);
    // DG-116: an expanded `ws/` ref's frame sits below the children and takes its space.
    const frame = region.frameSize;
    const band = frame ? frameBandOf(region, frame) : 0;
    return {
      w: Math.max(
        region.minWidth ?? 0,
        headerWidthOf(region),
        contentW + pad.left + pad.right + side,
        frame ? Math.ceil(frame.width) + pad.left + pad.right + side : 0,
      ),
      h: Math.max(
        region.minHeight ?? 0,
        side ? sideTitle(region).height : 0,
        headerOf(region) + pad.top + extra + contentH + band + pad.bottom,
      ),
    };
  }

  /** Hub symmetry: space before the first and after the last child so the middle one is centred. */
  function hubPads(region: LaneGridRegion, mains: readonly number[]) {
    if (!isHub(region) || mains.length % 2 === 0) return { lead: 0, trail: 0 };
    const mid = (mains.length - 1) / 2;
    const gaps = gapsOf(region);
    const left = sum(mains.slice(0, mid)) + sum(gaps.slice(0, mid));
    const right = sum(mains.slice(mid + 1)) + sum(gaps.slice(mid));
    return {
      lead: Math.max(0, right - left),
      trail: Math.max(0, left - right),
    };
  }

  /** Effective weights: a child spanning `k` cells counts `k` times its weight (DG-121). */
  const weightsOf = (region: LaneGridRegion) =>
    region.children.map((child) =>
      isHub(region)
        ? 0
        : Math.max(0, child.weight ?? (presents(child) ? 1 : 0)) *
          spanOf(child),
    );
  /**
   * DG-121: the gaps a weighted child spanning `k` cells covers, `(k - 1) * gap`, on top of its
   * share; 0 for every other child.
   */
  const spanExtrasOf = (region: LaneGridRegion, weights: readonly number[]) => {
    const gap = region.gap ?? defaultGapOf(region);
    return region.children.map((child, i) =>
      weights[i]! > 0 ? (spanOf(child) - 1) * gap : 0,
    );
  };

  function flexIntrinsic(region: LaneGridRegion, mains: number[]): number {
    const weights = weightsOf(region);
    const extras = spanExtrasOf(region, weights);
    const total = sum(weights);
    const fixed = sum(mains.filter((_, i) => !(weights[i]! > 0)));
    const ratio = Math.max(
      0,
      ...mains.map((m, i) =>
        weights[i]! > 0 ? (m - extras[i]!) / weights[i]! : 0,
      ),
    );
    const { lead, trail } = hubPads(region, mains);
    return (
      fixed +
      (total > 0 ? Math.ceil(ratio * total - 1e-9) : 0) +
      sum(extras) +
      sum(gapsOf(region)) +
      lead +
      trail
    );
  }

  /**
   * Main-axis positions and sizes for slot-aligned children of a vertical region. A slotted
   * child starts at `max(cursor, starts[slot])` and takes the slot's shared height (global rows:
   * `starts[slot]` is the sum of every used lower slot's height plus this region's gap). With
   * `probe`, the walk stops at the first child of that slot and reports the earliest y it could
   * start at in this column (`earliest`; null if the column has no such child).
   */
  function stackSlots(
    region: LaneGridRegion,
    mains: readonly number[],
    table: SlotTable,
    probe?: number,
  ) {
    const pos: number[] = [];
    const size: number[] = [];
    let cursor = 0;
    const rowStarts = new Map<number, number>();
    if (table.global) {
      const gap = region.gap ?? defaultGapOf(region);
      let start = 0;
      for (const slot of [...table.heights.keys()].sort((a, b) => a - b)) {
        rowStarts.set(slot, start);
        start += table.heights.get(slot)! + gap;
      }
    }
    for (let i = 0; i < region.children.length; i++) {
      const slot = region.children[i]!.slot;
      let at = cursor;
      let extent = mains[i]!;
      if (slot !== undefined && table.heights.has(slot)) {
        if (slot === probe) return { pos, size, end: 0, earliest: cursor };
        const start = table.global
          ? rowStarts.get(slot)
          : table.starts.get(slot);
        if (start !== undefined) at = Math.max(cursor, start);
        extent = Math.max(extent, table.heights.get(slot)!);
      }
      pos.push(at);
      size.push(extent);
      cursor = at + extent + gapAt(region, i);
    }
    const n = pos.length;
    return {
      pos,
      size,
      end: n ? pos[n - 1]! + size[n - 1]! : 0,
      earliest: null as number | null,
    };
  }

  /**
   * DG-463: a slot-aligned column under presentation density. Its framed tiles (`presents`)
   * share the height the slot rows leave free at the column's end, in proportion to their weight
   * (default 1), so they fill the column as they do in an unaligned one; every later child moves
   * down by what the earlier ones took. Sibling pillars of one tile count lay their slots out
   * alike and have the same content height in their row, so their tiles still line up. Global
   * rows (the visual lens) and a column without such a tile keep the slot rows as they are.
   */
  function fillSlots(
    region: LaneGridRegion,
    available: number,
    main: { pos: number[]; size: number[]; end: number },
    table: SlotTable,
  ): { pos: number[]; size: number[] } {
    const leftover = available - main.end;
    const weights = region.children.map((child) =>
      presents(child) ? Math.max(0, child.weight ?? 1) : 0,
    );
    const total = sum(weights);
    if (table.global || leftover <= 0 || !(total > 0)) return main;
    const shares = roundCumulative(
      weights.map((weight) => (leftover * weight) / total),
    );
    let shift = 0;
    const pos: number[] = [];
    const size: number[] = [];
    main.pos.forEach((at, i) => {
      pos.push(at + shift);
      size.push(main.size[i]! + shares[i]!);
      shift += shares[i]!;
    });
    return { pos, size };
  }

  function flexDistribute(
    region: LaneGridRegion,
    available: number,
    mains: number[],
  ) {
    const weights = weightsOf(region);
    const extras = spanExtrasOf(region, weights);
    const gaps = gapsOf(region);
    const n = mains.length;
    const { lead, trail } = hubPads(region, mains);
    let sizesF = [...mains];
    let leftover = 0;
    if (weights.some((w) => w > 0)) {
      let free =
        available -
        sum(mains.filter((_, i) => !(weights[i]! > 0))) -
        sum(gaps) -
        sum(extras);
      let active = weights.flatMap((w, i) => (w > 0 ? [i] : []));
      for (;;) {
        const total = sum(active.map((i) => weights[i]!));
        const short = active.filter(
          (i) => (free * weights[i]!) / total + extras[i]! < mains[i]!,
        );
        if (!short.length) {
          for (const i of active)
            sizesF[i] = (free * weights[i]!) / total + extras[i]!;
          break;
        }
        for (const i of short) free -= mains[i]! - extras[i]!;
        active = active.filter((i) => !short.includes(i));
        if (!active.length) break;
      }
      sizesF = roundCumulative(sizesF);
    } else {
      leftover = available - sum(mains) - sum(gaps) - lead - trail;
      // DG-121: `slack: content` gives the leftover to the region children without a weight,
      // in proportion to their intrinsic size, before `justify` sees it.
      const takers =
        region.slack === "content" && !isHub(region) && leftover > 0
          ? region.children.flatMap((child, i) =>
              child.item === "region" && child.weight === undefined ? [i] : [],
            )
          : [];
      if (takers.length) {
        const basis = sum(takers.map((i) => mains[i]!));
        const shares = roundCumulative(
          takers.map((i) =>
            basis > 0
              ? (leftover * mains[i]!) / basis
              : leftover / takers.length,
          ),
        );
        takers.forEach((i, k) => (sizesF[i] = mains[i]! + shares[k]!));
        leftover = 0;
      }
    }
    const justify =
      region.justify ?? (region.type === "hub" ? "center" : "start");
    leftover = Math.max(0, leftover);
    const offset =
      justify === "center"
        ? Math.floor(leftover / 2)
        : justify === "end"
          ? leftover
          : 0;
    const spread =
      justify === "between" && n > 1
        ? roundCumulative(gaps.map(() => leftover / (n - 1)))
        : gaps.map(() => 0);
    const pos: number[] = [];
    let cursor = offset + lead;
    for (let i = 0; i < n; i++) {
      pos.push(cursor);
      cursor += sizesF[i]! + (gaps[i] ?? 0) + (spread[i] ?? 0);
    }
    return { pos, size: sizesF };
  }

  // 3. Placement.
  const regions: LaneGridRegionBox[] = [];
  const tiles: LaneGridTileBox[] = [];
  const captions: LaneGridTextBox[] = [];
  const badges: LaneGridTextBox[] = [];
  const connectors: LaneGridConnector[] = [];
  const regionBoxOf = new Map<LaneGridRegion, LaneGridRegionBox>();

  const crossPlace = (
    region: LaneGridRegion,
    child: Item,
    axis: "x" | "y",
    available: number,
    intrinsic: number,
  ): { at: number; size: number } => {
    const align =
      presents(child) &&
      child.alignSelf === undefined &&
      region.align === undefined
        ? "stretch"
        : alignOf(region, child);
    if (align === "stretch" && stretches(child, axis))
      return { at: 0, size: Math.max(available, intrinsic) };
    const room = Math.max(0, available - intrinsic);
    return {
      at:
        align === "center" ? Math.floor(room / 2) : align === "end" ? room : 0,
      size: intrinsic,
    };
  };

  function place(
    item: Item,
    outer: LaneGridRect,
    parent: LaneGridRegion | null,
    depth: number,
    position: number,
  ): void {
    const extra = clearanceOf(item);
    const parentId = parent?.id ?? "";
    if (item.item === "region") {
      placeRegion(item, outer, parent, depth, position, extra);
      return;
    }
    if (item.item === "tile") {
      tiles.push(
        placeTile(item, outer, parentId, position, extra, tileShape(item)),
      );
      return;
    }
    const box = rect(
      outer.x,
      outer.y + extra,
      outer.width,
      outer.height - extra,
    );
    const caption = item.item === "caption" ? captionText(item) : null;
    const lines: LaneGridTextLine[] = caption
      ? caption.lines.map((text, k) => ({
          text,
          rect: rect(
            box.x,
            box.y + k * caption.lineH,
            Math.min(box.width, caption.width(text)),
            caption.lineH,
          ),
        }))
      : item.item === "caption"
        ? []
        : [
            {
              text: item.label,
              rect: rect(
                box.x + K.BADGE_PAD_X,
                box.y,
                tw(item.label),
                K.BADGE_H,
              ),
            },
          ];
    (item.item === "caption" ? captions : badges).push({
      id: item.id,
      item: item.item,
      parent: parentId,
      index: position,
      rect: box,
      lines,
      slot: item.slot ?? null,
    });
  }

  function placeRegion(
    region: LaneGridRegion,
    outer: LaneGridRect,
    parent: LaneGridRegion | null,
    depth: number,
    position: number,
    extra: number,
  ): void {
    const pad = insetsOf(region);
    const headerH = headerOf(region);
    const side = sideOf(region);
    const frame = region.frameSize;
    const band = frame ? frameBandOf(region, frame) : 0;
    const content = rect(
      outer.x + pad.left + side,
      outer.y + headerH + pad.top + extra,
      Math.max(0, outer.width - pad.left - pad.right - side),
      Math.max(0, outer.height - headerH - pad.top - extra - pad.bottom - band),
    );
    const box: LaneGridRegionBox = {
      id: region.id,
      type: region.type,
      title: region.title ?? null,
      parent: parent?.id ?? null,
      depth,
      index: position,
      direction: directionOf(region),
      rect: { ...outer },
      header: side
        ? rect(outer.x, outer.y, side, outer.height)
        : headerH
          ? rect(outer.x, outer.y, outer.width, headerH)
          : null,
      content,
      gaps: [],
      channels: [],
      slot: region.slot ?? null,
    };
    if (frame)
      box.frame = rect(
        content.x + Math.max(0, Math.floor((content.width - frame.width) / 2)),
        content.y + content.height + band - frame.height,
        frame.width,
        frame.height,
      );
    regions.push(box);
    regionBoxOf.set(region, box);
    const children = region.children;
    const childSizes = children.map(measure);
    const rects: LaneGridRect[] = [];
    if (!isFlex(region)) {
      const columns = gridColumnsOf(region);
      const gap = region.gap ?? LANE_GRID_REGION_DEFAULTS.grid.gap;
      const tracks = roundCumulative(
        Array.from(
          { length: columns },
          () => Math.max(0, content.width - (columns - 1) * gap) / columns,
        ),
      );
      const trackX = tracks.map(
        (_, c) => content.x + sum(tracks.slice(0, c)) + c * gap,
      );
      const { cells, rows } = gridCells(children, columns);
      const rowHs = Array.from({ length: rows }, (_, r) =>
        Math.max(
          0,
          ...childSizes.filter((_, i) => cells[i]!.row === r).map((s) => s.h),
        ),
      );
      const rowYs: number[] = [];
      let y = content.y;
      for (const rowH of rowHs) {
        rowYs.push(y);
        y += rowH + gap;
      }
      children.forEach((child, i) => {
        const { row: r, col: c, span } = cells[i]!;
        const s = childSizes[i]!;
        const width =
          span === 1
            ? tracks[c]!
            : sum(tracks.slice(c, c + span)) + (span - 1) * gap;
        const x = crossPlace(region, child, "x", width, s.w);
        const yy = crossPlace(region, child, "y", rowHs[r]!, s.h);
        rects.push(rect(trackX[c]! + x.at, rowYs[r]! + yy.at, x.size, yy.size));
      });
    } else {
      const row = box.direction === "row";
      const mains = childSizes.map((s) => (row ? s.w : s.h));
      const available = row ? content.width : content.height;
      const crossRoom = row ? content.height : content.width;
      const slots = row ? null : slotsFor(region);
      const main = slots
        ? fillSlots(region, available, stackSlots(region, mains, slots), slots)
        : flexDistribute(region, available, mains);
      children.forEach((child, i) => {
        const s = childSizes[i]!;
        const cross = crossPlace(
          region,
          child,
          row ? "y" : "x",
          crossRoom,
          row ? s.h : s.w,
        );
        rects.push(
          row
            ? rect(
                content.x + main.pos[i]!,
                content.y + cross.at,
                main.size[i]!,
                cross.size,
              )
            : rect(
                content.x + cross.at,
                content.y + main.pos[i]!,
                cross.size,
                main.size[i]!,
              ),
        );
      });
      for (let i = 0; i + 1 < children.length; i++) {
        const a = rects[i]!;
        const b = rects[i + 1]!;
        const gapRect = row
          ? rect(a.x + a.width, content.y, b.x - a.x - a.width, content.height)
          : rect(
              content.x,
              a.y + a.height,
              content.width,
              b.y - a.y - a.height,
            );
        const gap: LaneGridGapBox = {
          index: i,
          after: children[i]!.id,
          before: children[i + 1]!.id,
          rect: gapRect,
        };
        box.gaps.push(gap);
        if (region.connector === "chevron")
          connectors.push(chevron(region.id, gap, row));
      }
    }
    const rows = channelCount.get(region) ?? 0;
    if (rows) {
      const header = sharedHeaderOf(region);
      for (let k = 0; k < rows; k++)
        box.channels.push(
          content.y + header + K.CHANNEL_INSET + k * K.CHANNEL_ROW_H,
        );
    }
    children.forEach((child, i) =>
      place(child, rects[i]!, region, depth + 1, i),
    );
  }

  // Root size and the sheet.
  const natural = measure(root);
  let rootRect = rect(0, 0, natural.w, natural.h);
  let sheet: LaneGridSheetFit | null = null;
  if (doc.sheet && doc.sheet.aspect > 0) {
    const aspect = doc.sheet.aspect;
    const margin = doc.sheet.margin ?? K.SHEET_MARGIN;
    const fill = doc.sheet.fill !== false;
    const outerW = natural.w + margin * 2;
    const outerH = natural.h + margin * 2;
    let sheetW = outerW;
    let sheetH = outerH;
    if (outerW / outerH < aspect) sheetW = Math.ceil(aspect * outerH);
    else sheetH = Math.ceil(outerW / aspect);
    const width = doc.sheet.width ?? K.SHEET_WIDTH;
    // DG-93 D2b1: an upscale cap grows the sheet around the drawing instead of blowing it up.
    const maxScale = doc.sheet.maxScale;
    let capW = sheetW;
    let capH = sheetH;
    if (maxScale !== undefined && maxScale > 0 && width / sheetW > maxScale) {
      capW = Math.ceil(width / maxScale);
      capH = Math.ceil(capW / aspect);
    }
    let sheetRect: LaneGridRect;
    if (fill && doc.sheet.fillCap) {
      // DG-121: a filling sheet intent; the root takes the grown sheet as well.
      rootRect = rect(0, 0, capW - margin * 2, capH - margin * 2);
      sheetRect = rect(-margin, -margin, capW, capH);
    } else if (fill) {
      rootRect = rect(0, 0, sheetW - margin * 2, sheetH - margin * 2);
      sheetRect = rect(
        -margin - Math.floor((capW - sheetW) / 2),
        -margin - Math.floor((capH - sheetH) / 2),
        capW,
        capH,
      );
    } else
      sheetRect = rect(
        -margin - Math.floor((capW - outerW) / 2),
        -margin - Math.floor((capH - outerH) / 2),
        capW,
        capH,
      );
    const scale = width / sheetRect.width;
    sheet = {
      aspect,
      rect: sheetRect,
      width,
      height: Math.round(width / aspect),
      scale,
      offset: { x: -sheetRect.x * scale, y: -sheetRect.y * scale },
    };
  }
  place(root, rootRect, null, 0, 0);

  // 4. Arrows.
  const routed = routeArrows(arrows, index, {
    regions,
    tiles,
    regionBoxOf,
    channelOf,
  });

  return {
    bounds: rootRect,
    regions,
    tiles,
    captions,
    badges,
    arrows: routed.arrows,
    unrouted: routed.unrouted,
    connectors,
    sheet,
  };
}

function chevron(
  region: string,
  gap: LaneGridGapBox,
  row: boolean,
): LaneGridConnector {
  const g = gap.rect;
  const cx = g.x + Math.floor(g.width / 2);
  const cy = g.y + Math.floor(g.height / 2);
  const along = Math.min(K.CHEVRON_W, row ? g.width : g.height);
  const across = Math.min(K.CHEVRON_H, row ? g.height : g.width);
  const t = Math.min(K.CHEVRON_STROKE, along);
  const half = Math.floor(along / 2);
  const span = Math.floor(across / 2);
  // Pointing along +main: (back, -span) (back+t, -span) (tip, 0) (back+t, +span) (back, +span) (tip-t, 0).
  const local: [number, number][] = [
    [-half, -span],
    [-half + t, -span],
    [half, 0],
    [-half + t, span],
    [-half, span],
    [half - t, 0],
  ];
  const points = local.map(([m, c]) =>
    row ? { x: cx + m, y: cy + c } : { x: cx + c, y: cy + m },
  );
  return {
    region,
    index: gap.index,
    between: [gap.after, gap.before],
    rect: row
      ? rect(cx - half, cy - span, half * 2, span * 2)
      : rect(cx - span, cy - half, span * 2, half * 2),
    points,
  };
}
