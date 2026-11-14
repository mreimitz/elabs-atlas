/** DG-173: the part targets of one story step, keyed by element id. Pure; no React. */
export type StoryPartMap = ReadonlyMap<string, readonly string[]>;

/** The step's `<element>.<part>` targets as a map, or null when the step names no part. */
export function storyPartsOf(
  step: { parts?: Readonly<Record<string, readonly string[]>> } | undefined,
): StoryPartMap | null {
  const entries = Object.entries(step?.parts ?? {});
  return entries.length ? new Map(entries) : null;
}
