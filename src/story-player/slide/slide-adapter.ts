/**
 * DG-223b: the slide scene adapter over the DG-289 contract (`../adapter.ts`). The navigation
 * controller decides every scene and beat; this adapter only draws the slide it is told to, at
 * the beat it is told to, through `SlideView` (the shipped static renderer plus the Atlas
 * stepper).
 *
 * - Beats: beat 0 is the slide as opened with every build hidden; build n shows at beat n (lead
 *   ruling, DG-223a). `beats.count()` is the slide's own count (`deckSlides`), which the manifest
 *   repeats as the scene's `beats`.
 * - Capture and restore: the beat the slide showed when it was left, so Return after a detour
 *   shows the same fragment again. Nothing else of a slide is transient.
 * - A scene left and later entered without a beat or a capture (Continue or Go to into a scene
 *   still in the adjacent cache) opens at beat 0 again, as a scene that was never mounted would.
 * - Keys: none. The adapter binds no key, pointer or gesture; author links in the slide leave
 *   the Tab order (`SlideStage`). Right, Space, Escape and the map key reach the controller.
 * - Controls and progress: none. `SlideStage` draws neither; `mode="render"` also turns motion off.
 * - Motion (DG-367, RS-32 motion contract section 2): `motion()` tells the player's stage the
 *   slide's own transition (its header's `transition=`, or the story default the compiler wrote
 *   into it) and its `auto-animate=true`. It never reports the design's stage transition, which
 *   the slide draws with when it names none (`data-slide-transition`): the stage reads the
 *   design itself, below the design's meaning map. A render-mode slide reports `none`.
 * - The draft-versus-publication banner (P37) is drawn here, above the slide, from the scene's
 *   manifest entry (`slide-banner.tsx`), when the caller asks for it: the player never does
 *   (DG-412: draft state is shown once, in the document bar); the print view does. Only a draft
 *   carries it.
 * - Size: the scene fills its container, which the chrome gives a definite size (its stage box).
 *   The banner takes its own height; the slide's whole canvas is scaled into the rest, at the
 *   template's ratio, centred and letterboxed, so no part of a slide is ever cut off.
 *
 * Loading goes through the caller's `load` (the authorized asset route, DG-288 scope 5); the
 * adapter fetches nothing itself.
 */
import { createElement, type CSSProperties } from "react";
import type { ContentThemeInput } from "../../themes/content-root.mjs";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { TemplateManifest } from "../../../server/managed/story-template.mjs";
import {
  SCENE_CAPABILITIES,
  type SceneAdapter,
  type SceneCapabilities,
  type SceneContainer,
  type StaticFallback,
} from "../adapter";
import type { ReadableScene } from "../manifest";
import {
  SlideSceneBanner,
  sceneRevisionKind,
  type SceneRevisionKind,
} from "./slide-banner";
import { templateTransitions, type DeckSlide } from "./slide-deck";
import type { LiveEmbedMount } from "./slide-live-embed";
import type { SceneMotion } from "../stage/player-stage";
import { clampBeat } from "./slide-steps";
import { storyStage, storyStageStyle } from "../../spec/story-stage.mjs";
import {
  SlideView,
  canvasOf,
  slideTitle,
  type SlideRenderOptions,
  type SlideStageMode,
} from "./slide-view";

/** What a slide scene needs to draw: its compiled slide, its template and renderer options. */
export interface LoadedSlide {
  readonly slide: DeckSlide;
  readonly template: TemplateManifest;
  readonly options?: SlideRenderOptions;
  /** Release figures held for this scene, after its view unmounts. */
  readonly release?: () => void;
  /**
   * DG-475: mounts the real canvas of a live diagram embed in Present. The adapter lets go of it
   * when the slide leaves the stage (`pause`), so the embed's still shows and nothing runs.
   */
  readonly live?: LiveEmbedMount;
  /** DG-324: the story's resolved theme, from its template's contract. */
  readonly contentTheme?: ContentThemeInput | null;
}

/** Fetches a slide scene's content through the authorized asset route. */
export type SlideLoader = (
  scene: ReadableScene,
  signal?: AbortSignal,
) => Promise<LoadedSlide>;

export interface SlideAdapterOptions {
  readonly load: SlideLoader;
  /** `present` (default): designed stage and motion; `render`: bare canvas for captures/print. */
  readonly mode?: SlideStageMode;
  /** Presentation stages omit publication status while preserving the underlying revision. */
  readonly showRevisionBanner?: boolean;
}

/** The capture of a slide scene: the beat it showed when it was left. */
export interface SlideCapture {
  readonly kind: "slide";
  readonly beat: number;
}

/** The slide's entry in the one capability list (`SCENE_CAPABILITIES`, `../adapter.ts`). */
export const SLIDE_CAPABILITIES: SceneCapabilities = SCENE_CAPABILITIES.slide;

/** The scene: the banner (when shown) on top, the stage taking the rest of the container. */
const SCENE_STYLE: CSSProperties = Object.freeze({
  display: "flex",
  flexDirection: "column",
  width: "100%",
  height: "100%",
});
/**
 * CSS custom properties a host sets on an ancestor of a presented slide: the inset between the
 * story's surround and the slide, and the slide's shadow over the surround. Unset, the slide
 * floats on the surround with a margin and a shadow (the audience window, the presenter's stage).
 */
export const STAGE_INSET_VAR = "--story-stage-inset";
export const SLIDE_SHADOW_VAR = "--story-slide-shadow";

/** The stage: a size container the slide is fitted into, centred. */
const STAGE_STYLE: CSSProperties = Object.freeze({
  flex: "1 1 auto",
  minHeight: 0,
  containerType: "size",
  display: "grid",
  placeItems: "center",
  overflow: "hidden",
});

const isSlideCapture = (value: unknown): value is SlideCapture =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "slide" &&
  Number.isFinite((value as { beat?: unknown }).beat);

/** The slide adapter, with the beat it shows (for the chrome and tests). */
export interface SlideSceneAdapter extends SceneAdapter {
  readonly beats: NonNullable<SceneAdapter["beats"]>;
  /** The beat drawn now. */
  beat(): number;
  /** Which revision the scene shows; a draft draws the banner. */
  readonly revision: SceneRevisionKind;
  /** DG-367: the slide's own transition and auto-animate, for the player's stage. */
  motion(): SceneMotion;
  /**
   * DG-369: resolves once the slide is drawn at the scale its stage's width asks for. A scene
   * shown only now (`prepare`) fits its canvas a render after it is first laid out; the player's
   * stage waits for this before an `auto` morph measures the scene entered.
   */
  fitted(): Promise<void>;
}

export function createSlideAdapter(
  scene: ReadableScene,
  options: SlideAdapterOptions,
): SlideSceneAdapter {
  const mode = options.mode ?? "present";
  const revision = sceneRevisionKind(scene);
  let loaded: LoadedSlide | null = null;
  let generation = 0;
  let host: HTMLElement | null = null;
  let root: Root | null = null;
  let beat = 0;
  /** Left and not yet told a beat or a capture: the next `focus` opens it at beat 0. */
  let left = false;
  /** DG-475: the slide left the stage: its live embeds are not mounted until it is entered. */
  let paused = false;
  /** DG-369: the scale the slide view last drew its canvas at (0: none drawn). */
  let drawnScale = 0;
  /** DG-369: `fitted()` calls waiting for the canvas to fit its stage. */
  let fitWaiters: (() => void)[] = [];

  /**
   * Whether the canvas is drawn at the scale the slide's box asks for now: the slide view's own
   * rule (its box's width over the canvas width), read against the scale it last reported.
   */
  const isFitted = () => {
    const box = host?.querySelector<HTMLElement>(
      '[aria-roledescription="slide"]',
    );
    if (!loaded || !box || box.clientWidth === 0 || drawnScale <= 0)
      return false;
    const { width } = canvasOf(loaded.template);
    return Math.abs(drawnScale - box.clientWidth / width) < 1e-6;
  };
  const release = () => {
    const waiting = fitWaiters;
    fitWaiters = [];
    for (const done of waiting) done();
  };
  /** The slide view reports each new canvas scale once it is drawn (`onCanvas`). */
  const onCanvas = (canvas: HTMLElement | null, scale: number) => {
    drawnScale = canvas ? scale : 0;
    if (fitWaiters.length > 0 && isFitted()) release();
  };

  const count = () => Math.max(1, loaded?.slide.beats ?? scene.beats ?? 1);

  const draw = () => {
    if (!root || !loaded) return;
    const { width, height } = canvasOf(loaded.template);
    const framed = mode === "present";
    const stage = storyStage(loaded.template);
    // The compiled node distinguishes an authored "none" from an absent transition.
    const transition =
      typeof loaded.slide.slide.transition === "string"
        ? loaded.slide.transition
        : stage.transition;
    const view = createElement(
      "div",
      {
        "data-slot": "slide-scene",
        "data-scene": scene.id,
        "data-revision": revision,
        "data-slide-transition": framed ? transition : "none",
        "data-slide-auto-animate":
          framed && motion().autoAnimate ? "true" : undefined,
        style: SCENE_STYLE,
      },
      options.showRevisionBanner === false
        ? null
        : createElement(SlideSceneBanner, { kind: revision }),
      createElement(
        "div",
        {
          "data-slot": "slide-scene-stage",
          "data-stage-framed": framed ? "" : undefined,
          style: framed
            ? {
                ...STAGE_STYLE,
                ...storyStageStyle(loaded.template, {
                  resolve: loaded.options?.resolve,
                }),
                boxSizing: "border-box",
                // The host may set the surround's inset and the slide's shadow (the reader's
                // Play view: a modest inset and no shadow, owner 2026-11-24).
                padding: `var(${STAGE_INSET_VAR}, clamp(12px, 2vmin, 32px))`,
              }
            : STAGE_STYLE,
        },
        createElement(SlideView, {
          slide: loaded.slide,
          manifest: loaded.template,
          beat,
          options: loaded.options,
          contentTheme: loaded.contentTheme,
          mode,
          focusable: true,
          onCanvas,
          ...(loaded.live && !paused ? { live: loaded.live } : {}),
          // The largest box of the canvas's ratio that fits the stage (letterboxed).
          style: {
            width: `min(100cqw, calc(100cqh * ${width} / ${height}))`,
            ...(framed
              ? {
                  boxShadow: `var(${SLIDE_SHADOW_VAR}, var(--shadow-md))`,
                }
              : {}),
          },
        }),
      ),
    );
    const current = root;
    flushSync(() => current.render(view));
  };

  /** DG-475: entering again mounts the live embeds again. */
  const resume = () => {
    if (!paused) return;
    paused = false;
    draw();
  };

  const goTo = (n: number) => {
    left = false;
    resume();
    const next = clampBeat(n, count());
    if (next === beat) return;
    beat = next;
    draw();
  };

  /**
   * The slide's own motion: the compiled node's transition when the design lists it
   * (`templateTransitions`, the rule the manifest's producer applies too:
   * server/managed/story-resolution.mjs `slideMotion`), never the stage fallback; before the
   * slide is loaded, its manifest entry's.
   */
  const motion = (): SceneMotion => {
    if (mode !== "present") return { transition: "none", autoAnimate: false };
    if (!loaded)
      return {
        transition: scene.transition ?? null,
        autoAnimate: scene.autoAnimate === true,
      };
    const own = loaded.slide.slide.transition;
    return {
      transition:
        typeof own === "string" &&
        (templateTransitions(loaded.template) as string[]).includes(own)
          ? own
          : null,
      autoAnimate:
        loaded.slide.autoAnimate ||
        loaded.slide.slide["auto-animate"] === true ||
        scene.autoAnimate === true,
    };
  };

  const title = () =>
    (loaded ? slideTitle(loaded.slide.slide) : null) ?? scene.title;
  const description = () => {
    const text = scene.explanation?.trim() || title();
    return revision === "draft" ? `${text} (draft)` : text;
  };

  return {
    capabilities: SLIDE_CAPABILITIES,
    revision,

    async load(signal) {
      if (signal?.aborted) throw new Error("slide scene: load aborted");
      const request = ++generation;
      const next = await options.load(scene, signal);
      if (signal?.aborted || request !== generation) {
        next.release?.();
        throw new Error("slide scene: load aborted");
      }
      loaded?.release?.();
      loaded = next;
    },

    render(container: SceneContainer) {
      if (!loaded) throw new Error(`slide scene ${scene.id}: not loaded`);
      paused = false;
      host = container.ownerDocument.createElement("div");
      host.setAttribute("data-slot", "slide-scene-root");
      host.style.height = "100%";
      container.append(host);
      root = createRoot(host);
      draw();
    },

    focus() {
      resume();
      if (left) goTo(0);
      const target = host?.querySelector<HTMLElement>(
        '[aria-roledescription="slide"]',
      );
      target?.focus({ preventScroll: true });
    },

    beats: {
      count,
      goTo,
      next: () => goTo(beat + 1),
      previous: () => goTo(beat - 1),
    },

    beat: () => beat,

    motion,

    fitted() {
      if (isFitted()) return Promise.resolve();
      return new Promise<void>((done) => fitWaiters.push(done));
    },

    pause() {
      // A slide has no media; leaving only marks it, so a later plain entry opens at beat 0.
      left = true;
      // DG-475: a live figure embed is disposed (its still shows) while the slide is off the stage.
      if (!paused) {
        paused = true;
        draw();
      }
    },

    capture(): SlideCapture {
      return { kind: "slide", beat };
    },

    restore(value) {
      if (isSlideCapture(value)) goTo(value.beat);
    },

    dispose() {
      generation++;
      release();
      const r = root;
      root = null;
      r?.unmount();
      host?.remove();
      host = null;
      loaded?.release?.();
      loaded = null;
    },

    staticFallback: (): StaticFallback | null =>
      scene.fallback ? { text: scene.fallback } : null,

    accessibleDescription: description,
  };
}
