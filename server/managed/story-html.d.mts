/** Types of story-html.mjs: the custom-HTML sanitizer of a story (DG-221). */

import type { StoryColourStyle } from "../../src/spec/brand-rules.mjs";

export {
  storyColourStyle,
  storyStyleText,
} from "../../src/spec/brand-rules.mjs";
export const HTML_TAGS: readonly string[];
export const FIXED_CHROME_CLASS: "pr-fixed-";
export function colourLiteralIn(value: string): string | null;
export function sanitizeHtml(
  source: string,
  options?: {
    vocabulary?: { pattern: RegExp; issued: Set<string> };
    markdown?: boolean;
    icon?: ((ref: string) => string | null) | null;
    /** DG-610: exactly true for the text of a story that says `brand: off`. */
    customColours?: boolean;
    /** DG-610: the parts of `source` a formula wrote, `[from, to)`, in text order. */
    generated?: readonly (readonly [number, number])[];
    /** DG-610: the result also holds `rootText`. */
    withRootText?: boolean;
  },
): {
  html: string;
  text: string;
  problems: { code: string; message: string; at: number }[];
  elements: {
    tag: string;
    classes: string[];
    parent: number;
    text: boolean;
    icon?: string;
    style?: StoryColourStyle;
  }[];
  /** DG-610: the text holds words outside every element; only with `withRootText`. */
  rootText?: boolean;
};
/** DG-610: the compiled slides that may draw custom colours; only the compiler adds one. */
export function allowSlideColours(slide: object): void;
export function slideAllowsColours(slide: unknown): boolean;
/** DG-610: gives a copy of a compiled slide its source's permission, never more. */
export function carrySlideColours<T extends object>(from: unknown, copy: T): T;
/** DG-610: where the tags of cleaned Markdown start; a `<` in code or an attribute is none. */
export function tagStartsOf(markdown: string): number[];
