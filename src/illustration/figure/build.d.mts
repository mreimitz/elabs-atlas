/** Types for build.mjs (DG-472 milestone 6: the hosted build of a figure model). */
import type { FrameName } from "./frames.mjs";

export { FRAME_NAMES } from "./frames.mjs";
export { drawingSize } from "./drawing-size.mjs";
export declare const FIGURE_BUILD_TITLE_MAX: number;
export declare const FIGURE_DIAGNOSTIC: "bad-figure";

export type FigureDiagnostic = {
  code: "bad-figure";
  path: string;
  message: string;
};

export declare function figureBuildInput(call?: {
  figure?: unknown;
  title?: unknown;
  style?: unknown;
  hero?: unknown;
}):
  | {
      ok: true;
      figure: Record<string, unknown>;
      title: string;
      style?: string | { type: string };
      hero?: string | { type: string };
    }
  | { ok: false; message: string };

/** DG-476: the line answered beside a shader style's line still. */
export declare function SHADER_STILL_NOTE(style: string): string;

export type FigureBuildFrame = {
  svg: string;
  parts: unknown[];
  at?: number;
  time?: number;
};

export type FigureBuild =
  | {
      ok: true;
      svg: string;
      sidecar: Record<string, unknown>;
      frames: Partial<Record<FrameName, FigureBuildFrame>>;
      omitted: { name: FrameName; reason: string }[];
      diagnostics: (FigureDiagnostic & { severity?: "warning" })[];
      display?: { style: string; hero?: string };
      styleDrawn?: boolean;
      note?: string;
    }
  | {
      ok: false;
      svg: null;
      sidecar: null;
      frames: null;
      omitted: [];
      diagnostics: FigureDiagnostic[];
    };

export declare function buildFigure(call: {
  figure: unknown;
  title?: string;
  style?: unknown;
  hero?: unknown;
}): FigureBuild;
