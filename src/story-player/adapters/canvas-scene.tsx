/**
 * DG-290 scope 1: what the diagram and illustration scene adapters share. Both host the shipped
 * `CanvasPane` with its one story-scene prop (RS-26 study 5) over the DG-289 contract
 * (`../adapter.ts`); the navigation controller decides every scene and beat.
 *
 * - Beats: one beat per walkthrough step (`story.steps`), beat n = step n, driven through
 *   `storyActions.go`; the beat id is the step's authored `id`. A diagram opens at its first
 *   beat (DG-288 ruling 6). A drawing without steps has one beat and dims nothing, so Continue
 *   leaves it at once. The pane's own step player, keys and `&step` URL are off while hosted.
 * - Capture and restore: the beat and the camera when the scene was left; Return hands them back
 *   (the camera is not reframed). A deep link names a beat only, so it enters at that beat's
 *   authored framing. A scene left and entered again without a beat or a capture (Continue or
 *   Go to into a cached scene) opens at its entry beat, whatever order the runtime calls
 *   `goTo`, `restore` and `focus` in (DG-223b note).
 * - Keys: the adapter binds none. `focus` puts focus on the scene's own region, outside the
 *   canvas, so the story keys keep working until the person moves into the canvas; there the
 *   canvas keeps its keys (`capabilities.native`; the chrome's `operationForKey` with owner
 *   `canvas`).
 * - One live canvas: the walkthrough store and the drawn-document store are app singletons, so
 *   one canvas scene holds them at a time (the "lease" below). A scene that loses them unmounts
 *   its pane and draws it again when it is shown next, which costs a fresh layout. Before it
 *   unmounts it leaves a still copy of what it showed (DG-367: the player's stage fades a scene
 *   out while the next canvas takes the stores, and a blank leave layer would flash the
 *   background); the copy is inert, hidden from assistive technology, and goes when the scene
 *   draws again or is disposed.
 * - Access: the shared `showableScene` (`../adapter.ts`) reads the manifest's capability
 *   vocabulary for every native adapter; a scene that may not be shown gets the one placeholder
 *   card (`placeholderForScene`, scope 6).
 * - Loading: the shared `SceneLoading` surface over the pane until the drawing is laid out.
 * - A beat chosen inside the pane (a story marker) is told to the chrome through
 *   `signals.beat`, when the chrome passes it.
 * - `dispose` unmounts the pane, so the runtime can evict the scene (scope 7).
 * - Figure beats (DG-475): an illustration scene whose manifest carries `beatFigures` takes the
 *   story's own beats (the envelope's, `scene.beats`), each driving the live figure through
 *   `figure-drive.ts`; the illustration's walkthrough is not stepped, so the whole figure shows.
 *   Without them the illustration's own steps play as before.
 * - Stage (DG-475): `pause` takes every live figure in the scene off stage (stopped, disposed,
 *   its still shows); entering again mounts it, settled at the beat (`LiveFigureDriveContext`).
 * - Live (owner report 2026-11-15): `live.read` is the area the camera shows and the node whose
 *   details card is open; `live.subscribe` hears either change. `live.apply` (the audience
 *   window) lets the step camera go, fits the presenter's area into this pane and opens the same
 *   card; an area that arrives before the drawing is laid out waits for its camera.
 *
 * Loading goes through the caller's `load` (the authorized asset route, DG-288 scope 5); the
 * adapter fetches nothing itself. Strings are in `CANVAS_SCENE_LABELS`; styling uses the app's
 * tokens only.
 */
import { createElement, type ReactNode } from "react";
import type { ContentThemeInput } from "../../themes/content-root.mjs";
import { ContentThemeScope } from "../../themes/content-theme-context";
import { ContentArtworkContext } from "../../catalog/content-artwork";
import { themeArtwork } from "../../managed/figures/figure-renderer";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  CanvasPane,
  type SceneCamera,
  type StorySceneContext,
} from "../../panes/canvas-pane";
import { diagramActions, diagramStore } from "../../state/diagram-store";
import {
  currentCard,
  interactionActions,
  subscribeInteraction,
} from "../../interaction/interaction-store";
import { calloutLetter } from "../../story/callout-letter";
import { storyActions, storyStore } from "../../story/story-store";
import {
  SCENE_CAPABILITIES,
  showableScene,
  type AdapterScene,
  type SceneAdapter,
  type SceneContainer,
  type SceneFrame,
  type SceneLive,
  type SceneSignals,
  type StaticFallback,
} from "../adapter";
import type { ReadableScene } from "../manifest";
import { placeholderForScene } from "../placeholder-adapter";
import { SceneLoading } from "./scene-stage";
import { stillLiveFigures } from "../../illustration/runtime/motion"; // DG-474
import { LiveFigureDriveContext } from "../../nodes/illustration/use-live-figure";
import { prefersReducedMotion } from "../../motion";
import {
  createFigureDrive,
  figureBeatTargets,
  figureMove,
  type FigureDrive,
  type FigureDriveClock,
} from "./figure-drive";

export type CanvasSceneKind = "diagram" | "illustration";

/** The scene's strings, in one place (`conventions/i18n-strings`). */
export const CANVAS_SCENE_LABELS = {
  beat: (index: number, count: number) => `Step ${index + 1} of ${count}`,
  steps: (titles: readonly string[]) => `Steps: ${titles.join("; ")}.`,
  diagram: "Diagram",
  illustration: "Illustration",
} as const;

/** What a canvas scene draws: the document's YAML and the path the drawn-document store keys it by. */
export interface LoadedCanvasScene {
  readonly source: string;
  /** `managedPath(documentId)` for a hosted document. */
  readonly path: string;
  /** DG-324 (owner decision H12): the story's theme; the scene's drawing takes it. */
  readonly contentTheme?: ContentThemeInput | null;
  /**
   * DG-539: how a whiteboard shows what is placed on it. `approved`: every placement its source's
   * approved version (the Story's approved or pinned route); `none`: no placed content is read at
   * all (a printed page). Absent: each placement as it was placed, read as this person.
   */
  readonly placed?: "approved" | "none";
}

/** Fetches a canvas scene's document text through the authorized asset route. */
export type CanvasSceneLoader = (
  scene: AdapterScene,
  signal?: AbortSignal,
) => Promise<LoadedCanvasScene>;

export interface CanvasSceneOptions {
  readonly load: CanvasSceneLoader;
  /**
   * The host's providers (theme, tooltips) around the pane: a scene is its own React root, so it
   * inherits no context from the page.
   */
  readonly providers: (children: ReactNode) => ReactNode;
  /** Optional: the loading surface stays until this settles, too (a host's own staging, tests). */
  readonly ready?: Promise<unknown>;
  /** The chrome's calls: `beat` hears a step chosen inside the pane (a story marker). */
  readonly signals?: Pick<SceneSignals, "beat">;
  /** DG-475, for tests: the figure drive's frames and time (default the page's). */
  readonly figureClock?: FigureDriveClock;
}

/** The capture of a canvas scene: the beat and the camera it showed when it was left. */
export interface CanvasSceneCapture {
  readonly kind: "canvas";
  readonly scene: string;
  readonly beat: number;
  readonly viewport: { x: number; y: number; zoom: number } | null;
}

export function isCanvasSceneCapture(
  value: unknown,
): value is CanvasSceneCapture {
  if (typeof value !== "object" || value === null) return false;
  const capture = value as Partial<CanvasSceneCapture>;
  const viewport = capture.viewport;
  return (
    capture.kind === "canvas" &&
    typeof capture.scene === "string" &&
    Number.isInteger(capture.beat) &&
    (viewport === null ||
      (typeof viewport === "object" &&
        viewport !== undefined &&
        [viewport.x, viewport.y, viewport.zoom].every(Number.isFinite)))
  );
}

/** The step a beat shows, for the chrome's caption and beat strip. */
export interface CanvasBeatCaption {
  readonly index: number;
  readonly count: number;
  /** The step's authored `id`, when it has one. */
  readonly id?: string;
  readonly label: string;
  readonly title: string;
  /** Markdown as written (render it with the safe story renderer). */
  readonly text?: string;
  readonly callouts: readonly { letter: string; text: string }[];
}

export type CanvasSceneState = "loading" | "ready";

/** A canvas scene adapter, with what the chrome and tests read. */
export interface CanvasSceneAdapter extends SceneAdapter {
  readonly kind: CanvasSceneKind;
  readonly beats: NonNullable<SceneAdapter["beats"]>;
  /** The beat the adapter shows (or will show once its drawing is bound). */
  beat(): number;
  /** The step of the current beat; null for a drawing without steps. */
  caption(): CanvasBeatCaption | null;
  /** The beat ids, index = beat; empty strings for steps without an authored id. */
  beatIds(): readonly string[];
  state(): CanvasSceneState;
  /** Calls `listener` when the beat, the caption or the state changes. */
  subscribe(listener: () => void): () => void;
  /**
   * DG-475: the scene's live figure drive: its stage, and its beat's figure when the scene
   * has figure beats.
   */
  readonly figure: FigureDrive;
}

/**
 * A still copy of a canvas pane's drawing, for the moment the pane is unmounted: inert, hidden
 * from assistive technology, out of the tab order. Ids are renamed inside the copy (and every
 * `#id` reference to them), so it never collides with the live canvas that took the stores.
 * DG-474: a live figure in it shows its still (a copied engine canvas is blank).
 */
export function stillOf(mountPoint: HTMLElement, sceneId: string): HTMLElement {
  const copy = mountPoint.cloneNode(true) as HTMLElement;
  stillLiveFigures(copy);
  copy.setAttribute("data-slot", "canvas-still");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.style.position = "absolute";
  copy.style.inset = "0";
  copy.style.pointerEvents = "none";
  const renamed = new Map<string, string>();
  for (const el of copy.querySelectorAll("[id]")) {
    const next = `${el.id}--still-${sceneId}`;
    renamed.set(el.id, next);
    el.id = next;
  }
  if (renamed.size === 0) return copy;
  for (const el of [copy, ...copy.querySelectorAll("*")])
    for (const attribute of [...el.attributes]) {
      if (!attribute.value.includes("#")) continue;
      const value = attribute.value.replace(
        /#([^\s)"',]+)/g,
        (whole, id: string) => {
          const next = renamed.get(id);
          return next ? `#${next}` : whole;
        },
      );
      if (value !== attribute.value) el.setAttribute(attribute.name, value);
    }
  return copy;
}

/** One live canvas at a time: the stores behind `CanvasPane` are app singletons. */
interface Lease {
  yieldCanvas(): void;
}
let holder: Lease | null = null;

/** Clamps a beat to `[0, count - 1]`. */
export function clampCanvasBeat(beat: number, count: number): number {
  if (!Number.isFinite(beat)) return 0;
  return Math.max(0, Math.min(Math.max(1, count) - 1, Math.trunc(beat)));
}

/** The authored step ids of the drawn document, index for index (story-figure-model's rule). */
function authoredStepIds(stepCount: number): string[] {
  const ast = diagramStore.get().drawn.ast as {
    story?: { steps?: readonly { id?: unknown }[] };
  } | null;
  const authored = ast?.story?.steps;
  if (!authored || authored.length !== stepCount)
    return Array.from({ length: stepCount }, () => "");
  return authored.map((step) => (typeof step?.id === "string" ? step.id : ""));
}

/** `text` as a sentence: a full stop added unless it already ends in one (or `?`, `!`). */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?…]["'”’)]*$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function CanvasSceneView(props: {
  kind: CanvasSceneKind;
  sceneId: string;
  title: string;
  description: string;
  context: StorySceneContext;
  ready: boolean;
  contentTheme?: ContentThemeInput | null;
  drive: FigureDrive;
}) {
  return createElement(
    "div",
    {
      "data-slot": "canvas-scene-view",
      "data-scene-kind": props.kind,
      "data-state": props.ready ? "ready" : "loading",
      // An illustration's titles are SVG text. After the scene's camera tweens Chrome keeps
      // painting them at a stale scaled font, often not at all (Present, with its chrome,
      // re-lays out and escapes it); geometric text is scaled with the drawing instead.
      className:
        "relative h-full w-full overflow-hidden bg-background [&_svg[data-atlas-illustration]]:[text-rendering:geometricPrecision]",
    },
    createElement(ContentThemeScope, {
      theme: props.contentTheme,
      // DG-569: the scene's `design/<slug>` pictures come from the story's design first.
      children: createElement(
        ContentArtworkContext.Provider,
        { value: themeArtwork(props.contentTheme) },
        createElement(
          LiveFigureDriveContext.Provider,
          { value: props.drive },
          createElement(CanvasPane, { storyScene: props.context }),
        ),
      ),
    }),
    props.ready
      ? null
      : createElement(
          "div",
          {
            // Over the pane, which lays out underneath; the one loading surface of every scene.
            "data-slot": "canvas-scene-loading",
            className: "absolute inset-0 z-30 bg-background text-foreground",
          },
          createElement(SceneLoading, {
            title: props.title,
            description: props.description,
          }),
        ),
  );
}

function createLiveCanvasAdapter(
  kind: CanvasSceneKind,
  scene: AdapterScene,
  options: CanvasSceneOptions,
): CanvasSceneAdapter {
  let loaded: LoadedCanvasScene | null = null;
  let host: HTMLElement | null = null;
  let mountPoint: HTMLElement | null = null;
  let root: Root | null = null;
  /** What the pane showed when it lost the stores (`stillOf`), until it draws again. */
  let still: HTMLElement | null = null;
  let camera: SceneCamera | null = null;
  let gateOpen = options.ready === undefined;
  let beat = 0;
  /** Left and not told a beat or a capture since: the next `focus` opens the entry beat. */
  let left = false;
  /** A restored camera waiting for the drawing to be laid out. */
  let pendingViewport: CanvasSceneCapture["viewport"] = null;
  /** The walkthrough binding (`storyStore.source`) the current beat was applied to. */
  let appliedSource = "";
  /** True while this adapter itself moves the walkthrough (`apply`). */
  let applying = false;
  let unsubscribeStory: (() => void) | null = null;
  const listeners = new Set<() => void>();
  /** Live view: its listeners, the camera's subscription, an area waiting for the camera. */
  const liveListeners = new Set<() => void>();
  const liveNotify = () => {
    for (const listener of liveListeners) listener();
  };
  let unsubscribeCamera: (() => void) | null = null;
  let unsubscribeCard: (() => void) | null = null;
  let pendingFrame: SceneFrame | null = null;
  let lastCard: string | null = null;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  /** DG-475: the live figure's drive; figure beats when the manifest names any. */
  const drive = createFigureDrive(options.figureClock);
  const figureBeats =
    kind === "illustration" && scene.beatFigures?.some(Boolean)
      ? figureBeatTargets(
          scene.beatFigures,
          Math.max(1, scene.beats ?? scene.beatFigures.length),
        )
      : null;
  /** Off stage, or not yet shown a beat: the next beat settles the figure at once. */
  let entering = true;

  const holds = () => holder === lease;
  /** The walkthrough store is bound to this scene's drawing. */
  const bound = () =>
    holds() &&
    loaded !== null &&
    storyStore.get().path === loaded.path &&
    storyStore.get().source !== "";
  const steps = () => (bound() ? storyStore.get().story.steps : []);
  const count = () =>
    figureBeats
      ? figureBeats.length
      : bound()
        ? Math.max(1, steps().length)
        : Math.max(1, scene.beats ?? 1);

  const describe = () => {
    const explanation = scene.explanation?.trim();
    if (explanation) return explanation;
    const spec = holds() ? diagramStore.get().drawn.spec : null;
    const description = spec?.description?.trim();
    return description || scene.title;
  };
  const isReady = () => gateOpen && camera !== null;

  /** Shows the current beat in the walkthrough store (frames it with the step's camera). */
  const apply = () => {
    if (!bound()) return;
    appliedSource = storyStore.get().source;
    // DG-475: figure beats drive the figure; the illustration's own steps stay unplayed.
    if (figureBeats || steps().length === 0) return;
    beat = clampCanvasBeat(beat, steps().length);
    applying = true;
    try {
      storyActions.go(beat);
    } finally {
      applying = false;
    }
  };

  /**
   * A step moved inside the pane (a story marker on a node or a figure part calls
   * `storyActions.go`): the scene's beat follows it, so `capture` and the chrome see the step the
   * reader is on. The chrome hears it through `signals.beat` (DG-291 follows it in the
   * navigation state); without signals it can still read `beat()` through `subscribe`.
   */
  const adopt = () => {
    if (figureBeats || applying || left || !bound()) return;
    const index = storyStore.get().index;
    if (index === null || index === beat) return;
    beat = clampCanvasBeat(index, steps().length);
    pendingViewport = null;
    options.signals?.beat?.(beat);
  };

  const applyViewport = () => {
    if (!pendingViewport || !camera) return;
    const viewport = pendingViewport;
    pendingViewport = null;
    // The restored camera stands: the step camera lets go until the next beat.
    storyActions.manual();
    camera.set(viewport);
  };

  const showFrame = () => {
    if (!pendingFrame || !camera) return;
    const frame = pendingFrame;
    pendingFrame = null;
    camera.show(frame);
  };

  const context: StorySceneContext = {
    onCamera(next) {
      const before = isReady();
      unsubscribeCamera?.();
      unsubscribeCamera = null;
      camera = next;
      if (next) {
        unsubscribeCamera = next.subscribe(liveNotify);
        applyViewport();
        showFrame();
        liveNotify();
      }
      if (before !== isReady()) {
        draw();
        notify();
      }
    },
  };

  const draw = (sync = false) => {
    if (!root || !loaded) return;
    const current = root;
    const view = options.providers(
      createElement(CanvasSceneView, {
        kind,
        sceneId: scene.id,
        title: scene.title,
        description: describe(),
        context,
        ready: isReady(),
        contentTheme: loaded.contentTheme,
        drive,
      }),
    );
    if (sync) flushSync(() => current.render(view));
    else current.render(view);
  };

  /** Takes the singleton stores, loads this scene's drawing and mounts the pane. */
  const acquire = () => {
    if (!loaded || !mountPoint) return;
    if (holds() && root) return;
    if (holder && !holds()) holder.yieldCanvas();
    holder = lease;
    dropStill();
    appliedSource = "";
    diagramActions.load(loaded.source, loaded.path);
    root = createRoot(mountPoint);
    draw(true);
    // The pane bound the walkthrough in its layout effects (inside `flushSync`).
    if (storyStore.get().source !== appliedSource) apply();
    if (pendingViewport) storyActions.manual();
    notify();
  };

  /** Unmounts the pane; the next `focus` draws it again. */
  const release = () => {
    const r = root;
    root = null;
    camera = null;
    unsubscribeCamera?.();
    unsubscribeCamera = null;
    r?.unmount();
  };

  const dropStill = () => {
    still?.remove();
    still = null;
  };

  const lease: Lease = {
    yieldCanvas() {
      dropStill();
      if (host && mountPoint?.firstElementChild) {
        still = stillOf(mountPoint, scene.id);
        host.append(still);
      }
      release();
      if (holder === lease) holder = null;
      notify();
    },
  };

  /** DG-475: the beat's figure, tweened one beat forward, otherwise settled at once. */
  const driveFigure = (from: number) => {
    drive.setStage(true);
    if (figureBeats) {
      const move = figureMove(from, beat, {
        entering,
        reduced: prefersReducedMotion(),
      });
      drive.show(figureBeats[beat] ?? null, move);
    }
    entering = false;
  };

  const goTo = (n: number) => {
    const from = beat;
    left = false;
    beat = clampCanvasBeat(n, count());
    pendingViewport = null;
    apply();
    driveFigure(from);
    notify();
  };

  const live: SceneLive = {
    read() {
      if (!holds() || !camera || left) return null;
      return { frame: camera.frame(), card: currentCard()?.id ?? null };
    },
    apply(view) {
      if (!holds()) return;
      if (view.frame) {
        // The presenter's camera leads: this pane's own step camera lets go.
        if (bound() && storyStore.get().index !== null) storyActions.manual();
        pendingViewport = null;
        pendingFrame = view.frame;
        showFrame();
      }
      if (view.card !== (currentCard()?.id ?? null)) {
        if (view.card) interactionActions.openCard(view.card, "click");
        else interactionActions.closeCard();
      }
    },
    subscribe(listener) {
      if (liveListeners.size === 0)
        unsubscribeCard = subscribeInteraction(() => {
          const card = currentCard()?.id ?? null;
          if (card === lastCard) return;
          lastCard = card;
          liveNotify();
        });
      liveListeners.add(listener);
      return () => {
        liveListeners.delete(listener);
        if (liveListeners.size === 0) {
          unsubscribeCard?.();
          unsubscribeCard = null;
        }
      };
    },
  };

  const adapter: CanvasSceneAdapter = {
    kind,
    capabilities: SCENE_CAPABILITIES[kind],
    live,
    figure: drive,

    async load(signal) {
      if (signal?.aborted) throw new Error(`${kind} scene: load aborted`);
      loaded = await options.load(scene, signal);
      if (signal?.aborted) throw new Error(`${kind} scene: load aborted`);
      if (options.ready)
        void options.ready.then(
          () => {
            gateOpen = true;
            draw();
            notify();
          },
          () => {
            gateOpen = true;
            draw();
            notify();
          },
        );
    },

    render(container: SceneContainer) {
      if (!loaded) throw new Error(`${kind} scene ${scene.id}: not loaded`);
      const doc = container.ownerDocument;
      host = doc.createElement("div");
      host.setAttribute("data-slot", "canvas-scene");
      host.setAttribute("data-scene", scene.id);
      host.setAttribute("role", "group");
      host.setAttribute("aria-roledescription", CANVAS_SCENE_LABELS[kind]);
      host.setAttribute("aria-label", scene.title);
      host.tabIndex = -1;
      host.style.position = "relative";
      host.style.width = "100%";
      host.style.height = "100%";
      host.style.outline = "none";
      mountPoint = doc.createElement("div");
      mountPoint.style.height = "100%";
      host.append(mountPoint);
      container.append(host);
      unsubscribeStory = storyStore.subscribe(() => {
        // A (re)bind of this drawing's walkthrough resets its step: show the beat again.
        if (bound() && storyStore.get().source !== appliedSource && !left)
          apply();
        else adopt();
        notify();
      });
      acquire();
      host.setAttribute("aria-description", adapter.accessibleDescription());
    },

    focus() {
      acquire();
      if (left) goTo(0);
      else if (entering) driveFigure(beat);
      host?.focus({ preventScroll: true });
    },

    beats: {
      count,
      goTo,
      next: () => goTo(beat + 1),
      previous: () => goTo(beat - 1),
    },

    beat: () => beat,

    caption() {
      // DG-475: figure beats are the story's, not the illustration's steps.
      if (figureBeats) return null;
      const all = steps();
      const step = all[beat];
      if (!step) return null;
      const id = authoredStepIds(all.length)[beat];
      return {
        index: beat,
        count: all.length,
        ...(id ? { id } : {}),
        label: CANVAS_SCENE_LABELS.beat(beat, all.length),
        title: step.title,
        ...(step.text !== undefined ? { text: step.text } : {}),
        callouts: step.callouts.map((callout, index) => ({
          letter: calloutLetter(index),
          text: callout.text,
        })),
      };
    },

    beatIds: () =>
      figureBeats
        ? Array.from(
            { length: figureBeats.length },
            (_, index) => scene.beatIds?.[index] ?? "",
          )
        : authoredStepIds(steps().length),

    state: () => (isReady() ? "ready" : "loading"),

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    pause() {
      left = true;
      // DG-475: a figure that leaves the stage stops; its still shows until it is entered again.
      entering = true;
      drive.setStage(false);
      // Hidden, the step camera must not reframe or run on; the view stays where it is.
      if (bound() && storyStore.get().index !== null) storyActions.manual();
    },

    capture(): CanvasSceneCapture {
      return {
        kind: "canvas",
        scene: scene.id,
        beat,
        viewport: holds() && camera ? camera.get() : null,
      };
    },

    restore(value) {
      if (!isCanvasSceneCapture(value) || value.scene !== scene.id) return;
      left = false;
      beat = clampCanvasBeat(value.beat, count());
      apply();
      // A restore settles the figure at its beat (from the beat itself: never a tween).
      driveFigure(beat);
      pendingViewport = value.viewport;
      if (pendingViewport && bound() && storyStore.get().index !== null)
        storyActions.manual();
      applyViewport();
      notify();
    },

    dispose() {
      drive.dispose();
      unsubscribeStory?.();
      unsubscribeStory = null;
      if (holds()) {
        // While still hosted: the walkthrough ends without touching the URL.
        if (storyStore.get().index !== null) storyActions.end();
        holder = null;
      }
      release();
      dropStill();
      host?.remove();
      host = null;
      mountPoint = null;
      listeners.clear();
      unsubscribeCamera?.();
      unsubscribeCamera = null;
      unsubscribeCard?.();
      unsubscribeCard = null;
      liveListeners.clear();
    },

    staticFallback(): StaticFallback {
      const authored = scene.fallback?.trim();
      if (authored) return { text: authored };
      const titles = steps().map((step) => step.title);
      const lines = [scene.title, describe()];
      if (titles.length) lines.push(CANVAS_SCENE_LABELS.steps(titles));
      return { text: [...new Set(lines)].map(sentence).join(" ") };
    },

    accessibleDescription() {
      const text = describe();
      return text === scene.title ? text : `${sentence(scene.title)} ${text}`;
    },
  };
  return adapter;
}

/**
 * The canvas scene adapter for a readable diagram or illustration scene, or the DG-289
 * placeholder adapter when the reader may not see it (scope 6).
 */
export function createCanvasSceneAdapter(
  kind: CanvasSceneKind,
  scene: ReadableScene,
  options: CanvasSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  if (!shown) return placeholderForScene(scene);
  return createLiveCanvasAdapter(kind, shown, options);
}

/** Whether `adapter` is a live canvas scene (not a placeholder). */
export function isCanvasSceneAdapter(
  adapter: SceneAdapter | null | undefined,
): adapter is CanvasSceneAdapter {
  return Boolean(
    adapter && (adapter as Partial<CanvasSceneAdapter>).kind !== undefined,
  );
}
