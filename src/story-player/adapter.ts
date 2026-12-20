/**
 * The scene adapter contract (DG-289 scope 3): the only way a scene type meets the navigation
 * controller. React-free; the runtime below never touches the DOM itself, it hands each adapter
 * the container the chrome gives it.
 *
 * Lifecycle, in this order (asserted by scripts/tests/story-navigation-adapter.test.mjs):
 *
 * - enter a scene that is not mounted: `load` → `render` → (`beats.goTo` when the visit has a
 *   beat) → (`restore` when the visit hands back a capture) → `focus`;
 * - leave a scene: `pause` → `capture` (when the adapter declares `capture`);
 * - return to a scene still in the adjacent cache: (`beats.goTo`) → `restore` → `focus`; no
 *   `load`, no `render`, and nothing ever plays by itself (concept §4: resume never autoplays);
 * - `dispose` when the scene leaves the adjacent-scene cache, or loses access.
 *
 * The runtime keeps the active scene and a bounded cache of adjacent scenes (concept §12): the
 * mounted scenes one step away (Back, Return, Continue, Explore, Go to), most recently left first,
 * at most `cacheSize` of them. RS-26 study 8 sets the size; it has not reported yet, so the
 * default is 2, one scene each side, as DG-289 says.
 *
 * Failure: an adapter whose `load` or `render` throws is disposed and replaced by its static
 * fallback; without one, by the placeholder adapter. Navigation is untouched (concept §14 "demo
 * failure"), and only the scene key is reported (no notes, no URLs).
 */
import type {
  PlaceholderEntry,
  ReadableScene,
  SceneCapability,
  SceneKey,
  SceneType,
  StoryManifest,
} from "./manifest";
import { isPlaceholder } from "./manifest";
import type { Capture, NavState, Navigator } from "./navigation";
import {
  createPlaceholderAdapter,
  createStaticFallbackAdapter,
} from "./placeholder-adapter";

/** RS-26 study 8 has not set the adjacent-cache size yet; one scene each side until it does. */
export const DEFAULT_ADJACENT_CACHE = 2;

/** Capability flags: they decide which controls the chrome shows and how keys are routed. */
export interface SceneCapabilities {
  /** Local stepping (slide builds, diagram walkthrough steps) exposed as beats. */
  readonly beats: boolean;
  /** Transient state (camera, zoom, scroll) captured on leave and restored on return. */
  readonly capture: boolean;
  /** A native Atlas surface (canvas, document) that keeps its keys while it owns focus. */
  readonly native: boolean;
  /** An external frame: may swallow Escape, so a visible outside control is required. */
  readonly frame: boolean;
  /** Audio or video that must stop when the scene is left and never autoplays on return. */
  readonly media: boolean;
}

export const NO_CAPABILITIES: SceneCapabilities = Object.freeze({
  beats: false,
  capture: false,
  native: false,
  frame: false,
  media: false,
});

const flags = (on: Partial<SceneCapabilities>): SceneCapabilities =>
  Object.freeze({ ...NO_CAPABILITIES, ...on });

/**
 * The one list of what each scene type declares (DG-290 table). Every adapter reads its flags
 * here; a placeholder declares `NO_CAPABILITIES`.
 *
 * - slide: builds as beats, the beat captured (DG-223).
 * - diagram, illustration: walkthrough steps as beats, beat and camera captured, the canvas
 *   keeps its keys while it has focus.
 * - chart (DG-558): the chart's own steps as beats, the beat captured; a still drawing.
 * - whiteboard (DG-539): the board's own walkthrough steps as beats, the beat captured; the board
 *   keeps its camera keys while it has focus.
 * - document-excerpt: the scroll offset captured, the document keeps its keys.
 * - image: nothing transient; entering it again is its entry state.
 * - demo: an outside frame (a visible way out, nothing captured, S17).
 * - video: media that pauses on leave, its position captured for Resume.
 */
export const SCENE_CAPABILITIES: Readonly<
  Record<SceneType, SceneCapabilities>
> = Object.freeze({
  slide: flags({ beats: true, capture: true }),
  diagram: flags({ beats: true, capture: true, native: true }),
  illustration: flags({ beats: true, capture: true, native: true }),
  chart: flags({ beats: true, capture: true }),
  whiteboard: flags({ beats: true, capture: true, native: true }),
  "document-excerpt": flags({ capture: true, native: true }),
  image: flags({}),
  demo: flags({ frame: true }),
  video: flags({ capture: true, media: true }),
});

/**
 * A readable scene as an adapter takes it: the manifest entry with the fields the DG-288
 * producer always sends for a scene the reader may see (`documentId`, `revisionId`, the
 * capability list holding `show`). `showableScene` is the one place that narrows to it.
 */
export type AdapterScene = ReadableScene & {
  readonly documentId: string;
  readonly revisionId: string;
  readonly capabilities: readonly SceneCapability[];
  /** "draft" when the revision is not its document's current publication (DG-288 P37). */
  readonly revisionKind?: "draft" | "publication";
};

/**
 * The scene as an adapter may show it, or null: every adapter then shows the shared
 * placeholder. The one read of the manifest's per-scene `show` capability (DG-288). Fails
 * closed: a scene without the capability list, a document or a fixed revision is not shown.
 */
export function showableScene(scene: ReadableScene): AdapterScene | null {
  const read: ReadableScene & Partial<AdapterScene> = scene;
  const { capabilities, documentId, revisionId } = read;
  if (!capabilities?.includes("show")) return null;
  if (typeof documentId !== "string" || !documentId) return null;
  if (typeof revisionId !== "string" || !revisionId) return null;
  return { ...read, capabilities, documentId, revisionId };
}

/**
 * The scene's authored entry state, the story envelope's per-type keys (docs/story-envelope.md
 * §4). The manifest carries none of it, so the chrome, which reads the envelope, hands it to
 * the adapter beside the scene; each adapter reads the keys of its own type only.
 */
export interface SceneEntryState {
  /**
   * diagram, illustration, chart, whiteboard, image, document excerpt: `ws/<id>[#section:<heading>]`; demo: the
   * web address it frames.
   */
  readonly ref?: string;
  /** diagram: the authored lens (a story scene runs its beats in the technical lens). */
  readonly lens?: "technical" | "visual";
  /** image: the description (its accessible description). */
  readonly alt?: string;
  /**
   * demo (DG-622): `tab` opens the demo in a new tab and never frames it; absent or `frame`
   * shows it in the guarded frame after Start demo.
   */
  readonly open?: "frame" | "tab";
  /** image: the authored fit. Not in the envelope yet; `contain` by default. */
  readonly fit?: "contain" | "cover";
  /** video: the outside https address of the video file. */
  readonly src?: string;
  /**
   * video: the https poster picture. demo: an Atlas picture only (owner decision 2026-11-06),
   * an authorized asset content address the chrome resolved; any other address is ignored.
   */
  readonly poster?: string;
  /** video: start and end, in seconds. */
  readonly start?: number;
  readonly end?: number;
  /** video: a WebVTT caption track address. */
  readonly caption?: string;
}

/**
 * What a scene may ask of the controller. The chrome supplies it when it builds the adapter;
 * the adapter never moves the story itself.
 */
export interface SceneSignals {
  /**
   * Go on as Continue does. The demo's "Leave demo" calls it (owner decision 2026-11-06), so
   * leaving a demo is never a dead end and never a second kind of exit.
   */
  continue(): void;
  /**
   * The scene moved its own beat (a story marker clicked in the canvas). The controller takes
   * the beat into its state without calling `beats.goTo` back; DG-291 mirrors it to the
   * audience window. Scenes without beats never call it.
   */
  beat?(beat: number): void;
}

export interface SceneBeats {
  /** Number of beat positions; beat 0 is the scene as opened (DG-223a ruling). */
  count(): number;
  goTo(beat: number): void;
  next(): void;
  previous(): void;
}

/** What every adapter can show without its renderer: the authored fallback. */
export interface StaticFallback {
  readonly text: string;
  readonly imageUrl?: string;
}

/** The surface an adapter renders into; the chrome owns it and its visibility. */
export type SceneContainer = HTMLElement;

/** The area a canvas scene shows, in drawing units: its left, top, width and height. */
export interface SceneFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What a scene shows live between beats (owner report 2026-11-15, "when the presenter zooms and
 * pans audience must show the same"): the area a canvas frames and the node whose details card
 * is open. Ids and numbers only; the audience draws the card from its own copy of the drawing.
 */
export interface SceneLiveView {
  readonly frame: SceneFrame | null;
  readonly card: string | null;
  /**
   * A demo scene: whether the presenter started it (DG-291 milestone 3). Absent for every other
   * scene. The audience starts its own copy, which checks the site itself.
   */
  readonly started?: boolean;
}

/**
 * A scene the audience follows live (the presenter's zoom, pan and open card). The presenter
 * reads and subscribes; the audience applies. A scene without it follows by beat only.
 */
export interface SceneLive {
  /** What the scene shows now; null while it is not drawn. */
  read(): SceneLiveView | null;
  /** Shows `view`: the frame fitted whole into this scene's own box, centred; the card opened. */
  apply(view: SceneLiveView): void;
  /** Calls `listener` whenever `read` may answer something new. */
  subscribe(listener: () => void): () => void;
}

export interface SceneAdapter {
  readonly capabilities: SceneCapabilities;
  /** Fetches what the scene needs through the authorized asset routes (DG-288 scope 5). */
  load(signal?: AbortSignal): Promise<void>;
  render(container: SceneContainer): void | Promise<void>;
  focus(): void;
  readonly beats?: SceneBeats;
  /**
   * Leave: the runtime calls it when the scene stops being shown (then `capture`). It must stop
   * everything the reader would see or hear running behind the next scene: media pauses and
   * drops its source, an outside frame is removed, a canvas camera stops moving. It returns
   * nothing, navigates nowhere and writes no URL. What the scene borrowed from the app (the
   * canvas's lens switch and walkthrough store) is given back at the latest on `dispose`; what
   * a Return should bring back is the job of `capture`.
   */
  pause(): void;
  dispose(): void;
  /** The state a Return hands back to `restore`; called right after `pause`. */
  capture?(): Capture;
  restore?(capture: Capture): void;
  /** Followed live by the audience window (a canvas scene's camera and details card). */
  readonly live?: SceneLive;
  /** The authored fallback, or null when the author wrote none. */
  staticFallback(): StaticFallback | null;
  /** A text alternative for the whole scene, read by assistive technology. */
  accessibleDescription(): string;
}

/** The controls a scene's capabilities call for (concept §4). */
export interface SceneControls {
  /** Continue steps beats ("Next reveal") before it leaves the scene. */
  readonly stepBeats: boolean;
  /** Story keys stop while the stage owns focus. */
  readonly keysStayLocal: boolean;
  /** A visible control outside the stage leaves it (Escape may never arrive). */
  readonly outsideExit: boolean;
  /** Leaving pauses the scene's media; returning never restarts it. */
  readonly pauseOnLeave: boolean;
  /** A return restores the captured view. */
  readonly restoresView: boolean;
}

export function controlsFor(capabilities: SceneCapabilities): SceneControls {
  return {
    stepBeats: capabilities.beats,
    keysStayLocal: capabilities.native || capabilities.frame,
    outsideExit: capabilities.frame,
    pauseOnLeave: capabilities.media || capabilities.frame,
    restoresView: capabilities.capture,
  };
}

export interface SceneRuntimeOptions {
  readonly manifest: StoryManifest;
  /** Builds the adapter for a readable scene (DG-290 and DG-223 supply the real ones). */
  adapterFor(scene: ReadableScene): SceneAdapter;
  /** The chrome's container for a scene key. */
  container(key: SceneKey): SceneContainer;
  /** Defaults to the shared placeholder adapter. */
  placeholderFor?(entry: PlaceholderEntry): SceneAdapter;
  /** Defaults to the shared static fallback adapter. */
  fallbackFor?(scene: ReadableScene, fallback: StaticFallback): SceneAdapter;
  readonly cacheSize?: number;
  /** Called with the scene key only when an adapter fails. */
  onAdapterError?(key: SceneKey): void;
}

export interface SceneRuntime {
  /** The active scene's key, or null before the first `enter`. */
  active(): SceneKey | null;
  /** Mounted scene keys, the active one first, then the cache, most recent first. */
  mounted(): SceneKey[];
  /** The adapter currently mounted for a key (for the chrome's controls). */
  adapterOf(key: SceneKey): SceneAdapter | null;
  /** Pauses then captures the active scene; returns the capture (or undefined). */
  leave(): Capture;
  /** Shows the state's scene with its beat and pending `restore`, then trims the cache. */
  enter(state: NavState, adjacent: readonly SceneKey[]): Promise<void>;
  /** Moves the active scene to a beat without leaving it. */
  setBeat(beat: number): void;
  /** Swaps every revoked scene for the placeholder; the active one is shown again at once. */
  applyManifest(
    manifest: StoryManifest,
    revoked: readonly SceneKey[],
  ): Promise<void>;
  dispose(): void;
}

interface Mounted {
  readonly key: SceneKey;
  readonly adapter: SceneAdapter;
  lastActive: number;
}

const placeholderEntry = (key: SceneKey): PlaceholderEntry => ({
  id: key,
  status: "missing",
  fallback: "",
});

export function createSceneRuntime(options: SceneRuntimeOptions): SceneRuntime {
  const cacheSize = options.cacheSize ?? DEFAULT_ADJACENT_CACHE;
  const placeholderFor =
    options.placeholderFor ??
    ((entry: PlaceholderEntry) => createPlaceholderAdapter(entry));
  const fallbackFor =
    options.fallbackFor ??
    ((scene: ReadableScene, fallback: StaticFallback) =>
      createStaticFallbackAdapter(scene.title, fallback));
  let manifest = options.manifest;
  const mounted = new Map<SceneKey, Mounted>();
  let activeKey: SceneKey | null = null;
  let clock = 0;
  let generation = 0;

  const sceneOf = (key: SceneKey) => manifest.scenes.find((s) => s.id === key);

  const build = (key: SceneKey): SceneAdapter => {
    const scene = sceneOf(key);
    if (!scene) return placeholderFor(placeholderEntry(key));
    if (isPlaceholder(scene)) return placeholderFor(scene);
    return options.adapterFor(scene);
  };

  /** load → render; on failure the static fallback, else the placeholder, takes the stage. */
  const mount = async (
    key: SceneKey,
    run: number,
  ): Promise<SceneAdapter | null> => {
    const container = options.container(key);
    let adapter = build(key);
    try {
      await adapter.load();
      if (run !== generation) {
        adapter.dispose();
        return null;
      }
      await adapter.render(container);
    } catch {
      options.onAdapterError?.(key);
      const fallback = adapter.staticFallback();
      adapter.dispose();
      const scene = sceneOf(key);
      adapter =
        fallback && scene && !isPlaceholder(scene)
          ? fallbackFor(scene, fallback)
          : placeholderFor(
              scene && isPlaceholder(scene) ? scene : placeholderEntry(key),
            );
      await adapter.load();
      await adapter.render(container);
    }
    // A session disposed (or a newer step taken) while this scene rendered never shows it.
    if (run !== generation) {
      adapter.dispose();
      return null;
    }
    return adapter;
  };

  const trim = (adjacent: readonly SceneKey[]) => {
    const near = new Set(adjacent);
    const cached = [...mounted.values()]
      .filter((m) => m.key !== activeKey)
      .sort((a, b) => b.lastActive - a.lastActive);
    let kept = 0;
    for (const entry of cached) {
      if (near.has(entry.key) && kept < cacheSize) kept++;
      else {
        entry.adapter.dispose();
        mounted.delete(entry.key);
      }
    }
  };

  const show = (adapter: SceneAdapter, state: NavState) => {
    if (adapter.beats && adapter.capabilities.beats && state.beat > 0)
      adapter.beats.goTo(state.beat);
    if (state.restore !== undefined && adapter.capabilities.capture)
      adapter.restore?.(state.restore);
    adapter.focus();
  };

  const runtime: SceneRuntime = {
    active: () => activeKey,

    mounted() {
      const rest = [...mounted.values()]
        .filter((m) => m.key !== activeKey)
        .sort((a, b) => b.lastActive - a.lastActive)
        .map((m) => m.key);
      return activeKey && mounted.has(activeKey) ? [activeKey, ...rest] : rest;
    },

    adapterOf: (key) => mounted.get(key)?.adapter ?? null,

    leave() {
      const current = activeKey ? mounted.get(activeKey) : undefined;
      if (!current) return undefined;
      current.adapter.pause();
      current.lastActive = ++clock;
      activeKey = null;
      return current.adapter.capabilities.capture
        ? current.adapter.capture?.()
        : undefined;
    },

    async enter(state, adjacent) {
      const run = ++generation;
      if (activeKey && activeKey !== state.node) runtime.leave();
      activeKey = state.node;
      let entry = mounted.get(state.node);
      if (!entry) {
        const adapter = await mount(state.node, run);
        if (!adapter) return;
        entry = { key: state.node, adapter, lastActive: ++clock };
        mounted.set(state.node, entry);
      }
      entry.lastActive = ++clock;
      show(entry.adapter, state);
      trim(adjacent);
    },

    setBeat(beat) {
      const current = activeKey ? mounted.get(activeKey) : undefined;
      if (current?.adapter.capabilities.beats)
        current.adapter.beats?.goTo(beat);
    },

    async applyManifest(next, revoked) {
      manifest = next;
      const run = ++generation;
      for (const key of revoked) {
        const entry = mounted.get(key);
        if (!entry) continue;
        entry.adapter.dispose();
        mounted.delete(key);
        if (key === activeKey) {
          const adapter = await mount(key, run);
          if (!adapter) continue;
          mounted.set(key, { key, adapter, lastActive: ++clock });
          adapter.focus();
        }
      }
    },

    dispose() {
      generation++;
      for (const entry of mounted.values()) entry.adapter.dispose();
      mounted.clear();
      activeKey = null;
    },
  };
  return runtime;
}

/**
 * One navigation step through the runtime. `operation` is a pure controller call that takes the
 * capture of the scene being left. A step that stays on the scene (a beat) moves the beat only;
 * a step that leaves pauses and captures first, then enters the new state, keeping the scene left
 * mounted while it leaves.
 */
export async function navigate(
  runtime: SceneRuntime,
  nav: Navigator,
  state: NavState,
  operation: (capture: Capture) => NavState,
): Promise<NavState> {
  const preview = operation(undefined);
  if (preview.node === state.node) {
    if (preview.beat !== state.beat) runtime.setBeat(preview.beat);
    return preview;
  }
  const capture = runtime.leave();
  const next = operation(capture);
  // DG-367: the scene left is the stage's leave layer for the length of the transition, so it
  // stays mounted for this step even when it is not one step from the scene entered (Back after
  // a jump); the next step trims it like any other scene.
  await runtime.enter(next, [state.node, ...nav.adjacent(next)]);
  return next;
}
