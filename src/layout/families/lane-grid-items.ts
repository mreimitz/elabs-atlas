/**
 * The marketecture `items:` option — metrics of the icon-led item styles (`icon-top`,
 * `icon-badge`, `feature`). `classic` has no entry: it uses the compact constants of
 * `LANE_GRID_METRICS`, including the shared region heading rhythm. Pure and React-free; the renderers read the same table
 * (glyph, ground and font sizes), so the layout and the drawing cannot drift.
 *
 * Text is sized with the shared estimate, which counts a 12 px glyph; a larger font multiplies it
 * by `labelScale` / `captionScale` (rounded up), so a line never outgrows the box the layout made.
 */
import type { LaneGridItemStyle } from "./lane-grid-model";

export type ItemStyleName = Exclude<LaneGridItemStyle, "classic">;

export interface ItemStyleMetrics {
  /** `stack`: icon above the text, centred. `side`: icon ground left of the text block. */
  layout: "stack" | "side";
  /** Glyph size inside the icon box. */
  glyph: number;
  /** Reserved icon slot; glyphs remain unboxed. */
  box: number;
  ground: "none" | "square" | "circle";
  /** Space between the icon box and the text. */
  gap: number;
  padX: number;
  padY: number;
  /** Widest a text line may be before it wraps. */
  maxText: number;
  /** Widest a text line may be with 5 siblings, and with at most 4. */
  roomyText: number;
  wideText: number;
  minW: number;
  labelFont: number;
  labelLine: number;
  labelScale: number;
  labelMaxLines: number;
  labelWeight: "semibold" | "bold";
  captionFont: number;
  captionLine: number;
  captionScale: number;
  captionMaxLines: number;
  /** Space between label and caption. */
  captionGap: number;

  /** Region heading. */
  headerH: number;
  headerIcon: number;
  headerIconW: number;
  /** A band's side title column. */
  sideW: number;
  sideInset: number;
  sideTitleFont: number;
  sideTitleLine: number;
  sideTitleScale: number;
  sideIcon: number;
  titleFont: number;
  titleScale: number;

  /** Card (`size: card`). */
  cardTitleFont: number;
  cardTitleScale: number;
  cardPad: number;
  cardHeaderH: number;
  cardIcon: number;
  cardGlyph: number;
  cardIconW: number;
  cardChromeX: number;
  cardMemberH: number;
  cardMemberFont: number;
  cardMemberIcon: number;
  cardMemberScale: number;
  cardCaptionLine: number;
  cardCaptionFont: number;
  cardCaptionScale: number;
  cardMinW: number;
  cardMaxW: number;
}

/** Default gap of a stack or panel in an icon-led style (the classic default is 16 / 12). */
export const ITEM_STYLE_GAP = 16;
/** Horizontal inset shared by heading measurement and rendering. */
export const ITEM_HEADER_INSET = 24;

const SHARED = {
  headerH: 48,
  headerIcon: 20,
  headerIconW: 28,
  titleFont: 20,
  titleScale: 1.72,
  sideW: 216,
  sideInset: ITEM_HEADER_INSET,
  sideTitleFont: 20,
  sideTitleLine: 24,
  sideTitleScale: 1.72,
  sideIcon: 24,
  cardTitleFont: 18,
  cardTitleScale: 1.55,
  cardPad: 16,
  cardHeaderH: 40,
  cardIcon: 32,
  cardGlyph: 28,
  cardIconW: 44,
  cardChromeX: 60,
  cardMemberH: 28,
  cardMemberFont: 17,
  cardMemberIcon: 18,
  cardMemberScale: 1.4,
  cardCaptionLine: 24,
  cardCaptionFont: 16,
  cardCaptionScale: 1.4,
  cardMinW: 220,
  cardMaxW: 400,
  labelFont: 17,
  labelLine: 24,
  labelScale: 1.5,
  labelMaxLines: 3,
  captionFont: 17,
  captionLine: 24,
  captionScale: 1.5,
  captionMaxLines: 2,
} as const;

const BADGE: ItemStyleMetrics = {
  layout: "side",
  glyph: 28,
  box: 32,
  ground: "none",
  gap: 12,
  padX: 8,
  padY: 8,
  maxText: 124,
  roomyText: 150,
  wideText: 300,
  minW: 0,
  labelWeight: "semibold",
  captionGap: 4,
  ...SHARED,
};

export const ITEM_STYLE_METRICS: Readonly<
  Record<ItemStyleName, ItemStyleMetrics>
> = {
  "icon-top": {
    ...BADGE,
    layout: "stack",
    labelMaxLines: 2,
    glyph: 30,
    box: 30,
    ground: "none",
    gap: 8,
    padX: 8,
    padY: 8,
    maxText: 150,
    roomyText: 150,
    wideText: 320,
    minW: 100,
    labelFont: 18,
    labelScale: 1.6,
    captionGap: 4,
  },
  "icon-badge": BADGE,
  feature: {
    ...BADGE,
    layout: "stack",
    labelMaxLines: 2,
    glyph: 30,
    box: 40,
    ground: "none",
    gap: 8,
    padX: 12,
    padY: 8,
    maxText: 160,
    roomyText: 160,
    wideText: 320,
    minW: 110,
    labelFont: 18,
    labelLine: 24,
    labelScale: 1.6,
    labelWeight: "bold",
    captionGap: 4,
  },
};

/**
 * The style a tile is drawn in. The stacked styles (icon above the label) need room, so a tile
 * in a region with more than four items falls back to the badge layout and bands stay one row
 * high. `classic` and no style stay `undefined`.
 */
export const STACK_MAX_ITEMS = 4;
export function effectiveTileStyle(
  style: LaneGridItemStyle | undefined,
  siblings: number,
): ItemStyleName | undefined {
  if (!style || style === "classic") return undefined;
  return ITEM_STYLE_METRICS[style].layout === "stack" &&
    siblings > STACK_MAX_ITEMS
    ? "icon-badge"
    : style;
}

/** The metrics of a non-classic style; `undefined` for `classic` or no style (the original look). */
export const itemMetricsOf = (
  style: LaneGridItemStyle | undefined,
): ItemStyleMetrics | undefined =>
  style && style !== "classic" ? ITEM_STYLE_METRICS[style] : undefined;
