import type { Figure } from "../figure/model.d.mts";
import type { LiveIntro, LiveFigureOptions } from "./mount.d.mts";
import type { loadLiveFigures } from "./load.mjs";
import type { EngineStage } from "./vendor/index.d.ts";

/** Why a live figure stayed a still. */
export type LiveFallbackReason =
  "no-webgl" | "load-failed" | "invalid-model" | "engine-failed";

export interface StartLiveFigureOptions {
  /** The page's illustration tokens (theme roles to CSS colours). */
  tokens: Record<string, string>;
  theme?: "light" | "dark";
  /** The hero drawing. */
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
  /** For tests: the loader (default the lazy one) and the stage maker. */
  load?: typeof loadLiveFigures;
  createStage?: () => EngineStage;
}

export interface LiveFigureHandle {
  /** `"live"` once mounted; `"still"` when it fell back or was disposed first. */
  ready: Promise<"live" | "still">;
  retheme(tokens: Record<string, string>, theme?: "light" | "dark"): void;
  /** The hero part in a declared state (`null`: rest); false when nothing moved. */
  state(part: string, name: string | null): boolean;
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
