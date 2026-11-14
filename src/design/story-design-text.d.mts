/** Types of story-design-text.mjs (DG-327 step 3). */
import type { RectTarget, SpliceRect } from "../spec/design-splice.mjs";

export declare const RECT_KEYS: readonly ["x", "y", "w", "h"];

/** A rectangle, layout or part the text shares through an anchor or alias. */
export interface Share {
  /** The anchor's name (`title-content-regions`). */
  anchor: string;
  /** The other layouts that hold it; `"master"` for the master's parts. */
  layouts: string[];
}

export interface StoryTextFacts {
  /** The text's plain value, aliases resolved. */
  plain: Record<string, unknown>;
  /** By `rectKey(target)`. */
  shared: Record<string, Share>;
  /** By layout name: a layout Duplicate layout refuses. */
  copyBlocked: Record<string, Share>;
}

export declare function valueAt(
  plain: unknown,
  path: readonly string[],
): unknown;
export declare function rectKey(target: RectTarget): string;
export declare function storyTextFacts(text: string): StoryTextFacts | null;

export interface RectPlan {
  target: RectTarget;
  rect: SpliceRect;
  /**
   * `null` for an absent override, `false` for a hidden part, else the keys read; a text holding
   * some other value there passes it on as read, and `setRect` refuses it.
   */
  read: SpliceRect | false | null;
}
export declare function rectPlan(
  plain: unknown,
  target: RectTarget,
  next: Required<SpliceRect>,
  drawn: Required<SpliceRect>,
): RectPlan | null;

export declare function placesOwn(
  plain: unknown,
  layout: string,
  zone: string,
): boolean;
export declare function resetPlan(
  plain: unknown,
  layout: string,
  zone: string,
): { path: string[]; read: unknown }[];
export declare function hiddenParts(plain: unknown, layout: string): string[];
export declare function sourcePlace(
  text: string,
  path: readonly string[],
): { line: number; col: number };
