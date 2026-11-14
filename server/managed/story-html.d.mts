/** Types of story-html.mjs: the custom-HTML sanitizer of a story (DG-221). */

export const HTML_TAGS: readonly string[];
export const FIXED_CHROME_CLASS: "pr-fixed-";
export function colourLiteralIn(value: string): string | null;
export function sanitizeHtml(
  source: string,
  options?: {
    vocabulary?: { pattern: RegExp; issued: Set<string> };
    markdown?: boolean;
  },
): {
  html: string;
  text: string;
  problems: { code: string; message: string; at: number }[];
  elements: { tag: string; classes: string[]; parent: number }[];
};
