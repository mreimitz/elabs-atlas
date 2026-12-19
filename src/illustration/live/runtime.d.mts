import type { Figure } from "../figure/model.d.mts";
import type { LiveIntro, LiveFigureOptions } from "./mount.d.mts";
import type { FigureDisplay } from "../figure/display.d.mts";
import type { loadLiveFigures } from "./load.mjs";
import type { EngineStage } from "./vendor/index.d.ts";

/** Why a live figure stayed a still (DG-476 `style-failed`: it stays live, in line). */
export type LiveFallbackReason =
  | "no-webgl"
  | "load-failed"
  | "invalid-model"
  | "engine-failed"
  | "style-failed";

/** DG-476: what became of a print frame (`bytes` as PNG; over the budget it is still printed). */
export type PrintFrameReport =
  | {
      state: "drawn" | "over-budget";
      bytes: number;
      width: number;
      height: number;
      scale: number;
    }
  | { state: "failed"; error: unknown };

export interface StartLiveFigureOptions {
  /** The page's illustration tokens (theme roles to CSS colours). */
  tokens: Record<string, string>;
  theme?: "light" | "dark";
  /** DG-476: the figure's style and hero drawing. */
  display?: Partial<FigureDisplay>;
  /** A hero drawing over the display's. */
  hero?: string;
  /** The container's accessible name; the keyboard hint is kept after it. */
  name?: string;
  /** Titles by part id (the illustration file's `parts` map). */
  parts?: Record<string, { title?: string } | string>;
  /** The still to hide once the first frame is drawn (default: the container's first `svg`). */
  still?: (Element & ElementCSSInlineStyle) | null;
  /** True: always reduced motion. Otherwise the page's media query decides, and is followed. */
  reducedMotion?: boolean;
  /** A host's intro over the model's own. */
  intro?: LiveIntro;
  action?: string;
  onAction?: (action: string) => void;
  onPart?: LiveFigureOptions["onPart"];
  announce?: (text: string) => void;
  onActive?: (partId: string | null) => void;
  onFallback?: (reason: LiveFallbackReason, detail?: unknown) => void;
  /** DG-476: a shader style's print frame, drawn, over the budget, or failed. */
  onPrintFrame?: (report: PrintFrameReport) => void;
  /** For tests: the loader (default the lazy one) and the stage maker. */
  load?: typeof loadLiveFigures;
  createStage?: () => EngineStage;
}

export interface LiveFigureHandle {
  /** `"live"` once mounted; `"still"` when it fell back or was disposed first. */
  ready: Promise<"live" | "still">;
  retheme(tokens: Record<string, string>, theme?: "light" | "dark"): void;
  /**
   * The hero part in a declared state (`null`: rest); false when nothing moved. DG-475, while
   * driven: at once, kept whatever the progress, rest included (`null` holds the part at rest);
   * `release` lets the part follow the progress again.
   */
  state(part: string, name: string | null): boolean;
  /**
   * DG-475, while driven: lets go of the hold on `part` (every held part when left out), so it
   * follows the progress again, on a later mount too. A no-op when not driven, after a fallback
   * or dispose.
   */
  release(part?: string): void;
  /**
   * DG-475: drives the figure at progress `t`, clamped to 0..1: the assembly over the first
   * three quarters, the hero's move to its click state over the last. While driven the figure
   * plays nothing of its own; the action is told once the progress moves up to 1. `null` hands
   * the figure back to its own clock. A no-op after a fallback or dispose.
   */
  progress(t: number | null): void;
  /** DG-475: the turntable mode, a slow swing with no pointer (a no-op after fallback or dispose). */
  turntable(on: boolean): void;
  /** DG-475: whether a host drives the figure (false after a fallback or dispose). */
  readonly driven: boolean;
  dispose(): void;
}

export declare function chooseIntro(
  figure: { intro?: string } | null | undefined,
  options?: { reduced?: boolean; intro?: string },
): LiveIntro;
export declare function walkOrder(
  figure: { parts?: { id?: string }[] } | null | undefined,
  drawn?: readonly string[],
): string[];
export declare function partName(
  id: string,
  titles?: Record<string, { title?: string } | string>,
): string;
export declare function startLiveFigure(
  container: HTMLElement,
  figure: Figure,
  options: StartLiveFigureOptions,
): LiveFigureHandle;
