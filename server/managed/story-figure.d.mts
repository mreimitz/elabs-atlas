/** Types of story-figure.mjs (DG-475: a beat of an illustration scene names a figure progress or state). */
import type { BeatFigure } from "../../src/story-player/manifest";

export type { BeatFigure };

export declare const BEAT_FIGURE_KEYS: readonly ["progress", "state"];
export declare const BEAT_FIGURE_STATE_KEYS: readonly ["part", "name"];
/** The figure model's part and state name rule. */
export declare const FIGURE_NAME: RegExp;
/** The pose every part returns to; never a state name. */
export declare const FIGURE_REST: "rest";

/**
 * The shape of a written `figure:` value: the normalized beat figure (a state without a
 * progress has progress 1) or null, and its problems as plain sentences (empty when it reads).
 */
export declare function readBeatFigure(value: unknown): {
  figure: BeatFigure | null;
  problems: string[];
};

/**
 * The parts a beat may name a state of (the hero, or each part of the hero family, that declares
 * states), with their state names in model order; null when `body` is no `atlas-figure/1` model.
 */
export declare function figureTargets(
  body: unknown,
): Map<string, string[]> | null;

/** Null when `figure` fits the model whose targets `figureTargets` read, else one sentence. */
export declare function beatFigureProblem(
  figure: BeatFigure,
  targets: Map<string, string[]> | null,
): string | null;
