/**
 * The marketecture `items:` option — metrics of the icon-led item styles (`icon-top`,
 * `icon-badge`, `feature`). `classic` has no entry: it uses the compact constants of
 * `LANE_GRID_METRICS`, including the shared region heading rhythm. Pure and React-free; the renderers read the same table
 * (glyph, ground and font sizes), so the layout and the drawing cannot drift.
 *
 * Text is sized with the shared estimate, which counts a 12 px glyph; a larger font multiplies it
 * by `labelScale` / `captionScale` (rounded up), so a line never outgrows the box the layout made.
 */
import type { LaneGridDensity, LaneGridItemStyle } from "./lane-grid-model";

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

  /**
   * DG-416 (presentation density): a chip, tile or bullet keeps its frame (radius `radius`) and
   * centres its content (the icon, when written, left of the label); absent, an icon-led item is
   * drawn unframed.
   */
  framed?: boolean;
  /** Frame radius of a framed item (px). */
  radius?: number;
  /** Region titles are drawn in capitals with letter spacing (and measured so). */
  uppercaseTitles?: boolean;
  /** Letter spacing of an uppercase title (em). */
  titleTracking?: number;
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
 * DG-416 (RS-36 A5): `density: presentation`, in place of any item style. Bold 26 px labels, 18 px
 * regular captions, 18 px bold uppercase region titles with letter spacing; the icon (optional)
 * left of the label; framed tiles (radius 6) with centred text. The scales count the shared 12 px
 * estimate up to these fonts with a margin for bold glyphs, capitals and the title's tracking, so
 * a line the layout measured never outgrows its frame.
 */
export const PRESENTATION_METRICS: ItemStyleMetrics = {
  ...BADGE,
  layout: "side",
  glyph: 32,
  box: 36,
  gap: 12,
  padX: 16,
  padY: 12,
  maxText: 220,
  roomyText: 260,
  wideText: 360,
  minW: 140,
  labelFont: 26,
  labelLine: 32,
  labelScale: 2.35,
  labelMaxLines: 3,
  labelWeight: "bold",
  captionFont: 18,
  captionLine: 24,
  captionScale: 1.6,
  captionMaxLines: 3,
  captionGap: 4,
  headerH: 48,
  titleFont: 18,
  titleScale: 2.05,
  sideTitleFont: 18,
  sideTitleLine: 24,
  sideTitleScale: 2.05,
  cardTitleFont: 26,
  cardTitleScale: 2.35,
  cardHeaderH: 44,
  cardCaptionFont: 18,
  cardCaptionLine: 24,
  cardCaptionScale: 1.6,
  cardMaxW: 560,
  framed: true,
  radius: 6,
  uppercaseTitles: true,
  titleTracking: 0.06,
};

/**
 * DG-463: presentation density's list lines (`size: bullet`) and free text (`text:` captions),
 * which a chevron row's stages are usually made of. A list line is a dot (or the icon) left of
 * left-aligned label lines, semibold 18 px on 24 px lines, and an optional regular 16 px caption;
 * free text is regular 18 px on 24 px lines. Both wrap at `textMaxW` and are never cut: the
 * layout measures every wrapped line, so the item is as tall as its text. The scales count the
 * shared 12 px estimate up to these fonts with a margin (as `PRESENTATION_METRICS` does).
 */
export const PRESENTATION_LIST = {
  /** Widest a list line's or a free text's line may be before it wraps (px). */
  textMaxW: 400,
  labelFont: 18,
  labelLine: 24,
  labelScale: 1.65,
  labelWeight: "semibold",
  captionFont: 16,
  captionLine: 22,
  captionScale: 1.45,
  /** Space between a list line's label and its caption. */
  captionGap: 2,
  /** The dot's diameter, and an icon's box, centred on the first line. */
  dot: 8,
  icon: 18,
  /** Space from the line's left edge to its text. */
  indent: 26,
  /** Space under a list line's last text line. */
  tail: 6,
  textFont: 18,
  textLine: 24,
  textScale: 1.6,
} as const;

/** A region title as it is drawn and measured: in capitals under presentation density. */
export const shownTitle = (
  title: string,
  m: ItemStyleMetrics | undefined,
): string => (m?.uppercaseTitles ? title.toUpperCase() : title);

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

/**
 * The metrics of a non-classic style; `undefined` for `classic` or no style (the original look).
 * DG-416: presentation density draws `PRESENTATION_METRICS` whatever the style.
 */
export const itemMetricsOf = (
  style: LaneGridItemStyle | undefined,
  density?: LaneGridDensity,
): ItemStyleMetrics | undefined =>
  density === "presentation"
    ? PRESENTATION_METRICS
    : style && style !== "classic"
      ? ITEM_STYLE_METRICS[style]
      : undefined;
