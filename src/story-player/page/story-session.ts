/**
 * DG-289: one story page session, the imperative core of the story page (`story-page.tsx`):
 * the navigation controller (`navigation.ts`), the scene runtime (`adapter.ts`) over the
 * page's stage, the chrome's keys (`chrome/story-keys.ts`), the scene transition on the
 * player's one stage (`stage/player-stage.ts`), the tab-only state (`state-storage.ts`) and the
 * U3 manifest recheck (`manifest-client.ts`). React draws the strip and the slots from its snapshot.
 *
 * - URL: the scene and beat (`#story/<id>/<scene>[/<beat>]`, the controller's `hashFor`) plus
 *   `&present` in Present mode, written with `replaceState` (no browser history entry per step).
 * - Tab state: `saveStorySession` after every step under the account prefix; sign-out clears it
 *   with every `atlas.managed.*` key (`clearAccountStorage`). Nothing goes to the server.
 * - Stage: one `section[data-story-stage]` per mounted scene inside the stage element; only the
 *   active one is shown, and while a scene change plays, the one leaving (DG-367: one stage, two
 *   layers, `stage/player-stage.ts`). A scene about to be entered is shown beneath the one shown
 *   before `navigate` (a hidden element takes no focus) and draws the shared loading surface
 *   until its adapter has drawn; then the resolved transition plays, mirrored on Back and Return.
 * - Steps queue: a key pressed while a scene loads runs after it, in order.
 * - Slide links (DG-370): a scene link clicked, or Enter on a focused one, in the stage is a
 *   go-to with Return (`followLink`, the controller's `followLink`); never a page navigation.
 */
import {
  createSceneRuntime,
  navigate,
  type SceneAdapter,
  type SceneRuntime,
  type SceneSignals,
} from "../adapter";
import { renderSceneLoading } from "../adapters/scene-stage";
import { createPlayerStage } from "../stage/player-stage";
import { sceneEnters, type NavStep } from "../stage/transition-resolve";
import { storyKeyOperation } from "../chrome/story-keys";
import { bindSlideLinks } from "../chrome/slide-links";
import {
  isPlaceholder,
  type ReadableScene,
  type StoryManifest,
} from "../manifest";
import {
  applyRefetchedManifest,
  createNavigator,
  dropCaptures,
  type Capture,
  type ExploreChoice,
  type NavState,
  type Navigator,
  type Operation,
} from "../navigation";
import { findPartOf } from "../../routes/find-param";
import { restoreStorySession, saveStorySession } from "../state-storage";
import { createManifestRecheck, type StoryMode } from "./manifest-client";

export type AdaptersFor = (
  signals: SceneSignals,
) => (scene: ReadableScene) => SceneAdapter;

export interface StorySessionOptions {
  readonly manifest: StoryManifest;
  readonly mode: StoryMode;
  /** The page's stage element: scene containers are made inside it. */
  readonly stage: HTMLElement;
  /** The registry, given the controller's signals (Leave demo, a canvas marker). */
  readonly adapters: AdaptersFor;
  /** The hash the page opened with (`#story/<id>[/<scene>[/<beat>]][&present]`). */
  readonly hash: string;
  /** Re-reads the manifest for the U3 recheck; omitted, the page never rechecks. */
  readonly reread?: () => Promise<StoryManifest>;
  /** Writes the URL; defaults to `history.replaceState`. */
  readonly writeHash?: (hash: string) => void;
  /** The adapter-failure log: the scene key only, never notes or addresses. */
  readonly onAdapterError?: (key: string) => void;
  /** DG-367: the page draws for capture or print, so no scene change plays a transition. */
  readonly renderMode?: boolean;
}

export interface StorySnapshot {
  readonly version: number;
  readonly manifest: StoryManifest;
  readonly nav: Navigator;
  /** Null until the first scene is entered, and for a story with no route and no deep link. */
  readonly state: NavState | null;
  readonly mapOpen: boolean;
  readonly exploreOpen: boolean;
  /** The adapter of the active scene is an outside frame (the strip shows Leave frame). */
  readonly frame: boolean;
  /** The last scene entrance's duration in ms (0 under reduced motion), -1 before any. */
  readonly entrance: number;
  /** The last scene change's transition and direction (DG-367), null before any. */
  readonly transition: {
    readonly name: string;
    readonly direction: string;
  } | null;
  /** How many times Story overview was asked for (DG-292 draws the overview). */
  readonly overviews: number;
}

export interface StorySession {
  snapshot(): StorySnapshot;
  subscribe(listener: () => void): () => void;
  /** Opens the first scene; resolves when it is drawn. */
  open(): Promise<void>;
  /** Runs one operation the strip or a slot chose. */
  run(operation: Operation, choice?: ExploreChoice): Promise<void>;
  /** Moves to a scene from the map (DG-292): leaves the detour, keeps Back. */
  jump(key: string): Promise<void>;
  /**
   * DG-370: follows a slide's scene link (`scene` the id written on the slide) as a go-to with
   * Return; a scene the session lacks does nothing.
   */
  followLink(scene: string): Promise<void>;
  setMapOpen(open: boolean): void;
  setExploreOpen(open: boolean): void;
  /** The page's keydown handler (bound on the document by the page). */
  onKeyDown(event: KeyboardEvent): void;
  /** Resolves when every queued step has run. */
  idle(): Promise<void>;
  runtime(): SceneRuntime;
  dispose(): void;
}

/** The URL suffix of a mode: Present is `&present`, Explore has none. */
export const modeSuffix = (mode: StoryMode) =>
  mode === "present" ? "&present" : "";

/** The hash without its `&…` parameters: what the controller's deep-link parser reads. */
export const storyHashBody = (hash: string) => {
  const amp = hash.indexOf("&");
  return amp === -1 ? hash : hash.slice(0, amp);
};

const defaultWriteHash = (hash: string) => {
  if (typeof window === "undefined" || window.location.hash === hash) return;
  window.history.replaceState(window.history.state, "", hash);
};

export function createStorySession(options: StorySessionOptions): StorySession {
  const writeHash = options.writeHash ?? defaultWriteHash;
  let manifest = options.manifest;
  // Local rendering can resolve builds the manifest could not count (e.g. in-slide stories).
  // Keep only counts here: source identities and the server manifest remain fixed (S14).
  const resolvedBeats = new Map<string, number>();
  const navigationOptions = {
    resolvedBeats: (key: string) => resolvedBeats.get(key),
  };
  let nav = createNavigator(manifest, navigationOptions);
  let state: NavState | null = null;
  let mapOpen = false;
  let exploreOpen = false;
  let entrance = -1;
  let transition: StorySnapshot["transition"] = null;
  let overviews = 0;
  let version = 0;
  let disposed = false;
  let snapshot: StorySnapshot | null = null;
  const listeners = new Set<() => void>();
  const containers = new Map<string, HTMLElement>();

  const changed = () => {
    version++;
    snapshot = null;
    for (const l of listeners) l();
  };

  const container = (key: string) => {
    let el = containers.get(key);
    if (!el) {
      el = options.stage.ownerDocument.createElement("section");
      el.dataset.storyStage = "";
      el.dataset.scene = key;
      el.tabIndex = -1;
      el.hidden = true;
      el.className = "absolute inset-0 flex flex-col outline-none";
      options.stage.append(el);
      containers.set(key, el);
    }
    return el;
  };

  const signals: SceneSignals = {
    continue: () => {
      const op = find("continue");
      if (op) void run(op);
    },
    beat: (beat) => {
      // A scene moved its own beat (a canvas story marker): take it without stepping back.
      if (!state || beat === state.beat) return;
      state = { ...state, beat };
      persist();
      changed();
    },
  };

  const stage = createPlayerStage(options.stage, {
    manifest: () => manifest,
    adapterOf: (key) => runtime.adapterOf(key),
    ...(options.renderMode ? { renderMode: true } : {}),
  });

  const runtime = createSceneRuntime({
    manifest,
    adapterFor: options.adapters(signals),
    container,
    onAdapterError: (key) => options.onAdapterError?.(key),
  });

  const rememberBeats = (key: string) => {
    const adapter = runtime.adapterOf(key);
    if (!adapter) return;
    const count = adapter.capabilities.beats ? adapter.beats?.count() : 1;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 1)
      resolvedBeats.set(key, count);
  };

  /**
   * Shows `key`; the stage keeps its own scenes shown: the one still shown while the next is
   * drawn beneath it, and the one leaving while its transition plays.
   */
  const reveal = (key: string) => {
    container(key);
    for (const [k, el] of containers)
      el.hidden = k !== key && !stage.showing(el);
  };

  const readableScene = (key: string): ReadableScene | null => {
    const scene = manifest.scenes.find((s) => s.id === key);
    return scene && !isPlaceholder(scene) ? scene : null;
  };

  /** Draws the loading surface into a scene that is not mounted yet; returns its remover. */
  const loading = (key: string): (() => void) => {
    if (runtime.mounted().includes(key)) return () => undefined;
    const scene = readableScene(key);
    return scene ? renderSceneLoading(container(key), scene) : () => undefined;
  };

  const persist = () => {
    if (!state) return;
    // DG-520: a search's `&find=` stays until its marks are cleared.
    const find =
      typeof window === "undefined" ? "" : findPartOf(window.location.hash);
    writeHash(`${nav.hashFor(state)}${modeSuffix(options.mode)}${find}`);
    saveStorySession(nav, state);
  };

  const recheck = options.reread
    ? createManifestRecheck({
        read: async () => {
          const refetched = await options.reread!();
          if (disposed) return;
          await applyManifest(refetched);
        },
      })
    : null;

  const applyManifest = async (refetched: StoryManifest) => {
    const next = applyRefetchedManifest(manifest, refetched);
    if (!next.revoked.length) return;
    manifest = next.manifest;
    nav = createNavigator(manifest, navigationOptions);
    if (state) state = dropCaptures(state, next.revoked);
    await runtime.applyManifest(manifest, next.revoked);
    await remountActive();
    persist();
    changed();
  };

  /**
   * A recheck that bumps the runtime's generation while the active scene renders makes that
   * render stale: the runtime drops it and the stage stays empty. When the scene the reader is
   * on is not mounted after such a change, enter it again (on the current manifest).
   */
  const remountActive = async () => {
    if (disposed || !state) return;
    const at = state;
    if (!runtime.mounted().includes(at.node))
      await runtime.enter(at, nav.adjacent(at));
    if (!disposed) {
      rememberBeats(at.node);
      reveal(at.node);
    }
  };

  let queue: Promise<void> = Promise.resolve();
  const step = (
    operation: (capture: Capture) => NavState,
    meaning: NavStep = "continue",
    edgeId: string | null = null,
  ) => {
    queue = queue.then(async () => {
      if (disposed || !state) return;
      recheck?.step();
      const before = state;
      const from = state.node;
      const target = operation(undefined).node;
      let stop = () => {};
      if (target !== from) {
        stage.prepare(containers.get(from) ?? null, container(target));
        stop = loading(target);
      }
      try {
        state = await navigate(runtime, nav, state, operation);
        await remountActive();
      } finally {
        stop();
      }
      if (disposed) return;
      if (state.node !== from) {
        const played = stage.play(
          {
            from,
            to: state.node,
            nav: meaning,
            edgeId,
            // DG-442: into a detour from below, out of one from above.
            enters: sceneEnters(before, state, meaning),
          },
          containers.get(from) ?? null,
          container(state.node),
        );
        entrance = played.duration;
        transition = { name: played.transition, direction: played.direction };
      } else if (target !== from)
        stage.cancel(containers.get(from) ?? null, container(target));
      reveal(state.node);
      exploreOpen = false;
      persist();
      changed();
    });
    return queue;
  };

  const find = (op: Operation["op"]) =>
    state ? nav.available(state).find((o) => o.op === op) : undefined;

  function run(operation: Operation, choice?: ExploreChoice): Promise<void> {
    const s = () => state as NavState;
    switch (operation.op) {
      case "continue":
        return step((c) => nav.next(s(), { capture: c }));
      case "explore":
        return step(
          (c) => nav.explore(s(), choice?.edgeId ?? null, { capture: c }),
          "explore",
          choice?.edgeId ?? null,
        );
      case "return":
        return step((c) => nav.return(s(), { capture: c }), "return");
      case "back":
        return step(() => nav.back(s()), "back");
      case "goto":
        return step(
          (c) => nav.goTo(s(), operation.edgeId ?? "", { capture: c }),
          "goto",
          operation.edgeId ?? null,
        );
      case "continue-main":
        return step((c) => nav.continueMain(s(), { capture: c }));
      case "section-entry":
        return step((c) => nav.sectionEntry(s(), { capture: c }));
      case "start-main-route": {
        const start = nav.start();
        return start ? step(() => start, "goto") : queue;
      }
      case "overview":
        overviews++;
        changed();
        return queue;
    }
    return queue;
  }

  function followLink(scene: string): Promise<void> {
    const from = state?.node;
    const key = from ? nav.linkTarget(from, scene) : null;
    if (!from || !key) return queue;
    const edge = manifest.connections.find(
      (c) => c.derived === "link" && c.from === from && c.to === key,
    );
    return step(
      (c) => nav.followLink(state as NavState, key, { capture: c }),
      "goto",
      edge?.id ?? null,
    );
  }
  const unbindLinks = bindSlideLinks(options.stage, {
    scene: (id) => void followLink(id),
  });

  const focusStrip = () =>
    (
      options.stage.ownerDocument.querySelector(
        '[data-story-control="continue"]',
      ) as HTMLElement | null
    )?.focus();

  return {
    snapshot() {
      if (!snapshot) {
        const adapter = state ? runtime.adapterOf(state.node) : null;
        snapshot = {
          version,
          manifest,
          nav,
          state,
          mapOpen,
          exploreOpen,
          frame: Boolean(adapter?.capabilities.frame),
          entrance,
          transition,
          overviews,
        };
      }
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async open() {
      if (disposed) return;
      const hash = storyHashBody(options.hash);
      // Identify and load the requested scene before validating a beat unknown to the manifest.
      const candidate =
        nav.enterDeepLink(hash, { deferBeatValidation: true }) ?? nav.start();
      if (!candidate) {
        changed();
        return;
      }
      reveal(candidate.node);
      const stop = loading(candidate.node);
      try {
        await runtime.enter({ ...candidate, beat: 0 }, nav.adjacent(candidate));
      } finally {
        stop();
      }
      if (disposed) return;
      rememberBeats(candidate.node);
      const restored = restoreStorySession(nav, hash);
      state = restored.state ?? nav.start();
      if (!state) {
        for (const el of containers.values()) el.hidden = true;
        changed();
        return;
      }
      // Re-enter with the validated beat and tab's history/return stack, without another load.
      reveal(state.node);
      await runtime.enter(state, nav.adjacent(state));
      if (disposed) return;
      await remountActive();
      reveal(state.node);
      stage.show(container(state.node));
      persist();
      changed();
    },
    run,
    jump(key) {
      return step(
        (c) => nav.jump(state as NavState, key, { capture: c }),
        "goto",
      );
    },
    followLink,
    setMapOpen(open) {
      mapOpen = open;
      changed();
    },
    setExploreOpen(open) {
      exploreOpen = open;
      changed();
    },
    onKeyDown(event) {
      if (!state) return;
      const adapter = runtime.adapterOf(state.node);
      const op = storyKeyOperation(event, {
        mapOpen,
        stageKeysLocal: Boolean(
          adapter?.capabilities.native || adapter?.capabilities.frame,
        ),
      });
      if (!op) return;
      event.preventDefault();
      switch (op) {
        case "continue":
        case "return":
        case "back": {
          const operation = find(op);
          if (operation) void run(operation);
          break;
        }
        case "explore": {
          const operation = find("explore");
          if (!operation) break;
          if ((operation.choices?.length ?? 0) > 1) {
            exploreOpen = true;
            changed();
          } else void run(operation, operation.choices?.[0]);
          break;
        }
        case "overview":
          overviews++;
          changed();
          break;
        case "map":
          mapOpen = true;
          changed();
          break;
        case "close-map":
          mapOpen = false;
          changed();
          break;
        case "leave-frame":
          focusStrip();
          break;
      }
    },
    idle: () => queue,
    runtime: () => runtime,
    dispose() {
      disposed = true;
      unbindLinks();
      recheck?.dispose();
      stage.finish();
      runtime.dispose();
      for (const el of containers.values()) el.remove();
      containers.clear();
      listeners.clear();
    },
  };
}
