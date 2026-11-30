/**
 * Types for primitives.mjs. Options stay open records: the kit checks its
 * own vocabulary at run time and throws a plain Error on a bad value.
 */
import type { Camera } from "./camera.mjs";
import type { ConvertedIcon } from "./icon-core.mjs";

export interface SvgNode {
  name: string;
  attrs: Record<string, string | number>;
  children: SvgNode[];
  text: string;
}

export type Role = "slab" | "prop" | "label" | "connector" | "group" | "decor";

export interface Part {
  id: string;
  role: Role;
  hover: string;
  axis?: string;
  slot?: string;
  /** DG-183: `data-motion`, the motions Atlas plays (`draw`, `flow`, `pulse`). */
  motion?: string;
  for?: string;
  box?: number[];
  elements: SvgNode[];
  parts: Part[];
}

/** Returns the converted icon for a name (the app passes fetched text). */
export type IconSource = (
  name: string,
  options?: { weight?: number },
) => ConvertedIcon;

export type Options = Record<string, unknown> & {
  id: string;
  icons?: IconSource;
};

type Primitive = (cam: Camera, o: Options) => Part;

export declare function el(
  name: string,
  attrs?: Record<string, unknown>,
  children?: SvgNode[],
  text?: string,
): SvgNode;
export declare function part(cam: Camera, o: Record<string, unknown>): Part;
export declare function group(
  cam: Camera,
  o: {
    id: string;
    parts: Part[];
    hover?: string;
    axis?: string;
    slot?: string;
    motion?: string;
  },
): Part;
export declare const slab: Primitive;
export declare const stack: Primitive;
export declare const card: Primitive;
export declare const screen: Primitive;
export declare const cube: Primitive;
export declare const cylinder: Primitive;
export declare const discStack: Primitive;
export declare const hexagon: Primitive;
export declare const ring: Primitive;
export declare const badge: Primitive;
export declare const label: Primitive;
export declare const leader: Primitive;
export declare const dottedSurface: Primitive;
export declare const connector: Primitive;
export declare const freehand: Primitive;
export declare const icon: Primitive;
/** DG-182 solids (a 3D camera that sees the +x, +y and +z faces: iso or dimetric). */
export declare const block: Primitive;
export declare const extrusion: Primitive;
export declare const cone: Primitive;
export declare const panel: Primitive;
export declare const pipe: Primitive;
export declare const plinth: Primitive;
export declare const floorGrid: Primitive;
export declare const GRID_BANDS: readonly number[];
export declare function stage(cam: Camera, o: Options): Part[];
export declare function strokeOf(
  token?: string,
  weight?: number,
  profile?: string,
): Record<string, string | number>;
export declare function polygon(
  points: readonly (readonly number[])[],
  options?: { fill?: string; stroke?: string; weight?: number; cls?: string },
): SvgNode;
export declare function polyline(
  points: readonly (readonly number[])[],
  options?: { stroke?: string; weight?: number; dash?: string; cls?: string },
): SvgNode;
export declare function text(
  at: readonly number[],
  content: string,
  options?: {
    anchor?: "start" | "middle" | "end";
    weight?: number;
    size?: number;
    fill?: string;
  },
): SvgNode;
export declare function roundRect(
  x: number,
  y: number,
  width: number,
  height: number,
  options?: {
    rx?: number;
    fill?: string;
    stroke?: string;
    weight?: number;
    dash?: string;
    cls?: string;
  },
): SvgNode;
export declare function unionBox(
  boxes: readonly (readonly number[] | undefined)[],
): number[] | undefined;

/** Lines of `content` wrapped at `width` pixels, words kept whole (an estimate from FONT.advance). */
export declare function wrapText(
  content: string,
  width: number,
  size?: number,
): string[];
/** `text` for every line of `content` (wrapped at `width` when given), `lineHeight` apart. */
export declare function textBlock(
  at: readonly number[],
  content: string,
  options?: {
    width?: number;
    lineHeight?: number;
    anchor?: string;
    weight?: number;
    size?: number;
    fill?: string;
  },
): SvgNode[];
/** The ink drawn on a fill: paper on the solid fills (`accent`, `ink`), else `ink`. */
export declare function inkOn(fill?: string): "paper" | "ink";
/** A copy of `node` with every ink paint (fill and stroke) replaced by `token`. */
export declare function repaint<T>(node: T, token: string): T;
