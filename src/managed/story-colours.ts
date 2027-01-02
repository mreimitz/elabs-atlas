/**
 * DG-610: the colours a story's text holds that only an off-brand story may keep, counted in the
 * browser by the server's own rule (`server/managed/story-colour-count.mjs`). What is this file's
 * own is how the front matter is read, which the server does otherwise
 * (`server/managed/brand-mode.mjs`), and that it lists every colour, not the first 20;
 * `scripts/tests/brand-switch.test.mjs` holds the two readings together.
 * Linear in the text: it runs while the person types.
 */
import { storyColoursIn } from "../../server/managed/story-colour-count.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";

/** The distinct colours of story `text` (compared without case), in order of appearance. */
export function storyColours(text: string): string[] {
  let data: Record<string, unknown> | null = null;
  try {
    const front = parsePresentation(text).frontMatter;
    const read: unknown = front === null ? {} : front.data;
    if (typeof read === "object" && read !== null && !Array.isArray(read))
      data = read as Record<string, unknown>;
  } catch {
    // A front matter that cannot be read is counted as body text.
  }
  const found = new Map<string, string>();
  for (const value of storyColoursIn(text, data)) {
    const key = value.toLowerCase();
    if (!found.has(key)) found.set(key, value);
  }
  return [...found.values()];
}
