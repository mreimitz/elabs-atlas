/**
 * DG-175 — the isometric drawing of an illustration file (docs/dialect-v2.md §15): each element
 * of a `projection: iso` spec as a kit part in the iso camera, and an arrow as an orthogonal
 * connector along the iso axes. `render-scene.ts` dispatches here for iso and keeps the rest
 * (part ids, problems, the contract render, whose painter's order comes from the parts' world
 * boxes). Positions are whole cells `[col, row, level]`; the level of an element is the height
 * of the surface it stands on, so a slab's top is at its level and a prop on it shares the level.
 * Out-of-range or off-cell values (reported by the dialect) draw at the nearest allowed value.
 * Pure and React-free.
 */
import type { Camera } from "../kit/camera.mjs";
import type { ConvertedIcon } from "../kit/icon-core.mjs";
import { iconElementFrom } from "../kit/icon-core.mjs";
import {
  badge,
  block,
  card,
  cone,
  connector,
  cube,
  cylinder,
  discStack,
  floorGrid,
  group,
  hexagon,
  label as labelPart,
  inkOn,
  leader,
  panel,
  part,
  pipe,
  plinth,
  polygon,
  ring,
  roundRect,
  screen,
  slab,
  stage,
  text,
  type Part,
  type SvgNode,
} from "../kit/primitives.mjs";
import { CELL, CLEARANCE, DROP, FONT, LEVEL, STROKE } from "../kit/tokens.mjs";
import {
  ISO_DEFAULT_SIZE,
  ISO_DEFAULTS,
  ISO_MAX_CELL,
  ISO_MAX_GAP,
  ISO_MAX_HEIGHT,
  ISO_MAX_LEVEL,
  ISO_MAX_SPAN,
  ISO_REFUSED,
} from "../../spec/dialect/illustration-iso";
import type {
  IllustrationArrowSpec,
  IllustrationDetailSpec,
  IllustrationElementSpec,
  IllustrationFace,
  IllustrationSceneSpec,
} from "../../spec/dialect/illustration-types";

/** The drawings an iso element may place (render-scene's options). */
export interface IsoDrawings {
  icons?: (name: string) => ConvertedIcon | undefined;
  art?: (reference: string) => ConvertedIcon | undefined;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
/** A whole cell or level inside the sheet. */
const cellOf = (v: number | undefined, max: number) =>
  clamp(Math.round(v ?? 0), -max, max);
/** A whole length of at least 1. */
const lengthOf = (v: number | undefined, fallback: number, max: number) =>
  clamp(Math.round(v ?? fallback), 1, max);

/** `[col, row, level]` as drawn. */
export function isoCell(p: readonly number[] | undefined): number[] {
  return [
    cellOf(p?.[0], ISO_MAX_CELL),
    cellOf(p?.[1], ISO_MAX_CELL),
    cellOf(p?.[2], ISO_MAX_LEVEL),
  ];
}
const sizeOf = (e: IllustrationElementSpec): [number, number] => {
  const fallback = ISO_DEFAULT_SIZE[e.type] ?? [1, 1];
  const s = e.size;
  return s && s.length >= 2
    ? [
        lengthOf(s[0], fallback[0], ISO_MAX_SPAN),
        lengthOf(s[1], fallback[1], ISO_MAX_SPAN),
      ]
    : [fallback[0], fallback[1]];
};
const radiusOf = (e: IllustrationElementSpec) =>
  lengthOf(e.radius, ISO_DEFAULTS.radius[e.type] ?? 1, ISO_MAX_SPAN);
const subject = (e: { emphasis?: string }) => e.emphasis === "subject";
const outline = (e: { emphasis?: string }) =>
  subject(e)
    ? { stroke: "accent", weight: STROKE.emphasis }
    : { stroke: "ink", weight: STROKE.hairline };

/** The levels between two stack layers' tops. */
export const isoStackGap = (e: IllustrationElementSpec) =>
  lengthOf(e.gap, ISO_DEFAULTS.stackGap, ISO_MAX_GAP);

/** A slab whose top face is at `level` (the plate hangs half a level below it). */
function plate(
  cam: Camera,
  o: {
    id: string;
    at: readonly number[];
    size: readonly number[];
    texture?: boolean;
    emphasis?: string;
    details?: KitDetails;
    icons?: KitIcons;
    radius?: number;
  },
): Part {
  const [c, r, l] = o.at as [number, number, number];
  return slab(cam, {
    id: o.id,
    at: [c, r, l - 0.5],
    size: o.size,
    texture: o.texture,
    radius: o.radius,
    emphasis: subject(o) || undefined,
    hover: "lift",
    axis: "z",
    ...(o.details && { details: o.details, icons: o.icons }),
  });
}

// ── Face details (DG-182) ────────────────────────────────────────────────────────────

/** The kit's decal shapes, by face. */
type KitDetail = Record<string, unknown>;
type KitDetails = Partial<Record<"top" | "left" | "right", KitDetail[]>>;
type KitIcons = (name: string) => ConvertedIcon;

/** A whole pixel count of at least 1. */
const count = (v: number | undefined) =>
  v === undefined ? undefined : Math.max(1, Math.round(v));

/**
 * One detail as the kit's decal shape, in whole face pixels (a fraction draws at the nearest
 * pixel; a detail outside its face draws where written). An icon detail whose drawing is not
 * loaded is left out, as the dialect warns.
 */
function kitDetail(
  d: IllustrationDetailSpec,
  drawings: IsoDrawings,
): KitDetail | undefined {
  const box = d.box.map((v) => Math.round(v));
  const lines = count(d.lines);
  const gap = count(d.gap);
  const pitch = count(d.pitch);
  const r = count(d.r);
  const n = count(d.count);
  switch (d.preset) {
    case "label":
      return {
        label: d.label,
        at: box.slice(0, 2),
        size: d.size ?? 12,
        ...(d.accent === true && { fill: "accent" }),
      };
    case "text":
      return {
        text: box.slice(0, 3),
        ...(lines !== undefined && { lines }),
        ...(gap !== undefined && { gap }),
        ...(d.accent === true && { fill: "accent" }),
      };
    case "bars":
      return {
        bars: box.slice(0, 4),
        ...(d.values && { values: [...d.values] }),
        ...(typeof d.accent === "number" && { accent: Math.round(d.accent) }),
      };
    case "spark":
      return {
        spark: box.slice(0, 4),
        ...(d.values && { values: [...d.values] }),
        ...(d.accent === true && { stroke: "accent" }),
      };
    case "grille":
      return { grille: box.slice(0, 4), ...(pitch !== undefined && { pitch }) };
    case "ports":
      return {
        ports: box.slice(0, 2),
        ...(n !== undefined && { count: n }),
        ...(pitch !== undefined && { pitch }),
        ...(r !== undefined && { r }),
      };
    case "led":
      return { led: box.slice(0, 2), ...(r !== undefined && { r }) };
    case "screen":
      return { screen: box.slice(0, 4) };
    case "icon": {
      if (d.icon === undefined || !drawings.icons?.(d.icon)) return undefined;
      const size = count(d.size);
      return {
        icon: d.icon,
        at: box.slice(0, 2),
        ...(size !== undefined && { size }),
      };
    }
  }
}

/** The details of `faces` as the kit draws them, and the icon source their icons need. */
function kitDetails(
  e: IllustrationElementSpec,
  faces: readonly IllustrationFace[],
  drawings: IsoDrawings,
): { details?: KitDetails; front?: KitDetail[]; icons?: KitIcons } {
  const out: KitDetails = {};
  let front: KitDetail[] | undefined;
  let any = false;
  let icon = false;
  for (const face of faces) {
    const list = (e.details?.[face] ?? [])
      .map((d) => kitDetail(d, drawings))
      .filter((d): d is KitDetail => d !== undefined);
    if (!list.length) continue;
    any = true;
    if (list.some((d) => d.icon !== undefined)) icon = true;
    if (face === "front") front = list;
    else out[face] = list;
  }
  if (!any) return {};
  return {
    ...(Object.keys(out).length && { details: out }),
    ...(front && { front }),
    ...(icon && {
      icons: (name: string) => drawings.icons!(name) as ConvertedIcon,
    }),
  };
}
const SIDES: readonly IllustrationFace[] = ["top", "left", "right"];

/** Carry text in the same basis as top-face details, rather than rotating screen text. */
function onTopPlane(
  cam: Camera,
  node: SvgNode,
  origin: readonly number[],
): SvgNode {
  const p = cam.project(origin);
  return {
    ...node,
    attrs: {
      ...node.attrs,
      x: Number(node.attrs.x ?? p[0]) - p[0],
      y: Number(node.attrs.y ?? p[1]) - p[1],
      transform: `matrix(${cam.planeMatrix("top", origin).join(" ")})`,
    },
  };
}

/** A title at the centre of a top face, with an opt-in surface projection. */
function topTitle(
  cam: Camera,
  centre: readonly number[],
  words: string,
  emphasis: boolean,
  fill?: string,
  textPlane?: "screen" | "top",
): SvgNode {
  const [x, y] = cam.project(centre);
  const node = text([x, y + 4], words, {
    anchor: "middle",
    weight: emphasis ? FONT.subjectWeight : undefined,
    fill: inkOn(fill),
  });
  return textPlane === "top" ? onTopPlane(cam, node, centre) : node;
}

/** A tile with a drawing stands upright; its label hangs below its foot. */
const standsUpright = (e: IllustrationElementSpec) =>
  e.type === "tile" && (e.icon !== undefined || e.art !== undefined);
/** The room below an upright prop's foot for its label, and for its caption. */
const PROP_LABEL = 20;
const PROP_CAPTION = 14;

/**
 * A tile as an iso prop: its icon or art stands upright at the centre of a `[w, d]` footprint
 * (`(w + d) / 2` cells wide), its label just below. Its world box is the drawing's foot, so
 * arrows end there and the painter's order follows the upright drawing. Without a drawing the
 * footprint is drawn as a sheet with the label on it.
 */
function tile(
  cam: Camera,
  e: IllustrationElementSpec,
  drawings: IsoDrawings,
): Part {
  const [c, r, l] = isoCell(e.at) as [number, number, number];
  const [w, d] = sizeOf(e);
  const x0 = c * CELL;
  const y0 = r * CELL;
  const z = l * LEVEL;
  const x1 = x0 + w * CELL;
  const y1 = y0 + d * CELL;
  const s = Math.round(((w + d) / 2) * CELL);
  const emphasis = subject(e);
  const drawing =
    (e.art !== undefined ? drawings.art?.(e.art) : undefined) ??
    (e.icon !== undefined ? drawings.icons?.(e.icon) : undefined);
  const wantsMark = e.art !== undefined || e.icon !== undefined;
  const [cx, cy] = cam.project([(x0 + x1) / 2, (y0 + y1) / 2, z]);
  const labelY = cy + (wantsMark ? PROP_LABEL - 4 : 4);
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  const elements: SvgNode[] = [];
  if (!wantsMark || emphasis)
    elements.push(
      polygon(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ].map(([x, y]) => cam.project([x!, y!, z])),
        { fill: wantsMark ? "none" : "paper", ...outline(e) },
      ),
    );
  if (wantsMark)
    elements.push(
      drawing
        ? iconElementFrom(drawing, [s, 0, 0, s, cx - s / 2, cy - s])
        : roundRect(cx - s / 2, cy - s, s, s, {
            fill: "wash",
            stroke: "ink-faint",
          }),
    );
  const name = e.label ?? e.catalogEntry ?? e.id;
  elements.push(
    text([cx, labelY], name, {
      anchor: "middle",
      weight: emphasis ? FONT.subjectWeight : undefined,
    }),
  );
  if (e.caption)
    elements.push(
      text([cx, labelY + PROP_CAPTION], e.caption, {
        anchor: "middle",
        size: FONT.small,
      }),
    );
  return part(cam, {
    id: e.id,
    role: "prop",
    hover: "tint",
    slot: emphasis ? "accent" : drawing ? "icon" : undefined,
    box: wantsMark
      ? [
          xm - CLEARANCE,
          ym - CLEARANCE,
          z,
          xm + CLEARANCE,
          ym + CLEARANCE,
          z + s,
        ]
      : [x0, y0, z, x1, y1, z],
    elements,
  });
}

/** A stack: plates bottom first, the bottom layer's top at `at`, each next one `gap` levels up. */
function stack(cam: Camera, e: IllustrationElementSpec): Part {
  const [c, r, l] = isoCell(e.at) as [number, number, number];
  const size = sizeOf(e);
  const gap = isoStackGap(e);
  const parts = (e.layers ?? []).map((layer, i) =>
    plate(cam, {
      id: layer.id,
      at: [c, r, l + i * gap],
      size,
      texture: layer.texture,
      radius: 12,
      emphasis: layer.emphasis,
    }),
  );
  return group(cam, {
    id: e.id,
    parts,
    slot: subject(e) ? "accent" : undefined,
  });
}

/**
 * One element of an iso figure, or null for a type with no isometric meaning (a region; the
 * dialect reports it).
 */
export function isoShape(
  cam: Camera,
  e: IllustrationElementSpec,
  drawings: IsoDrawings,
): Part | null {
  if (ISO_REFUSED[e.type]) return null;
  const at = isoCell(e.at);
  const [c, r, l] = at as [number, number, number];
  const emphasis = subject(e);
  const base = { id: e.id, at, emphasis: emphasis || undefined };
  switch (e.type) {
    case "region":
      return null;
    case "tile":
      return tile(cam, e, drawings);
    case "stack":
      return stack(cam, e);
    case "slab":
      return plate(cam, {
        id: e.id,
        at,
        size: sizeOf(e),
        texture: e.texture,
        emphasis: e.emphasis,
        ...kitDetails(e, SIDES, drawings),
      });
    case "block":
      return block(cam, {
        ...base,
        size: sizeOf(e),
        height: lengthOf(e.height, ISO_DEFAULTS.blockHeight, ISO_MAX_HEIGHT),
        ...(e.rounded && { radius: ISO_DEFAULTS.roundedRadius }),
        ...kitDetails(e, SIDES, drawings),
      });
    case "panel": {
      const { front, icons } = kitDetails(e, ["front"], drawings);
      return panel(cam, {
        ...base,
        size: sizeOf(e),
        facing: e.facing ?? "left",
        lift: clamp(Math.round(e.lift ?? 0), 0, ISO_MAX_HEIGHT),
        ...(front && { details: front }),
        ...(icons && { icons }),
      });
    }
    case "pipe": {
      if (!e.cells) return null;
      // Whole cells; a point that rounds onto the one before it is dropped.
      const cells: number[][] = [];
      for (const p of e.cells) {
        const cell = isoCell(p);
        const last = cells[cells.length - 1];
        if (!last || last.some((v, i) => v !== cell[i])) cells.push(cell);
      }
      if (cells.length < 2) return null;
      return pipe(cam, { id: e.id, path: cells, emphasis: base.emphasis });
    }
    case "cone":
      return cone(cam, {
        ...base,
        radius: radiusOf(e),
        top: clamp(Math.round(e.top ?? 0), 0, ISO_MAX_SPAN),
        height: lengthOf(e.height, ISO_DEFAULTS.coneHeight, ISO_MAX_HEIGHT),
      });
    case "card": {
      const size = sizeOf(e);
      const drawn = card(cam, { ...base, size, fill: e.fill });
      if (e.title)
        drawn.elements.push(
          topTitle(
            cam,
            [(c + size[0] / 2) * CELL, (r + size[1] / 2) * CELL, l * LEVEL],
            e.title,
            emphasis,
            e.fill,
            e.textPlane,
          ),
        );
      return drawn;
    }
    case "screen": {
      const drawing =
        e.icon !== undefined ? drawings.icons?.(e.icon) : undefined;
      return screen(cam, {
        ...base,
        size: sizeOf(e),
        ...(drawing && e.icon && { icon: e.icon, icons: () => drawing }),
      });
    }
    case "cube":
      return cube(cam, {
        ...base,
        size: lengthOf(e.size?.[0], ISO_DEFAULTS.cube, ISO_MAX_SPAN),
        ...kitDetails(e, SIDES, drawings),
      });
    case "cylinder":
      return cylinder(cam, {
        ...base,
        radius: radiusOf(e),
        height: lengthOf(e.height, ISO_DEFAULTS.cylinderHeight, ISO_MAX_HEIGHT),
        ...kitDetails(e, ["top"], drawings),
      });
    case "disc-stack":
      return discStack(cam, {
        ...base,
        radius: radiusOf(e),
        count: e.count ?? ISO_DEFAULTS.discCount,
      });
    case "hexagon": {
      const drawn = hexagon(cam, {
        ...base,
        radius: radiusOf(e),
        ...(e.fill && { faces: { top: e.fill } }),
      });
      if (e.title)
        drawn.elements.push(
          topTitle(
            cam,
            [c * CELL, r * CELL, (l + 0.5) * LEVEL],
            e.title,
            emphasis,
            e.fill,
            e.textPlane,
          ),
        );
      return drawn;
    }
    case "ring":
      return ring(cam, {
        id: e.id,
        at,
        radius: radiusOf(e),
        thickness: lengthOf(
          e.thickness,
          ISO_DEFAULTS.ringThickness,
          ISO_MAX_SPAN,
        ),
        segments: (e.segments ?? []).map((s) => ({
          id: s.id,
          label: s.label,
          emphasis: s.emphasis,
        })),
      });
    case "badge":
      return badge(cam, { id: e.id, at, letter: e.letter ?? "" });
    case "caption":
    case "label": {
      const drawn = labelPart(cam, {
        id: e.id,
        at,
        text: e.text ?? "",
        anchor: e.anchor,
        subject: emphasis,
        width: e.width,
        small: e.small,
        strong: e.strong,
        ...(e.type === "label" && { for: e.for }),
      });
      if (e.textPlane === "top") {
        const x = c * CELL,
          y = r * CELL,
          z = l * LEVEL;
        drawn.elements = drawn.elements.map((node) =>
          onTopPlane(cam, node, [x, y, z]),
        );
        // A surface label is world geometry, not an always-on-top annotation.
        drawn.box = [x, y, z, x + (e.width ?? 280), y + 16, z];
      }
      return drawn;
    }
    case "leader":
      return leader(cam, {
        id: e.id,
        from: at,
        to: isoCell(e.to),
        text: e.text ?? "",
        subject: emphasis,
        width: e.width,
        for: e.for,
      });
  }
}

// ── Scene (DG-182) ───────────────────────────────────────────────────────────────────

/** The scene's part ids: `scene`, else `scene-2`, … clear of every id in the figure. */
export function isoSceneId(used: ReadonlySet<string>): string {
  const free = (id: string) =>
    !used.has(id) && !used.has(`${id}-grid`) && !used.has(`${id}-plinth`);
  if (free("scene")) return "scene";
  for (let n = 2; ; n += 1) if (free(`scene-${n}`)) return `scene-${n}`;
}

/** Half a level: the finest step the iso camera places a level at. */
const HALF = LEVEL / 2;

/**
 * The cells a scene stands on: the footprint `[col, row, w, d]` around every drawn shape, one
 * cell past them, and the ground: the height of the lowest thing drawn, down to the half level
 * (a slab hangs half a level below its top), so a plinth there is behind all of it.
 */
function sceneFloor(parts: readonly Part[]): {
  at: [number, number];
  size: [number, number];
  ground: number;
} {
  const boxes = parts
    .filter((p) => p.role !== "connector" && p.role !== "label")
    .map((p) => p.box)
    .filter((b): b is number[] => Array.isArray(b) && b.length === 6);
  if (!boxes.length) return { at: [0, 0], size: [4, 4], ground: 0 };
  const m = ISO_DEFAULTS.plinthMargin;
  const lo = (k: number) => Math.min(...boxes.map((b) => b[k]!));
  const hi = (k: number) => Math.max(...boxes.map((b) => b[k]!));
  const c0 = Math.floor(lo(0) / CELL) - m;
  const r0 = Math.floor(lo(1) / CELL) - m;
  const c1 = Math.ceil(hi(3) / CELL) + m;
  const r1 = Math.ceil(hi(4) / CELL) + m;
  return {
    at: [c0, r0],
    size: [c1 - c0, r1 - r0],
    ground: (Math.floor(lo(2) / HALF + 1e-6) * HALF) / LEVEL,
  };
}

/**
 * An iso figure's `scene`: every part (elements and arrows) inside the kit's stage, one group
 * that floats as a whole unless `float: false`, with the faded floor grid in front of it in the
 * list (drawn behind everything) unless `grid: false`. A plinth is drawn only when the file asks
 * for one (`plinth: true` fits it under the figure; a mapping places it, its `at` level the
 * plinth's top): there is no baseplate by default. The plinth is the group's first part and the
 * grid lies under it, or on the ground without one.
 */
export function isoStage(
  cam: Camera,
  scene: IllustrationSceneSpec,
  parts: readonly Part[],
  used: ReadonlySet<string>,
): Part[] {
  const id = isoSceneId(used);
  const floor = sceneFloor(parts);
  let footprint = { at: floor.at, size: floor.size };
  let level = floor.ground;
  const inner = [...parts];
  if (scene.plinth) {
    const p = scene.plinth;
    const height = lengthOf(p.height, ISO_DEFAULTS.plinthHeight, ISO_MAX_GAP);
    const at = p.at ? isoCell(p.at) : undefined;
    const c = at ? at[0]! : floor.at[0];
    const r = at ? at[1]! : floor.at[1];
    const top = at ? at[2]! : floor.ground;
    const fit = (k: 0 | 1, origin: number) =>
      Math.max(1, floor.at[k] + floor.size[k] - origin);
    const size: [number, number] = [
      p.size?.[0] !== undefined
        ? lengthOf(p.size[0], 1, ISO_MAX_SPAN * 2)
        : fit(0, c),
      p.size?.[1] !== undefined
        ? lengthOf(p.size[1], 1, ISO_MAX_SPAN * 2)
        : fit(1, r),
    ];
    level = top - height;
    footprint = { at: [c, r], size };
    // Drawn here, not by the stage, so the plinth sits where the file says whatever the kit's
    // own default is (the stage is always asked for none).
    inner.unshift(
      plinth(cam, { id: `${id}-plinth`, at: [c, r, level], size, height }),
    );
  }
  const staged = stage(cam, {
    id,
    parts: inner,
    plinth: false,
    grid: false,
    float: scene.float,
    floor: { at: [...footprint.at, level], size: footprint.size },
  });
  if (!scene.grid) return staged;
  const g = ISO_DEFAULTS.gridMargin;
  return [
    floorGrid(cam, {
      id: `${id}-grid`,
      at: [footprint.at[0] - g, footprint.at[1] - g, level],
      size: [footprint.size[0] + 2 * g, footprint.size[1] + 2 * g],
    }),
    ...staged.filter((p) => p.role !== "decor"),
  ];
}

// ── Arrows ───────────────────────────────────────────────────────────────────────────

type World = [number, number, number];

/** An arrow end for routing, in world pixels. */
export interface IsoRouteEnd {
  /** The drawn part's world box `[x0, y0, z0, x1, y1, z1]`. */
  box: readonly number[];
  /** The height the element stands at (its level). */
  floor: number;
  /** How far below the box an upright line stops: a slab's drop, a prop's label. */
  under: number;
}

/**
 * An arrow's route in world pixels between two ends. Apart on the floor: straight along x or y
 * where the footprints face each other, else one bend (x, then y); the level legs run at the
 * higher end's level and the lower end climbs to it. Footprints over each other: one upright
 * line at the front corner of their overlap. Undefined when the boxes overlap and leave no room.
 */
export function isoRoute(
  start: IsoRouteEnd,
  finish: IsoRouteEnd,
  kind: IllustrationArrowSpec["route"],
): { points: World[]; straight?: boolean } | undefined {
  const c = CLEARANCE;
  const a = start.box;
  const b = finish.box;
  const fa = start.floor;
  const fb = finish.floor;
  const xSep = b[0]! >= a[3]! ? 1 : b[3]! <= a[0]! ? -1 : 0;
  const ySep = b[1]! >= a[4]! ? 1 : b[4]! <= a[1]! ? -1 : 0;
  if (!xSep && !ySep) {
    const up = b[2]! >= a[5]! ? 1 : b[5]! <= a[2]! ? -1 : 0;
    if (!up) return undefined;
    const x = Math.min(a[3]!, b[3]!);
    const y = Math.min(a[4]!, b[4]!);
    const [lower, upper] = up > 0 ? [start, finish] : [finish, start];
    const bottom = lower.box[5]! + c;
    const top = upper.box[2]! - upper.under - c;
    if (top - bottom < 2 * c) return undefined;
    const points: World[] = [
      [x, y, bottom],
      [x, y, top],
    ];
    return { points: up > 0 ? points : points.reverse() };
  }
  const mid = (lo: number, hi: number) => Math.round((lo + hi) / 2);
  let from: World;
  let to: World;
  let corner: World | undefined;
  if (xSep && (!ySep || kind === "straight")) {
    const y = ySep
      ? mid(a[1]!, a[4]!)
      : mid(Math.max(a[1]!, b[1]!), Math.min(a[4]!, b[4]!));
    from = [xSep > 0 ? a[3]! + c : a[0]! - c, y, fa];
    to = [xSep > 0 ? b[0]! - c : b[3]! + c, ySep ? mid(b[1]!, b[4]!) : y, fb];
  } else if (ySep && !xSep) {
    const x = mid(Math.max(a[0]!, b[0]!), Math.min(a[3]!, b[3]!));
    from = [x, ySep > 0 ? a[4]! + c : a[1]! - c, fa];
    to = [x, ySep > 0 ? b[1]! - c : b[4]! + c, fb];
  } else {
    // Apart along both axes: leave a's side along x, turn, enter b along y.
    const ay = mid(a[1]!, a[4]!);
    const bx = mid(b[0]!, b[3]!);
    from = [xSep > 0 ? a[3]! + c : a[0]! - c, ay, fa];
    to = [bx, ySep > 0 ? b[1]! - c : b[4]! + c, fb];
    corner = [bx, ay, fa];
  }
  if (kind === "straight") return { points: [from, to], straight: true };
  const z = Math.max(fa, fb);
  const flat: World[] = [
    [from[0], from[1], z],
    ...(corner ? [[corner[0], corner[1], z] as World] : []),
    [to[0], to[1], z],
  ];
  return {
    points: [...(fa < z ? [from] : []), ...flat, ...(fb < z ? [to] : [])],
  };
}

/** The label of an iso arrow beside its longest stretch on screen. */
function isoArrowLabel(
  screenPoints: readonly (readonly number[])[],
  words: string,
): SvgNode {
  let best = -1;
  let a = screenPoints[0]!;
  let b = screenPoints[1] ?? a;
  for (let i = 1; i < screenPoints.length; i += 1) {
    const p = screenPoints[i - 1]!;
    const q = screenPoints[i]!;
    const len = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!);
    if (len > best) {
      best = len;
      a = p;
      b = q;
    }
  }
  const mx = (a[0]! + b[0]!) / 2;
  const my = (a[1]! + b[1]!) / 2;
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  // An upright stretch: the text to its right. Along x (down-right or up-left on screen): below
  // it, running left, towards the floor in front of the start; along y (down-left or up-right):
  // below it, running right. Below the line keeps the text off the slab the line runs onto.
  if (Math.abs(dx) < Math.abs(dy) / 2)
    return text([mx + 6, my + 4], words, { size: FONT.small });
  return dx * dy > 0
    ? text([mx - 6, my + 12], words, { anchor: "end", size: FONT.small })
    : text([mx + 6, my + 12], words, { size: FONT.small });
}

/** One end of an iso arrow: its drawn part and the level it stands at. */
export interface IsoEnd {
  part: Part;
  element: IllustrationElementSpec;
}

/** An iso arrow as a connector part, or undefined when its ends overlap and leave no room. */
export function isoArrow(
  cam: Camera,
  id: string,
  arrow: IllustrationArrowSpec,
  from: IsoEnd,
  to: IsoEnd,
): Part | undefined {
  const end = (e: IsoEnd): IsoRouteEnd | undefined =>
    e.part.box && {
      box: e.part.box,
      floor: isoCell(e.element.at)[2]! * LEVEL,
      under: standsUpright(e.element)
        ? PROP_LABEL + (e.element.caption ? PROP_CAPTION : 0)
        : DROP,
    };
  const a = end(from);
  const b = end(to);
  if (!a || !b) return undefined;
  const route = isoRoute(a, b, arrow.route);
  if (!route) return undefined;
  const cells = route.points.map(([x, y, z]) => [
    x / CELL,
    y / CELL,
    z / LEVEL,
  ]);
  const drawn = connector(cam, {
    id,
    from: cells[0],
    via: cells.slice(1, -1),
    to: cells[cells.length - 1],
    order: "xyz",
    straight: route.straight,
    arrow: arrow.head,
    variant: arrow.line ?? "solid",
    emphasis: subject(arrow) || undefined,
  });
  if (arrow.label)
    drawn.elements.push(
      isoArrowLabel(
        route.points.map((p) => cam.project(p)),
        arrow.label,
      ),
    );
  return drawn;
}
