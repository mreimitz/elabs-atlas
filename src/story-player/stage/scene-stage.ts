/**
 * DG-367: the player's one stage (RS-32 motion contract, sections 3 to 5). Framework free; it
 * animates containers the caller owns, whatever scene kind is drawn inside them (option B of
 * the contract: one mechanism for slide, diagram, illustration, excerpt, image, demo, video).
 *
 * - Two layers. The scene shown is the stage's only child, `data-stage-layer="enter"`. `go`
 *   appends the next container as the enter layer and turns the one shown into the leave layer
 *   (`data-stage-layer="leave"`, inert and hidden from assistive technology at once, so it takes
 *   no input while it fades). While a transition plays the stage carries `data-transition`,
 *   `data-direction` and `data-enters`; afterwards the leave layer is removed and the attributes
 *   are gone.
 * - A new step while one plays finishes the running one at once: there is never more than one
 *   leave layer, and the last scene asked for is the one that stays.
 * - Timing: the design's `base` speed (200/400/700 ms for fast/base/slow when the design says
 *   nothing), on the `standard` easing.
 * - Named transitions (section 4): `none`, `fade`, `slide`, `zoom` (forward enters from 0.8
 *   and leaves to 1.2; back enters from 1.2 and leaves to 0.8). A slide comes in from the step's
 *   `enters` side and pushes the scene left out the other side (DG-442): from the right forward
 *   and from the left back when the step does not say, from below into a detour and from above
 *   out of one.
 * - `auto` (section 5): the caller's `pair(fromRoot, toRoot)` names the pairs. Each pair's
 *   entering element starts at its old place, size and style: place is a translate, size is
 *   `width` and `height` (text reflows, the transform never scales), and ink, fill, border
 *   colour, opacity and type size interpolate. Only the outermost pair moves; a paired element
 *   inside another travels with it and interpolates its own style. Unpaired entering elements
 *   fade in; the scene left fades out as a whole. An element's `data-speed` (fast, base, slow),
 *   `data-delay` (tenths of a second) and `data-easing` (standard, enter, exit) override the
 *   scene's timing.
 * - Pairing reads elements wherever they are drawn, including inside a scene's shadow root.
 *   Their boxes come from `getBoundingClientRect` (viewport pixels, through every scale of the
 *   slide canvas); the morph converts them into the element's own pixels before it animates, so
 *   a canvas scaled to fit the stage morphs to the right place.
 * - Reduced motion (the system setting or Atlas's own, `prefersReducedMotion`) is instant: no
 *   animation is made and no leave layer is kept.
 * - An instant step names itself too (motion contract §10: every resolution result is on the
 *   stage): `data-transition="none"` and its `data-direction` stand until the next animation
 *   frame (or the next step), then go; the step resolves then.
 * - Containers the caller keeps (the player's scene runtime keeps a scene mounted while it is in
 *   the adjacent cache): `release(el)` replaces removal of the leave layer, a container already
 *   on the stage is never moved (moving a node reloads its frames and stops its media), and the
 *   enter layer is stacked over the leave layer by `z-index`, not by document order. A container
 *   shown again loses its `hidden` attribute.
 *
 * The stage positions its layers on top of each other (absolute, filling the stage) and clips
 * what moves outside it; the caller gives the stage element a definite size.
 */
import { prefersReducedMotion } from "../../motion";
import type {
  SceneEnters,
  StageTransition,
  TransitionDirection,
} from "./transition-resolve";

export interface StageSpeeds {
  readonly fast: number;
  readonly base: number;
  readonly slow: number;
}
/** The speeds when the design names none (motion contract, section 1). */
export const DEFAULT_SPEEDS: StageSpeeds = Object.freeze({
  fast: 200,
  base: 400,
  slow: 700,
});
/** The engine's curves for the three easing names a design may offer. */
export const STAGE_EASINGS = Object.freeze({
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  enter: "cubic-bezier(0, 0, 0, 1)",
  exit: "cubic-bezier(0.3, 0, 1, 1)",
});
export type StageEasing = keyof typeof STAGE_EASINGS;

/** One pair: the element of the scene left, then its partner in the scene entered. */
export type StagePair = readonly [
  from: Element,
  to: Element,
  ...rest: unknown[],
];
export interface StagePairing {
  readonly pairs: readonly StagePair[];
  /** Elements of the scene entered with no partner. */
  readonly enter: readonly Element[];
}
/** Pairs the elements of two scene containers (the identity contract, section 5). */
export type PairScenes = (
  fromRoot: HTMLElement,
  toRoot: HTMLElement,
) => StagePairing;

export interface SceneStageOptions {
  /** Needed for `auto`; without it an `auto` step plays `fade`. */
  readonly pair?: PairScenes;
  /** The design's speeds; any missing one takes its default. */
  readonly speeds?: Partial<StageSpeeds>;
  /** Defaults to Atlas's own setting over the system one. */
  readonly reducedMotion?: () => boolean;
  /**
   * Called for a leave layer once its transition is over, instead of removing it: the caller
   * keeps the container (and the scene drawn in it) and hides it.
   */
  readonly release?: (el: HTMLElement) => void;
}

export interface StageStep {
  readonly transition?: StageTransition;
  readonly direction?: TransitionDirection;
  /** The side a slide comes in from (DG-442); absent: right forward, left back. */
  readonly enters?: SceneEnters;
  /**
   * Called once the next container is on the stage (laid out, still invisible) and before
   * anything is measured: the caller draws its scene here, so the scene is measured at its
   * real size. Pairs, places and styles are read when it resolves.
   */
  readonly ready?: () => void | Promise<void>;
  /** Overrides the scene transition's length in ms (tests and previews). */
  readonly duration?: number;
  /**
   * The design's speeds for this step (DG-369: the design may change while the player is open),
   * over the stage's own: an element's `data-speed` is read against them.
   */
  readonly speeds?: Partial<StageSpeeds> | null;
}

export interface SceneStage {
  readonly host: HTMLElement;
  /** The container shown (or entering). */
  readonly current: HTMLElement | null;
  /** The container leaving while a transition plays, else null. */
  readonly leaving: HTMLElement | null;
  /** Shows `next`; resolves when the change is over (or was finished by a later step). */
  go(next: HTMLElement, step?: StageStep): Promise<void>;
  /** Finishes a running transition at once: end state, one layer, no attribute left. */
  finish(): void;
  /**
   * Finishes, then forgets the container shown without touching it: the next `go` has nothing
   * to leave (the caller hid every scene, e.g. for the story's opening page or a blank screen).
   */
  forget(): void;
}

type Keyframe = Record<string, string | number>;
const LAYER: Record<
  Exclude<StageTransition, "none" | "auto">,
  Record<"enter" | "leave", Record<TransitionDirection, Keyframe[]>>
> = {
  fade: {
    enter: {
      forward: [{ opacity: 0 }, { opacity: 1 }],
      back: [{ opacity: 0 }, { opacity: 1 }],
    },
    leave: {
      forward: [{ opacity: 1 }, { opacity: 0 }],
      back: [{ opacity: 1 }, { opacity: 0 }],
    },
  },
  slide: {
    enter: {
      forward: [{ transform: "translateX(100%)" }, { transform: "none" }],
      back: [{ transform: "translateX(-100%)" }, { transform: "none" }],
    },
    leave: {
      forward: [{ transform: "none" }, { transform: "translateX(-100%)" }],
      back: [{ transform: "none" }, { transform: "translateX(100%)" }],
    },
  },
  zoom: {
    enter: {
      forward: [
        { opacity: 0, transform: "scale(0.8)" },
        { opacity: 1, transform: "none" },
      ],
      back: [
        { opacity: 0, transform: "scale(1.2)" },
        { opacity: 1, transform: "none" },
      ],
    },
    leave: {
      forward: [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(1.2)" },
      ],
      back: [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(0.8)" },
      ],
    },
  },
};

/** A slide by the side the scene entered comes in from: it pushes the scene left out opposite. */
const SLIDE: Record<SceneEnters, Record<"enter" | "leave", Keyframe[]>> = {
  right: {
    enter: LAYER.slide.enter.forward,
    leave: LAYER.slide.leave.forward,
  },
  left: { enter: LAYER.slide.enter.back, leave: LAYER.slide.leave.back },
  below: {
    enter: [{ transform: "translateY(100%)" }, { transform: "none" }],
    leave: [{ transform: "none" }, { transform: "translateY(-100%)" }],
  },
  above: {
    enter: [{ transform: "translateY(-100%)" }, { transform: "none" }],
    leave: [{ transform: "none" }, { transform: "translateY(100%)" }],
  },
};

/** The style a morph interpolates: computed name, keyframe property. */
const MORPH_STYLE = [
  ["color", "color"],
  ["backgroundColor", "backgroundColor"],
  ["borderTopColor", "borderColor"],
  ["opacity", "opacity"],
] as const;

const LAYER_ATTRIBUTE = "data-stage-layer";
const MORPH_ATTRIBUTE = "data-morph";

/**
 * Resolves at the next animation frame, or after 50 ms at the latest: a window in the
 * background (an audience window behind the presenter's) draws no frames.
 */
export const nextFrame = (view: Window | null) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, 50);
    view?.requestAnimationFrame?.(() => {
      clearTimeout(timer);
      done();
    });
  });

/** The speeds of `given` that are a length in ms (a design may name some, or none). */
function validSpeeds(
  given: Partial<StageSpeeds> | null | undefined,
): Partial<StageSpeeds> {
  const out: Partial<Record<keyof StageSpeeds, number>> = {};
  for (const name of ["fast", "base", "slow"] as const) {
    const ms = Number(given?.[name]);
    if (Number.isFinite(ms) && ms > 0) out[name] = ms;
  }
  return out;
}

/** Viewport pixels per own pixel of `el` (the slide canvas is scaled to fit its stage). */
function scaleOf(el: Element, rect: DOMRect): number {
  const own = (el as HTMLElement).offsetWidth;
  return typeof own === "number" && own > 0 && rect.width > 0
    ? rect.width / own
    : 1;
}

/** Whether an ancestor of `el` (inside its own tree) is in `set`. */
function insideOneOf(el: Element, set: ReadonlySet<Element>): boolean {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (set.has(at)) return true;
  return false;
}

/** An element's own `speed`, `delay` and `easing` (setBuild's keys), else the step's timing. */
export function elementTiming(
  el: Element,
  duration: number,
  speeds: StageSpeeds,
): KeyframeAnimationOptions {
  const speed = el.getAttribute("data-speed");
  const easing = el.getAttribute("data-easing");
  const delay = Number(el.getAttribute("data-delay") ?? 0);
  return {
    duration:
      speed === "fast" || speed === "base" || speed === "slow"
        ? speeds[speed]
        : duration,
    delay:
      Number.isInteger(delay) && delay > 0 && delay <= 30 ? delay * 100 : 0,
    easing:
      easing && easing in STAGE_EASINGS
        ? STAGE_EASINGS[easing as StageEasing]
        : STAGE_EASINGS.standard,
    fill: "both",
  };
}

/** The keyframes of one pair: `b` starts where and how `a` was. Reads, never writes. */
function morphFrames(a: Element, b: Element, nested: boolean): Keyframe[] {
  const rectA = a.getBoundingClientRect();
  const rectB = b.getBoundingClientRect();
  const styleA = getComputedStyle(a);
  const styleB = getComputedStyle(b);
  const scaleA = scaleOf(a, rectA);
  const scaleB = scaleOf(b, rectB);
  const from: Keyframe = {};
  const to: Keyframe = {};
  if (!nested) {
    from.transform = `translate(${(rectA.left - rectB.left) / scaleB}px, ${(rectA.top - rectB.top) / scaleB}px)`;
    to.transform = "none";
  }
  if (
    Math.abs(rectA.width - rectB.width) > 0.5 ||
    Math.abs(rectA.height - rectB.height) > 0.5
  ) {
    from.width = `${rectA.width / scaleB}px`;
    from.height = `${rectA.height / scaleB}px`;
    to.width = `${rectB.width / scaleB}px`;
    to.height = `${rectB.height / scaleB}px`;
    from.boxSizing = to.boxSizing = "border-box";
  }
  for (const [read, write] of MORPH_STYLE)
    if (styleA[read] !== styleB[read]) {
      from[write] = styleA[read];
      to[write] = styleB[read];
    }
  // Type size as seen: the two canvases may be scaled differently.
  const sizeA = (parseFloat(styleA.fontSize) * scaleA) / scaleB;
  const sizeB = parseFloat(styleB.fontSize);
  if (
    Number.isFinite(sizeA) &&
    Number.isFinite(sizeB) &&
    Math.abs(sizeA - sizeB) > 0.01
  ) {
    from.fontSize = `${sizeA}px`;
    to.fontSize = styleB.fontSize;
  }
  return [from, to];
}

/**
 * DG-369: the `auto` morph of one step (RS-32 motion contract section 5), shared by the player's
 * stage and the editor's deck preview (`SlideStage`). Every pair is measured first (a parent's
 * morph would otherwise move its children before they are read); then each element of the scene
 * entered starts where and how its partner was: placed by a translate, sized by width and height
 * (never a scale, so text is never stretched), colours and opacity interpolated. Only the
 * outermost pair moves. Unpaired entering elements fade in. Each morphed element is marked
 * `data-morph`; the caller removes the mark.
 */
export function playMorph(
  pairs: readonly StagePair[],
  enter: readonly Element[],
  duration: number,
  speeds: StageSpeeds,
): { morphed: Element[]; animations: Animation[] } {
  const partners = new Set<Element>(pairs.map((p) => p[1]));
  const morphs = pairs.map(([a, b]) => ({
    b,
    frames: morphFrames(a, b, insideOneOf(b, partners)),
  }));
  const fresh = new Set<Element>(enter);
  const entering = enter.filter(
    (el) => !insideOneOf(el, fresh) && !insideOneOf(el, partners),
  );
  const animations = morphs.map(({ b, frames }) => {
    b.setAttribute(MORPH_ATTRIBUTE, "");
    return b.animate(frames, elementTiming(b, duration, speeds));
  });
  for (const el of entering)
    animations.push(
      el.animate(LAYER.fade.enter.forward, elementTiming(el, duration, speeds)),
    );
  return { morphed: morphs.map(({ b }) => b), animations };
}

export function createSceneStage(
  host: HTMLElement,
  options: SceneStageOptions = {},
): SceneStage {
  const speeds: StageSpeeds = {
    ...DEFAULT_SPEEDS,
    ...validSpeeds(options.speeds),
  };
  const stepSpeeds = (given: StageStep["speeds"]): StageSpeeds =>
    given ? { ...speeds, ...validSpeeds(given) } : speeds;
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  const view = host.ownerDocument.defaultView;
  if (view && view.getComputedStyle(host).position === "static")
    host.style.position = "relative";
  host.style.overflow = "clip";

  let current: HTMLElement | null = null;
  let leaving: HTMLElement | null = null;
  let running: Animation[] = [];
  let morphed: Element[] = [];
  /** Bumped by every step and every finish: a step still waiting for `ready` is stale. */
  let generation = 0;

  const placeLayer = (el: HTMLElement) => {
    el.style.position = "absolute";
    el.style.inset = "0";
  };

  function finish() {
    generation++;
    const animations = running;
    running = [];
    for (const animation of animations) animation.cancel();
    if (current) {
      current.style.visibility = "";
      current.style.zIndex = "";
    }
    if (leaving) {
      const left = leaving;
      leaving = null;
      if (options.release) {
        left.removeAttribute(LAYER_ATTRIBUTE);
        left.style.zIndex = "";
        options.release(left);
      } else left.remove();
    }
    for (const el of morphed) el.removeAttribute(MORPH_ATTRIBUTE);
    morphed = [];
    host.removeAttribute("data-transition");
    host.removeAttribute("data-direction");
    host.removeAttribute("data-enters");
  }

  function play(
    previous: HTMLElement,
    next: HTMLElement,
    transition: StageTransition,
    direction: TransitionDirection,
    enters: SceneEnters,
    duration: number,
    speeds: StageSpeeds,
  ): Promise<void> {
    const layer: KeyframeAnimationOptions = {
      duration,
      easing: STAGE_EASINGS.standard,
      fill: "both",
    };
    const name = transition === "auto" && !options.pair ? "fade" : transition;
    host.setAttribute("data-transition", name);
    host.setAttribute("data-direction", direction);
    host.setAttribute("data-enters", enters);
    if (name === "auto" && options.pair) {
      const { pairs, enter } = options.pair(previous, next);
      const morph = playMorph(pairs, enter, duration, speeds);
      morphed.push(...morph.morphed);
      next.style.visibility = "";
      running.push(previous.animate(LAYER.fade.leave[direction], layer));
      running.push(...morph.animations);
    } else if (name === "slide") {
      next.style.visibility = "";
      running.push(next.animate(SLIDE[enters].enter, layer));
      running.push(previous.animate(SLIDE[enters].leave, layer));
    } else if (name !== "auto" && name !== "none") {
      next.style.visibility = "";
      running.push(next.animate(LAYER[name].enter[direction], layer));
      running.push(previous.animate(LAYER[name].leave[direction], layer));
    }
    const mine = running;
    const step = generation;
    return Promise.all(
      mine.map((animation) => animation.finished.catch(() => undefined)),
    ).then(() => {
      if (generation === step) finish();
    });
  }

  return {
    host,
    get current() {
      return current;
    },
    get leaving() {
      return leaving;
    },
    finish,
    forget() {
      finish();
      if (current) current.removeAttribute(LAYER_ATTRIBUTE);
      current = null;
    },
    async go(next, step = {}) {
      finish();
      if (next === current) return;
      const previous = current;
      const mine = generation;
      current = next;
      placeLayer(next);
      next.setAttribute(LAYER_ATTRIBUTE, "enter");
      next.hidden = false;
      next.style.zIndex = "1";
      // A container shown before may come back: it takes input again.
      next.removeAttribute("aria-hidden");
      next.inert = false;
      if (previous) {
        leaving = previous;
        previous.setAttribute(LAYER_ATTRIBUTE, "leave");
        previous.setAttribute("aria-hidden", "true");
        previous.inert = true;
        previous.style.zIndex = "0";
      }
      const transition = step.transition ?? "fade";
      const direction = step.direction ?? "forward";
      const enters = step.enters ?? (direction === "back" ? "left" : "right");
      // A document that cannot animate (a test DOM, an old engine) changes at once.
      const instant =
        !previous ||
        transition === "none" ||
        reduced() ||
        typeof next.animate !== "function";
      if (!instant) next.style.visibility = "hidden";
      if (next.parentElement !== host) host.append(next);
      // A synchronous `ready` keeps the whole step synchronous: the animations exist on return.
      // A scene that fails to draw still ends the step: it stands alone, as at the end of one.
      try {
        const drawn = step.ready?.();
        if (drawn) await drawn;
      } catch (error) {
        if (generation === mine) finish();
        throw error;
      }
      // A later step (or `finish`) took over while the scene was drawn.
      if (generation !== mine) return;
      if (!previous) {
        finish();
        return;
      }
      if (instant) {
        finish();
        // The step happened: it names what it played, for one frame.
        const step = generation;
        host.setAttribute("data-transition", "none");
        host.setAttribute("data-direction", direction);
        host.setAttribute("data-enters", enters);
        await nextFrame(view);
        if (generation === step) {
          host.removeAttribute("data-transition");
          host.removeAttribute("data-direction");
          host.removeAttribute("data-enters");
        }
        return;
      }
      const own = stepSpeeds(step.speeds);
      await play(
        previous,
        next,
        transition,
        direction,
        enters,
        step.duration ?? own.base,
        own,
      );
    },
  };
}
