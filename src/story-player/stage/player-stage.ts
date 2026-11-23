/**
 * DG-367: the player's one stage over the scene runtime's containers (RS-32 motion contract,
 * sections 2 to 4). Every player surface (the story page, the reader, the presenter and the
 * audience window) changes scenes through it, so every scene kind and every window plays the
 * same transition for the same step.
 *
 * The runtime keeps a scene mounted while it is in its adjacent cache (`adapter.ts`), so the
 * stage never removes a container: a leave layer is hidden once its transition is over
 * (`release`). A step runs in two halves around the runtime's `navigate`:
 *
 * 1. `prepare(from, to)` before the runtime enters `to`: the scene shown stays on top and takes
 *    no input at once (`inert`, the runtime pauses its media), `to` is shown beneath it, where
 *    it is drawn at its real size and can take focus.
 * 2. `play(step, from, to)` after it: the transition is resolved (`transition-resolve.ts`) and
 *    played on the two containers (`scene-stage.ts`), or the one given (the audience window
 *    plays the presenter's). `cancel(from, to)` undoes the first half when the step stayed.
 *
 * What a step reads:
 * - the connection taken: the manifest connection named by the step (`edgeId`), else the one
 *   from the scene left to the scene entered with the step's meaning;
 * - the scene entered (going back: the scene left, whose entry is undone): what its adapter
 *   says (`motion()`: a slide's own transition, never the design's stage fallback), else its
 *   container's slide (`data-slide-transition`), else its manifest entry (`transition`,
 *   `autoAnimate`);
 * - the story default and the design: what the caller gives, else the manifest's `defaults` and
 *   `design` (DG-367: the producer sends both; without a design the order ends in fade);
 * - Back and Return: the transition recorded when the scene being left was entered, and the
 *   ordinary result of that step (for Back over `auto` with no pair left);
 * - `auto`: when the scene entered (going back, the scene left) has auto-animate, the pairs of
 *   the two drawn scenes (`scene-elements.ts`, inside their shadow roots). The two are the
 *   containers of the step actually taken (DG-369): the scene left and the scene entered, on a
 *   route, a detour, a go-to or Back alike, never the previous slide in source order. A paired
 *   element's `speed=` is read against the design's `motion.speeds`.
 *
 * `authored` is the result without this window's reduced-motion setting: the presenter sends it
 * to the audience window, which plays it under its own setting. A step that says where its scene
 * comes in from (`enters`, DG-442: below into a detour, above out of one) carries that into both.
 */
import type { SceneKey, StoryManifest } from "../manifest";
import { pairScenes } from "./scene-elements";
import {
  createSceneStage,
  DEFAULT_SPEEDS,
  nextFrame,
  type SceneStage,
  type StageSpeeds,
} from "./scene-stage";
import {
  resolveTransition,
  type NavStep,
  type ResolvedTransition,
  type SceneEnters,
  type TransitionDesign,
  type TransitionInput,
} from "./transition-resolve";
import { prefersReducedMotion } from "../../motion";

/**
 * The scene a player stage shows: a scene container (`[data-story-stage]`) not hidden and not
 * the layer leaving. During a transition the scene left stays drawn as an inert leave layer
 * (`data-stage-layer="leave"`); whatever looks for "the" scene (focus, the pointer, a test) must
 * never pick it.
 */
export const SHOWN_SCENE =
  '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])';

/** The scene container `root` shows (`SHOWN_SCENE`), else null. */
export function shownScene(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(SHOWN_SCENE);
}

/** What a scene says about its own motion. */
export interface SceneMotion {
  /** The scene's own transition (a slide's header or the story default, an envelope entry). */
  readonly transition?: string | null;
  /** A slide with `auto-animate=true`. */
  readonly autoAnimate?: boolean;
}

/** A design as the player reads it: the resolution's parts and the speeds. */
export interface PlayerDesign extends TransitionDesign {
  readonly motion?: TransitionDesign["motion"] & {
    readonly speeds?: Partial<StageSpeeds> | null;
  };
}

export interface PlayerStageOptions {
  /** The manifest the step is read against (it changes on a recheck). */
  readonly manifest: () => StoryManifest;
  /** What a mounted scene's adapter says (`motion()`), when it says anything. */
  readonly adapterOf?: (key: SceneKey) => unknown;
  /** The story's design, when the caller has it. */
  readonly design?: () => PlayerDesign | null;
  /** The story default (`defaults.transition`), when the caller has it. */
  readonly story?: () => string | null;
  /** The player draws for capture or print: nothing moves. */
  readonly renderMode?: boolean;
  /** Defaults to Atlas's own setting over the system one. */
  readonly reducedMotion?: () => boolean;
  /** Hides a container whose leave layer is over (the session decides what hidden means). */
  readonly release?: (el: HTMLElement) => void;
}

export interface PlayerStep {
  readonly from: SceneKey | null;
  readonly to: SceneKey;
  readonly nav: NavStep;
  /** The connection the step follows, when it names one (Explore, Go to). */
  readonly edgeId?: string | null;
  /** The side the scene entered comes in from (DG-442, `sceneEnters`); a given result's wins. */
  readonly enters?: SceneEnters;
}

export interface PlayedStep extends ResolvedTransition {
  /** What the stage played here, in ms: 0 for an instant step. */
  readonly duration: number;
  /** The result without this window's reduced-motion setting (sent to the audience window). */
  readonly authored: ResolvedTransition;
}

export interface PlayerStage {
  readonly stage: SceneStage;
  /** The container leaving while a transition plays, else null. */
  leaving(): HTMLElement | null;
  /** Whether a session should show `el`: the scene shown, or the one leaving. */
  showing(el: HTMLElement): boolean;
  prepare(from: HTMLElement | null, to: HTMLElement): void;
  cancel(from: HTMLElement | null, to: HTMLElement): void;
  play(
    step: PlayerStep,
    from: HTMLElement | null,
    to: HTMLElement,
    given?: ResolvedTransition | null,
  ): PlayedStep;
  /** Shows `el` at once, with nothing to leave (an opening, a remount, a resync). */
  show(el: HTMLElement): void;
  /** Ends a running transition at once. */
  finish(): void;
  /** Ends it and forgets the scene shown (the caller hid every scene). */
  forget(): void;
}

const named = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** What a scene says: its adapter's `motion()`, its drawn slide, its manifest entry. */
function sceneMotionOf(
  key: SceneKey | null,
  el: HTMLElement | null,
  options: PlayerStageOptions,
): SceneMotion {
  if (!key) return {};
  const adapter = options.adapterOf?.(key) as
    { motion?: () => SceneMotion | null } | null | undefined;
  const said = typeof adapter?.motion === "function" ? adapter.motion() : null;
  if (said) return said;
  const slide = el?.querySelector<HTMLElement>("[data-slide-transition]");
  const drawn = slide?.dataset.slideTransition ?? null;
  const entry = options.manifest().scenes.find((scene) => scene.id === key) as
    { transition?: unknown; autoAnimate?: unknown } | undefined;
  return {
    transition: drawn ?? named(entry?.transition),
    autoAnimate:
      slide?.dataset.slideAutoAnimate === "true" || entry?.autoAnimate === true,
  };
}

/** The longest a morph waits for the scene entered to fit its stage, in ms. */
const FIT_LIMIT_MS = 1000;

/**
 * DG-369: resolves once the scene entered says it is drawn at its stage's size (its adapter's
 * `fitted()`: a slide's canvas scaled to its box), or after `FIT_LIMIT_MS` at the latest. A
 * scene whose adapter says nothing about its fit gets two frames to lay out.
 */
async function sceneFitted(
  adapter: unknown,
  view: Window | null,
): Promise<void> {
  const said = adapter as { fitted?: () => Promise<void> } | null | undefined;
  if (typeof said?.fitted !== "function") {
    await nextFrame(view);
    await nextFrame(view);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    said.fitted(),
    new Promise<void>((done) => {
      timer = setTimeout(done, FIT_LIMIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** The connection a step follows: by id, else from the scene left to the one entered. */
function connectionOf(
  step: PlayerStep,
  manifest: StoryManifest,
): string | null {
  const connections = manifest.connections as readonly (
    | (StoryManifest["connections"][number] & { transition?: unknown })
    | undefined
  )[];
  const byId = step.edgeId
    ? connections.find((c) => c?.id === step.edgeId)
    : undefined;
  const between =
    byId ??
    connections.find(
      (c) =>
        c?.from === step.from &&
        c?.to === step.to &&
        (c?.meaning as string) === step.nav,
    );
  return named(between?.transition);
}

export function createPlayerStage(
  host: HTMLElement,
  options: PlayerStageOptions,
): PlayerStage {
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  const stage = createSceneStage(host, {
    pair: pairScenes,
    reducedMotion: reduced,
    release: (el) => {
      el.inert = false;
      el.removeAttribute("aria-hidden");
      if (options.release) options.release(el);
      else el.hidden = true;
    },
  });
  // DG-367: the caller's design and story default, else the manifest's.
  const designOf = (): PlayerDesign | null =>
    options.design
      ? options.design()
      : ((options.manifest().design as PlayerDesign | undefined) ?? null);
  const storyOf = (): string | null =>
    options.story
      ? options.story()
      : named(options.manifest().defaults?.transition);
  /** Per scene: what played when it was last entered, and that step's ordinary result. */
  const entered = new Map<SceneKey, { transition: string; ordinary: string }>();

  const pairsOf = (from: HTMLElement | null, to: HTMLElement) => {
    if (!from) return 0;
    try {
      return pairScenes(from, to).pairs.length;
    } catch {
      return 0;
    }
  };

  return {
    stage,
    leaving: () => stage.leaving,
    showing: (el) => el === stage.current || el === stage.leaving,
    prepare(from, to) {
      stage.finish();
      to.hidden = false;
      if (!from || from === to) return;
      from.inert = true;
      from.style.zIndex = "1";
      to.style.zIndex = "0";
    },
    cancel(from, to) {
      if (from && from !== to) {
        from.inert = false;
        from.style.zIndex = "";
      }
      if (to !== from) {
        to.style.zIndex = "";
        if (to !== stage.current) to.hidden = true;
      }
    },
    play(step, from, to, given) {
      const backwards = step.nav === "back" || step.nav === "return";
      const design = designOf();
      const duration =
        Number(design?.motion?.speeds?.base) > 0
          ? Number(design?.motion?.speeds?.base)
          : DEFAULT_SPEEDS.base;
      let authored: ResolvedTransition;
      if (given) authored = given;
      else {
        // Going back undoes the entry of the scene left: its motion and its record decide.
        const scene = sceneMotionOf(
          backwards ? step.from : step.to,
          backwards ? from : to,
          options,
        );
        const record = backwards && step.from ? entered.get(step.from) : null;
        const autoAnimate = Boolean(scene.autoAnimate);
        const input: TransitionInput = {
          design,
          story: storyOf(),
          scene: scene.transition ?? null,
          connection: backwards ? null : connectionOf(step, options.manifest()),
          nav: step.nav,
          entered: record,
          autoAnimate,
          pairs:
            autoAnimate || record?.transition === "auto"
              ? pairsOf(from, to)
              : 0,
          renderMode: options.renderMode,
        };
        authored = resolveTransition(input);
        // Only a side other than the direction's own is carried (DG-442): a frame of a step
        // along a route stays what an audience window opened before this change accepts.
        const along = authored.direction === "back" ? "left" : "right";
        if (step.enters && step.enters !== along)
          authored = { ...authored, enters: step.enters };
        if (!backwards)
          entered.set(step.to, {
            transition: authored.transition,
            ordinary: resolveTransition({ ...input, autoAnimate: false })
              .transition,
          });
      }
      const instant =
        !from ||
        from === to ||
        reduced() ||
        options.renderMode === true ||
        authored.transition === "none";
      const played: ResolvedTransition = {
        transition: instant && from ? "none" : authored.transition,
        direction: authored.direction,
        ...(authored.enters ? { enters: authored.enters } : {}),
      };
      const view = host.ownerDocument.defaultView;
      void stage.go(to, {
        transition: instant ? "none" : played.transition,
        direction: played.direction,
        enters: played.enters,
        // DG-369: a morph measures both scenes. The scene entered was hidden until this step
        // (`prepare`) and fits its canvas to the stage only after it is first laid out (a
        // slide's ResizeObserver, then a render; late on a slow first load): measured before,
        // its boxes are at a stale scale, the morph travels to the wrong place and the slide
        // jumps when it ends. The scene left becomes the leave layer, whose box may differ from
        // the one it was drawn in, so it may refit too. The pairs are measured once both scenes
        // say they are fitted; the scene entered stays invisible beneath meanwhile.
        ready:
          !instant && played.transition === "auto"
            ? async () => {
                await Promise.all([
                  sceneFitted(options.adapterOf?.(step.to), view),
                  step.from
                    ? sceneFitted(options.adapterOf?.(step.from), view)
                    : undefined,
                ]);
              }
            : undefined,
        duration,
        // DG-369: an element's `speed=` (a morph's, an entering element's) is the design's.
        speeds: design?.motion?.speeds ?? null,
      });
      return { ...played, duration: instant ? 0 : duration, authored };
    },
    show(el) {
      stage.forget();
      void stage.go(el, { transition: "none" });
    },
    finish: () => stage.finish(),
    forget: () => stage.forget(),
  };
}
