/**
 * DG-476 slice 3 (lead decision 2026-12-19, option A): the engine frames an offline page carries
 * (`viewer/figure-frames.ts`). Each document of the page that is a figure in a shader style is
 * drawn on the figure stage (`drawDocumentFrames`), in reading order (the page's own document
 * first, then the others as the snapshot lists them), and its frame drawn at paper density. The
 * page's budget (`FrameBudget`) takes frames until it is used up; a figure past it is not drawn
 * at all. A line or accent figure is never mounted and adds nothing. Nothing is stored.
 */
import type { CompiledDiagram } from "../state/compile-text";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import { ILLUSTRATION_FIGURE_TYPE } from "../spec/flow-spec/illustration";
import type { IllustrationFigureData } from "../spec/flow-spec/illustration";
import { isShaderStyle } from "../illustration/figure/display.mjs";
import { livePlateFits } from "../nodes/illustration/use-live-figure";
import { isFigureDocument } from "../viewer/html";
import type { ViewerSnapshot } from "../viewer/manifest";
import {
  FrameBudget,
  figureFrameKey,
  type FigureFrames,
  type FramesLeftOut,
} from "../viewer/figure-frames";
import { PAPER_DENSITY } from "../managed/figures/figure-renderer";
import type { drawDocumentFrames } from "../managed/figures/offscreen-figure";

/**
 * The frame keys of a compiled document's figures in a shader style, in node order: each figure
 * the viewer would draw live (a figure model whose still fits the live plate) in such a style.
 */
export function shaderFigureKeys(compiled: CompiledDiagram): string[] {
  return (compiled.graph?.nodes ?? []).flatMap((node) => {
    if (node.type !== ILLUSTRATION_FIGURE_TYPE) return [];
    const data = node.data as unknown as IllustrationFigureData;
    const figure = data.illustration?.figure;
    if (
      !figure?.ok ||
      !data.svg ||
      !livePlateFits(data.width, data.height) ||
      !isShaderStyle(figure.display?.style)
    )
      return [];
    return [figureFrameKey(figure.model, figure.display)];
  });
}

export interface PublishFigureFramesOptions {
  /** The document at `path`, compiled as the viewer compiles it. */
  compile(path: string, text: string): CompiledDiagram;
  contentTheme?: ContentThemeInput | null;
  signal: AbortSignal;
  /** The stage (`offscreen-figure.tsx`), loaded on first use; a test hands its own. */
  draw?: typeof drawDocumentFrames;
  /** Tests: a smaller page budget. */
  budget?: FrameBudget;
}

/** The documents of the page in reading order: its own first, then as the snapshot lists them. */
function readingOrder(snapshot: ViewerSnapshot): string[] {
  return [
    snapshot.root,
    ...Object.keys(snapshot.documents).filter((path) => path !== snapshot.root),
  ].filter((path) => Object.hasOwn(snapshot.documents, path));
}

/** The page's frames, and what was left out of them and why. */
export async function publishFigureFrames(
  snapshot: ViewerSnapshot,
  options: PublishFigureFramesOptions,
): Promise<{ frames: FigureFrames; leftOut: FramesLeftOut }> {
  const budget = options.budget ?? new FrameBudget();
  const theme = snapshot.theme.endsWith("dark") ? "dark" : "light";
  for (const path of readingOrder(snapshot)) {
    const text = snapshot.documents[path];
    if (!isFigureDocument(text)) continue;
    const compiled = options.compile(path, text!);
    const keys = shaderFigureKeys(compiled).filter((key) => !budget.has(key));
    if (!keys.length) continue;
    if (budget.exhausted) {
      for (const key of keys) budget.skip(key);
      continue;
    }
    const draw =
      options.draw ??
      (await import("../managed/figures/offscreen-figure")).drawDocumentFrames;
    const urls = new Map<string, string>();
    const drawn = new Set<string>();
    try {
      const results = await draw(
        compiled,
        {
          theme,
          contentTheme: options.contentTheme ?? null,
          density: PAPER_DENSITY,
        },
        options.signal,
        {
          select: (entries) =>
            entries.filter((entry) => {
              const key = figureFrameKey(entry.model, entry.display);
              if (!keys.includes(key) || drawn.has(key)) return false;
              drawn.add(key);
              return true;
            }),
          onFrame: (entry, url) =>
            urls.set(figureFrameKey(entry.model, entry.display), url),
        },
      );
      for (const { entry, report } of results) {
        const key = figureFrameKey(entry.model, entry.display);
        const url = urls.get(key);
        budget.offer(
          url && report.state !== "failed"
            ? { key, state: "drawn", url }
            : { key, state: "failed" },
        );
      }
    } catch (error) {
      if (options.signal.aborted) throw error;
    }
    // A figure the stage never drew (it did not lay out, or never announced itself) failed.
    for (const key of keys) {
      if (budget.has(key)) continue;
      if (budget.exhausted) budget.skip(key);
      else budget.offer({ key, state: "failed" });
    }
  }
  return { frames: budget.frames, leftOut: budget.leftOut() };
}
