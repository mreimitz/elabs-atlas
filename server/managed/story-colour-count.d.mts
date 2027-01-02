/** Types of story-colour-count.mjs: the colours a story's text holds (DG-610). */

export const MAX_COLOUR_VALUE_LENGTH: number;
export function storyColoursIn(
  text: string,
  data: Record<string, unknown> | null,
): Generator<string, void, undefined>;
