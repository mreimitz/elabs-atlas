/**
 * DG-174 — the illustration vocabulary's field definitions (docs/dialect-v2.md §14). A
 * `diagram: "2"`, `kind: illustration` file is checked with ROOT_DEF_ILLUSTRATION: the v2 root
 * plus `projection`, `elements`, `arrows`, (DG-182, iso) `scene`, (DG-183) `svg` with `parts` and
 * (DG-472) `figure`, a figure model, with `parts`. List items are open here and checked entry by entry
 * (ELEMENT_DEF and its per-type key table, ARROW_DEF), so one bad entry does not hide the others.
 * React-free.
 */
import { defineComponent, field } from "../../compat/definition";
import { DEFAULT_LABELS } from "./aliases";
import { ROOT_FIELDS_V2, type RootInputV2 } from "./definitions";
import {
  DEFAULT_PROJECTION,
  ILLUSTRATION_ANCHORS,
  ILLUSTRATION_ELEMENT_TYPES,
  ILLUSTRATION_EMPHASES,
  ILLUSTRATION_FILLS,
  ILLUSTRATION_HEADS,
  ILLUSTRATION_LINES,
  ILLUSTRATION_MAX,
  ILLUSTRATION_MAX_ITEMS,
  ILLUSTRATION_PROJECTIONS,
  ILLUSTRATION_REGION_LINES,
  ILLUSTRATION_TILE_FRAMES,
  ILLUSTRATION_ROUTES,
  type IllustrationAnchor,
  type IllustrationElementType,
  type IllustrationEmphasis,
  type IllustrationFill,
  type IllustrationHead,
  type IllustrationLine,
  type IllustrationProjection,
  type IllustrationRegionLine,
  type IllustrationTileFrame,
  type IllustrationRoute,
} from "./illustration-types";
import { ISO_MAX_PIPE_POINTS } from "./illustration-iso";
import {
  DEFAULT_FIGURE_HERO,
  DEFAULT_FIGURE_STYLE,
  FIGURE_HEROES,
  FIGURE_STYLES,
  type FigureHero,
  type FigureStyle,
} from "../../illustration/figure/display.mjs";

const OPEN_ENTRY = field.object({ fields: {}, open: true });
const COORD = field.number({ min: -ILLUSTRATION_MAX, max: ILLUSTRATION_MAX });
const LENGTH = (description: string) =>
  field.number({ min: 0, max: ILLUSTRATION_MAX, description });
const POINT = (description: string) =>
  field.array({ of: COORD, min: 2, max: 3, description });
const EMPHASIS = field.enum({
  values: ILLUSTRATION_EMPHASES,
  tier: "essential",
  description:
    "subject: the one accented element of the figure (accent colour, 1.5 px line). At most one per file.",
});
const ID = (what: string) =>
  field.string({
    min: 1,
    description: `Names this ${what} for arrows, stories (<element>#<part>) and notes; it becomes the drawing's part id. Omitted: derived from its label, title or text.`,
  });

export interface IllustrationLayerInput {
  id?: string;
  emphasis?: IllustrationEmphasis;
  texture?: boolean;
}

export const ILLUSTRATION_LAYER_DEF = defineComponent<IllustrationLayerInput>()(
  {
    id: "ill-layer",
    version: 0,
    label: "Layer",
    groups: [],
    fields: {
      id: ID("layer"),
      emphasis: EMPHASIS,
      texture: field.boolean({
        description: "Draws the dotted top on this layer.",
      }),
    },
    codeOnly: [],
    targets: [],
  },
);

export interface IllustrationSegmentInput {
  id?: string;
  label?: string;
  icon?: string;
  emphasis?: IllustrationEmphasis;
}

export const ILLUSTRATION_SEGMENT_DEF =
  defineComponent<IllustrationSegmentInput>()({
    id: "ill-segment",
    version: 0,
    label: "Segment",
    groups: [],
    fields: {
      id: ID("segment"),
      label: field.string({
        tier: "essential",
        description: "Text outside the ring at the segment's middle.",
      }),
      icon: field.string({
        description:
          "Icon name vendor/name drawn outside the ring at the segment's middle, the label beside it.",
      }),
      emphasis: EMPHASIS,
    },
    codeOnly: [],
    targets: [],
  });

export interface IllustrationElementInput {
  id?: string;
  type: IllustrationElementType;
  at?: readonly number[];
  emphasis?: IllustrationEmphasis;
  label?: string;
  ref?: string;
  icon?: string | null;
  art?: string | null;
  caption?: string;
  size?: number | readonly number[];
  text?: string;
  anchor?: IllustrationAnchor;
  textPlane?: "screen" | "top";
  width?: number;
  strong?: boolean;
  small?: boolean;
  letter?: string;
  title?: string;
  fill?: IllustrationFill;
  line?: IllustrationRegionLine;
  frame?: IllustrationTileFrame;
  texture?: boolean;
  layers?: readonly Record<string, unknown>[];
  gap?: number;
  radius?: number;
  height?: number;
  count?: number;
  thickness?: number;
  segments?: readonly Record<string, unknown>[];
  to?: readonly number[];
  for?: string;
  details?: readonly Record<string, unknown>[] | Record<string, unknown>;
  path?: readonly (readonly number[])[];
  rounded?: boolean;
  facing?: string;
  lift?: number;
  top?: number;
}

/**
 * Every element key, of every type. Which keys a type reads is ILLUSTRATION_ELEMENT_KEYS
 * (`illustration-types.ts`); a key of another type is `bad-element` (normalize-illustration.ts).
 */
export const ILLUSTRATION_ELEMENT_DEF =
  defineComponent<IllustrationElementInput>()({
    id: "ill-element",
    version: 0,
    label: "Element",
    groups: [],
    fields: {
      id: ID("element"),
      type: field.enum({
        values: ILLUSTRATION_ELEMENT_TYPES,
        required: true,
        tier: "essential",
        description:
          "tile (icon and label in a frame), caption (a line of text), badge (a circled letter), region (a framed area), slab, stack (layers), card, screen, cube, cylinder, disc-stack, hexagon, ring (segments), label (text naming an element) or leader (a dot, a line and text). iso only: block (a solid box), panel (an upright board), pipe (through cells) or cone.",
      }),
      // Required on every type but a pipe (normalize-illustration.ts; the schema's per-type rule).
      at: field.array({
        of: COORD,
        min: 2,
        max: 3,
        tier: "essential",
        description:
          "Where the element sits (every type but a pipe): flat [x, y] pixels on the 8 px grid (top-left of a box; the centre of a cylinder, disc-stack, hexagon, ring or badge; a leader's dot; a text's baseline start). iso: a cell [col, row, level] in whole numbers (the back corner of a footprint, the centre of a round shape or cone; level is the height it stands on, a slab's top).",
      }),
      emphasis: EMPHASIS,
      label: field.string({
        tier: "essential",
        description:
          "tile: the name under the icon; a catalog ref supplies it. Written empty, the tile is its icon alone (a bare tile's icon then fills the box).",
      }),
      ref: field.string({
        min: 1,
        description:
          "tile: what it is, catalog/<vendor>/<folder>/…/<entry>; supplies the label and icon unless written.",
      }),
      icon: field.string({
        nullable: true,
        // The pack's words (aliases.ts DESCRIPTION_LABELS, spellSchema).
        description: DEFAULT_LABELS["illustration-icon"],
      }),
      art: field.string({
        nullable: true,
        description:
          "tile: drawing reference design/<slug>, catalog/illustration-primitives/<slug> or ws/<id>, drawn in place of the icon; the icon stays the fallback.",
      }),
      caption: field.string({
        description: "tile: a short line under the label.",
      }),
      size: field.union({
        of: [
          LENGTH("cube: the side in pixels (iso: in cells)."),
          field.array({
            of: field.number({ min: 0, max: ILLUSTRATION_MAX }),
            min: 2,
            max: 2,
          }),
        ],
        description:
          "Width and height [w, h] in pixels on the grid (a cube: one number). iso: [w, d] whole cells (a screen or panel [w cells, h levels]; a cube one number). Omitted: the type's default.",
      }),
      text: field.string({
        tier: "essential",
        description: "caption, label or leader: the text.",
      }),
      textPlane: field.enum({
        values: ["screen", "top"],
        description:
          "Isometric caption, label, card or hexagon: screen keeps text upright (default); top projects it onto the top surface.",
      }),
      anchor: field.enum({
        values: ILLUSTRATION_ANCHORS,
        description:
          "caption or label: which end of the text sits at `at`: start (the default), middle or end.",
      }),
      width: LENGTH(
        "caption, label or leader: the width in pixels the text wraps at, on the grid. Omitted: one line.",
      ),
      strong: field.boolean({
        description:
          "caption or label: bold, as a name or a heading is set (the subject's weight without its accent).",
      }),
      small: field.boolean({
        description:
          "caption or label: the small text size (a note, an eyebrow).",
      }),
      letter: field.string({
        min: 1,
        description: "badge: the letter or digit in the circle (one or two).",
      }),
      title: field.string({
        tier: "essential",
        description: "region, card or hexagon: the heading text.",
      }),
      fill: field.enum({
        values: ILLUSTRATION_FILLS,
        description:
          "region, card or hexagon: paper (the default; a region with no fill draws only its frame) or wash; a card or hexagon also accent, accent-2 or ink, solid fills with paper ink on them.",
      }),
      line: field.enum({
        values: ILLUSTRATION_REGION_LINES,
        description:
          "region: solid (the default) or dashed frame. ring: solid (the default) segments, or dashed, a cycle: each segment a dashed arc ending in an arrowhead, its icon on the ring at the stage it starts and its label beyond, as a lifecycle wheel.",
      }),
      frame: field.enum({
        values: ILLUSTRATION_TILE_FRAMES,
        description:
          "tile: box (the default) or none, the icon and label without a frame, as a whitepaper draws a bare line icon.",
      }),
      texture: field.boolean({
        description: "slab: draws the dotted top.",
      }),
      layers: field.array({
        min: 1,
        max: 12,
        of: OPEN_ENTRY,
        description:
          "stack: the layers, bottom first: { id, emphasis, texture }. Each is a part (story target <stack>#<layer>).",
      }),
      gap: LENGTH(
        "stack: the space between layers in pixels (default 16); iso: from one layer's top to the next in levels (default 2).",
      ),
      radius: LENGTH(
        "cylinder, disc-stack, hexagon or ring: the radius in pixels (iso: in cells). iso cone: its base radius in cells (default 1).",
      ),
      height: LENGTH(
        "cylinder: the height in pixels (default 48); iso: in levels (default 2). iso block: in levels (default 1); cone: in levels (default 2).",
      ),
      count: field.integer({
        min: 1,
        max: 8,
        description: "disc-stack: how many discs (default 3).",
      }),
      thickness: LENGTH(
        "ring: the band width in pixels (default 24); iso: in cells (default 1).",
      ),
      segments: field.array({
        min: 1,
        max: 12,
        of: OPEN_ENTRY,
        description:
          "ring: the segments clockwise from the top: { id, label, emphasis }. Each is a part (story target <ring>#<segment>).",
      }),
      to: POINT(
        "leader: where the line ends and the text begins, [x, y] pixels (iso: a cell [col, row, level]).",
      ),
      for: field.string({
        min: 1,
        description: "label or leader: the id of the element it names.",
      }),
      details: field.union({
        of: [field.array({ of: OPEN_ENTRY }), OPEN_ENTRY],
        description:
          "iso: face details in whole face pixels from the face's back top corner. block, slab, cube: { top, left, right } lists (a cylinder: top only); panel: a list on its front. Each names one preset: text [u, v, w] (lines, gap, accent), bars [u, v, w, h] (values 0..1, accent index), spark [u, v, w, h] (values, accent), grille [u, v, w, h] (pitch), ports [u, v] (count, pitch, r), led [u, v] (r), screen [u, v, w, h], icon <name> (at [u, v], size), or label <text> (at [u, v], size, accent).",
      }),
      path: field.array({
        of: field.array({ of: COORD }),
        max: ISO_MAX_PIPE_POINTS,
        tier: "essential",
        description:
          "pipe: the cells it runs through, [[col, row, level], …], at least two; each leg changes one of the three.",
      }),
      rounded: field.boolean({
        description: "block: rounds its upright edges.",
      }),
      facing: field.string({
        description:
          "panel: left (the default; its front on the +y face, it runs along the columns) or right (its front on the +x face, it runs along the rows).",
      }),
      lift: LENGTH(
        "panel: how many levels it hangs above its at (default 0), a floating card.",
      ),
      top: LENGTH(
        "cone: the radius of its top in cells (default 0, a point; more, a frustum).",
      ),
    },
    codeOnly: [],
    targets: [],
  });

/** DG-182: an iso scene's plinth, for the schema and editor help (normalized by hand). */
export const ILLUSTRATION_PLINTH_DEF = defineComponent<{
  at?: readonly number[];
  size?: readonly number[];
  height?: number;
}>()({
  id: "ill-plinth",
  version: 0,
  label: "Plinth",
  groups: [],
  fields: {
    at: field.array({
      of: COORD,
      min: 3,
      max: 3,
      description:
        "The back corner cell [col, row, level]; level is its top, where the figure stands. Omitted: fitted under the elements.",
    }),
    size: field.array({
      of: field.number({ min: 1, max: ILLUSTRATION_MAX }),
      min: 2,
      max: 2,
      description:
        "[w, d] cells. Omitted: the elements' footprint and one cell around it.",
    }),
    height: field.number({
      min: 1,
      max: 16,
      description: "In levels (default 1).",
    }),
  },
  codeOnly: [],
  targets: [],
});

/** DG-182: an iso figure's `scene`, for the schema and editor help (normalized by hand). */
export const ILLUSTRATION_SCENE_DEF = defineComponent<{
  plinth?: boolean | Record<string, unknown>;
  grid?: boolean;
  float?: boolean;
}>()({
  id: "ill-scene",
  version: 0,
  label: "Scene",
  groups: [],
  fields: {
    plinth: field.union({
      of: [field.boolean(), OPEN_ENTRY],
      description:
        "The low base the figure stands on: false or omitted, none (the default); true, fitted under the elements; or { at, size, height }.",
    }),
    grid: field.boolean({
      description: "The faded floor grid behind the figure (default true).",
    }),
    float: field.boolean({
      description:
        "The whole figure lifts gently on hover (default true); its parts still play on their own.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface IllustrationArrowInput {
  id?: string;
  from: string;
  to: string;
  label?: string;
  line?: IllustrationLine;
  head?: IllustrationHead;
  route?: IllustrationRoute;
  emphasis?: IllustrationEmphasis;
}

export const ILLUSTRATION_ARROW_DEF = defineComponent<IllustrationArrowInput>()(
  {
    id: "ill-arrow",
    version: 0,
    label: "Arrow",
    groups: [],
    fields: {
      id: field.string({
        min: 1,
        description:
          "Names this arrow for stories; it becomes the drawing's part id. Omitted: <from>-><to>.",
      }),
      from: field.string({ required: true, min: 1 }),
      to: field.string({ required: true, min: 1 }),
      label: field.string({
        tier: "essential",
        description: "Text beside the arrow's longest stretch.",
      }),
      line: field.enum({
        values: ILLUSTRATION_LINES,
        description: "solid (the default), double, dashed or dotted.",
      }),
      head: field.enum({
        values: ILLUSTRATION_HEADS,
        description:
          "Where the heads are: end (the default; the sugar's -> ), start (<-), both (<->) or none.",
      }),
      route: field.enum({
        values: ILLUSTRATION_ROUTES,
        description:
          "auto (straight when the ends face each other, else one bend; the default), straight (a direct line, also diagonal) or elbow (one bend).",
      }),
      emphasis: EMPHASIS,
    },
    codeOnly: [],
    targets: [],
  },
);

/** DG-183: one entry of a free drawing's `parts`, for the schema and editor help (normalized by hand). */
export const ILLUSTRATION_PART_DEF = defineComponent<{
  title?: string;
  documentation?: string;
}>()({
  id: "ill-part",
  version: 0,
  label: "Part",
  groups: [],
  fields: {
    title: field.string({
      min: 1,
      tier: "essential",
      description:
        "The part's name: the heading of its hover card, and what the keyboard cursor announces.",
    }),
    documentation: field.string({
      description:
        "Markdown shown on the part's hover card: what the part is and does.",
    }),
  },
  codeOnly: [],
  targets: [],
});

/**
 * DG-476 M1: a figure model's `display`, for the schema and editor help (normalized in
 * normalize-illustration-figure.ts): how the figure is shown, kept beside the model.
 */
export const FIGURE_DISPLAY_DEF = defineComponent<{
  style?: FigureStyle;
  hero?: FigureHero;
}>()({
  id: "ill-display",
  version: 0,
  label: "Display",
  groups: [],
  fields: {
    style: field.enum({
      values: FIGURE_STYLES,
      default: DEFAULT_FIGURE_STYLE,
      tier: "essential",
      description:
        "How the figure is drawn: line (the default, outlines with the hero in the accent), accent (the hero filled with the accent), dots, pencil or walls (drawn live, each loaded when first used; where a live frame cannot be drawn, the line still stands in). A document embed may choose another with figurestyle.",
    }),
    hero: field.enum({
      values: FIGURE_HEROES,
      default: DEFAULT_FIGURE_HERO,
      description:
        "The line style's hero drawing: accent-line (the default, the hero outlined in the accent) or dark-line (outlined in ink). The other styles draw their own hero.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputIllustration extends RootInputV2 {
  projection?: IllustrationProjection;
  elements?: readonly Record<string, unknown>[];
  arrows?: readonly (string | Record<string, unknown>)[];
  scene?: Record<string, unknown>;
  svg?: string;
  parts?: Record<string, unknown>;
  figure?: Record<string, unknown>;
  display?: Record<string, unknown>;
}

export const ROOT_DEF_ILLUSTRATION = defineComponent<RootInputIllustration>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui illustration, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    projection: field.enum({
      values: ILLUSTRATION_PROJECTIONS,
      default: DEFAULT_PROJECTION,
      tier: "essential",
      description:
        "flat (the default): a 2D figure, at is [x, y] pixels on the 8 px grid. iso: an isometric figure, at is a cell [col, row, level] (cell 32 px, level 16 px), drawn back to front; a region is refused.",
    }),
    elements: field.array({
      max: ILLUSTRATION_MAX_ITEMS,
      of: OPEN_ENTRY,
      description:
        "The placed elements, drawn in order (a later element covers an earlier one); iso draws them back to front from the camera.",
    }),
    arrows: field.array({
      max: ILLUSTRATION_MAX_ITEMS,
      of: field.union({ of: [field.string({ min: 1 }), OPEN_ENTRY] }),
      description:
        "Arrows between shape elements: a -> b, a <- b, a <-> b, a -> b: label, or { from, to, label, line, head, route, emphasis }.",
    }),
    // DG-182: checked key by key in normalize-illustration-iso.ts (ILLUSTRATION_SCENE_DEF).
    scene: field.object({
      fields: {},
      open: true,
      description:
        "iso only: { plinth, grid, float }. The faded floor grid, then the figure as one group that floats on hover; a plinth only when written (plinth: true fits one under the elements).",
    }),
    // DG-183: a free drawing instead of elements; checked in normalize-illustration-svg.ts.
    svg: field.string({
      min: 1,
      tier: "essential",
      description:
        'A free-drawn figure instead of elements: one <svg> with a viewBox, colours through var(--ink), var(--accent) and the other tokens, parts named by data-part. It may animate: data-motion="draw", "flow" or "pulse", SMIL animate, animateTransform and animateMotion over shapes, colours and transforms, and one <style> of @keyframes and rules. No script, links, images or external references. Write it as a | block.',
    }),
    parts: field.object({
      fields: {},
      open: true,
      description:
        "With svg: a title and documentation for each data-part id of the drawing (its hover card). Story targets, notes and callouts name those ids.",
    }),
    // DG-472: a figure model instead of elements; checked in normalize-illustration-figure.ts
    // by the model's own validator (src/illustration/figure/model.mjs).
    figure: field.object({
      fields: {},
      open: true,
      description:
        "A figure model instead of elements, arrows, a scene or svg: an object described as data (model: atlas-figure/1, intro, hero, parts, dense). Atlas derives the still from it in the line look; the still is never written in the file. Each model part is one named part: the root parts documents it by id, and story targets, notes and callouts name it.",
    }),
    // DG-476: how the figure model is shown, beside it and never inside it; checked in
    // normalize-illustration-figure.ts (FIGURE_DISPLAY_DEF).
    display: field.object({
      fields: {},
      open: true,
      description:
        "With figure: how the figure is shown, { style, hero }. style is line (the default), accent, dots, pencil or walls; hero is the line style's hero drawing, accent-line (the default) or dark-line. The model stays the same in every style.",
    }),
  },
  codeOnly: [],
  targets: [],
});
