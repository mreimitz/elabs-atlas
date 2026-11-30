/** Types for scene.mjs (the renderer). */
import type { Camera } from "./camera.mjs";
import type { Part } from "./primitives.mjs";

export declare const CONTRACT: string;
export declare function nodeRect(
  node: import("./primitives.mjs").SvgNode,
): { x0: number; y0: number; x1: number; y1: number } | null;

export interface RenderMeta {
  contract: string;
  title: string;
  family: string;
  projection: "flat" | "iso";
  size: { width: number; height: number };
  viewBox: [number, number, number, number];
  parts: { id: string; role: string; parent?: string }[];
  [key: string]: unknown;
}

export declare function render(
  parts: Part[],
  options: {
    camera: Camera;
    title: string;
    family?: string;
    source?: string | null;
    anchor?: string;
    bleed?: boolean;
    padding?: number;
    motion?: { mode: string; steps?: string[][] };
    /** DG-471: the line look and its own options. */
    profile?: string;
    hero?: string;
    fit?: number;
    poses?: Record<string, [number, number, number]>[];
    plateWidth?: number;
    dense?: boolean;
    /** DG-472: under the line profile, the outline tone of a part that is not the hero. */
    lineTones?: Record<string, "ink-edge" | "ink-mid" | "ink-mark">;
    /** DG-472: under the line profile, a figure with no hero (no part in the accent slot). */
    heroless?: boolean;
    /**
     * DG-472: under the line profile, the plate of an earlier line render (its `meta`, or
     * `{ viewBox, size }` from it), drawn into unchanged instead of fitting one.
     */
    plate?: {
      viewBox: [number, number, number, number];
      size: { width: number; height: number };
    };
  },
): { svg: string; meta: RenderMeta };
/** DG-472: the outline tones `lineTones` may give a part that is not the hero. */
export declare const LINE_PART_TONES: readonly [
  "ink-edge",
  "ink-mid",
  "ink-mark",
];
export declare function metaJson(value: unknown): string;
