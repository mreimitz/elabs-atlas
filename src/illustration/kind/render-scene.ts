/**
 * DG-174 — an illustration file's drawing: the normalized `IllustrationSpec` (docs/dialect-v2.md
 * §14) through the illustration kit (`src/illustration/kit/`) to one contract SVG
 * (`atlas-illustration/1`: every element, layer, segment and arrow is a `data-part`). The same
 * function serves the compile (the drawing's size, and the arrows it cannot draw), the canvas and
 * the published viewer, so they cannot draw differently. Pure and React-free: icons and art come
 * in as already converted drawings (`iconFromText`), never fetched here.
 *
 * The isometric projection (DG-175): `ILLUSTRATION_CAMERAS` holds one camera per projection
 * (`flat` and `iso`), and `ELEMENT_BOXES` the screen box an arrow attaches to per projection; the
 * iso shapes live in `render-iso.ts`. DG-182: under iso a root `scene` wraps the parts in the
 * kit's stage (floor grid, one floating group, a plinth only when the file asks); without one the
 * drawing is unchanged.
 */
import { flat, iso, type Camera } from "../kit/camera.mjs";
import type { ConvertedIcon } from "../kit/icon-core.mjs";
import { iconElementFrom } from "../kit/icon-core.mjs";
import {
  badge,
  card,
  connector,
  cube,
  cylinder,
  discStack,
  group,
  hexagon,
  inkOn,
  label as labelPart,
  leader,
  part,
  repaint,
  ring,
  roundRect,
  screen,
  slab,
  text,
  type Part,
  type SvgNode,
} from "../kit/primitives.mjs";
import { render, type RenderMeta } from "../kit/scene.mjs";
import { CLEARANCE, DROP, FONT, SLAB, STROKE } from "../kit/tokens.mjs";
import {
  ILLUSTRATION_DEFAULT_CUBE,
  ILLUSTRATION_DEFAULT_RADIUS,
  ILLUSTRATION_DEFAULT_SIZE,
  ILLUSTRATION_GRID,
  ILLUSTRATION_PART_ID_RE,
  ILLUSTRATION_SHAPES,
  type IllustrationArrowSpec,
  type IllustrationElementSpec,
  type IllustrationProjection,
  type IllustrationSpec,
} from "../../spec/dialect/illustration-types";
import { isoArrow, isoShape, isoStage } from "./render-iso";
import { groupStackContents } from "./group-stack-contents";
import {
  stackGrowth,
  illustrationPartFrames,
  type StackGrowth,
  type PartFrame,
} from "./stack-geometry";

/** The camera of each projection that draws (DG-175: iso, drawn by render-iso.ts). */
export const ILLUSTRATION_CAMERAS: Readonly<
  Partial<Record<IllustrationProjection, () => Camera>>
> = {
  flat: () => flat({ grid: ILLUSTRATION_GRID }),
  iso: () => iso(),
};

/** The camera a projection draws with, or null when it does not draw yet. */
export function cameraFor(projection: IllustrationProjection): Camera | null {
  return ILLUSTRATION_CAMERAS[projection]?.() ?? null;
}

/** Defaults the dialect documents (illustration-definitions.ts). */
export const ILLUSTRATION_DEFAULTS = {
  cylinderHeight: 48,
  ringThickness: 24,
  discCount: 3,
  stackGap: 16,
  /** A tile's icon side in pixels. */
  tileIcon: 32,
  /** The drawing of an empty or undrawable file. */
  empty: [160, 96] as const,
} as const;

export interface IllustrationRenderOptions {
  /** The accessible name (the diagram's title). */
  title: string;
  /** An icon name's converted drawing; undefined while unknown, not loaded or not drawable. */
  icons?: (name: string) => ConvertedIcon | undefined;
  /** An art reference's converted drawing (`design/<slug>`, `ws/<id>`), when loaded. */
  art?: (reference: string) => ConvertedIcon | undefined;
  /**
   * The ink of the free-standing text (captions, labels, leaders): `paper` when the figure sits
   * on a dark surface such as a document's dark band, so those stay readable while the shapes
   * keep their paper fill, as the sample whitepaper draws them. Text standing inside a light box
   * (`lightBoxes`) keeps the ink token. Default `ink`.
   */
  labelInk?: "ink" | "paper";
}

/** Something the file says that cannot be drawn; the rest of the figure still draws. */
export interface IllustrationProblem {
  /** The dialect path (`arrows[2]`, `elements[4]`). */
  path: string;
  message: string;
}

export interface IllustrationRender {
  growth?: StackGrowth;
  partFrames?: Record<string, PartFrame>;
  /** The contract SVG; null when nothing can be drawn. */
  svg: string | null;
  meta: RenderMeta | null;
  /** The drawing's size in pixels (the view box). */
  width: number;
  height: number;
  /** Every part id the drawing carries, in document order. */
  partIds: string[];
  /** A drawn arrow's dialect id (`a->b`, or the authored one) to its part id. */
  arrowParts: Record<string, string>;
  problems: IllustrationProblem[];
}

/** A screen box. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const snap = (v: number) =>
  Math.round(v / ILLUSTRATION_GRID) * ILLUSTRATION_GRID;
const pointOf = (at: readonly number[] | undefined): [number, number] => [
  snap(at?.[0] ?? 0),
  snap(at?.[1] ?? 0),
];
const sizeOf = (e: IllustrationElementSpec): [number, number] => {
  const fallback = ILLUSTRATION_DEFAULT_SIZE[e.type] ?? [96, 64];
  const s = e.size;
  return s && s.length >= 2
    ? [snap(s[0]!), snap(s[1]!)]
    : [fallback[0], fallback[1]];
};
const cubeSide = (e: IllustrationElementSpec) =>
  e.size?.length === 1 ? snap(e.size[0]!) : ILLUSTRATION_DEFAULT_CUBE;
const radiusOf = (e: IllustrationElementSpec) =>
  e.radius ?? ILLUSTRATION_DEFAULT_RADIUS[e.type] ?? 32;
const subject = (e: { emphasis?: string }) => e.emphasis === "subject";
const line = (e: { emphasis?: string }) =>
  subject(e)
    ? { stroke: "accent", weight: STROKE.emphasis }
    : { stroke: "ink", weight: STROKE.hairline };

/** A stack's distance between two layers' tops, rounded up to the grid so every layer is on it. */
function stackStep(e: IllustrationElementSpec): number {
  const [, h] = sizeOf(e);
  const raw = h + SLAB + DROP + (e.gap ?? ILLUSTRATION_DEFAULTS.stackGap);
  return Math.ceil(raw / ILLUSTRATION_GRID) * ILLUSTRATION_GRID;
}

/** The flat screen box of a shape: what an arrow attaches to. */
function flatBox(e: IllustrationElementSpec): Box {
  const [x, y] = pointOf(e.at);
  switch (e.type) {
    case "slab": {
      const [w, h] = sizeOf(e);
      return { x0: x, y0: y, x1: x + w, y1: y + h + SLAB };
    }
    case "stack": {
      const [w, h] = sizeOf(e);
      const n = Math.max(1, e.layers?.length ?? 1);
      return {
        x0: x,
        y0: y,
        x1: x + w,
        y1: y + (n - 1) * stackStep(e) + h + SLAB,
      };
    }
    case "screen": {
      const [w, h] = sizeOf(e);
      return { x0: x, y0: y, x1: x + w, y1: y + h + 8 };
    }
    case "cube": {
      const s = cubeSide(e);
      return {
        x0: x,
        y0: y - ILLUSTRATION_GRID,
        x1: x + s + ILLUSTRATION_GRID,
        y1: y + s,
      };
    }
    case "cylinder": {
      const r = radiusOf(e);
      const h = e.height ?? ILLUSTRATION_DEFAULTS.cylinderHeight;
      return { x0: x - r, y0: y - h - r / 3, x1: x + r, y1: y + r / 3 };
    }
    case "disc-stack": {
      const r = radiusOf(e);
      const n = e.count ?? ILLUSTRATION_DEFAULTS.discCount;
      const h = n * 8 + (n - 1) * 4;
      return { x0: x - r, y0: y - h - r / 3, x1: x + r, y1: y + r / 3 };
    }
    case "hexagon": {
      const r = radiusOf(e);
      const half = (r * Math.sqrt(3)) / 2;
      return { x0: x - half, y0: y - r, x1: x + half, y1: y + r };
    }
    case "ring": {
      const r = radiusOf(e);
      return { x0: x - r, y0: y - r, x1: x + r, y1: y + r };
    }
    default: {
      const [w, h] = sizeOf(e);
      return { x0: x, y0: y, x1: x + w, y1: y + h };
    }
  }
}

/** The box an arrow attaches to, per projection. DG-175 adds `iso`. */
export const ELEMENT_BOXES: Readonly<
  Partial<Record<IllustrationProjection, (e: IllustrationElementSpec) => Box>>
> = { flat: flatBox };

// ── Elements ─────────────────────────────────────────────────────────────────────────

/** A tile: a framed icon (or art) with its label and caption below. */
function tile(
  cam: Camera,
  e: IllustrationElementSpec,
  options: IllustrationRenderOptions,
  boxes: readonly FilledBox[] = [],
): Part {
  const [x, y] = pointOf(e.at);
  const [w, h] = sizeOf(e);
  const emphasis = subject(e);
  // `frame: none`: the icon and label stand bare (a whitepaper's line icon); the part keeps the
  // same box for arrows and hover.
  const elements: SvgNode[] =
    e.frame === "none"
      ? []
      : [roundRect(x, y, w, h, { fill: "paper", ...line(e) })];
  const drawing =
    (e.art !== undefined ? options.art?.(e.art) : undefined) ??
    (e.icon !== undefined ? options.icons?.(e.icon) : undefined);
  const wantsMark = e.art !== undefined || e.icon !== undefined;
  const bare = e.frame === "none";
  const name = e.label ?? e.catalogEntry ?? e.id;
  // A bare tile's icon fills its box (less a line for its label, when it has one); a framed
  // tile's icon keeps the kit's size.
  const s = bare
    ? Math.max(16, Math.min(w, h - (name ? 20 : 0)))
    : h >= 72
      ? ILLUSTRATION_DEFAULTS.tileIcon
      : 24;
  const cx = x + w / 2;
  let labelY = y + h / 2 + 4 - (e.caption ? 7 : 0);
  // A bare tile inside a solid box draws its icon and label in paper, as the box's text is.
  const onSolid =
    bare && inkAt([x + w / 2, y + h / 2], boxes, options) === "paper";
  if (wantsMark) {
    const ix = x + (w - s) / 2;
    const iy = bare ? (name ? y : y + (h - s) / 2) : y + 12;
    const mark = drawing && iconElementFrom(drawing, [s, 0, 0, s, ix, iy]);
    elements.push(
      mark
        ? onSolid
          ? repaint(mark, "paper")
          : mark
        : roundRect(ix, iy, s, s, { fill: "wash", stroke: "ink-faint" }),
    );
    labelY = iy + s + 18;
  }
  if (name)
    elements.push(
      text([cx, labelY], name, {
        anchor: "middle",
        weight: emphasis ? FONT.subjectWeight : undefined,
        ...(onSolid && { fill: "paper" }),
      }),
    );
  if (e.caption)
    elements.push(
      text([cx, labelY + 14], e.caption, {
        anchor: "middle",
        size: FONT.small,
      }),
    );
  return part(cam, {
    id: e.id,
    role: "prop",
    hover: "tint",
    slot: emphasis ? "accent" : drawing ? "icon" : undefined,
    elements,
  });
}

/** A region: a framed area (solid or dashed) with its title, behind what it holds. */
function region(cam: Camera, e: IllustrationElementSpec): Part {
  const [x, y] = pointOf(e.at);
  const [w, h] = sizeOf(e);
  const elements: SvgNode[] = [
    roundRect(x, y, w, h, {
      fill: e.fill ?? "none",
      ...line(e),
      dash: e.line === "dashed" ? "4 4" : undefined,
    }),
  ];
  if (e.title)
    elements.push(
      text([x + 12, y + 20], e.title, {
        weight: subject(e) ? FONT.subjectWeight : undefined,
      }),
    );
  return part(cam, {
    id: e.id,
    role: "slab",
    hover: "none",
    slot: subject(e) ? "accent" : undefined,
    elements,
  });
}

/** A stack: slabs bottom first, `at` the top-left of the top layer, every layer on the grid. */
function stack(cam: Camera, e: IllustrationElementSpec): Part {
  const [x, y] = pointOf(e.at);
  const size = sizeOf(e);
  const layers = e.layers ?? [];
  const step = stackStep(e);
  const parts = layers.map((layer, i) =>
    slab(cam, {
      id: layer.id,
      at: [x, y + (layers.length - 1 - i) * step],
      size,
      texture: layer.texture,
      emphasis: layer.emphasis,
      hover: "lift",
      axis: "y",
    }),
  );
  return group(cam, {
    id: e.id,
    parts,
    slot: subject(e) ? "accent" : undefined,
  });
}

/**
 * The light-filled boxes of a flat scene (a card, screen or framed tile; a region or hexagon
 * with a paper or wash fill): free-standing text that sits inside one keeps the ink token on a
 * dark surface, where the shapes stay paper and the text around them is paper (`labelInk`).
 */
export function lightBoxes(
  elements: readonly IllustrationElementSpec[],
): Box[] {
  return filledBoxes(elements)
    .filter((b) => b.ink === "ink")
    .map((b) => b.box);
}

/** A filled box and the ink drawn on it: `ink` on a light fill, `paper` on a solid one. */
export interface FilledBox {
  box: Box;
  ink: "ink" | "paper";
}

/**
 * The filled boxes of a flat scene, later ones over earlier ones: a card, screen or framed tile
 * (paper, or a solid fill), a region or hexagon with a fill. Free-standing text inside one takes
 * that box's ink, so a name on a solid card is paper and a note on a paper card is ink, whatever
 * surface the figure sits on.
 */
export function filledBoxes(
  elements: readonly IllustrationElementSpec[],
): FilledBox[] {
  const boxes: FilledBox[] = [];
  for (const e of elements) {
    const fill =
      e.type === "card" || e.type === "screen"
        ? (e.fill ?? "paper")
        : e.type === "tile"
          ? e.frame === "none"
            ? undefined
            : "paper"
          : e.type === "region" || e.type === "hexagon"
            ? e.fill
            : undefined;
    if (!fill) continue;
    boxes.push({ box: flatBox(e), ink: inkOn(fill) });
  }
  return boxes;
}

/**
 * The ink of free-standing text at `point`: the ink of the innermost (last drawn) filled box
 * around it, else the scene's label ink.
 */
function inkAt(
  point: readonly [number, number],
  boxes: readonly FilledBox[],
  options: IllustrationRenderOptions,
): "ink" | "paper" | undefined {
  const [x, y] = point;
  for (let i = boxes.length - 1; i >= 0; i--) {
    const filled = boxes[i];
    if (!filled) continue;
    const b = filled.box;
    if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return filled.ink;
  }
  return options.labelInk;
}

function shape(
  cam: Camera,
  e: IllustrationElementSpec,
  options: IllustrationRenderOptions,
  boxes: readonly FilledBox[] = [],
): Part | null {
  const at = pointOf(e.at);
  const base = { id: e.id, at, emphasis: subject(e) || undefined };
  switch (e.type) {
    // DG-182: iso solids; under flat the dialect reports them and they are not drawn.
    case "block":
    case "panel":
    case "pipe":
    case "cone":
      return null;
    case "tile":
      return tile(cam, e, options, boxes);
    case "region":
      return region(cam, e);
    case "stack":
      return stack(cam, e);
    case "slab":
      return slab(cam, { ...base, size: sizeOf(e), texture: e.texture });
    case "card":
      return card(cam, {
        ...base,
        size: sizeOf(e),
        title: e.title,
        fill: e.fill,
      });
    case "screen": {
      const drawing =
        e.icon !== undefined ? options.icons?.(e.icon) : undefined;
      return screen(cam, {
        ...base,
        size: sizeOf(e),
        ...(drawing && e.icon && { icon: e.icon, icons: () => drawing }),
      });
    }
    case "cube":
      return cube(cam, { ...base, size: cubeSide(e) });
    case "cylinder":
      return cylinder(cam, {
        ...base,
        radius: radiusOf(e),
        height: e.height ?? ILLUSTRATION_DEFAULTS.cylinderHeight,
      });
    case "disc-stack":
      return discStack(cam, {
        ...base,
        radius: radiusOf(e),
        count: e.count ?? ILLUSTRATION_DEFAULTS.discCount,
      });
    case "hexagon": {
      const drawing =
        e.icon !== undefined ? options.icons?.(e.icon) : undefined;
      return hexagon(cam, {
        ...base,
        radius: radiusOf(e),
        title: e.title,
        fill: e.fill,
        ...(drawing && e.icon && { icon: e.icon, icons: () => drawing }),
      });
    }
    case "ring": {
      // The segments' icons, by name, for the ones this build can draw.
      const drawings = new Map<string, ConvertedIcon>();
      for (const s of e.segments ?? []) {
        const drawing =
          s.icon !== undefined ? options.icons?.(s.icon) : undefined;
        if (drawing && s.icon) drawings.set(s.icon, drawing);
      }
      return ring(cam, {
        id: e.id,
        at,
        radius: radiusOf(e),
        thickness: e.thickness ?? ILLUSTRATION_DEFAULTS.ringThickness,
        ...(e.line === "dashed" && { line: "dashed" as const }),
        labelInk: options.labelInk,
        segments: (e.segments ?? []).map((s) => ({
          id: s.id,
          label: s.label,
          emphasis: s.emphasis,
          ...(s.icon && drawings.has(s.icon) && { icon: s.icon }),
        })),
        ...(drawings.size && {
          icons: (name: string) => drawings.get(name) as ConvertedIcon,
        }),
      });
    }
    case "badge":
      return badge(cam, { id: e.id, at, letter: e.letter ?? "" });
    case "caption":
      return labelPart(cam, {
        id: e.id,
        at,
        text: e.text ?? "",
        anchor: e.anchor,
        subject: subject(e),
        strong: e.strong,
        small: e.small,
        width: e.width,
        token: inkAt(at, boxes, options),
      });
    case "label":
      return labelPart(cam, {
        id: e.id,
        at,
        text: e.text ?? "",
        anchor: e.anchor,
        subject: subject(e),
        strong: e.strong,
        small: e.small,
        for: e.for,
        width: e.width,
        token: inkAt(at, boxes, options),
      });
    case "leader": {
      const to = pointOf(e.to);
      return leader(cam, {
        id: e.id,
        from: at,
        to,
        text: e.text ?? "",
        subject: subject(e),
        for: e.for,
        width: e.width,
        token: inkAt(to, boxes, options),
      });
    }
  }
}

// ── Arrows ───────────────────────────────────────────────────────────────────────────

const centre = (b: Box): [number, number] => [
  (b.x0 + b.x1) / 2,
  (b.y0 + b.y1) / 2,
];

/** Where the line from the box's centre towards `toward` leaves the box, CLEARANCE beyond it. */
function exit(b: Box, toward: readonly number[]): [number, number] {
  const [cx, cy] = centre(b);
  const dx = toward[0]! - cx;
  const dy = toward[1]! - cy;
  const hw = (b.x1 - b.x0) / 2 + CLEARANCE;
  const hh = (b.y1 - b.y0) / 2 + CLEARANCE;
  const t = Math.min(
    dx === 0 ? Infinity : hw / Math.abs(dx),
    dy === 0 ? Infinity : hh / Math.abs(dy),
  );
  return [cx + dx * t, cy + dy * t];
}

/**
 * An arrow's route between two boxes: straight across where the boxes face each other (they
 * overlap along one axis), else one bend from the side of `a` into the top or bottom of `b`.
 * Undefined when the boxes overlap and leave no room.
 */
function route(
  a: Box,
  b: Box,
  kind: IllustrationArrowSpec["route"],
):
  | { from: [number, number]; to: [number, number]; straight?: boolean }
  | undefined {
  const c = CLEARANCE;
  if (kind === "straight") {
    const from = exit(a, centre(b));
    const to = exit(b, centre(a));
    const inside = (p: readonly number[], box: Box) =>
      p[0]! > box.x0 && p[0]! < box.x1 && p[1]! > box.y0 && p[1]! < box.y1;
    return inside(from, b) || inside(to, a)
      ? undefined
      : { from, to, straight: true };
  }
  const xLo = Math.max(a.x0, b.x0);
  const xHi = Math.min(a.x1, b.x1);
  const yLo = Math.max(a.y0, b.y0);
  const yHi = Math.min(a.y1, b.y1);
  const below = b.y0 >= a.y1;
  const above = b.y1 <= a.y0;
  const right = b.x0 >= a.x1;
  const left = b.x1 <= a.x0;
  if (kind !== "elbow" || !(below || above) || !(left || right)) {
    if (xHi > xLo && (below || above)) {
      const x = Math.round((xLo + xHi) / 2);
      return below
        ? { from: [x, a.y1 + c], to: [x, b.y0 - c] }
        : { from: [x, a.y0 - c], to: [x, b.y1 + c] };
    }
    if (yHi > yLo && (left || right)) {
      const y = Math.round((yLo + yHi) / 2);
      return right
        ? { from: [a.x1 + c, y], to: [b.x0 - c, y] }
        : { from: [a.x0 - c, y], to: [b.x1 + c, y] };
    }
  }
  if (!(below || above) || !(left || right)) return undefined;
  const [, ay] = centre(a);
  const [bx] = centre(b);
  return {
    from: [right ? a.x1 + c : a.x0 - c, Math.round(ay)],
    to: [Math.round(bx), below ? b.y0 - c : b.y1 + c],
  };
}

/** The label of an arrow beside its longest stretch: above a level one, right of an upright one. */
function arrowLabel(
  from: readonly number[],
  to: readonly number[],
  words: string,
): SvgNode {
  const corner =
    from[0] === to[0] || from[1] === to[1] ? null : [to[0]!, from[1]!];
  const pts = corner ? [from, corner, to] : [from, to];
  let best = 0;
  let a = pts[0]!;
  let b = pts[1]!;
  for (let i = 1; i < pts.length; i += 1) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    const len = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!);
    if (len > best) {
      best = len;
      a = p;
      b = q;
    }
  }
  const mx = (a[0]! + b[0]!) / 2;
  const my = (a[1]! + b[1]!) / 2;
  const upright = Math.abs(b[0]! - a[0]!) < Math.abs(b[1]! - a[1]!);
  return upright
    ? text([mx + 6, my + 4], words, { size: FONT.small })
    : text([mx, my - 6], words, { anchor: "middle", size: FONT.small });
}

/** The part id of each drawable arrow: the authored id, else `<from>-to-<to>`, else `arrow-N`. */
function arrowPartIds(
  arrows: readonly IllustrationArrowSpec[],
  used: Set<string>,
): Map<IllustrationArrowSpec, string> {
  const out = new Map<IllustrationArrowSpec, string>();
  let n = 1;
  for (const arrow of arrows) {
    let id: string | undefined;
    if (
      arrow.idWritten &&
      ILLUSTRATION_PART_ID_RE.test(arrow.id) &&
      !used.has(arrow.id)
    )
      id = arrow.id;
    else if (!arrow.idWritten) {
      const derived = `${arrow.from}-to-${arrow.to}`;
      for (let k = 1; !id && k < 100; k += 1) {
        const candidate = k === 1 ? derived : `${derived}-${k}`;
        if (ILLUSTRATION_PART_ID_RE.test(candidate) && !used.has(candidate))
          id = candidate;
      }
    }
    while (!id) {
      const candidate = `arrow-${n}`;
      n += 1;
      if (!used.has(candidate)) id = candidate;
    }
    used.add(id);
    out.set(arrow, id);
  }
  return out;
}

// ── Render ───────────────────────────────────────────────────────────────────────────

/**
 * Draws the figure. Total: an element whose id is already taken (reported by the dialect) is
 * left out, an arrow that cannot be drawn is a problem, and a projection without a camera draws
 * nothing.
 */
export function renderIllustration(
  spec: IllustrationSpec,
  options: IllustrationRenderOptions,
): IllustrationRender {
  const problems: IllustrationProblem[] = [];
  const empty = (): IllustrationRender => ({
    svg: null,
    meta: null,
    width: ILLUSTRATION_DEFAULTS.empty[0],
    height: ILLUSTRATION_DEFAULTS.empty[1],
    partIds: [],
    arrowParts: {},
    problems,
  });
  const cam = cameraFor(spec.projection);
  const boxOf = ELEMENT_BOXES[spec.projection];
  if (!cam || (!boxOf && cam.kind !== "iso")) return empty();

  const used = new Set<string>();
  const parts: Part[] = [];
  const drawn = new Map<string, IllustrationElementSpec>();
  const drawnParts = new Map<string, Part>(); // DG-175: an iso arrow ends on the part's world box
  const light = cam.kind === "iso" ? [] : filledBoxes(spec.elements);
  for (const e of spec.elements) {
    const inner = [...(e.layers ?? []), ...(e.segments ?? [])].map((p) => p.id);
    const ids = [e.id, ...inner];
    if (ids.some((id) => !ILLUSTRATION_PART_ID_RE.test(id) || used.has(id)))
      continue;
    if (new Set(ids).size !== ids.length) continue;
    if (e.type === "stack" && inner.length === 0) continue;
    if (e.type === "ring" && inner.length === 0) continue;
    try {
      const drawnPart =
        cam.kind === "iso"
          ? isoShape(cam, e, options)
          : shape(cam, e, options, light);
      if (!drawnPart) continue;
      parts.push(drawnPart);
      drawnParts.set(e.id, drawnPart);
    } catch (error) {
      problems.push({
        path: e.path,
        message: `This ${e.type} cannot be drawn: ${(error as Error).message}.`,
      });
      continue;
    }
    for (const id of ids) used.add(id);
    drawn.set(e.id, e);
  }

  const arrowParts: Record<string, string> = {};
  const drawable = spec.arrows.filter((a) => {
    const from = drawn.get(a.from);
    const to = drawn.get(a.to);
    return (
      from &&
      to &&
      a.from !== a.to &&
      ILLUSTRATION_SHAPES.has(from.type) &&
      ILLUSTRATION_SHAPES.has(to.type)
    );
  });
  const ids = arrowPartIds(drawable, used);
  for (const arrow of drawable) {
    const id = ids.get(arrow)!;
    if (cam.kind === "iso") {
      const end = (key: string) => ({
        part: drawnParts.get(key)!,
        element: drawn.get(key)!,
      });
      let drawnArrow: Part | undefined;
      try {
        drawnArrow = isoArrow(cam, id, arrow, end(arrow.from), end(arrow.to));
      } catch (error) {
        problems.push({
          path: arrow.path,
          message: `This arrow cannot be drawn: ${(error as Error).message}.`,
        });
        continue;
      }
      if (!drawnArrow)
        problems.push({
          path: arrow.path,
          message: `"${arrow.from}" and "${arrow.to}" overlap, so the arrow between them has no room; move them apart.`,
        });
      else {
        parts.push(drawnArrow);
        arrowParts[arrow.id] = id;
      }
      continue;
    }
    const ends =
      boxOf &&
      route(
        boxOf(drawn.get(arrow.from)!),
        boxOf(drawn.get(arrow.to)!),
        arrow.route,
      );
    if (!ends) {
      problems.push({
        path: arrow.path,
        message: `"${arrow.from}" and "${arrow.to}" overlap, so the arrow between them has no room; move them apart or draw it straight.`,
      });
      continue;
    }
    try {
      const drawnArrow = connector(cam, {
        id,
        from: ends.from,
        to: ends.to,
        order: "xy",
        straight: ends.straight,
        arrow: arrow.head,
        variant: arrow.line ?? "solid",
        emphasis: subject(arrow) || undefined,
      });
      if (arrow.label)
        drawnArrow.elements.push(arrowLabel(ends.from, ends.to, arrow.label));
      parts.push(drawnArrow);
      arrowParts[arrow.id] = id;
    } catch (error) {
      problems.push({
        path: arrow.path,
        message: `This arrow cannot be drawn: ${(error as Error).message}.`,
      });
    }
  }

  if (parts.length === 0) return empty();
  const hasStack =
    cam.kind === "iso"
      ? groupStackContents(spec, parts, drawnParts, arrowParts)
      : 0;
  // DG-182: an iso `scene` stands everything on one floor; without one the parts render as they are.
  const scene =
    cam.kind === "iso" && spec.scene
      ? isoStage(cam, spec.scene, parts, used)
      : parts;
  const rendered = render(scene, {
    camera: cam,
    title: options.title,
    family: "illustration",
  });
  let { svg } = rendered;
  const { meta } = rendered;
  if (hasStack) {
    // Controls live beside each plate. Opening animates outside the resting frame;
    // reserving that vertical travel permanently wastes the top of the canvas.
    const old = meta.viewBox.join(" ");
    const oldWidth = meta.size.width;
    meta.viewBox[2] += 48;
    meta.size.width += 48;
    svg = svg
      .replace(`viewBox="${old}"`, `viewBox="${meta.viewBox.join(" ")}"`)
      .replace(`width="${oldWidth}"`, `width="${meta.size.width}"`);
  }

  return {
    svg,
    meta,
    width: meta.size.width,
    height: meta.size.height,
    partIds: meta.parts.map((p) => p.id),
    partFrames: illustrationPartFrames(scene, meta.viewBox),
    ...(cam.kind === "iso"
      ? { growth: stackGrowth(spec, drawnParts, cam, options) }
      : {}),
    arrowParts,
    problems,
  };
}
