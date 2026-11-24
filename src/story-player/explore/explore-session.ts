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
 * - Scene changes (DG-367): one stage with a leave and an enter layer for every scene kind
 *   (`stage/player-stage.ts`); the transition is resolved per step and mirrored on Back and
 *   Return. A scene entered from the opening page appears at once: there is no scene to leave.
 *   A step into a detour comes in from below and one out of it from above (`sceneEnters`).
 * - Steps queue (DG-442): a key pressed while a scene loads runs after it, planned against the
 *   place reached then, not the one shown when it was pressed.
 * - Slide links (DG-370): a scene link clicked, or Enter on a focused one, on the attached stage
 *   is a go-to with Return (`followLink`); never a page navigation.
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
  navigatorMove,
  type Capture,
  type ExploreChoice,
  type NavState,
  type Navigator,
  type Operation,
  type StoryDirection,
} from "../navigation";
import {
  persistStoryState,
  restoreStorySession,
  type StorageOptions,
} from "../state-storage";
import { createPlayerStage, type PlayerStage } from "../stage/player-stage";
import { sceneEnters, type NavStep } from "../stage/transition-resolve";
import { bindSlideLinks } from "../chrome/slide-links";
import { moveStep } from "../chrome/pad-model";
import { createCoverage, type CoverageEntry } from "../coverage";
import {
  announcement,
  defaultRouteOf,
  positionModel,
  readerTitle,
  withoutNotes,
} from "./explore-model";

/**
 * DG-360: "opening" is the story page (Routes and Scenes tabs), "route" the visual story map of
 * one route, "scene" the reader.
 */
export type ExploreView = "opening" | "route" | "scene";

/** The story page's tab (DG-413: Flow, the third, draws one route or the whole story). */
export type OpeningTab = "routes" | "scenes" | "flow";

/** The URL modifier of the route map (`#story/<id>&route=<route id>`). */
const ROUTE_PARAM = "route=";
/** The URL modifier of a scene opened on its own from the Scenes tab. */
const ALONE_PARAM = "alone=1";
/** The URL modifier of the story page's Scenes tab. */
const SCENES_TAB_PARAM = "tab=scenes";
/** The URL modifier of the story page's Flow tab (DG-413). */
const FLOW_TAB_PARAM = "tab=flow";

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
  /** Route selected in Storyline, before playback starts; the route map's route. */
  readonly selectedRoute: string | null;
  /** DG-360: the story page's open tab. */
  readonly openingTab: OpeningTab;
  /**
   * DG-360: the scene was opened from the Scenes tab and stands alone: no Next, Back, Explore or
   * map, only "Back to story".
   */
  readonly alone: boolean;
  readonly manifest: StoryManifest;
  readonly nav: Navigator;
  readonly state: NavState | null;
  readonly visited: ReadonlySet<SceneKey>;
  /**
   * DG-361: per route, the scene last read on it in this tab (not a scene opened on its own), so
   * the story page offers Continue there. Memory only (S16).
   */
  readonly resumeAt: ReadonlyMap<string, SceneKey>;
  readonly mapOpen: boolean;
  readonly viewerOpen: boolean;
  readonly exploreOpen: boolean;
  /** The live-region sentence of the last scene change. */
  readonly spoken: string;
  /** Milliseconds the last step took from press to the scene shown (study 8 budgets). */
  readonly lastStepMs: number | null;
  /**
   * A scene has been on the stage in this session. A deep link or a reload names its scene in
   * `state` at once, while the scene still loads: until it is shown, and has taken focus, the
   * page is not ready for the reader's keys.
   */
  readonly sceneShown: boolean;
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
  /** DG-360: opens a scene on its own (the Scenes tab): no route steps, only Back to story. */
  enterAlone(key: SceneKey): Promise<void>;
  /** DG-360: shows the visual story map of a route (the Routes tab's card). */
  openRoute(routeId: string): void;
  /** DG-360: switches the story page's tab. */
  setOpeningTab(tab: OpeningTab): void;
  /** Follows an authored branch, preserving its origin and Explore return behavior. */
  enterBranch(from: SceneKey, edgeId: string, routeId?: string): Promise<void>;
  /** Opens a top-level section from the opening, on the default route, without Back history. */
  enterSection(key: SceneKey): Promise<void>;
  run(operation: Operation, choice?: ExploreChoice): Promise<void>;
  /**
   * DG-412: one press of a pad direction or its key (`nav.move`): along the route, into a
   * detour, out of it, or the scene's link. A direction that does not exist here does nothing;
   * so does every direction in a scene opened on its own.
   */
  move(direction: StoryDirection): Promise<void>;
  /** From the map or the ending: Go there; the stack is cleared and Back still works. */
  jump(key: SceneKey): Promise<void>;
  /**
   * DG-413: a click on the navigator goes there (`navigatorMove`): a detour is entered from the
   * scene it hangs from, so Up and Right return there; anything else is a jump.
   */
  go(key: SceneKey): Promise<void>;
  /**
   * DG-370: follows a slide's scene link (`scene` the id written on the slide) as a go-to with
   * Return; a scene the session lacks, or a scene opened on its own, does nothing.
   */
  followLink(scene: string): Promise<void>;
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

/** A step as planned when its turn in the queue comes (DG-442). */
interface PlannedStep {
  readonly operation: (capture: Capture) => NavState;
  readonly meaning: NavStep;
  readonly edgeId: string | null;
  /** The pad direction pressed, when a key or the pad made the step. */
  readonly key?: StoryDirection;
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
  let unbindLinks: () => void = () => {};
  let scenes: PlayerStage | null = null;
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
          if (s && !snap.alone) void step((c) => nav.next(s, { capture: c }));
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
  const versionedHash = (hash: string, ...extra: string[]) =>
    [hash, ...versionSuffix, ...extra].join("&");
  const initialParts = initialHash.split("&").slice(1);
  const initialRoute =
    initialParts
      .find((part) => part.startsWith(ROUTE_PARAM))
      ?.slice(ROUTE_PARAM.length) ?? null;
  const restored = restoreStorySession(nav, sceneHash, options.storage);
  let deferredLink = restored.state
    ? null
    : nav.enterDeepLink(sceneHash, { deferBeatValidation: true });
  state =
    restored.state ?? (deferredLink ? { ...deferredLink, beat: 0 } : null);

  const routeView =
    !state &&
    initialRoute !== null &&
    manifest.routes.some(
      (route) => route.id === initialRoute && route.stops.length,
    );
  const aloneOnOpen = Boolean(state) && initialParts.includes(ALONE_PARAM);

  let snap: ExploreSnapshot = {
    version: 0,
    view: state ? "scene" : routeView ? "route" : "opening",
    selectedRoute: routeView
      ? initialRoute
      : (state?.route ?? defaultRouteOf(manifest)?.id ?? null),
    openingTab:
      aloneOnOpen || initialParts.includes(SCENES_TAB_PARAM)
        ? "scenes"
        : initialParts.includes(FLOW_TAB_PARAM)
          ? "flow"
          : "routes",
    alone: aloneOnOpen,
    manifest,
    nav,
    state,
    visited: new Set(state ? [state.node] : []),
    resumeAt: new Map(
      state?.route && !aloneOnOpen ? [[state.route, state.node]] : [],
    ),
    mapOpen: false,
    viewerOpen: false,
    exploreOpen: false,
    spoken: "",
    lastStepMs: null,
    sceneShown: false,
  };

  const emit = (patch: Partial<ExploreSnapshot>) => {
    snap = { ...snap, ...patch, version: snap.version + 1 };
    listeners.forEach((l) => l());
  };

  /** The scene shown; while a scene change plays, also the one the stage still shows. */
  const showActive = () => {
    for (const [key, el] of containers)
      el.hidden =
        snap.view !== "scene" || (key !== state?.node && !scenes?.showing(el));
  };

  const speak = (s: NavState) => {
    const adapter = runtime.adapterOf(s.node);
    const description =
      (nav.isPlaceholder(s.node)
        ? readerTitle(manifest, nav, s.node)
        : adapter?.accessibleDescription()) || nav.title(s.node);
    return announcement(description, positionModel(manifest, s));
  };

  // The view the address names. Leaving the story page or a route map for a scene keeps that
  // page as its own history entry, so the browser's Back returns to it (DG-360).
  let written: ExploreView = snap.view;
  const writeUrl = () => {
    if (!persist || typeof window === "undefined") return;
    const from = written;
    written = snap.view;
    if (state && snap.view === "scene") {
      if (from !== "scene")
        window.history.pushState(
          window.history.state,
          "",
          window.location.hash,
        );
      persistStoryState(nav, state, options.storage);
      const scene = window.location.hash.split("&")[0] ?? "";
      const hash = versionedHash(scene, ...(snap.alone ? [ALONE_PARAM] : []));
      if (window.location.hash !== hash)
        window.history.replaceState(window.history.state, "", hash);
    } else if (snap.view === "route" && snap.selectedRoute) {
      const hash = versionedHash(
        `${DEEP_LINK_PREFIX}${manifest.story}`,
        `${ROUTE_PARAM}${snap.selectedRoute}`,
      );
      if (window.location.hash !== hash)
        window.history.pushState(window.history.state, "", hash);
    } else {
      const hash = versionedHash(
        `${DEEP_LINK_PREFIX}${manifest.story}`,
        ...(snap.openingTab === "scenes"
          ? [SCENES_TAB_PARAM]
          : snap.openingTab === "flow"
            ? [FLOW_TAB_PARAM]
            : []),
      );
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
  const enterFresh = (next: NavState, alone = false) =>
    (queue = queue.then(async () => {
      const started = performance.now();
      if (runtime.active()) runtime.leave();
      scenes?.forget();
      state = next;
      deferredLink = null;
      snap = { ...snap, view: "scene", alone };
      showActive();
      await runtime.enter(next, nav.adjacent(next));
      afterStep(started, true);
    }));

  const afterStep = (started: number, entered: boolean, played = false) => {
    if (!state || disposed) return;
    rememberBeats(state.node);
    showActive();
    if (entered && !played) scenes?.show(container(state.node));
    covered.record(state);
    const visited = new Set(snap.visited);
    visited.add(state.node);
    let resumeAt = snap.resumeAt;
    if (!snap.alone && state.route && resumeAt.get(state.route) !== state.node)
      resumeAt = new Map(resumeAt).set(state.route, state.node);
    emit({
      view: "scene",
      state,
      // A scene opened on its own leaves the page's chosen route as it was.
      selectedRoute: snap.alone
        ? snap.selectedRoute
        : (state.route ?? snap.selectedRoute),
      nav,
      manifest,
      visited,
      resumeAt,
      exploreOpen: false,
      viewerOpen: entered ? false : snap.viewerOpen,
      spoken: entered ? speak(state) : snap.spoken,
      lastStepMs: performance.now() - started,
      sceneShown: true,
    });
    writeUrl();
    options.onStateChange?.(state);
    if (entered) recheck();
  };

  /**
   * Queues a step planned when its turn comes (DG-442): `plan` reads the place reached by the
   * steps before it. Null: nothing to do there.
   */
  const planned = (plan: (at: NavState) => PlannedStep | null) =>
    (queue = queue.then(async () => {
      if (!state || disposed) return;
      const planStep = plan(state);
      if (!planStep) return;
      const { operation, meaning, edgeId, key } = planStep;
      const started = performance.now();
      const before = state;
      const from = state.node;
      const target = operation(undefined).node;
      const left = containers.get(from) ?? null;
      if (target !== from) scenes?.prepare(left, container(target));
      state = await navigate(runtime, nav, state, operation);
      if (disposed) return;
      const moved = state.node !== from;
      if (moved && scenes)
        scenes.play(
          {
            from,
            to: state.node,
            nav: meaning,
            edgeId,
            enters: sceneEnters(before, state, meaning, key),
          },
          left,
          container(state.node),
        );
      else if (target !== from) scenes?.cancel(left, container(target));
      afterStep(started, moved, moved && scenes !== null);
    }));
  const step = (
    operation: (capture: Capture) => NavState,
    meaning: NavStep = "continue",
    edgeId: string | null = null,
  ) => planned(() => ({ operation, meaning, edgeId }));

  const session: ExploreSession = {
    snapshot: () => snap,
    coverage: () => covered.list(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    attachStage(element) {
      if (element !== stage) {
        unbindLinks();
        unbindLinks = element
          ? bindSlideLinks(element, {
              scene: (id) => void session.followLink(id),
            })
          : () => {};
        scenes?.forget();
        scenes = element
          ? createPlayerStage(element, {
              manifest: () => manifest,
              adapterOf: (key) => runtime.adapterOf(key),
            })
          : null;
      }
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
              emit({
                state: null,
                view: "opening",
                visited: new Set(),
                resumeAt: new Map(),
              });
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

    async enterAlone(key) {
      const link = nav.enterDeepLink(
        `${DEEP_LINK_PREFIX}${manifest.story}/${key}`,
      );
      if (link)
        await enterFresh({ ...link, history: [], entry: "start" }, true);
    },

    openRoute(routeId) {
      if (!manifest.routes.some((route) => route.id === routeId)) return;
      queue = queue.then(() => {
        if (runtime.active()) runtime.leave();
        emit({
          view: "route",
          selectedRoute: routeId,
          openingTab: "routes",
          alone: false,
          mapOpen: false,
          viewerOpen: false,
        });
        showActive();
        writeUrl();
      });
    },

    setOpeningTab(tab) {
      if (snap.openingTab === tab) return;
      emit({ openingTab: tab });
      if (snap.view === "opening") writeUrl();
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
      // A scene opened on its own takes no route step (DG-360), only the way back to the story.
      if (snap.alone && operation.op !== "overview") return queue;
      switch (operation.op) {
        case "continue":
          return step((c) => nav.next(s, { capture: c }));
        case "explore":
          return step(
            (c) => nav.explore(s, choice?.edgeId ?? null, { capture: c }),
            "explore",
            choice?.edgeId ?? null,
          );
        case "return":
          return step((c) => nav.return(s, { capture: c }), "return");
        case "back":
          return step(() => nav.back(s), "back");
        case "goto":
          return step(
            (c) => nav.goTo(s, operation.edgeId ?? "", { capture: c }),
            "goto",
            operation.edgeId ?? null,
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

    move(direction) {
      if (!state || snap.alone) return queue;
      return planned((at) => {
        const [meaning, edgeId] = moveStep(nav, at, direction);
        if (!meaning) return null;
        return {
          operation: (c) => nav.move(at, direction, { capture: c }),
          meaning,
          edgeId,
          key: direction,
        };
      });
    },

    go(key) {
      const s = state;
      if (!s || snap.alone) return queue;
      const plan = navigatorMove(nav, s, key);
      if (!plan) return queue;
      return step(
        (c) => navigatorMove(nav, s, key, { capture: c })?.state ?? s,
        plan.meaning,
        plan.edgeId,
      );
    },

    jump(key) {
      const s = state;
      if (!s || snap.alone) return queue;
      return step((c) => nav.jump(s, key, { capture: c }), "goto");
    },

    followLink(scene) {
      const s = state;
      if (!s || snap.alone) return queue;
      const key = nav.linkTarget(s.node, scene);
      if (!key) return queue;
      const edge = manifest.connections.find(
        (c) => c.derived === "link" && c.from === s.node && c.to === key,
      );
      return step(
        (c) => nav.followLink(s, key, { capture: c }),
        "goto",
        edge?.id ?? null,
      );
    },

    openOpening() {
      queue = queue.then(() => {
        if (runtime.active()) runtime.leave();
        scenes?.forget();
        // Back to story from a scene opened on its own returns to the Scenes tab it came from.
        emit({
          view: "opening",
          openingTab: snap.alone ? "scenes" : snap.openingTab,
          alone: false,
          mapOpen: false,
          viewerOpen: false,
        });
        showActive();
        writeUrl();
      });
    },

    setMap(open) {
      if (snap.alone && open) return;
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
      unbindLinks();
      if (timer) clearInterval(timer);
      scenes?.forget();
      runtime.dispose();
      for (const el of containers.values()) el.remove();
      containers.clear();
      listeners.clear();
    },
  };
  return session;
}
