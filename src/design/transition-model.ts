/**
 * DG-367 milestone 5: what a transition picker offers and what an unset level inherits. Pure: no
 * React, no DOM. The vocabulary is the story's design's list (RS-32 motion contract section 1);
 * a name outside it is L-007, so the picker offers nothing else. The inheritance order is the
 * contract's section 2: connection, scene, story, the design's meaning for the step, the design's
 * stage, then `fade`. The player's resolver reads the same order from the manifest; the picker
 * shows it before a step is taken, so a level that sets nothing says what it will play.
 */
import { removeEntry, setScalar } from "../spec/design-splice.mjs";
import { valueAt } from "./story-design-text.mjs";
import {
  NAMED_TRANSITIONS,
  type NamedTransition,
  type NavMeaning,
} from "../story-player/stage/transition-resolve";

export const TRANSITION_NAMES: Readonly<Record<NamedTransition, string>> = {
  none: "None",
  fade: "Gentle fade",
  slide: "Slide",
  zoom: "Zoom",
};

/** What the three navigation meanings are called where a design maps them. */
export const MEANING_NAMES: Readonly<Record<NavMeaning, string>> = {
  continue: "Continue",
  explore: "Explore",
  goto: "Go to",
};

export const isNamedTransition = (value: unknown): value is NamedTransition =>
  typeof value === "string" &&
  (NAMED_TRANSITIONS as readonly string[]).includes(value);

/**
 * The names the design lists that the engine can draw, in the engine's order. A design that lists
 * nothing (no readable design) offers every name the engine draws.
 */
export function offeredTransitions(listed: unknown): NamedTransition[] {
  if (!Array.isArray(listed)) return [...NAMED_TRANSITIONS];
  const names = NAMED_TRANSITIONS.filter((name) => listed.includes(name));
  return names.length ? names : [...NAMED_TRANSITIONS];
}

/** The parts of the story's design the picker reads. */
export interface PickerDesign {
  readonly stage?: { readonly transition?: unknown } | null;
  readonly motion?: {
    readonly transitions?: unknown;
    readonly meaning?: Readonly<Partial<Record<NavMeaning, unknown>>> | null;
  } | null;
}

/** Where the choice of a picker sits in the order (the levels the contract names). */
export type PickerLevel =
  "connection" | "scene" | "story" | "meaning" | "stage";

export interface Inherited {
  readonly name: NamedTransition;
  /** Where it comes from, in words that end a sentence ("the story's default"). */
  readonly source: string;
}

export interface InheritContext {
  readonly design?: PickerDesign | null;
  /** `defaults.transition`. */
  readonly story?: unknown;
  /** The scene entered's own transition (for a connection: where it leads). */
  readonly scene?: unknown;
  /** The step a level without one counts as: a route step is `continue`. */
  readonly meaning?: NavMeaning | null;
}

/**
 * What a level inherits when it sets nothing: the first place below it in the order that names a
 * transition. A name outside the engine's vocabulary counts as not set (as the resolver does).
 */
export function inheritedTransition(
  level: PickerLevel,
  context: InheritContext,
): Inherited {
  const order: PickerLevel[] = [
    "connection",
    "scene",
    "story",
    "meaning",
    "stage",
  ];
  const below = order.slice(order.indexOf(level) + 1);
  const step = context.meaning ?? "continue";
  for (const place of below) {
    if (place === "scene" && isNamedTransition(context.scene))
      return { name: context.scene, source: "the scene's own transition" };
    if (place === "story" && isNamedTransition(context.story))
      return { name: context.story, source: "the story's default" };
    const mapped = context.design?.motion?.meaning?.[step];
    if (place === "meaning" && isNamedTransition(mapped))
      return {
        name: mapped,
        source: `the design's transition for ${MEANING_NAMES[step]}`,
      };
    const stage = context.design?.stage?.transition;
    if (place === "stage" && isNamedTransition(stage))
      return { name: stage, source: "the design's slide transition" };
  }
  return { name: "fade", source: "the built-in default" };
}

type Frames = readonly Record<string, string | number>[];

/**
 * The two layers of a preview for a named transition (motion contract section 4): what enters and
 * what leaves, forward or back. The stage's own keyframes are the player's; these draw the same
 * motion on two small panes.
 */
export function previewFrames(
  name: NamedTransition,
  direction: "forward" | "back" = "forward",
): { enter: Frames; leave: Frames } {
  const back = direction === "back";
  switch (name) {
    case "none":
      return { enter: [], leave: [] };
    case "fade":
      return {
        enter: [{ opacity: 0 }, { opacity: 1 }],
        leave: [{ opacity: 1 }, { opacity: 0 }],
      };
    case "slide":
      return {
        enter: [
          { transform: back ? "translateX(-100%)" : "translateX(100%)" },
          { transform: "none" },
        ],
        leave: [
          { transform: "none" },
          { transform: back ? "translateX(100%)" : "translateX(-100%)" },
        ],
      };
    case "zoom":
      return {
        enter: [
          {
            opacity: 0,
            transform: back ? "scale(1.2)" : "scale(0.8)",
          },
          { opacity: 1, transform: "none" },
        ],
        leave: [
          { opacity: 1, transform: "none" },
          {
            opacity: 0,
            transform: back ? "scale(0.8)" : "scale(1.2)",
          },
        ],
      };
  }
}

/**
 * The write behind a design's per-step picker: sets `motion.meaning.<step>` to `next`, or removes
 * just that key for null (mappings left empty go with it). Returns the splice result, or null when
 * there is nothing to remove. `plain` is the text's plain parse, read for the snapshot the splice
 * checks.
 */
export function meaningSplice(
  text: string,
  plain: unknown,
  meaning: NavMeaning,
  next: string | null,
) {
  const path = ["motion", "meaning", meaning];
  const read = valueAt(plain, path);
  if (next === null)
    return read === undefined ? null : removeEntry(text, { path, read });
  return setScalar(text, { path, value: next, read });
}
