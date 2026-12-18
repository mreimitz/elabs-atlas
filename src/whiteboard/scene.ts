/**
 * DG-533: what the read-only board view draws for a whiteboard source: each object's place,
 * shape and role colours, connectors resolved to their two ends, and the board's bounds. Pure
 * and React free, so the drawing is tested without a browser.
 *
 * Colours come only from theme tokens by role (invariant 7): one source draws Light and Dark,
 * and no literal colour is ever written. Selection, camera and every other transient state stay
 * out of the source; the view keeps them.
 */
import {
  loadWhiteboard,
  type Anchor,
  type Brush,
  type ConnectorEnd,
  type LayoutKind,
  type Point,
  type Rect,
  type ShapeKind,
  type WhiteboardBoard,
  type WhiteboardObject,
} from "../spec/whiteboard-source.mjs";
import { inkReach } from "../spec/whiteboard-ink.mjs";
import { cellBounds, layoutCells } from "../spec/whiteboard-layout.mjs";
import { calculateBoard, drawnText } from "../spec/whiteboard-formulas.mjs";
import type { TileSource } from "./tiles/tile-model";

/** The calculations of a board's objects (DG-596): see `spec/whiteboard-formulas.mjs`. */
export type BoardFormulas = ReturnType<typeof calculateBoard>;

/** The stroke (and text) colour of a colour role, as a CSS value of theme tokens. */
export function roleStroke(role: string): string {
  const [family, n] = splitRole(role);
  switch (family) {
    case "ink":
      return `var(--foreground-${n})`;
    case "accent":
      return `var(--chart-${n})`;
    case "note":
      return `var(--chart-${n + 6})`;
    case "positive":
      return "var(--success)";
    case "caution":
      return "var(--warning)";
    case "negative":
      return "var(--destructive)";
    default:
      return "var(--muted-foreground)";
  }
}

/** The fill of a colour role: a tint of its stroke over the card surface. */
export function roleFill(role: string): string {
  const [family] = splitRole(role);
  if (family === "neutral") return "var(--surface-muted)";
  if (family === "ink") return "var(--card)";
  const share = family === "note" ? 28 : 16;
  return `color-mix(in oklab, ${roleStroke(role)} ${share}%, var(--card))`;
}

/**
 * A frame's area: soft and without an outline (owner, 2026-12-07). Every frame has a gray tint that
 * is seen on the paper; a colour goes on top of it, because a pale one alone is not.
 */
export function frameFill(role: string): string {
  const [family] = splitRole(role);
  const plain = family === "neutral" || family === "ink";
  const gray = `color-mix(in oklab, ${plain ? roleStroke(role) : "var(--muted-foreground)"} 5%, transparent)`;
  return plain ? gray : `color-mix(in oklab, ${roleStroke(role)} 10%, ${gray})`;
}

function splitRole(role: string): [string, number] {
  const match = /^(ink|accent|note)-([1-6])$/.exec(role);
  if (match) return [match[1] as string, Number(match[2])];
  if (role === "positive" || role === "caution" || role === "negative")
    return [role, 0];
  return ["neutral", 0];
}

export type SceneItem =
  | {
      kind: "frame";
      id: string;
      box: Rect;
      title: string;
      fill: string;
    }
  | {
      kind: "layout";
      id: string;
      box: Rect;
      title: string;
      layout: LayoutKind;
      cells: { id: string; box: Rect }[];
    }
  | {
      kind: "sticky";
      id: string;
      box: Rect;
      text: string;
      stroke: string;
      fill: string;
    }
  | { kind: "text"; id: string; box: Rect; text: string; color: string }
  | {
      kind: "shape";
      id: string;
      shape: ShapeKind;
      box: Rect;
      label: string;
      stroke: string;
      fill: string;
      dash: string | null;
      sketch?: true;
    }
  | {
      kind: "connector";
      id: string;
      from: Point;
      to: Point;
      label: string;
      stroke: string;
      dash: string | null;
      sketch?: true;
      arrowStart: boolean;
      arrowEnd: boolean;
    }
  | {
      kind: "ink";
      id: string;
      at: Point;
      /** As stored, relative to `at`: the drawn outline is kept for this array (`ink-path.ts`). */
      points: readonly number[][];
      brush: Brush;
      width: number;
      /** What the drawn ink covers at full pressure. */
      box: Rect;
      stroke: string;
    }
  | {
      kind: "placeholder";
      id: string;
      box: Rect;
      label: string;
      /** DG-537: what the tile shows where the board's previews are loaded (`tiles/`). */
      source: TileSource;
      /** DG-536: the part of a board-owned picture that is shown; absent for all of it. */
      crop?: Rect;
    };

export interface Scene {
  readonly title: string;
  readonly items: readonly SceneItem[];
  /** The rectangle every drawn item fits in; null for an empty board. */
  readonly bounds: Rect | null;
  /** The board's saved overview, else `bounds`: what the view fits on open. */
  readonly home: Rect | null;
  /** DG-534 (D2c-2): the board drawn, for the view's Outline panel and selection. */
  readonly board?: WhiteboardBoard;
  /** DG-596: the board's named values and calculations; the drawn text already shows them. */
  readonly formulas?: BoardFormulas;
}

export type SceneResult =
  { ok: true; scene: Scene } | { ok: false; problems: readonly string[] };

/** The scene of a whiteboard source, or its problems when the text is no valid board. */
export function sceneOfText(text: string): SceneResult {
  const loaded = loadWhiteboard(text);
  if (!loaded.board)
    return {
      ok: false,
      problems: loaded.diagnostics.map((d) => d.message),
    };
  return { ok: true, scene: sceneOf(loaded.board) };
}

export const WHITEBOARD_DASHES: Record<string, string | null> = {
  solid: null,
  dashed: "8 6",
  dotted: "2 5",
};

/**
 * The scene of a normalized board, in its z-order (first drawn first). A `:calc[...]` in a
 * sticky, text or shape is drawn as its result. `previous` is the calculations of the board
 * before a change (only what depends on the change is calculated again); `formulas` is a
 * finished calculation to draw as it is (a gesture that moves boxes changes no text).
 */
export function sceneOf(
  board: WhiteboardBoard,
  options: { previous?: BoardFormulas | null; formulas?: BoardFormulas } = {},
): Scene {
  const formulas =
    options.formulas ??
    calculateBoard(board.objects, { previous: options.previous ?? undefined });
  const byId = new Map<string, WhiteboardObject>();
  for (const object of board.objects) byId.set(object.id, object);
  const items: SceneItem[] = [];
  for (const object of board.objects) {
    const item = itemOf(object, byId, formulas);
    if (item) items.push(item);
  }
  const bounds = boundsOf(items);
  return {
    title: board.title,
    items,
    bounds,
    home: board.overview ?? bounds,
    board,
    formulas,
  };
}

function itemOf(
  object: WhiteboardObject,
  byId: ReadonlyMap<string, WhiteboardObject>,
  formulas: BoardFormulas,
): SceneItem | null {
  switch (object.type) {
    case "frame":
      return {
        kind: "frame",
        id: object.id,
        box: object.box,
        title: object.title,
        fill: frameFill(object.color),
      };
    case "layout":
      return {
        kind: "layout",
        id: object.id,
        box: object.box,
        title: object.title,
        layout: object.layout,
        cells: layoutCells(object),
      };
    case "sticky":
      return {
        kind: "sticky",
        id: object.id,
        box: object.box,
        text: drawnText(formulas, object.id, object.text),
        stroke: roleStroke(object.color),
        fill: roleFill(object.color),
      };
    case "text":
      return {
        kind: "text",
        id: object.id,
        box: object.box,
        text: drawnText(formulas, object.id, object.text),
        color: roleStroke(object.color),
      };
    case "shape":
      return {
        kind: "shape",
        id: object.id,
        shape: object.shape,
        box: object.box,
        label: drawnText(formulas, object.id, object.label),
        stroke: roleStroke(object.color),
        fill: roleFill(object.color),
        dash: WHITEBOARD_DASHES[object.pattern] ?? null,
        ...(object.line === "sketch" ? ({ sketch: true } as const) : {}),
      };
    case "connector": {
      const from = endPoint(object.from, byId);
      const to = endPoint(object.to, byId);
      if (!from || !to) return null;
      return {
        kind: "connector",
        id: object.id,
        from,
        to,
        label: object.label,
        stroke: roleStroke(object.color),
        dash: WHITEBOARD_DASHES[object.pattern] ?? null,
        ...(object.line === "sketch" ? ({ sketch: true } as const) : {}),
        arrowStart: object.arrow === "start" || object.arrow === "both",
        arrowEnd: object.arrow === "end" || object.arrow === "both",
      };
    }
    case "ink":
      return {
        kind: "ink",
        id: object.id,
        at: object.at,
        points: object.points,
        brush: object.brush,
        width: object.width,
        box: inkBox(object),
        stroke: roleStroke(object.color),
      };
    case "image":
      return {
        kind: "placeholder",
        id: object.id,
        box: object.box,
        label: object.alt,
        source: { type: "image", media: object.media },
        ...(object.crop ? { crop: object.crop } : {}),
      };
    case "placement":
      return {
        kind: "placeholder",
        id: object.id,
        box: object.box,
        label: object.part ? `${object.asset} · ${object.part}` : object.asset,
        source: {
          type: "placement",
          asset: object.asset,
          part: object.part,
          resolution: object.resolution,
        },
      };
    case "group":
      return null;
  }
}

/** Corner radius of a `rounded` shape: a quarter of its shorter side (a plain `rect` has 8). */
export function roundedRadius(box: Rect): number {
  return Math.min(box.w, box.h) / 4;
}

/**
 * A `cylinder` shape as two SVG paths: the body (walls, bottom curve and top) and the front rim
 * of the top ellipse. The ellipses span the full width; their height is a sixth of the box,
 * at most a quarter of its width.
 */
export function cylinderPaths(box: Rect): { body: string; rim: string } {
  const { x, y, w, h } = box;
  const rx = w / 2;
  const ry = Math.min(h / 6, w / 4);
  const top = y + ry;
  const bottom = y + h - ry;
  return {
    body: `M ${x} ${top} L ${x} ${bottom} A ${rx} ${ry} 0 0 0 ${x + w} ${bottom} L ${x + w} ${top} A ${rx} ${ry} 0 0 0 ${x} ${top} Z`,
    rim: `M ${x} ${top} A ${rx} ${ry} 0 0 0 ${x + w} ${top}`,
  };
}

/** Where a connector end sits: its point, or the named anchor of the object or cell it is bound to. */
export function endPoint(
  end: ConnectorEnd,
  byId: ReadonlyMap<string, WhiteboardObject>,
): Point | null {
  if ("point" in end) return end.point;
  const target = byId.get(end.object);
  const box = target ? boxOf(target, byId) : cellBox(end.object, byId);
  return box ? anchorPoint(box, end.anchor) : null;
}

function cellBox(
  id: string,
  byId: ReadonlyMap<string, WhiteboardObject>,
): Rect | null {
  for (const object of byId.values())
    if (object.type === "layout") {
      const box = cellBounds(object, id);
      if (box) return box;
    }
  return null;
}

export function anchorPoint(box: Rect, anchor: Anchor): Point {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  switch (anchor) {
    case "top":
      return { x: cx, y: box.y };
    case "right":
      return { x: box.x + box.w, y: cy };
    case "bottom":
      return { x: cx, y: box.y + box.h };
    case "left":
      return { x: box.x, y: cy };
    default:
      return { x: cx, y: cy };
  }
}

function boxOf(
  object: WhiteboardObject,
  byId: ReadonlyMap<string, WhiteboardObject>,
  depth = 0,
): Rect | null {
  if ("box" in object) return object.box;
  if (object.type === "ink") return inkBox(object);
  if (object.type === "group" && depth < 8) {
    const boxes = object.members
      .map((id) => byId.get(id))
      .map((member) => (member ? boxOf(member, byId, depth + 1) : null))
      .filter((box): box is Rect => box !== null);
    return unionOf(boxes);
  }
  return null;
}

function inkBox(object: Extract<WhiteboardObject, { type: "ink" }>): Rect {
  const { at, points } = object;
  const box = boxOfPoints(
    points.map(([x = 0, y = 0]) => ({ x: at.x + x, y: at.y + y })),
  ) ?? { ...at, w: 0, h: 0 };
  const reach = inkReach(object);
  return {
    x: box.x - reach,
    y: box.y - reach,
    w: box.w + 2 * reach,
    h: box.h + 2 * reach,
  };
}

/**
 * The box of `points`, exactly (zero size for one); null for none. A loop, not
 * `Math.min(...list)`: an ink stroke may have more points than a call takes arguments.
 */
export function boxOfPoints(points: readonly Point[]): Rect | null {
  return unionOf(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
}

function pointsBounds(points: readonly Point[]): Rect | null {
  const box = boxOfPoints(points);
  return box && { ...box, w: Math.max(box.w, 1), h: Math.max(box.h, 1) };
}

function unionOf(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  let [x, y, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rects) {
    x = Math.min(x, r.x);
    y = Math.min(y, r.y);
    right = Math.max(right, r.x + r.w);
    bottom = Math.max(bottom, r.y + r.h);
  }
  return { x, y, w: right - x, h: bottom - y };
}

/** The rectangle every drawn item fits in; null when nothing is drawn. */
export function boundsOf(items: readonly SceneItem[]): Rect | null {
  const rects: Rect[] = [];
  for (const item of items) {
    if (item.kind === "connector") {
      const r = pointsBounds([item.from, item.to]);
      if (r) rects.push(r);
    } else rects.push(item.box);
  }
  return unionOf(rects);
}
