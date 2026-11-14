/**
 * DG-292 Explore: one reader's tab session over the DG-289 controller and scene runtime,
 * React-free. It holds what the screens draw (opening or scene, the map, the full-screen
 * viewer, the live-region sentence) and runs every step through `navigate`, so Explore adds no
 * navigation semantics of its own (item: "this item adds no navigation semantics").
 *
 * - Tab-only state (S16): the controller state, plus the visited set the map and the ending
 *   read, live in memory; the URL and the tab's `sessionStorage` get what DG-289's
 *   `persistStoryState` writes, nothing else. No progress is ever stored for the account.
 * - Opening a `#story/<id>/<scene>` link restores the tab's session for that scene or opens it
 *   as a deep link (no Back history, DG-289); `#story/<id>` or no hash opens the opening.
 * - Revocation (S14, U3): `applyManifest` takes a re-fetched manifest's access, swaps every
 *   revoked scene for its placeholder at once (the runtime re-mounts the active one) and drops
 *   its captures; the map and panel then read the new manifest, so no title stays visible.
 *   `refetchManifest`, when the host gives one, runs after every step (one at a time) and at the
 *   10-minute recheck.
 * - Presenter notes never enter: the manifest is passed through `withoutNotes` first.
 */
import {
  createSceneRuntime,
  navigate,
  type SceneAdapter,
  type SceneRuntime,
  type SceneRuntimeOptions,
} from "../adapter";
import type { ReadableScene, SceneKey, StoryManifest } from "../manifest";
import {
  DEEP_LINK_PREFIX,
  MANIFEST_RECHECK_MS,
  applyRefetchedManifest,
  createNavigator,
  dropCaptures,
  type Capture,
  type ExploreChoice,
  type NavState,
  type Navigator,
  type Operation,
} from "../navigation";
import {
  persistStoryState,
  restoreStorySession,
  type StorageOptions,
} from "../state-storage";
import { playSceneEntrance } from "../chrome/scene-transition";
import { createCoverage, type CoverageEntry } from "../coverage";
import {
  announcement,
  defaultRouteOf,
  positionModel,
  readerTitle,
  withoutNotes,
} from "./explore-model";

export type ExploreView = "opening" | "scene";

export interface ExploreSessionOptions {
  readonly manifest: StoryManifest;
  /** Builds the DG-290 / DG-223 adapter of a readable scene (the host owns its clients). */
  adapterFor(scene: ReadableScene, signals: { continue(): void }): SceneAdapter;
  /** The location hash the session opens with (defaults to `location.hash`). */
  readonly hash?: string;
  /** Write the scene to the URL and the tab's session (DG-289). Default true. */
  readonly persist?: boolean;
  readonly storage?: StorageOptions;
  /** Re-reads the manifest for access (U3); absent: no recheck. */
  refetchManifest?(): Promise<StoryManifest>;
  /** Passed through to the runtime. */
  readonly placeholderFor?: SceneRuntimeOptions["placeholderFor"];
  readonly cacheSize?: number;
  onAdapterError?(key: SceneKey): void;
  /** Called after every change of the controller state (the page's mode switch reads it). */
  onStateChange?(state: NavState | null): void;
  /** The host can retain the tab location without causing a router remount. */
  onLocationChange?(hash: string): void;
}

export interface ExploreSnapshot {
  readonly version: number;
  readonly view: ExploreView;
  /** Route selected in Storyline, before playback starts. */
  readonly selectedRoute: string | null;
  readonly manifest: StoryManifest;
  readonly nav: Navigator;
  readonly state: NavState | null;
  readonly visited: ReadonlySet<SceneKey>;
  readonly mapOpen: boolean;
  readonly viewerOpen: boolean;
  readonly exploreOpen: boolean;
  /** The live-region sentence of the last scene change. */
  readonly spoken: string;
  /** Milliseconds the last step took from press to the scene shown (study 8 budgets). */
  readonly lastStepMs: number | null;
}

export interface ExploreSession {
  snapshot(): ExploreSnapshot;
  subscribe(listener: () => void): () => void;
  /** The element the scene containers live in; set by the scene view when it mounts. */
  attachStage(element: HTMLElement | null): void;
  /** Starts a route (the default one when no id is given) at its first scene. */
  start(routeId?: string): Promise<void>;
  /** Chooses a route without starting playback or writing content. */
  selectRoute(routeId: string): void;
  /** Opens a chosen scene on this route, without inventing Back history. */
  enterScene(key: SceneKey, routeId?: string): Promise<void>;
  /** Follows an authored branch, preserving its origin and Explore return behavior. */
  enterBranch(from: SceneKey, edgeId: string, routeId?: string): Promise<void>;
  /** Opens a top-level section from the opening, on the default route, without Back history. */
  enterSection(key: SceneKey): Promise<void>;
  run(operation: Operation, choice?: ExploreChoice): Promise<void>;
  /** From the map or the ending: Go there; the stack is cleared and Back still works. */
  jump(key: SceneKey): Promise<void>;
  openOpening(): void;
  setMap(open: boolean): void;
  setViewer(open: boolean): void;
  /** The capabilities of a mounted scene's adapter (keys stay local, frame exit). */
  capabilitiesOf(key: SceneKey): SceneAdapter["capabilities"] | null;
  setExploreOpen(open: boolean): void;
  applyManifest(refetched: StoryManifest): Promise<void>;
  /**
   * DG-296: the scenes the reader has been shown, in order (append-only, in memory only): key,
   * route and detour depth. Read by "Review follow-up" on the route ending.
   */
  coverage(): readonly CoverageEntry[];
  /** Resolves when every queued step has finished. */
  idle(): Promise<void>;
  dispose(): void;
}

export function createExploreSession(
  options: ExploreSessionOptions,
): ExploreSession {
  let manifest = withoutNotes(options.manifest);
  const resolvedBeats = new Map<SceneKey, number>();
  const navigationOptions = {
    resolvedBeats: (key: SceneKey) => resolvedBeats.get(key),
  };
  let nav = createNavigator(manifest, navigationOptions);
  const persist = options.persist ?? true;
  let stage: HTMLElement | null = null;
  const containers = new Map<SceneKey, HTMLElement>();
  const listeners = new Set<() => void>();
  let disposed = false;
  const covered = createCoverage();

  const container = (key: SceneKey): HTMLElement => {
    let el = containers.get(key);
    if (!el) {
      el = document.createElement("section");
      el.dataset.storyStage = "";
      el.dataset.scene = key;
      el.tabIndex = -1;
      el.hidden = true;
      el.className =
        "absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
      containers.set(key, el);
    }
    if (stage && el.parentElement !== stage) stage.append(el);
    return el;
  };

  let queue: Promise<void> = Promise.resolve();
  let state: NavState | null = null;

  const runtime: SceneRuntime = createSceneRuntime({
    manifest,
    container,
    adapterFor: (scene) =>
      options.adapterFor(scene, {
        continue: () => {
          const s = state;
          if (s) void step((c) => nav.next(s, { capture: c }));
        },
      }),
    placeholderFor: options.placeholderFor,
    cacheSize: options.cacheSize,
    onAdapterError: options.onAdapterError,
  });

  const rememberBeats = (key: SceneKey) => {
    const adapter = runtime.adapterOf(key);
    if (!adapter) return;
    const count = adapter.capabilities.beats ? adapter.beats?.count() : 1;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 1)
      resolvedBeats.set(key, count);
  };

  const initialHash = options.hash ?? globalThis.location?.hash ?? "";
  // Navigator parses only the scene address; version modifiers belong to the hosted page.
  const sceneHash = initialHash.split("&")[0] ?? "";
  // The controller owns scene addresses; the host's selected version travels with them.
  const versionSuffix = initialHash
    .split("&")
    .slice(1)
    .filter((part) => part.startsWith("view=") || part.startsWith("revision="));
  const versionedHash = (hash: string) => [hash, ...versionSuffix].join("&");
  const restored = restoreStorySession(nav, sceneHash, options.storage);
  let deferredLink = restored.state
    ? null
    : nav.enterDeepLink(sceneHash, { deferBeatValidation: true });
  state =
    restored.state ?? (deferredLink ? { ...deferredLink, beat: 0 } : null);

  let snap: ExploreSnapshot = {
    version: 0,
    view: state ? "scene" : "opening",
    selectedRoute: state?.route ?? defaultRouteOf(manifest)?.id ?? null,
    manifest,
    nav,
    state,
    visited: new Set(state ? [state.node] : []),
    mapOpen: false,
    viewerOpen: false,
    exploreOpen: false,
    spoken: "",
    lastStepMs: null,
  };

  const emit = (patch: Partial<ExploreSnapshot>) => {
    snap = { ...snap, ...patch, version: snap.version + 1 };
    listeners.forEach((l) => l());
  };

  const showActive = () => {
    for (const [key, el] of containers)
      el.hidden = snap.view !== "scene" || key !== state?.node;
  };

  const speak = (s: NavState) => {
    const adapter = runtime.adapterOf(s.node);
    const description =
      (nav.isPlaceholder(s.node)
        ? readerTitle(manifest, nav, s.node)
        : adapter?.accessibleDescription()) || nav.title(s.node);
    return announcement(description, positionModel(manifest, s));
  };

  const writeUrl = () => {
    if (!persist || typeof window === "undefined") return;
    if (state && snap.view === "scene") {
      persistStoryState(nav, state, options.storage);
      const hash = versionedHash(window.location.hash);
      if (window.location.hash !== hash)
        window.history.replaceState(window.history.state, "", hash);
    } else {
      const hash = versionedHash(`${DEEP_LINK_PREFIX}${manifest.story}`);
      if (window.location.hash !== hash)
        window.history.replaceState(window.history.state, "", hash);
    }
    options.onLocationChange?.(window.location.hash);
  };

  let lastCheck = Date.now();
  let checking: Promise<void> | null = null;
  const recheck = () => {
    if (!options.refetchManifest || checking || disposed) return;
    lastCheck = Date.now();
    checking = options
      .refetchManifest()
      .then((fresh) => (disposed ? undefined : session.applyManifest(fresh)))
      .catch(() => undefined)
      .finally(() => {
        checking = null;
      });
  };
  const timer =
    options.refetchManifest && typeof setInterval === "function"
      ? setInterval(() => {
          if (Date.now() - lastCheck >= MANIFEST_RECHECK_MS) recheck();
        }, 60_000)
      : null;

  /** Enters `next` as a fresh visit (from the opening): the old scene is left first. */
  const enterFresh = (next: NavState) =>
    (queue = queue.then(async () => {
      const started = performance.now();
      if (runtime.active()) runtime.leave();
      state = next;
      deferredLink = null;
      snap = { ...snap, view: "scene" };
      showActive();
      await runtime.enter(next, nav.adjacent(next));
      afterStep(started, true);
    }));

  const afterStep = (started: number, entered: boolean) => {
    if (!state) return;
    rememberBeats(state.node);
    showActive();
    if (entered) playSceneEntrance(container(state.node));
    covered.record(state);
    const visited = new Set(snap.visited);
    visited.add(state.node);
    emit({
      view: "scene",
      state,
      selectedRoute: state.route ?? snap.selectedRoute,
      nav,
      manifest,
      visited,
      exploreOpen: false,
      viewerOpen: entered ? false : snap.viewerOpen,
      spoken: entered ? speak(state) : snap.spoken,
      lastStepMs: performance.now() - started,
    });
    writeUrl();
    options.onStateChange?.(state);
    if (entered) recheck();
  };

  const step = (operation: (capture: Capture) => NavState) =>
    (queue = queue.then(async () => {
      if (!state || disposed) return;
      const started = performance.now();
      const from = state.node;
      state = await navigate(runtime, nav, state, operation);
      afterStep(started, state.node !== from);
    }));

  const session: ExploreSession = {
    snapshot: () => snap,
    coverage: () => covered.list(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    attachStage(element) {
      stage = element;
      if (!element) return;
      for (const el of containers.values())
        if (el.parentElement !== element) element.append(el);
      // A session opened on a scene (deep link, reload) enters it once the stage exists.
      if (state && snap.view === "scene" && runtime.active() !== state.node) {
        const first = state;
        queue = queue.then(async () => {
          const started = performance.now();
          await runtime.enter(first, nav.adjacent(first));
          rememberBeats(first.node);
          if (deferredLink) {
            deferredLink = null;
            state = restoreStorySession(nav, sceneHash, options.storage).state;
            if (!state) {
              emit({ state: null, view: "opening", visited: new Set() });
              showActive();
              return;
            }
            await runtime.enter(state, nav.adjacent(state));
          }
          afterStep(started, true);
        });
      }
    },

    async start(routeId) {
      const next = nav.start(routeId ?? snap.selectedRoute ?? undefined);
      if (next) await enterFresh(next);
    },

    selectRoute(routeId) {
      if (manifest.routes.some((route) => route.id === routeId))
        emit({ selectedRoute: routeId });
    },

    async enterScene(key, routeId) {
      const start = nav.start(routeId ?? snap.selectedRoute ?? undefined);
      if (start) {
        const next = nav.jump(start, key);
        await enterFresh({ ...next, history: [], entry: "start" });
      } else {
        await session.enterSection(key);
      }
    },

    async enterBranch(from, edgeId, routeId) {
      const edge = manifest.connections.find(
        (connection) => connection.id === edgeId && connection.from === from,
      );
      const start = nav.start(routeId ?? snap.selectedRoute ?? undefined);
      if (!edge || !start || edge.meaning === "continue") return;
      const origin = {
        ...nav.jump(start, from),
        history: [],
        entry: "start" as const,
      };
      const next =
        edge.meaning === "explore"
          ? nav.explore(origin, edge.id)
          : nav.goTo(origin, edge.id);
      await enterFresh(next);
    },

    async enterSection(key) {
      const link = nav.enterDeepLink(
        `${DEEP_LINK_PREFIX}${manifest.story}/${key}`,
      );
      if (link) await enterFresh({ ...link, entry: "start" });
    },

    run(operation, choice) {
      const s = state;
      if (!s) return queue;
      switch (operation.op) {
        case "continue":
          return step((c) => nav.next(s, { capture: c }));
        case "explore":
          return step((c) =>
            nav.explore(s, choice?.edgeId ?? null, { capture: c }),
          );
        case "return":
          return step((c) => nav.return(s, { capture: c }));
        case "back":
          return step(() => nav.back(s));
        case "goto":
          return step((c) =>
            nav.goTo(s, operation.edgeId ?? "", { capture: c }),
          );
        case "continue-main":
          return step((c) => nav.continueMain(s, { capture: c }));
        case "section-entry":
          return step((c) => nav.sectionEntry(s, { capture: c }));
        case "start-main-route": {
          const next = nav.start();
          return next ? enterFresh(next) : queue;
        }
        case "overview":
          session.openOpening();
          return queue;
      }
    },

    jump(key) {
      const s = state;
      if (!s) return queue;
      return step((c) => nav.jump(s, key, { capture: c }));
    },

    openOpening() {
      queue = queue.then(() => {
        if (runtime.active()) runtime.leave();
        emit({ view: "opening", mapOpen: false, viewerOpen: false });
        showActive();
        writeUrl();
      });
    },

    setMap(open) {
      if (snap.mapOpen !== open) emit({ mapOpen: open });
    },
    setViewer(open) {
      if (snap.viewerOpen !== open) emit({ viewerOpen: open });
    },
    capabilitiesOf: (key) => runtime.adapterOf(key)?.capabilities ?? null,
    setExploreOpen(open) {
      if (snap.exploreOpen !== open) emit({ exploreOpen: open });
    },

    applyManifest(refetched) {
      queue = queue.then(async () => {
        const next = applyRefetchedManifest(manifest, withoutNotes(refetched));
        if (!next.revoked.length) return;
        manifest = next.manifest;
        nav = createNavigator(manifest, navigationOptions);
        if (state) state = dropCaptures(state, next.revoked);
        await runtime.applyManifest(manifest, next.revoked);
        showActive();
        emit({
          manifest,
          nav,
          state,
          spoken: state ? speak(state) : snap.spoken,
        });
      });
      return queue;
    },

    idle: () => queue,

    dispose() {
      disposed = true;
      if (timer) clearInterval(timer);
      runtime.dispose();
      for (const el of containers.values()) el.remove();
      containers.clear();
      listeners.clear();
    },
  };
  return session;
}
