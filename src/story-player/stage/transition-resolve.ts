/**
 * DG-367: which transition a scene change plays, and in which direction (RS-32 motion contract,
 * section 2). Pure and framework free; the player's stage (`scene-stage.ts`) plays the result.
 *
 * The first place that names a transition wins:
 * 1. the connection taken;
 * 2. the scene entered (a slide's header `transition=`, a native scene's envelope entry);
 * 3. the story (`defaults.transition`);
 * 4. the design, for the meaning of the step (`motion.meaning`: continue, explore, goto);
 * 5. the design's stage (`stage.transition`);
 * 6. otherwise `fade`.
 *
 * - A step along a route that no connection describes is `continue` (the caller passes it so).
 * - Continue, explore and goto play `forward`. Back and return play the transition that led into
 *   the scene being left (`entered`), with direction `back`: what zoomed in zooms out. When that
 *   transition is not known, the list above is read for the step with direction `back`.
 * - Auto: when the scene entered (going back, the scene being left) has auto-animate and at
 *   least one pair exists between the two scenes, the result is `auto`. Without a pair it is the
 *   ordinary result. Going back over a step that played `auto` is `auto` again while a pair still
 *   exists. With no pair left it plays the mirror of that step's ordinary result (the rule forward
 *   uses; lead ruling for DG-367, the contract is silent): `entered.ordinary` when the player
 *   recorded it, otherwise the list above read for the step with direction `back`.
 * - Reduced motion (the system setting or Atlas's own) and render mode always give `none`; the
 *   direction is still reported.
 *
 * A name outside the vocabulary counts as not set (the compiler reports it, L-007), so the next
 * place decides.
 */

/** The transitions a design, story, scene or connection may name. */
export const NAMED_TRANSITIONS = ["none", "fade", "slide", "zoom"] as const;
export type NamedTransition = (typeof NAMED_TRANSITIONS)[number];
/** What the stage plays: a named transition or the auto morph. */
export type StageTransition = NamedTransition | "auto";
export type TransitionDirection = "forward" | "back";
/** The navigation meanings the design's `motion.meaning` may map. */
export const NAV_MEANINGS = ["continue", "explore", "goto"] as const;
export type NavMeaning = (typeof NAV_MEANINGS)[number];
/** Every navigation step the player takes. */
export type NavStep = NavMeaning | "back" | "return";

/** The parts of a Story design the resolution reads (the template manifest has more). */
export interface TransitionDesign {
  readonly stage?: { readonly transition?: unknown } | null;
  readonly motion?: {
    readonly meaning?: Readonly<Partial<Record<NavMeaning, unknown>>> | null;
  } | null;
}

export interface TransitionInput {
  /** The story's design, or null when the story has none. */
  readonly design?: TransitionDesign | null;
  /** The story default (`defaults.transition`). */
  readonly story?: string | null;
  /** The transition of the scene entered (going back: of the scene entered by Back). */
  readonly scene?: string | null;
  /** The transition of the connection taken. */
  readonly connection?: string | null;
  readonly nav: NavStep;
  /** Back and return: what led into the scene being left. */
  readonly entered?: {
    readonly transition?: string | null;
    /** What the step that led in would have played without auto (its ordinary result). */
    readonly ordinary?: string | null;
  } | null;
  /** The scene entered (going back: the scene being left) has `auto-animate=true`. */
  readonly autoAnimate?: boolean;
  /** How many pairs the two scenes have (the identity contract's rules). */
  readonly pairs?: number;
  readonly reducedMotion?: boolean;
  /** The player draws for capture or print: nothing moves. */
  readonly renderMode?: boolean;
}

/** A transition name a message or an attribute may carry. */
export const isStageTransition = (value: unknown): value is StageTransition =>
  value === "auto" || (NAMED_TRANSITIONS as readonly unknown[]).includes(value);
export const isTransitionDirection = (
  value: unknown,
): value is TransitionDirection => value === "forward" || value === "back";

/**
 * DG-442: the side the scene entered comes in from. A step along a route comes in from the
 * right (back: from the left); a step into a detour comes in from below and a step up out of
 * one from above, so a `slide` pushes up or down. `resolveTransition` leaves it out; the
 * session that knows both places adds it (`sceneEnters`).
 */
export const SCENE_ENTERS = ["right", "left", "below", "above"] as const;
export type SceneEnters = (typeof SCENE_ENTERS)[number];
export const isSceneEnters = (value: unknown): value is SceneEnters =>
  (SCENE_ENTERS as readonly unknown[]).includes(value);

export interface ResolvedTransition {
  readonly transition: StageTransition;
  readonly direction: TransitionDirection;
  /** Where the scene entered comes in from (DG-442); absent: right forward, left back. */
  readonly enters?: SceneEnters;
}

/** The part of a navigation place `sceneEnters` reads: its detour frames. */
export interface PlaceDepth {
  readonly stack: readonly { readonly via: string }[];
}

/**
 * DG-442: where the scene entered comes in from, given the place left, the place entered, the
 * step's meaning and the pad direction pressed (`up`, `down`, `next`, `back`; when a key made
 * the step).
 *
 * - Deeper (more detour frames): from below. Shallower (up, a return, a detour that rejoins
 *   its route): from above.
 * - The same depth in another detour (a sibling): from above for Up and for Back, else from
 *   below.
 * - Otherwise along a route: from the right, Back and Return from the left.
 */
export function sceneEnters(
  from: PlaceDepth,
  to: PlaceDepth,
  nav: NavStep,
  key?: string | null,
): SceneEnters {
  const backwards = nav === "back" || nav === "return";
  if (to.stack.length > from.stack.length) return "below";
  if (to.stack.length < from.stack.length) return "above";
  const depth = to.stack.length;
  if (depth > 0 && to.stack[depth - 1]?.via !== from.stack[depth - 1]?.via)
    return key === "up" || backwards ? "above" : "below";
  return backwards ? "left" : "right";
}

const named = (value: unknown): NamedTransition | null =>
  typeof value === "string" &&
  (NAMED_TRANSITIONS as readonly string[]).includes(value)
    ? (value as NamedTransition)
    : null;

const stageTransition = (value: unknown): StageTransition | null =>
  value === "auto" ? "auto" : named(value);

/** The ordinary list (places 1 to 6) for a step of meaning `meaning`. */
function ordinary(
  input: TransitionInput,
  meaning: NavMeaning | null,
): NamedTransition {
  const meanings = input.design?.motion?.meaning ?? null;
  return (
    named(input.connection) ??
    named(input.scene) ??
    named(input.story) ??
    (meaning && meanings ? named(meanings[meaning]) : null) ??
    named(input.design?.stage?.transition) ??
    "fade"
  );
}

export function resolveTransition(input: TransitionInput): ResolvedTransition {
  const backwards = input.nav === "back" || input.nav === "return";
  const direction: TransitionDirection = backwards ? "back" : "forward";
  if (input.reducedMotion || input.renderMode)
    return { transition: "none", direction };
  const paired = (input.pairs ?? 0) > 0;
  if (input.autoAnimate && paired) return { transition: "auto", direction };
  if (backwards) {
    const led = stageTransition(input.entered?.transition);
    if (led === "auto")
      return {
        transition: paired
          ? "auto"
          : (named(input.entered?.ordinary) ?? ordinary(input, null)),
        direction,
      };
    if (led) return { transition: led, direction };
    return { transition: ordinary(input, null), direction };
  }
  return {
    transition: ordinary(input, input.nav as NavMeaning),
    direction,
  };
}
