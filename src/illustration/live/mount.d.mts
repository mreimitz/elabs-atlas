/** Types for mount.mjs (DG-474: a live figure on a page). */
import type { Figure, FigureFinding } from "../figure/model.d.mts";
import type { PartEvent } from "./adapter.d.mts";
import type { EngineFigure, EngineStage } from "./vendor/index.d.ts";
import type { FigureDisplay, FigureStyle } from "../figure/display.d.mts";

export type LiveIntro = "stack" | "draw" | "none";

export type LiveFigureOptions = {
  tokens: Record<string, string>;
  /** DG-476: the figure's style and hero drawing (a shader style loaded first). */
  display?: Partial<FigureDisplay>;
  /** A hero drawing over the display's. */
  hero?: string;
  theme?: "light" | "dark";
  onPart?: (id: string, event: PartEvent) => void;
  /** The page's hero action, told to `onAction` each time the hero reaches its click state. */
  action?: string;
  onAction?: (action: string) => void;
  /** Reduced motion: intros and springs settle at once; the view stays where it is left. */
  reduced?: boolean;
  /** The intro to open with; left out, the model's own. */
  intro?: LiveIntro;
  /** Every pointer event on every part, the hero's too. */
  onPointer?: (id: string, event: PartEvent) => void;
  /** Makes the shared stage when there is none (a test); default the engine's. */
  createStage?: () => EngineStage;
};

export type LiveFigure = {
  ok: true;
  findings: [];
  members: string[];
  order: string[];
  targetOf(id: string): string | null;
  retheme(tokens: Record<string, string>, theme?: "light" | "dark"): void;
  replay(): void;
  click(id: string): void;
  hover(id: string): boolean;
  leave(id: string): boolean;
  /**
   * The hero part in a declared state (`null`: rest). DG-475, while driven: at once, kept
   * whatever the progress, rest included; `release` lets the part follow the progress again.
   */
  state(part: string, name: string | null): boolean;
  /**
   * DG-475, while driven: lets go of the hold on `part` (every held part when left out), so it
   * follows the progress again. A no-op when not driven.
   */
  release(part?: string): void;
  /**
   * DG-475: drives the figure at progress `t` (clamped to 0..1: the assembly up to
   * `DRIVE_SPLIT`, then the hero's move); `null` hands it back to its own clock.
   */
  progress(t: number | null): void;
  /** DG-475: whether a host drives the figure. */
  readonly driven: boolean;
  /** DG-475: the turntable mode on or off (no turn while driven or under reduced motion). */
  turntable(on: boolean): void;
  resetView(): void;
  viewTurned(): boolean;
  pause(): void;
  resume(): void;
  onDrawn(fn: () => void): void;
  /** DG-476: the style drawn (line when the shader style's file is not in). */
  style: FigureStyle;
  /** DG-476: the figure at rest in `into` at 300 dpi of the plate's size, or at `density` device px per CSS px (cap applied). */
  printFrame(into?: HTMLCanvasElement, density?: number): PrintFrame;
  dispose(): void;
};

export type PrintFrame = {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  scale: number;
};

export declare const ENGINE_STYLE: Readonly<
  Record<"dots" | "pencil" | "walls", string>
>;
export declare function loadFigureStyle(
  style: FigureStyle,
  modules?: Record<string, () => Promise<unknown>>,
): Promise<boolean>;
export declare function figureStyleReady(style: FigureStyle): boolean;
export declare function displayHero(
  display?: Partial<FigureDisplay>,
  hero?: string,
): string | undefined;
export declare const PRINT_DPI: 300;
export declare const PRINT_MAX_SIDE: 8192;
export declare const PRINT_BUDGET_BYTES: number;
export declare function printScale(
  width: number,
  height: number,
  maxSide?: number,
): number;
export declare function frameScale(
  width: number,
  height: number,
  density: number,
  maxSide?: number,
): number;

export declare function engineQuery(options?: {
  reduced?: boolean;
  intro?: LiveIntro;
  style?: FigureStyle;
  brand?: string;
}): string;

/** DG-475: a driven figure's progress where the assembly ends and the hero's move begins. */
export declare const DRIVE_SPLIT: 0.75;

export declare function withHooks(
  definition: EngineFigure,
  hooks?: {
    onPointer?: (id: string, event: PartEvent) => void;
    onOpened?: () => void;
    /** DG-475: true while a host drives the figure (no hook is told, pointer events dropped). */
    driven?: () => boolean;
    /** DG-475: true during the engine's re-simulation (its scripted hero click passes). */
    scripted?: () => boolean;
  },
): EngineFigure;

export declare function stageUsers(): number;

export declare function mountLiveFigure(
  el: HTMLElement,
  figure: Figure,
  options: LiveFigureOptions,
):
  | LiveFigure
  | { ok: false; findings: FigureFinding[] }
  | { ok: false; findings: []; error: unknown };
/** Holds the shared stage until the returned release is called (a remount keeps its context). */
export declare function holdStage(): () => void;
