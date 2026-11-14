import type { ResolvedStory } from "./types";

/** Runtime annotations derived from the story; they are not authored flow fields. */
export interface EdgeStoryStep {
  number: number;
  title: string;
  text?: string;
  callouts?: { at: string; text: string }[];
}

export function stepsByEdge(
  story: ResolvedStory,
): Map<string, EdgeStoryStep[]> {
  const result = new Map<string, EdgeStoryStep[]>();
  for (const [index, step] of story.steps.entries()) {
    const number = story.explicit
      ? index + 1
      : Number(step.id.slice("step:".length));
    for (const edgeId of step.edgeIds) {
      const steps = result.get(edgeId) ?? [];
      steps.push({
        number,
        title: step.title,
        text: step.text,
        ...(step.callouts.length ? { callouts: step.callouts } : {}),
      });
      result.set(edgeId, steps);
    }
  }
  return result;
}
