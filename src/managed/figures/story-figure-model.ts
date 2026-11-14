/**
 * DG-138 step 4: a compiled diagram's story as a document's story figures address it. React
 * free and store-free (the story store is never read): the steps come from the request's own
 * compiled diagram, in story order, exactly as the diagram page plays them (`view.story`).
 *
 * A step is addressed either by its authored id (`st-…`, the `step` of `::story{step}`) or by
 * its 1-based position in story order: the number the diagram page reads from `&step=n`, and
 * the only address a step without an id has (a chapter draws such steps too).
 */
import type { CompiledDiagram } from "../../state/compile-text";
import type { ResolvedStoryStep } from "../../story/types";
import type { StepsKept } from "../../viewer/customer-omission";

/** One step of a story figure's chapter: what is drawn under the picture. */
export interface FigureStoryStep {
  /** 1-based position in story order: the `&step=n` the diagram page reads. */
  number: number;
  /** The authored `st-` id, when the step has one. */
  id?: string;
  title: string;
  /** The step's text, Markdown as written (shown through the story bar's safe renderer). */
  text?: string;
  /** The step's callouts in order; their letters are `calloutLetter(index)`. */
  callouts: { at: string; text: string }[];
}

/** A diagram's story as a chapter: its title and its steps in story order (maybe none). */
export interface FigureStory {
  title?: string;
  steps: FigureStoryStep[];
}

/** How a figure request addresses a step: its `st-` id, or its 1-based position. */
export type FigureStepAddress = string | number;

/** The authored ids of the resolved steps, index for index (an explicit story only). */
function authoredIds(compiled: CompiledDiagram): (string | undefined)[] {
  const story = compiled.view?.story;
  const authored = (
    compiled.ast as { story?: { steps?: readonly { id?: unknown }[] } } | null
  )?.story?.steps;
  if (!story?.explicit || !authored || authored.length !== story.steps.length)
    return [];
  return authored.map((step) =>
    typeof step?.id === "string" ? step.id : undefined,
  );
}

/** The diagram's story in order; no steps when it has none (or its story does not resolve). */
export function figureStory(compiled: CompiledDiagram): FigureStory {
  const steps = compiled.view?.story.steps ?? [];
  const ids = authoredIds(compiled);
  return {
    title: compiled.spec?.title,
    steps: steps.map((step, index) => ({
      number: index + 1,
      ...(ids[index] !== undefined ? { id: ids[index] } : {}),
      title: step.title,
      ...(step.text !== undefined ? { text: step.text } : {}),
      callouts: step.callouts.map(({ at, text }) => ({ at, text })),
    })),
  };
}

/** The resolved step `address` names, or `undefined` when the story has no such step. */
export function figureStoryStep(
  compiled: CompiledDiagram,
  address: FigureStepAddress,
): ResolvedStoryStep | undefined {
  const steps = compiled.view?.story.steps ?? [];
  if (typeof address === "number")
    return Number.isInteger(address) ? steps[address - 1] : undefined;
  const index = authoredIds(compiled).indexOf(address);
  return index < 0 ? undefined : steps[index];
}

/** How many steps the diagram's story writes, when it is written (`story.steps`). */
function writtenSteps(compiled: CompiledDiagram): number | undefined {
  const steps = (
    compiled.ast as { story?: { steps?: readonly unknown[] } } | null
  )?.story?.steps;
  return compiled.view?.story.explicit && Array.isArray(steps)
    ? steps.length
    : undefined;
}

/**
 * Step 6: the internal step number of each of a customer story's steps, so a step number names
 * the same step for every audience. `internal` and `customer` are the part compiled from its own
 * text and from its customer text; `kept` is what the customer text kept of the written steps.
 * `undefined` when the two cannot be matched step for step (a derived story once something is
 * left out, or a written story its resolver did not take step for step): a customer step is then
 * never addressed by number.
 */
export function customerStepNumbers(
  internal: CompiledDiagram,
  customer: CompiledDiagram,
  kept: StepsKept,
): number[] | undefined {
  const steps = customer.view?.story.steps ?? [];
  if (kept === "all") return steps.map((_, index) => index + 1);
  if (kept === "unknown") return undefined;
  const internalCount = internal.view?.story.steps.length;
  if (
    writtenSteps(internal) !== internalCount ||
    writtenSteps(customer) !== steps.length ||
    kept.length !== steps.length
  )
    return undefined;
  return kept.map((index) => index + 1);
}
