/** Types for mount.mjs (DG-474: a live figure on a page). */
import type { Figure, FigureFinding } from "../figure/model.d.mts";
import type { PartEvent } from "./adapter.d.mts";
import type { EngineFigure, EngineStage } from "./vendor/index.d.ts";

export type LiveIntro = "stack" | "draw" | "none";

export type LiveFigureOptions = {
  tokens: Record<string, string>;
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
  state(part: string, name: string | null): boolean;
  resetView(): void;
  viewTurned(): boolean;
  pause(): void;
  resume(): void;
  onDrawn(fn: () => void): void;
  dispose(): void;
};

export declare function engineQuery(options?: {
  reduced?: boolean;
  intro?: LiveIntro;
}): string;

export declare function withHooks(
  definition: EngineFigure,
  hooks?: {
    onPointer?: (id: string, event: PartEvent) => void;
    onOpened?: () => void;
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
