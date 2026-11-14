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
  },
): { svg: string; meta: RenderMeta };
export declare function metaJson(value: unknown): string;
