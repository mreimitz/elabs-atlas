/** Types for frames.mjs (DG-472 milestone 4: the named frames of a figure model). */
import type { StillFinding, StillOptions } from "./derive.mjs";

export type FrameName = "assembly-25" | "assembly-50" | "assembly-75" | "click";

export declare const FRAME_NAMES: readonly FrameName[];
export declare const ASSEMBLY: Readonly<{
  travel: 0.2;
  duration: 600;
  step: 150;
  total: 2000;
}>;

type Svg = { svg: string; meta: Record<string, unknown> };

/** An assembly frame: the parts started, each at its remaining offset (model units). */
export type AssemblyFrame = Svg & {
  name: Exclude<FrameName, "click"> | null;
  at: number;
  time: number;
  parts: { id: string; offset: [number, number, number] }[];
};

/** The click frame: every part, the hero (each family member) in its click state. */
export type ClickFrame = Svg & {
  name: "click";
  parts: { id: string; state: string | null }[];
};

export type Refusal = { ok: false; findings: StillFinding[] };

export type Frames =
  | {
      ok: true;
      findings: [];
      still: Svg;
      frames: (AssemblyFrame | ClickFrame)[];
      omitted: { name: FrameName; reason: string }[];
    }
  | Refusal;

export type Timeline =
  | {
      ok: true;
      findings: [];
      intro: "stack" | "draw" | "none";
      order: { id: string; start: number; from: [number, number, number] }[];
      step: number;
      duration: number;
      total: number;
      distance: number;
    }
  | Refusal;

export declare function assemblyTimeline(figure: unknown): Timeline;

export declare function deriveAssemblyAt(
  figure: unknown,
  share: number,
  options: StillOptions,
): { ok: true; findings: []; still: Svg; frame: AssemblyFrame } | Refusal;

export declare function deriveFrames(
  figure: unknown,
  options: StillOptions,
): Frames;
