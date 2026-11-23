/** Types of story-stamp.mjs: a story's stamp word (DG-386). */
export const STORY_STAMP_MAX: number;
export function stampProblem(value: unknown): "not-text" | "too-long" | null;
export function storyStamp(value: unknown): string | null;
