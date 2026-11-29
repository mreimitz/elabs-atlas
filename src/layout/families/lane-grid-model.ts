import type { ProtocolData } from "../../edges/protocol-label-size";
/**
 * DG-93 D1 — the `lane-grid` contracts: the document the engine lays out and the geometry it
 * returns. React-free, data only. D2 (the marketecture kind) compiles authored YAML into a
 * `LaneGridDocument`; D3 (the visual lens) derives one from an architecture diagram. Both draw
 * from the `LaneGridLayout` that `layoutLaneGrid` returns. All lengths are CSS px at zoom 1;
 * every output coordinate is an integer in one absolute drawing space whose origin is the root
 * region's top-left corner.
 */

// ── Document contract ────────────────────────────────────────────────────────────────

/**
 * What a region is for; each type only sets defaults (see `LANE_GRID_REGION_DEFAULTS`):
 * - `panel`  a framed group with a header, children stacked vertically.
 * - `band`   a full-width strip, children in a row (stretched across by its parent).
 * - `column` one vertical lane or pillar (the lens's lanes are `column`s in a `row`).
 * - `row`    children side by side; the only type where `connector: "chevron"` draws.
 * - `grid`   `columns` equal tracks, children row-major, wrapping; row height = tallest cell.
 * - `stack`  an invisible vertical group (no padding).
 * - `hub`    a row centred on its middle child: the side groups are padded to equal extents so
 *            the hub child sits on the region's centre line (spoke diagrams; arrows stay explicit).
 */
export type LaneGridRegionType =
  "panel" | "band" | "column" | "row" | "grid" | "stack" | "hub";
/** Main axis: `row` = left to right, `column` = top to bottom. A `grid` is always row-major. */
export type LaneGridDirection = "row" | "column";
/** Cross-axis placement of a child (CSS `align-items`). */
export type LaneGridAlign = "start" | "center" | "end" | "stretch";
/** Where leftover main-axis space goes when no child has a weight (CSS `justify-content`). */
export type LaneGridJustify = "start" | "center" | "end" | "between";
/**
 * - `chip`   one-line pill (icon, label, inline badges to the right).
 * - `tile`   icon above a centred label and optional caption (icon grids).
 * - `card`   header row (icon + label), optional member rows, caption and badges. The lens's
 *            capability box is a card with member rows.
 * - `bullet` a list line: dot (or icon), wrapped label, optional caption; no frame.
 */
export type LaneGridTileSize = "chip" | "tile" | "card" | "bullet";

export interface LaneGridInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
/** One number for all four sides, or per side (missing sides take the region type's default). */
export type LaneGridPadding = number | Partial<LaneGridInsets>;

/** DG-116: the size of the frame a tile or region draws another kind's diagram in. */
export interface LaneGridFrameSize {
  width: number;
  height: number;
}

/** Fields every child of a region may carry. */
export interface LaneGridItemBase {
  /** Unique across the document; arrows, overrides and the geometry refer to it. */
  id: string;
  /**
   * Main-axis proportion in a flex (non-grid) parent. Weighted children share the parent's
   * main extent in proportion to their weights, never below their intrinsic size; weight 0 or
   * absent = intrinsic size. Ignored in a `grid` and in a slot-aligned column.
   */
  weight?: number;
  /**
   * Shared row index for a vertical region whose parent has `alignSlots`. Every child with a
   * slot takes the tallest height of that slot across the sibling columns, and slots nobody
   * uses take no space. Where a slot starts depends on the parent's mode:
   * - `alignSlots: true` (aligned): the slot starts at the same y in every column that has it,
   *   the latest y any of those columns can reach. Children without a slot flow normally and
   *   push that slot down in every column; a column without an earlier slot does not keep its
   *   row free.
   * - `alignSlots: "global"` (the visual lens): the slots form global rows. Slot `s` starts
   *   after every used lower slot's row (its height plus the column's `gap`), so a row stays
   *   reserved in a column that does not use it. Children without a slot flow normally and push
   *   only their own column's later children down (a pushed child starts at the later of its
   *   row and the column's cursor).
   * Slots are expected to ascend within a column.
   */
  slot?: number;
  /** Replaces the item's default minimum width (tiles) or adds a floor (regions). */
  minWidth?: number;
  /** Replaces the item's default minimum height (tiles) or adds a floor (regions). */
  minHeight?: number;
  /** Per-child override of the parent's `align`. */
  alignSelf?: LaneGridAlign;
  /**
   * DG-121: how many cells the child occupies (an integer >= 2; absent or 1 = one cell). In a
   * `grid` it takes `span` consecutive tracks of its row (clamped to `columns`; it starts a new
   * row when the current one has fewer tracks left) plus the gaps between them. In a flex parent
   * it takes `span` cells of its weight: `span * weight` of the shares plus the `span - 1` gaps
   * between them, so it lines up with a neighbour band of single cells; a band whose children
   * have no weight gets equal cells first (`cells.span` in the plan pre-pass). Ignored in a
   * slot-aligned column.
   */
  span?: number;
}

/**
 * How a marketecture draws its items and headings (the root key `items`). Absent means `classic`,
 * the original metrics; the others read `ITEM_STYLE_METRICS` (lane-grid-items.ts).
 */
export type LaneGridItemStyle =
  "classic" | "icon-top" | "icon-badge" | "feature";
/**
 * DG-416 (RS-36 A5): slide-size text (the marketecture root key `density: presentation`). It
 * replaces the item style's metrics with `PRESENTATION_METRICS` (lane-grid-items.ts): bold 26 px
 * labels, 18 px captions, 18 px uppercase titles, framed tiles that fill their cells (DG-463: in
 * a slot-aligned column too, sharing its height). DG-463: list lines (`size: bullet`) and free
 * text take `PRESENTATION_LIST`: 18 px, left-aligned, wrapped and never cut, a bullet kept.
 * Absent: the item style's own sizes.
 */
export type LaneGridDensity = "presentation";

export interface LaneGridRegion extends LaneGridItemBase {
  item: "region";
  type: LaneGridRegionType;
  /** Header text; a region with a title gets a header band of `headerHeight` at its top. */
  title?: string;
  /** Header band height; default 32 when `title` is set, else 0. The lens uses 44. */
  headerHeight?: number;
  /** Measured header width for renderers with typography different from marketecture. */
  headerWidth?: number;
  /** Header icon (renderer data; reserves 24 px of header width). */
  icon?: string;
  /** Item and heading presentation (absent: classic). */
  itemStyle?: LaneGridItemStyle;
  /** DG-416: slide-size text for its heading and its gaps (absent: the item style's). */
  density?: LaneGridDensity;
  /** Catalog or workspace reference (renderer and drill-in data; the engine ignores it). */
  ref?: string;
  /** DG-116: an expanded `ws/` ref's frame, below the children; it takes its space in the row. */
  frameSize?: LaneGridFrameSize;
  direction?: LaneGridDirection;
  /** Space between consecutive children (both axes in a `grid`). */
  gap?: number;
  /**
   * Per-gap override: `gaps[i]` is the space between child `i` and child `i + 1`. An explicit
   * entry wins over `gap`, over arrow label reservations and over the chevron minimum. The lens
   * sets its flow corridors (`gutters`) here.
   */
  gaps?: readonly (number | undefined)[];
  padding?: LaneGridPadding;
  align?: LaneGridAlign;
  justify?: LaneGridJustify;
  /** Grid tracks (default 3). Only for `grid`. */
  columns?: number;
  /** Draw a chevron glyph in every gap; only on a horizontal `row`. Gaps grow to at least 28. */
  connector?: "chevron";
  /**
   * Align the `slot`s of this region's vertical children across each other: `true` aligned
   * rows (authored marketecture), `"global"` global rows (the visual lens; see `slot`).
   */
  alignSlots?: boolean | "global";
  /**
   * DG-121: what the region means on a slide (see `LaneGridRegionRole`). It only sets defaults,
   * in the plan pre-pass (`applyLaneGridRoles`, lane-grid-roles.ts); an authored `weight`,
   * `justify` or `slot` always wins. Absent: no role defaults, the document lays out as before.
   */
  role?: LaneGridRegionRole;
  /**
   * Ids of children whose consecutive pairs share one gap size: the largest any of those gaps
   * needs (label reservations included). A pinned `gaps` entry stays as written and is not
   * part of the group. The role pre-pass sets it for consecutive layers (equal layer gutters).
   */
  equalGapsAmong?: readonly string[];
  /**
   * DG-121: where leftover main-axis space goes when no child has a weight. Absent: `justify`
   * places it (today). `content`: the region children without a written weight share it in
   * proportion to their intrinsic main size (tiles, captions and badges keep theirs), so the
   * regions grow instead of leaving an empty margin. The sheet pre-pass (`applyLaneGridSheet`)
   * writes it along the path of the sheet's slack; ignored in a `grid` and a hub.
   */
  slack?: "content";
  /**
   * DG-415: a theme fill name (`hero`, `infra`, `zone-vendor`, …; fill-names.ts) and an outline.
   * Renderer data only: the engine lays a filled or outlined box out exactly as an unfilled one.
   */
  fill?: string;
  outline?: "solid" | "dashed";
  /**
   * DG-417: the title a region draws as its first cell (`titlePlacement: cell`) rather than in a
   * header (it has no `title`, so no header band). Renderer data only (its accessible name); the
   * cell is an ordinary first tile child with `titleCell`.
   */
  cellTitle?: string;
  /**
   * DG-417: the key drawn in the root's bottom band (lane-grid-legend.ts). Renderer data only;
   * the compiler reserves the band as bottom padding and the row's width as `minWidth`.
   */
  legend?: readonly LaneGridLegendEntry[];
  children: readonly LaneGridChild[];
}

/** DG-417: one entry of the key: a fill or an outline swatch and its words. */
export interface LaneGridLegendEntry {
  /** A fill name (fill-names.ts), or `solid` / `dashed`. */
  key: string;
  swatch: "fill" | "outline";
  label: string;
}

/**
 * DG-121 (RS-09 section 4.1) region roles; each implies defaults only:
 * - `layer`      a horizontal tier: full width, tiles spread (two `between`, three or more equal cells).
 * - `pillar`     a vertical capability group in a row: equal weights, aligned slot rows.
 * - `platform`, `foundation`  a bottom tier: like `layer` (the renderer may mute its fill).
 * - `hub`        as today (no defaults).
 * - `aside`      a narrow side column: weight 0, its width from its content.
 */
export type LaneGridRegionRole =
  "layer" | "pillar" | "platform" | "foundation" | "hub" | "aside";

/** One line inside a card: the lens's capability members. */
export interface LaneGridMemberRow {
  id: string;
  label: string;
  icon?: string;
}

export interface LaneGridTile extends LaneGridItemBase {
  item: "tile";
  label: string;
  caption?: string;
  icon?: string;
  /** DG-172: `design/<slug>` or `ws/<id>`, drawn in place of the icon. */
  art?: string;
  /** Item and heading presentation (absent: classic). */
  itemStyle?: LaneGridItemStyle;
  /** DG-416: slide-size text in a frame that fills its cell (absent: the item style's). */
  density?: LaneGridDensity;
  /** Items in the tile's region: fewer siblings leave room for longer text lines (icon-led styles). */
  itemSiblings?: number;
  /** Default `tile`. */
  size?: LaneGridTileSize;
  /**
   * DG-121 (RS-09 section 4.2): `hero` defaults `size` to `card`, `muted` to `bullet`; `normal`
   * changes nothing. A written `size` wins. The plan pre-pass applies it (`applyLaneGridEmphasis`);
   * the value stays on the tile as renderer data (a hero's tinted frame).
   */
  emphasis?: LaneGridEmphasis;
  ref?: string;
  /** DG-116: an expanded `ws/` ref's frame, below the tile's text; it takes its space in the row. */
  frameSize?: LaneGridFrameSize;
  /** Small pills. */
  badges?: readonly string[];
  /**
   * `inline` (default): one pill row inside the tile (to the right of a chip's label).
   * `above`: a right-aligned pill stack outside, above the tile; the tile's outer box reserves
   * `n * 24 + 8` px for it (the lens's process pills).
   */
  badgePlacement?: "inline" | "above";
  /** Member rows, drawn by `card` only. */
  members?: readonly LaneGridMemberRow[];
  /**
   * DG-415: a theme fill name (`hero`, `infra`, `zone-vendor`, …; fill-names.ts) and an outline.
   * Renderer data only: the engine lays a filled or outlined box out exactly as an unfilled one.
   */
  fill?: string;
  outline?: "solid" | "dashed";
  /**
   * DG-417: the region's title drawn as this cell (`titlePlacement: cell`): centred bold text,
   * no icon slot of its own. Renderer data only; laid out as any tile.
   */
  titleCell?: boolean;
}

/** DG-121 tile emphasis (see `LaneGridTile.emphasis`). */
export type LaneGridEmphasis = "hero" | "normal" | "muted";

/** Free text in a region; wraps at 360 px. */
export interface LaneGridCaption extends LaneGridItemBase {
  item: "caption";
  text: string;
  /**
   * DG-463: slide-size free text (18 px, 24 px lines, wrapping at `PRESENTATION_LIST.textMaxW`;
   * lane-grid-items.ts). Absent: the compact caption (11 px text in 18 px lines).
   */
  density?: LaneGridDensity;
}

/** A standalone pill in a region. */
export interface LaneGridBadge extends LaneGridItemBase {
  item: "badge";
  label: string;
}

export type LaneGridChild =
  LaneGridRegion | LaneGridTile | LaneGridCaption | LaneGridBadge;

/**
 * - `auto` (default): `straight` when the two boxes face each other with at least 16 px of
 *   shared span, else `elbow`.
 * - `straight`: one segment between the nearest facing sides (falls back to `elbow`).
 * - `elbow`: single-bend orthogonal: out of the side facing the target, one turn, into the
 *   target's facing side (horizontal-first unless vertical-first crosses fewer tiles).
 * - `channel`: the lens's skip-lane route. Both ends must sit in different children of one
 *   horizontal region; the arrow leaves through the gap beside its source, runs along a channel
 *   row reserved under the children's headers, and drops through the gap beside its target.
 *   Every channel arrow reserves one 24 px row in every child of that region, below the tallest
 *   sibling header; a child with a shorter header (or none) reserves the difference too, so all
 *   the children's content starts under the rows.
 */
export type LaneGridRouteKind = "auto" | "straight" | "elbow" | "channel";

export interface LaneGridArrow extends ProtocolData {
  id: string;
  /** Region or tile id. */
  from: string;
  /** Region or tile id. */
  to: string;
  /** Widens the gap between two adjacent siblings it crosses to fit (unless `gaps` pins it). */
  label?: string;
  route?: LaneGridRouteKind;
  /**
   * DG-417: `both` draws a head at each end. DG-427: between adjacent siblings it also widens
   * the gap it crosses until the arrow is at least `BOTH_ARROW_MIN` long (unless `gaps` pins it).
   */
  direction?: "both";
}

/** Fit the drawing to a sheet of a fixed aspect (the *Slide* lens: `aspect: 16 / 9`). */
export interface LaneGridSheet {
  /** Width / height. */
  aspect: number;
  /** Output width in px the sheet is scaled to; default 1920. */
  width?: number;
  /** Space around the drawing inside the sheet; default 32. */
  margin?: number;
  /**
   * Default true: lay the root out at the sheet's proportions, so weighted regions grow to
   * fill it. False: keep the intrinsic layout and centre it on the sheet (letterbox).
   */
  fill?: boolean;
  /**
   * DG-93 D2b1: the largest `scale` (output width / sheet width) the fit may reach. A small
   * drawing would otherwise be blown up to fill the output (a one-tile slide at 5x); with a cap
   * the sheet grows to at least `width / maxScale` wide (keeping `aspect`) and the drawing, laid
   * out as without the cap (filled to the aspect, or intrinsic with `fill: false`), is centred on
   * it. Absent: no cap. A dense drawing that scales down is never affected.
   */
  maxScale?: number;
  /**
   * DG-121 (owner decision 2026-10-11): with `fill` and a `maxScale` cap that grows the sheet,
   * the root fills the grown sheet too, so the regions reach its margin and take that slack
   * (tiles keep their size), instead of the drawing sitting centred in an empty ring. Set by
   * `applyLaneGridSheet` for a filling intent (`16:9`, `4:3`); never under `free`.
   */
  fillCap?: boolean;
}

/**
 * DG-121 (RS-09 section 4.3): the sheet a document is drawn for. `16:9` and `4:3` fill that
 * aspect and give the slack to the regions (bands and pillars grow; see `applyLaneGridSheet`);
 * `free` keeps the intrinsic layout (the opt-out: today's behaviour).
 */
export type LaneGridSheetIntent = "16:9" | "4:3" | "free";

export interface LaneGridDocument {
  root: LaneGridRegion;
  arrows?: readonly LaneGridArrow[];
  /** The fit: the aspect the drawing is laid out at and scaled to (a lens sets it, or the intent). */
  sheet?: LaneGridSheet;
  /**
   * DG-121: the authored sheet intent. Absent: `LANE_GRID_DEFAULT_SHEET` (or the plan's
   * `defaultSheet` option). Resolved by `planLaneGrid`; `layoutLaneGrid` itself ignores it.
   */
  sheetIntent?: LaneGridSheetIntent;
}

/**
 * Manual layout (`manual: "reorder"`): the only edits a user's drag may write back. `order`
 * lists child ids per region (listed ids first in that order, unlisted ones keep their relative
 * order after them, unknown ids are ignored; never moves a child to another region). `weights`
 * replaces a child's weight by id. No coordinates exist to override.
 */
export interface LaneGridOverrides {
  order?: Readonly<Record<string, readonly string[]>>;
  weights?: Readonly<Record<string, number>>;
}

// ── Geometry contract ────────────────────────────────────────────────────────────────

export interface LaneGridRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LaneGridPoint {
  x: number;
  y: number;
}
export type LaneGridSide = "top" | "right" | "bottom" | "left";

/** The space between child `index` and child `index + 1` of a flex region. */
export interface LaneGridGapBox {
  index: number;
  after: string;
  before: string;
  /** Main axis: from the end of `after` to the start of `before`; cross axis: the content box. */
  rect: LaneGridRect;
}

export interface LaneGridRegionBox {
  id: string;
  type: LaneGridRegionType;
  title: string | null;
  /** Containing region id; null for the root. */
  parent: string | null;
  depth: number;
  /** Position among its parent's children (after overrides). */
  index: number;
  /** Resolved main axis (`row` for a grid). */
  direction: LaneGridDirection;
  /** The outer box. */
  rect: LaneGridRect;
  /** The header band at the top of `rect`; null without a header. */
  header: LaneGridRect | null;
  /** `rect` minus header and padding (including any channel clearance): where children sit. */
  content: LaneGridRect;
  /** Flex regions only; empty for a grid or fewer than two children. */
  gaps: LaneGridGapBox[];
  /** The y of each reserved channel row, top to bottom (horizontal regions with channel arrows). */
  channels: number[];
  slot: number | null;
  /** DG-116: the frame below `content`, when the region's `ws/` ref is expanded. */
  frame?: LaneGridRect;
}

export interface LaneGridTextLine {
  text: string;
  rect: LaneGridRect;
}

export interface LaneGridTileBox {
  id: string;
  size: LaneGridTileSize;
  parent: string;
  index: number;
  /** The tile's own frame (what arrows attach to). */
  rect: LaneGridRect;
  /** `rect` plus the above-badge clearance and any channel clearance: the box siblings avoid. */
  outer: LaneGridRect;
  icon: LaneGridRect | null;
  /** The label block (all wrapped lines); `lines` holds each line's text and box. */
  label: LaneGridRect;
  lines: LaneGridTextLine[];
  caption: LaneGridRect | null;
  captionLines: LaneGridTextLine[];
  members: { id: string; label: string; rect: LaneGridRect }[];
  badges: { label: string; rect: LaneGridRect }[];
  badgePlacement: "inline" | "above";
  slot: number | null;
  /** DG-116: the frame at the bottom of `rect`, when the tile's `ws/` ref is expanded. */
  frame?: LaneGridRect;
}

export interface LaneGridTextBox {
  id: string;
  item: "caption" | "badge";
  parent: string;
  index: number;
  rect: LaneGridRect;
  lines: LaneGridTextLine[];
  slot: number | null;
}

export interface LaneGridArrowLabel {
  text: string;
  /** The anchor: the midpoint of the longest horizontal segment (else the longest segment). */
  x: number;
  y: number;
  /** Room along that segment (segment length - 12, at most 192). */
  maxWidth: number;
  /** The label box the geometry check uses: min(maxWidth, text + 16) x 20, centred on the anchor. */
  rect: LaneGridRect;
}

export interface LaneGridArrowRoute {
  id: string;
  from: string;
  to: string;
  /** The route actually drawn (`auto` resolves to `straight` or `elbow`). */
  kind: "straight" | "elbow" | "channel";
  fromSide: LaneGridSide;
  toSide: LaneGridSide;
  /** Orthogonal polyline; endpoints meet the boundary or the whole-region scope bracket. */
  points: LaneGridPoint[];
  /** Boundary brackets make a relationship to a frameless group explicit across all its children. */
  fromScope?: LaneGridPoint[];
  toScope?: LaneGridPoint[];
  label: LaneGridArrowLabel | null;
}

/** A chevron glyph centred in one gap of a `connector: "chevron"` row. */
export interface LaneGridConnector {
  region: string;
  index: number;
  between: [string, string];
  rect: LaneGridRect;
  /** Closed polygon, six points, pointing along the main axis. */
  points: LaneGridPoint[];
}

export interface LaneGridSheetFit {
  aspect: number;
  /** The sheet in drawing coordinates: the drawing plus margin, at exactly `aspect` (± 1 px). */
  rect: LaneGridRect;
  /** Output size in px. */
  width: number;
  height: number;
  /** output = drawing * scale + offset. */
  scale: number;
  offset: LaneGridPoint;
}

export interface LaneGridLayout {
  /** The root region's rect (origin 0,0). */
  bounds: LaneGridRect;
  /** Depth-first pre-order, the root first. */
  regions: LaneGridRegionBox[];
  tiles: LaneGridTileBox[];
  captions: LaneGridTextBox[];
  /** Standalone badges (a tile's own badges are in `tiles[].badges`). */
  badges: LaneGridTextBox[];
  /** Routed arrows, in document order. */
  arrows: LaneGridArrowRoute[];
  /** Arrows that could not be routed: unknown or non-tile/region ends, an end inside the other, or the same end twice. */
  unrouted: string[];
  connectors: LaneGridConnector[];
  sheet: LaneGridSheetFit | null;
}

// ── Constants ────────────────────────────────────────────────────────────────────────

/**
 * DG-121: the sheet intent of a document that writes none. Owner decision 2026-10-10: every
 * marketecture fills 16:9 by default, saved diagrams included, in every lens that draws the
 * lane-grid; an author opts out with the root key `sheet: free` (121-C). The visual lens of an
 * architecture file calls `layoutLaneGrid` directly, without the plan, so it is not affected.
 */
export const LANE_GRID_DEFAULT_SHEET: LaneGridSheetIntent = "16:9";

/** Width / height of each filling sheet intent. */
export const LANE_GRID_SHEET_ASPECTS: Readonly<
  Record<Exclude<LaneGridSheetIntent, "free">, number>
> = { "16:9": 16 / 9, "4:3": 4 / 3 };

export interface LaneGridRegionDefaults {
  direction: LaneGridDirection;
  gap: number;
  padding: number;
  align: LaneGridAlign;
}

/** Per type defaults; every field can be set on the region. */
export const LANE_GRID_REGION_DEFAULTS: Readonly<
  Record<LaneGridRegionType, LaneGridRegionDefaults>
> = {
  panel: { direction: "column", gap: 12, padding: 16, align: "stretch" },
  band: { direction: "row", gap: 16, padding: 16, align: "stretch" },
  column: { direction: "column", gap: 12, padding: 12, align: "stretch" },
  row: { direction: "row", gap: 16, padding: 0, align: "stretch" },
  grid: { direction: "row", gap: 12, padding: 12, align: "stretch" },
  stack: { direction: "column", gap: 16, padding: 0, align: "stretch" },
  hub: { direction: "row", gap: 48, padding: 0, align: "center" },
};

export const LANE_GRID_METRICS = {
  /** DG-116: the space between a tile's or region's content and its frame, and around a tile's frame. */
  FRAME_GAP: 8,
  /** Region header band when `title` is set and `headerHeight` is not. */
  HEADER_H: 40,
  /** Header width beyond the title text (16 px each side). */
  HEADER_CHROME_X: 32,
  HEADER_FONT: 16,
  HEADER_TEXT_SCALE: 1.38,
  HEADER_ICON_W: 24,
  GRID_COLUMNS: 3,

  CHIP_H: 28,
  CHIP_PAD_X: 12,
  CHIP_ICON: 16,
  CHIP_ICON_GAP: 6,

  TILE_PAD: 12,
  TILE_ICON: 32,
  TILE_ICON_GAP: 8,
  TILE_LINE_H: 20,
  TILE_CAPTION_LINE_H: 16,
  TILE_MIN_W: 96,
  TILE_MAX_W: 176,

  /** Card = the lens's capability box: header 32, member rows 28, padding 12, width 192..288. */
  CARD_HEADER_H: 32,
  CARD_MEMBER_H: 28,
  CARD_PAD: 12,
  CARD_CHROME_X: 56,
  CARD_MIN_W: 192,
  CARD_MAX_W: 288,
  CARD_SNAP: 8,
  CARD_CAPTION_LINE_H: 20,
  /** Space above a caption block inside a tile or card. */
  CAPTION_GAP: 4,

  BULLET_INDENT: 14,
  BULLET_LINE_H: 20,
  BULLET_MAX_TEXT: 320,
  BULLET_TAIL: 4,

  CAPTION_MAX_W: 360,
  CAPTION_LINE_H: 18,

  BADGE_H: 20,
  BADGE_PAD_X: 8,
  BADGE_GAP: 4,
  /** Space between the content and an inline badge row. */
  BADGE_ROW_GAP: 6,
  /** Above-badges: each pill takes 24 px of stack, plus 8 px between the stack and the tile. */
  ABOVE_BADGE_ROW: 24,
  ABOVE_BADGE_GAP: 8,
  ABOVE_BADGE_INSET: 12,

  /** Arrow label budget (the lens's flow-label cap) and the gap a labelled arrow reserves. */
  LABEL_MAX_W: 192,
  LABEL_H: 20,
  LABEL_PAD_X: 16,
  LABEL_GAP_PAD: 32,
  /** DG-427: the shortest two-way arrow: two 9 px heads and 22 px of line between them. */
  BOTH_ARROW_MIN: 40,
  /** Ends of a side no port is placed in. */
  PORT_INSET: 12,
  /** Shared span needed for a straight route. */
  STRAIGHT_MIN_SPAN: 16,
  CHANNEL_ROW_H: 24,
  /** First channel row sits this far below the children's headers. */
  CHANNEL_INSET: 12,
  /** Channel tracks in a gap: the first sits 4 px before the gap's far end, then every 8 px. */
  TRACK_INSET: 4,
  TRACK_STEP: 8,

  CHEVRON_GAP_MIN: 28,
  CHEVRON_W: 14,
  CHEVRON_H: 28,
  CHEVRON_STROKE: 6,

  SHEET_WIDTH: 1920,
  SHEET_MARGIN: 32,
} as const;
