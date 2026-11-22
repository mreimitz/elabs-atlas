/**
 * DG-223a: the Atlas fragment stepper. It applies a beat to the markup of one slide drawn by the
 * shipped static renderer (`renderSlide`), whose builds are data attributes (`data-reveal`,
 * `data-only`, `data-fragment`, `data-animate`; `story-render.d.mts`). The stepper only
 * writes its own state attributes; the player stylesheet (`slide-motion.ts`) draws them:
 *
 * - `data-sv-state="shown|hidden|gone"` on every build: `hidden` keeps the space (`reveal=`),
 *   `gone` removes it (`only=`);
 * - `data-sv-enter` on an element that becomes visible at this beat moving forward (or at the
 *   opening), so its `animate=` entrance plays once;
 * - DG-368: `data-sv-exit="<effect>"` on an element that stops being visible at this beat moving
 *   forward (its `data-exit`, `disappear` when it names none), so its exit plays once before it
 *   is hidden or gone (`buildStateAt`, motion contract section 6). Moving back plays nothing;
 * - `data-sv-story="before|current|after"` on each `[data-story-step]` of a stepping story embed
 *   (`[data-story-stepping]`, with `data-story-first` for `step=n`); the embed provider marks them.
 *
 * Nothing here listens to keys or changes the slide: the controller (DG-289) owns navigation and
 * calls `applySlideStep` with the beat it decided. React-free, so export and tests share it.
 */
import {
  DEFAULT_EXIT_EFFECT,
  parseStepSpec,
  storyFirstStep,
  storyPosition,
  storyStepState,
  visibleAt,
} from "./slide-steps";

/** Fragment units in document order: `{.fragment}` nodes and items, `:::incremental` items. */
export const FRAGMENT_SELECTOR =
  '[data-fragment="true"]:not([data-reveal]):not([data-only]), [data-container="incremental"] li:not(li li)';

/** Stepping story embeds and their steps, as an embed provider marks them. */
export const STORY_SELECTOR = "[data-story-stepping]";
export const STORY_STEP_SELECTOR = "[data-story-step]";

export interface StepTarget {
  querySelectorAll(selector: string): ArrayLike<Element>;
}

const list = (root: StepTarget, selector: string): Element[] =>
  Array.from(root.querySelectorAll(selector));

/** Visibility of one element at a beat: null when it has no build. */
function buildVisible(el: Element, beat: number): boolean | null {
  const reveal = parseStepSpec(el.getAttribute("data-reveal"));
  if (reveal) return visibleAt(reveal, beat);
  const only = parseStepSpec(el.getAttribute("data-only"));
  if (only) return visibleAt(only, beat);
  return null;
}

/** A summary of the step a slide shows, for tests and the scene's accessible description. */
export interface AppliedStep {
  beat: number;
  shown: number;
  hidden: number;
  entered: number;
  /** DG-368: elements that leave at this beat moving forward (their exit plays). */
  left: number;
}

/**
 * Applies `beat` to a rendered slide. `from` is the beat shown before (undefined: the slide is
 * opening), so only elements entering on a forward move are marked to animate.
 */
export function applySlideStep(
  root: StepTarget,
  beat: number,
  from?: number,
): AppliedStep {
  const result: AppliedStep = {
    beat,
    shown: 0,
    hidden: 0,
    entered: 0,
    left: 0,
  };
  const forward = from === undefined || beat > from;
  const mark = (el: Element, visible: boolean, before: boolean | null) => {
    const gone = !visible && el.hasAttribute("data-only");
    el.setAttribute(
      "data-sv-state",
      visible ? "shown" : gone ? "gone" : "hidden",
    );
    if (visible) result.shown++;
    else result.hidden++;
    const enters = visible && forward && before !== true;
    if (enters) {
      el.setAttribute("data-sv-enter", "");
      result.entered++;
    } else el.removeAttribute("data-sv-enter");
    const leaves =
      !visible && from !== undefined && beat > from && before === true;
    if (leaves) {
      el.setAttribute(
        "data-sv-exit",
        el.getAttribute("data-exit") || DEFAULT_EXIT_EFFECT,
      );
      result.left++;
    } else el.removeAttribute("data-sv-exit");
  };

  for (const el of list(root, "[data-reveal], [data-only]")) {
    const visible = buildVisible(el, beat) ?? true;
    const before = from === undefined ? null : (buildVisible(el, from) ?? true);
    mark(el, visible, before);
  }
  list(root, FRAGMENT_SELECTOR).forEach((el, index) => {
    const k = index + 1;
    mark(el, beat >= k, from === undefined ? null : from >= k);
  });
  // Elements without a build that carry an entrance: they enter with the slide.
  for (const el of list(root, "[data-animate]"))
    if (!el.hasAttribute("data-sv-state")) {
      if (from === undefined) el.setAttribute("data-sv-enter", "");
      else el.removeAttribute("data-sv-enter");
    }

  for (const embed of list(root, STORY_SELECTOR)) {
    const first = storyFirstStep(embed.getAttribute("data-story-first"));
    const position = storyPosition(first, beat);
    for (const step of list(embed, STORY_STEP_SELECTOR)) {
      const n = Number(step.getAttribute("data-story-step"));
      if (!Number.isInteger(n) || n < 1) continue;
      step.setAttribute("data-sv-story", storyStepState(n, position));
    }
    embed.setAttribute("data-sv-position", String(position));
  }
  return result;
}

/** Clears entrance marks, so a slide shown again without a forward move does not replay them. */
export function settleEntrances(root: StepTarget): void {
  for (const el of list(root, "[data-sv-enter]"))
    el.removeAttribute("data-sv-enter");
  for (const el of list(root, "[data-sv-exit]"))
    el.removeAttribute("data-sv-exit");
}
