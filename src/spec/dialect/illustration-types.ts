/**
 * DG-174 — the illustration vocabulary (docs/dialect-v2.md §14). Read only under `diagram: "2"`
 * with `kind: illustration`: a free layout on a sheet, drawn with the illustration kit
 * (`src/illustration/kit/`). Every element carries `at` (DG-182: a pipe its `path`); the flat
 * projection reads it as pixels on the 8 px grid. The isometric projection (`[col, row, level]`
 * cells) is DG-175; its solids, face details and scene are DG-182. Pure and
 * React-free.
 */
import type { FigureDisplay } from "../../illustration/figure/display.mjs";
import { ID_SOURCE } from "./ids";

/** The root `projection:` values. Only the implemented ones draw; the rest are refused. */
export const ILLUSTRATION_PROJECTIONS = ["flat", "iso"] as const;
export type IllustrationProjection = (typeof ILLUSTRATION_PROJECTIONS)[number];
/** The projections that draw today (DG-174 flat, DG-175 iso). */
export const IMPLEMENTED_PROJECTIONS: readonly IllustrationProjection[] = [
  "flat",
  "iso",
];
export const DEFAULT_PROJECTION: IllustrationProjection = "flat";

/** The flat page grid in pixels (`docs/illustration-standard.md`). */
export const ILLUSTRATION_GRID = 8;
/** The longest side of the sheet in pixels; `at`, sizes and radii stay inside it (DG-472: one
 * constant with the shared drawing size). */
export { ILLUSTRATION_MAX } from "../../illustration/figure/drawing-size.mjs";
/** At most this many elements, arrows, layers or segments per list. */
export const ILLUSTRATION_MAX_ITEMS = 300;

/**
 * Element types: marketecture's tile, caption, badge and region, plus the kit's primitives
 * (concept §7). An arrow is its own list (`arrows:`), as in marketecture.
 */
export const ILLUSTRATION_ELEMENT_TYPES = [
  "tile",
  "caption",
  "badge",
  "region",
  "slab",
  "stack",
  "card",
  "screen",
  "cube",
  "cylinder",
  "disc-stack",
  "hexagon",
  "ring",
  "label",
  "leader",
  // DG-182: solids only the iso projection draws.
  "block",
  "panel",
  "pipe",
  "cone",
] as const;
export type IllustrationElementType =
  (typeof ILLUSTRATION_ELEMENT_TYPES)[number];

/** Element types an arrow may start or end at (the shapes; text and marks are not ends). */
export const ILLUSTRATION_SHAPES: ReadonlySet<IllustrationElementType> =
  new Set<IllustrationElementType>([
    "tile",
    "region",
    "slab",
    "stack",
    "card",
    "screen",
    "cube",
    "cylinder",
    "disc-stack",
    "hexagon",
    "ring",
    "block",
    "panel",
    "cone",
  ]);

/** DG-182: the element types only `projection: iso` draws (refused under flat). */
export const ILLUSTRATION_ISO_ONLY: ReadonlySet<IllustrationElementType> =
  new Set<IllustrationElementType>(["block", "panel", "pipe", "cone"]);

/** Keys every element reads (a pipe reads `path` in place of `at`). */
export const ILLUSTRATION_COMMON_KEYS = ["id", "type", "at", "emphasis"];
/** The keys each element type reads besides the common ones; any other is `bad-element`. */
export const ILLUSTRATION_ELEMENT_KEYS: Readonly<
  Record<IllustrationElementType, readonly string[]>
> = {
  tile: ["label", "ref", "icon", "art", "caption", "size", "frame"],
  caption: ["text", "anchor", "width", "strong", "small", "textPlane"],
  badge: ["letter"],
  region: ["size", "title", "fill", "line"],
  slab: ["size", "texture", "details"],
  stack: ["size", "layers", "gap"],
  card: ["size", "title", "fill", "textPlane"],
  screen: ["size", "icon"],
  cube: ["size", "details"],
  cylinder: ["radius", "height", "details"],
  "disc-stack": ["radius", "count"],
  hexagon: ["radius", "title", "fill", "icon", "textPlane"],
  ring: ["radius", "thickness", "segments", "line"],
  label: ["text", "anchor", "for", "width", "strong", "small", "textPlane"],
  leader: ["to", "text", "for", "width"],
  block: ["size", "height", "rounded", "details"],
  panel: ["size", "facing", "lift", "details"],
  pipe: ["path"],
  cone: ["radius", "top", "height"],
};

/** Default sizes in pixels (on the grid) when `size` is not written. */
export const ILLUSTRATION_DEFAULT_SIZE: Readonly<
  Partial<Record<IllustrationElementType, readonly [number, number]>>
> = {
  tile: [112, 88],
  region: [320, 192],
  slab: [192, 96],
  stack: [192, 64],
  card: [160, 96],
  screen: [128, 88],
};
export const ILLUSTRATION_DEFAULT_CUBE = 48;
export const ILLUSTRATION_DEFAULT_RADIUS: Readonly<
  Partial<Record<IllustrationElementType, number>>
> = {
  cylinder: 32,
  "disc-stack": 32,
  hexagon: 64,
  ring: 72,
};

/** `emphasis: subject` marks the one accented element (`docs/illustration-standard.md`). */
export const ILLUSTRATION_EMPHASES = ["subject"] as const;
export type IllustrationEmphasis = (typeof ILLUSTRATION_EMPHASES)[number];
/**
 * Fills a region, card or hexagon may take: four of the seven tokens. `accent` and `ink` are solid
 * fills drawn with paper ink (a hexagon that is the figure's centrepiece); a region takes only
 * `paper` or `wash`.
 */
export const ILLUSTRATION_FILLS = [
  "paper",
  "wash",
  "accent",
  "accent-2",
  "ink",
] as const;
/** The fills drawn with paper (light) ink on them. */
export const ILLUSTRATION_SOLID_FILLS: readonly IllustrationFill[] = [
  "accent",
  "accent-2",
  "ink",
];
export type IllustrationFill = (typeof ILLUSTRATION_FILLS)[number];
/** A tile's frame: the box (the default) or none (a bare icon with its label). */
export const ILLUSTRATION_TILE_FRAMES = ["box", "none"] as const;
export type IllustrationTileFrame = (typeof ILLUSTRATION_TILE_FRAMES)[number];
/** A region's outline. */
export const ILLUSTRATION_REGION_LINES = ["solid", "dashed"] as const;
export type IllustrationRegionLine = (typeof ILLUSTRATION_REGION_LINES)[number];
/** Text anchors of a caption and a label. */
export const ILLUSTRATION_ANCHORS = ["start", "middle", "end"] as const;
export type IllustrationAnchor = (typeof ILLUSTRATION_ANCHORS)[number];
/** DG-182: which face of a panel is its front. */
export const ILLUSTRATION_PANEL_FACINGS = ["left", "right"] as const;
export type IllustrationPanelFacing =
  (typeof ILLUSTRATION_PANEL_FACINGS)[number];
/** An arrow's line. */
export const ILLUSTRATION_LINES = [
  "solid",
  "double",
  "dashed",
  "dotted",
] as const;
export type IllustrationLine = (typeof ILLUSTRATION_LINES)[number];
/** Where an arrow draws its heads. */
export const ILLUSTRATION_HEADS = ["end", "start", "both", "none"] as const;
export type IllustrationHead = (typeof ILLUSTRATION_HEADS)[number];
/** An arrow's route, as marketecture's: auto (straight when the ends face each other). */
export const ILLUSTRATION_ROUTES = ["auto", "straight", "elbow"] as const;
export type IllustrationRoute = (typeof ILLUSTRATION_ROUTES)[number];

/**
 * The arrow sugar: `a -> b`, `a <- b`, `a <-> b` between element ids (never dotted). Groups: 1
 * from, 2 arrow, 3 to. `<-` draws the head at `from`, `<->` at both ends.
 */
export const ILLUSTRATION_ARROW_PATTERN = `^\\s*(${ID_SOURCE})\\s*(<->|->|<-)\\s*(${ID_SOURCE})\\s*$`;
export const ILLUSTRATION_ARROW_RE = new RegExp(
  ILLUSTRATION_ARROW_PATTERN,
  "d",
);
/** The head each sugar arrow draws. */
export const ILLUSTRATION_ARROW_HEAD: Readonly<
  Record<string, IllustrationHead>
> = { "->": "end", "<-": "start", "<->": "both" };

/**
 * An id the drawing can carry as a `data-part` (the illustration contract's grammar): a letter
 * first, at most 64 characters. Stricter than the dialect's id (no leading `_`).
 */
export const ILLUSTRATION_PART_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** A layer of a stack (bottom first). */
export interface IllustrationLayerSpec {
  /** `elements[2].layers[1]`. */
  path: string;
  id: string;
  idWritten: boolean;
  emphasis?: IllustrationEmphasis;
  texture?: boolean;
}

/** A segment of a ring (clockwise from the top). */
export interface IllustrationSegmentSpec {
  path: string;
  id: string;
  idWritten: boolean;
  label?: string;
  /** An icon (vendor/name) drawn beside the label, outside the ring. */
  icon?: string;
  emphasis?: IllustrationEmphasis;
}

/** DG-182: the face details a solid can carry (docs/dialect-v2.md §15.6). */
export const ILLUSTRATION_DETAIL_PRESETS = [
  "text",
  "label",
  "bars",
  "spark",
  "grille",
  "ports",
  "led",
  "screen",
  "icon",
] as const;
export type IllustrationDetailPreset =
  (typeof ILLUSTRATION_DETAIL_PRESETS)[number];
/** The faces details go on: a solid's `top`, `left` (+y) and `right` (+x); a panel's `front`. */
export type IllustrationFace = "top" | "left" | "right" | "front";
/** Which `details` faces each type takes; a panel takes a list (its front). */
export const ILLUSTRATION_DETAIL_FACES: Readonly<
  Partial<Record<IllustrationElementType, readonly IllustrationFace[]>>
> = {
  block: ["top", "left", "right"],
  slab: ["top", "left", "right"],
  cube: ["top", "left", "right"],
  cylinder: ["top"],
  panel: ["front"],
};
/** The keys each preset reads besides its own (`text: [u, v, w]`, `icon: <name>`). */
export const ILLUSTRATION_DETAIL_KEYS: Readonly<
  Record<IllustrationDetailPreset, readonly string[]>
> = {
  text: ["lines", "gap", "accent"],
  label: ["at", "size", "accent"],
  bars: ["values", "accent"],
  spark: ["values", "accent"],
  grille: ["pitch"],
  ports: ["count", "pitch", "r"],
  led: ["r"],
  screen: [],
  icon: ["at", "size"],
};

/** One face detail, in face pixels (u right, v down from the face's back top corner). */
export interface IllustrationDetailSpec {
  /** `elements[2].details.top[0]`. */
  path: string;
  preset: IllustrationDetailPreset;
  /**
   * The preset's numbers as written: text `[u, v, w]`; bars, spark, grille and screen
   * `[u, v, w, h]`; ports and led `[u, v]`; an icon's `at` `[u, v]`.
   */
  box: readonly number[];
  /** An icon detail's name (vendor/name). */
  icon?: string;
  label?: string;
  /** An icon's side in pixels (default 24). */
  size?: number;
  lines?: number;
  gap?: number;
  values?: readonly number[];
  /** text and spark: `true` draws it in the accent; bars: the index of the accented bar. */
  accent?: boolean | number;
  pitch?: number;
  count?: number;
  r?: number;
}

/** A scene's plinth as written: the top cell `at`, `size` [w, d] cells, `height` levels. */
export interface IllustrationPlinthSpec {
  at?: readonly number[];
  size?: readonly number[];
  height?: number;
}

/** DG-182: an iso figure's `scene` (docs/dialect-v2.md §15.7). */
export interface IllustrationSceneSpec {
  /**
   * The plinth under the figure. Absent: none (the default; there is no baseplate unless the
   * file asks for one). `true` is a plinth fitted under the elements; a mapping places it, its
   * missing keys fitted.
   */
  plinth?: IllustrationPlinthSpec;
  /** The faded floor grid (default true). */
  grid: boolean;
  /** The figure floats as one on hover (default true). */
  float: boolean;
}

/** One element; only the keys of its type are present. */
export interface IllustrationElementSpec {
  /** `elements[3]`, as the source map and issues address it. */
  path: string;
  id: string;
  idWritten: boolean;
  type: IllustrationElementType;
  /** As written: `[x, y]` px (flat) or `[col, row, level]` whole cells (iso, DG-175). */
  at: readonly number[];
  emphasis?: IllustrationEmphasis;
  label?: string;
  /** A tile's `catalog/…` ref; it supplies the label and icon the tile does not write. */
  ref?: string;
  /** The keys a tile's ref supplies because they are not written (`label`, `icon`). */
  unwritten?: readonly ("label" | "icon")[];
  /** The catalog entry name once the ref resolved. */
  catalogEntry?: string;
  icon?: string;
  /** DG-172 grammar: `design/<slug>` or `ws/<id>`. */
  art?: string;
  caption?: string;
  size?: readonly number[];
  text?: string;
  anchor?: IllustrationAnchor;
  textPlane?: "screen" | "top";
  /** A caption's, label's or leader's wrap width in pixels; omitted, the text stays on one line. */
  width?: number;
  /** A caption or label in the bold weight (without the subject's accent). */
  strong?: boolean;
  /** A caption or label in the small text size. */
  small?: boolean;
  letter?: string;
  title?: string;
  fill?: IllustrationFill;
  line?: IllustrationRegionLine;
  /** A tile's frame: `none` draws the icon and label without the box. */
  frame?: IllustrationTileFrame;
  texture?: boolean;
  layers?: readonly IllustrationLayerSpec[];
  gap?: number;
  radius?: number;
  height?: number;
  count?: number;
  thickness?: number;
  segments?: readonly IllustrationSegmentSpec[];
  /** A leader's tail end, a free point as `at` is. */
  to?: readonly number[];
  /** The element a label or leader names. */
  for?: string;
  /** DG-182: face details, by face (a panel's are `front`). */
  details?: Partial<
    Record<IllustrationFace, readonly IllustrationDetailSpec[]>
  >;
  /**
   * DG-182: a pipe's `path`, its cells `[col, row, level]`, each leg along one axis (`path`
   * already names the element's place in the file).
   */
  cells?: readonly (readonly number[])[];
  /** DG-182: a block's rounded upright edges. */
  rounded?: boolean;
  /** DG-182: which face of a panel is its front: left (the +y face) or right (the +x face). */
  facing?: IllustrationPanelFacing;
  /** DG-182: how many levels a panel hangs above its `at`. */
  lift?: number;
  /** DG-182: a cone's top radius in cells (0, a point). */
  top?: number;
}

export interface IllustrationArrowSpec {
  path: string;
  form: "string" | "shorthand" | "object";
  /** Authored, else `<from>-><to>` (then `#2`, `#3`), as a marketecture arrow's. */
  id: string;
  idWritten: boolean;
  from: string;
  to: string;
  label?: string;
  line?: IllustrationLine;
  head: IllustrationHead;
  route?: IllustrationRoute;
  emphasis?: IllustrationEmphasis;
}

/** DG-183: what `parts` says about one part of a free drawing. */
export interface IllustrationPartDoc {
  /** The part's name: its hover card heading and what the keyboard cursor announces. */
  title?: string;
  /** Markdown shown on the part's hover card. */
  documentation?: string;
}

/** DG-183: a free-drawn figure, the root `svg` and its `parts` (docs/dialect-v2.md §14.9). */
export interface IllustrationDrawingSpec {
  /** The SVG text as written. */
  svg: string;
  /** Whether the shared SVG rules admitted it; a refused drawing is not drawn. */
  ok: boolean;
  /** The drawing's `data-part` ids in document order (none when refused). */
  partIds: readonly string[];
  /** The documentation written under `parts`, by part id (only ids the drawing has). */
  parts: Readonly<Record<string, IllustrationPartDoc>>;
  /** The size the figure is drawn at, in pixels (its width and height, else its viewBox). */
  width: number;
  height: number;
}

/**
 * DG-472: a figure model, the root `figure` and its `parts` (docs/dialect-v2.md §16). The body
 * is kept as written; the still is derived from it by the compile and never stored here.
 */
export interface IllustrationFigureSpec {
  /** The `figure` body as written (plain data, an `atlas-figure/1` model when `ok`). */
  model: Readonly<Record<string, unknown>>;
  /** Whether the model validator and the still's geometry rules accepted it. */
  ok: boolean;
  /** The model's part ids in model order (each one named part of the still). */
  partIds: readonly string[];
  /** The documentation written under `parts`, by part id (only ids the model has). */
  parts: Readonly<Record<string, IllustrationPartDoc>>;
  /**
   * DG-476: how the figure is shown (the root `display`, defaults filled in), kept beside the
   * model and never inside it. A host embed may override it before the compile.
   */
  display: FigureDisplay;
}

export interface IllustrationSpec {
  projection: IllustrationProjection;
  elements: readonly IllustrationElementSpec[];
  arrows: readonly IllustrationArrowSpec[];
  /** DG-182: iso only; absent, the figure is drawn as before (no grid, plinth or float). */
  scene?: IllustrationSceneSpec;
  /** DG-183: a free drawing; the figure then has no elements, arrows or scene. */
  drawing?: IllustrationDrawingSpec;
  /** DG-472: a figure model; the figure then has no elements, arrows, scene or drawing. */
  figure?: IllustrationFigureSpec;
}

/** The ids a drawing carries as parts: every element, layer and segment id. */
export function illustrationPartIds(spec: IllustrationSpec): {
  /** Element id to its inner part ids (a stack's layers, a ring's segments). */
  inner: Map<string, string[]>;
  elements: Map<string, IllustrationElementSpec>;
} {
  const inner = new Map<string, string[]>();
  const elements = new Map<string, IllustrationElementSpec>();
  for (const element of spec.elements) {
    if (!elements.has(element.id)) elements.set(element.id, element);
    const ids = [
      ...(element.layers ?? []).map((l) => l.id),
      ...(element.segments ?? []).map((s) => s.id),
    ];
    if (ids.length) inner.set(element.id, ids);
  }
  return { inner, elements };
}
