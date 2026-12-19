/**
 * The presenter's session (DG-291): the one owner of navigation state while presenting. It holds
 * the DG-289 controller (one per presenter tab), the scene runtime that draws the reduced (or,
 * in Rehearse, inline) stage, the timer and the window channel. React-free: the presenter view
 * subscribes to it; the hosted page creates it with its manifest and its adapters.
 *
 * - Every step goes through `navigate` (adapter.ts), then the frame (ids and state only) is
 *   published to the audience window, then the tab's URL and session storage are written (DG-289
 *   state storage), then, once, the manifest is fetched again for access (no retry storm: at
 *   most one fetch in flight; a revoked current scene turns into its placeholder at once).
 * - Keys pressed in the audience window arrive as requests and run here.
 * - Steps queue (DG-442): a key pressed while a scene loads runs after it, planned against the
 *   place reached then, not the one shown when it was pressed (two quick Right presses go two
 *   scenes on; Down at a detour's last scene, pressed while it loads, enters its detour).
 * - The current scene's live view (a canvas's zoom, pan and open details card, owner report
 *   2026-11-15) is sent after every frame and whenever it changes, at most once per animation
 *   frame, so the audience window shows what the presenter shows.
 * - Rehearse: no channel, no audience window; the same steps, timer and labels.
 * - Scene changes (DG-367): one stage with a leave and an enter layer (`stage/player-stage.ts`).
 *   The frame of a step that changes scene carries the transition it resolved (`motion`), so
 *   the audience window plays the same one; a step taken while the screen waits plays nothing.
 *   A step into a detour comes in from below and one out of it from above (`sceneEnters`).
 * - Slide links (DG-370): a scene link clicked, or Enter on a focused one, on the presenter's
 *   stage is a go-to with Return (`followLink`); its frame reaches the audience window as every
 *   step's does. The audience window's own slide is not a control surface: it follows.
 */
import {
  createSceneRuntime,
  navigate,
  type SceneAdapter,
  type SceneRuntime,
  type SceneSignals,
  type StaticFallback,
} from "../adapter";
import type {
  PlaceholderEntry,
  ReadableScene,
  SceneKey,
  StoryManifest,
} from "../manifest";
import {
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
  clearStorySession,
  saveStorySession,
  restoreStorySession,
} from "../state-storage";
import { createCoverage, type CoverageEntry } from "../coverage";
import { createPlayerStage } from "../stage/player-stage";
import { bindSlideLinks } from "../chrome/slide-links";
import { moveStep } from "../chrome/pad-model";
import {
  sceneEnters,
  type NavStep,
  type ResolvedTransition,
} from "../stage/transition-resolve";
import {
  createPresenterLink,
  nativeFromCapture,
  type AudienceStatus,
  type ChannelEnvironment,
  type ForwardedOp,
  type PresenterLink,
  type PointerPoint,
} from "./channel";
import {
  createPresentTimer,
  paceAt,
  type Pace,
  type PlannedMinutes,
} from "./timer";

import {
  newPresentationSession,
  presentationBlank,
  rememberPresentationBlank,
  forgetPresentationSession,
} from "./session-identity";
import {
  currentStorageAccount,
  onStorageAccount,
} from "../../managed/account-storage";

/** DG-412: the pad direction a key forwarded by the audience window presses. */
const FORWARDED_MOVE: Readonly<
  Record<Exclude<ForwardedOp, "blank">, StoryDirection>
> = {
  continue: "next",
  back: "back",
  explore: "down",
  return: "up",
  link: "link",
};

export const PRESENT_PARAM = "present";
export const REHEARSE_PARAM = "rehearse";

/** Strips `&present` / `&rehearse` (and any other `&` part) so the controller reads the link. */
export function storyHashOf(hash: string): string {
  return hash.split("&")[0] ?? "";
}

export interface PresenterSessionOptions {
  readonly sessionId?: string;
  readonly manifest: StoryManifest;
  /** The DG-290 / DG-223 adapter for a readable scene (the hosted page supplies them). */
  adapterFor(scene: ReadableScene, signals: SceneSignals): SceneAdapter;
  placeholderFor?(entry: PlaceholderEntry): SceneAdapter;
  fallbackFor?(scene: ReadableScene, fallback: StaticFallback): SceneAdapter;
  /** The location hash: a deep link `#story/<id>/<scene>[/<beat>]&present` starts there. */
  readonly hash?: string;
  /** Explicit navigation context from the same story/version's reader or editor. */
  readonly initialState?: NavState;
  /** Rehearse: no audience window and no channel. */
  readonly rehearse?: boolean;
  /** Planned minutes per route stop (envelope, DG-287). */
  readonly planned?: PlannedMinutes;
  /** A detour's length in minutes, by Explore connection id (the envelope's `estimate`). */
  readonly detourMinutes?: Readonly<Record<string, number>>;
  /**
   * Fetches the manifest again for access (DG-288). Rejecting with `status` 401, 403 or 404
   * means the presenter lost the story.
   */
  refetch?(): Promise<StoryManifest>;
  /** Writes the URL and the tab's session (DG-289); default true. */
  readonly persist?: boolean;
  readonly channel?: ChannelEnvironment;
  readonly now?: () => number;
  /** The document the stage containers are created in; `document` by default. */
  readonly document?: Document;
  /** Called with the scene key when a scene's adapter fails (its static fallback shows). */
  onAdapterError?(key: string): void;
}

export interface PresenterSnapshot {
  readonly version: number;
  readonly state: NavState;
  readonly blank: boolean;
  readonly ended: boolean;
  /** The presenter lost access to the story. */
  readonly unavailable: boolean;
  /** One line: a revoked scene ("Access to … was removed"), the detour limit, a stale session. */
  readonly notice: string | null;
  readonly audience: AudienceStatus;
  readonly displaced: boolean;
  readonly rehearse: boolean;
  readonly busy: boolean;
}

export interface PresenterSession {
  readonly sessionId: string;
  readonly nav: () => Navigator;
  /** The element holding every scene container; the view puts it in its stage box. */
  readonly stage: HTMLElement;
  readonly rehearse: boolean;
  readonly planned?: PlannedMinutes;
  readonly detourMinutes?: Readonly<Record<string, number>>;
  snapshot(): PresenterSnapshot;
  subscribe(listener: () => void): () => void;
  /** Mounts the first scene; resolves when it is shown. */
  start(): Promise<void>;
  /** Runs one controller operation (the labels come from `nav.available`). */
  run(operation: Operation, choice?: ExploreChoice): Promise<void>;
  continue(): Promise<void>;
  back(): Promise<void>;
  return(): Promise<void>;
  explore(edgeId?: string | null): Promise<void>;
  /**
   * DG-412: one press of a pad direction or its key (`nav.move`): along the route, into a
   * detour, out of it, or the scene's link. A direction that does not exist here does nothing.
   */
  move(direction: StoryDirection): Promise<void>;
  /** Search's "Show to audience": a jump, recorded in history. */
  show(key: SceneKey): Promise<void>;
  /**
   * DG-413: a click on the navigator goes there (`navigatorMove`): a detour is entered from the
   * scene it hangs from, so Up and Right return there; anything else is a jump.
   */
  go(key: SceneKey): Promise<void>;
  /**
   * DG-370: follows a slide's scene link (`scene` the id written on the slide) as a go-to with
   * Return; a scene the session lacks does nothing.
   */
  followLink(scene: string): Promise<void>;
  /** A scene moved its own beat (`SceneSignals.beat`): mirrored, not re-applied. */
  sceneBeat(beat: number): void;
  toggleBlank(): void;
  pointer(point: PointerPoint | null): boolean;
  onPointerReset(listener: () => void): () => void;
  /** End story: the audience shows the ending card; the tab's session is cleared. */
  end(): void;
  /**
   * DG-296: the scenes shown so far, in order (append-only, in memory only): key, route and
   * detour depth, never notes or timings. Kept after End story for "Review follow-up".
   */
  coverage(): readonly CoverageEntry[];
  elapsed(): number;
  pace(): Pace | null;
  runtime(): SceneRuntime;
  /** Waits for the step queue (tests and the harness). */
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

const lostStory = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403 || status === 404;
};

export function createPresenterSession(
  options: PresenterSessionOptions,
): PresenterSession {
  const doc = options.document ?? document;
  const rehearse = Boolean(options.rehearse);
  const persist = options.persist !== false;
  const sessionId =
    options.sessionId ?? newPresentationSession(options.manifest.story);
  const account = currentStorageAccount();
  const storage = { presentationId: sessionId, account };
  let manifest = options.manifest;
  const resolvedBeats = new Map<SceneKey, number>();
  const navigationOptions = {
    resolvedBeats: (key: SceneKey) => resolvedBeats.get(key),
  };
  let nav = createNavigator(manifest, navigationOptions);
  const stage = doc.createElement("div");
  stage.dataset.slot = "present-stage-host";
  stage.className = "relative size-full";
  const containers = new Map<SceneKey, HTMLElement>();
  const container = (key: SceneKey) => {
    let el = containers.get(key);
    if (!el) {
      el = doc.createElement("section");
      el.dataset.storyStage = "";
      el.dataset.scene = key;
      el.tabIndex = -1;
      el.hidden = true;
      el.className =
        "absolute inset-0 flex flex-col overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring";
      stage.append(el);
      containers.set(key, el);
    }
    return el;
  };
  // Leave demo continues; a beat moved inside a canvas is mirrored (DG-290 `SceneSignals`).
  const signals: SceneSignals = {
    continue: () => void session.continue(),
    beat: (beat) => session.sceneBeat(beat),
  };
  const runtime = createSceneRuntime({
    manifest,
    adapterFor: (scene) => options.adapterFor(scene, signals),
    placeholderFor: options.placeholderFor,
    fallbackFor: options.fallbackFor,
    container,
    ...(options.onAdapterError
      ? { onAdapterError: options.onAdapterError }
      : {}),
  });
  const rememberBeats = (key: SceneKey) => {
    const adapter = runtime.adapterOf(key);
    if (!adapter) return;
    const count = adapter.capabilities.beats ? adapter.beats?.count() : 1;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 1)
      resolvedBeats.set(key, count);
  };

  const scenes = createPlayerStage(stage, {
    manifest: () => manifest,
    adapterOf: (key) => runtime.adapterOf(key),
  });
  /** The transition of the step whose frame is published next (sent once, with that frame). */
  let motion: ResolvedTransition | null = null;

  /** The scene shown; while a scene change plays, also the one the stage still shows. */
  const showActive = () => {
    for (const [key, el] of containers)
      el.hidden = key !== state.node && !scenes.showing(el);
  };

  const hash = storyHashOf(options.hash ?? "");
  const initialLink = hash
    ? restoreStorySession(nav, hash, storage).state
    : null;
  let deferredLink = initialLink
    ? null
    : nav.enterDeepLink(hash, { deferBeatValidation: true });
  const handed = options.initialState;
  const initialState =
    handed &&
    nav.enterDeepLink(nav.hashFor(handed)) &&
    (handed.route === null ||
      manifest.routes.some((route) => route.id === handed.route))
      ? structuredClone(handed)
      : null;
  let state: NavState =
    initialState ??
    initialLink ??
    (deferredLink ? { ...deferredLink, beat: 0 } : null) ??
    (nav.start() as NavState | null) ??
    ({
      node: manifest.scenes[0]?.id ?? "",
      beat: 0,
      route: null,
      routeIndex: null,
      stack: [],
      history: [],
      entry: "start",
    } satisfies NavState);
  let blank = persist && presentationBlank(sessionId);
  let ended = false;
  let disposed = false;
  let unavailable = false;
  let notice: string | null = state.notice?.message ?? null;
  let busy = true;
  let version = 0;
  let queue: Promise<void> = Promise.resolve();
  let starting: Promise<void> | null = null;
  let refetching = false;
  /** Scenes revoked during this session, with the title they had: the notice names them on arrival. */
  const removed = new Map<SceneKey, string>();
  const timer = createPresentTimer(options.now);
  const covered = createCoverage();
  const listeners = new Set<() => void>();
  const link: PresenterLink | null = rehearse
    ? null
    : createPresenterLink(manifest.story, sessionId, options.channel);

  const pointerResets = new Set<() => void>();
  const resetPointer = () => {
    link?.pointer(null);
    pointerResets.forEach((listener) => listener());
  };
  let snap: PresenterSnapshot;
  const changed = () => {
    version++;
    snap = {
      version,
      state,
      blank,
      ended,
      unavailable,
      notice,
      audience: link?.audience() ?? { open: false, sceneId: null },
      displaced: link?.displaced() ?? false,
      rehearse,
      busy,
    };
    listeners.forEach((l) => l());
  };
  changed();

  /** The scene whose live view is sent, and how often: once per animation frame at most. */
  let watched: SceneAdapter | null = null;
  let unwatch: (() => void) | null = null;
  let liveQueued = false;
  const win = doc.defaultView;
  const nextFrame = (run: () => void) => {
    if (win?.requestAnimationFrame) win.requestAnimationFrame(run);
    else setTimeout(run, 16);
  };
  const sendLive = () => {
    liveQueued = false;
    if (!link || blank || ended || unavailable || disposed) return;
    const view = watched?.live?.read();
    if (view) link.view(view);
  };
  const queueLive = () => {
    if (liveQueued) return;
    liveQueued = true;
    nextFrame(sendLive);
  };
  const watchLive = () => {
    if (!link || disposed) return;
    const adapter = runtime.adapterOf(state.node);
    if (adapter !== watched) {
      unwatch?.();
      watched = adapter;
      unwatch = adapter?.live?.subscribe(queueLive) ?? null;
    }
    queueLive();
  };

  const publish = () => {
    resetPointer();
    if (!link || ended || unavailable || disposed) return;
    const native = nativeFromCapture(state.restore);
    const played = motion;
    motion = null;
    link.publish({
      ...(manifest.revisionId ? { revisionId: manifest.revisionId } : {}),
      ...(manifest.publicationId
        ? { publicationId: manifest.publicationId }
        : {}),
      sceneId: state.node,
      beat: state.beat,
      ...(native ? { native } : {}),
      ...(played ? { motion: played } : {}),
      blank,
      ...(manifest.waitingScreen
        ? { waitingScreen: manifest.waitingScreen }
        : {}),
    });
    watchLive();
  };

  // A first scene or a step still entering when the presenter ended or left finishes afterwards:
  // it must not put `&present` back in an address that has moved on, nor the session End cleared.
  const writeUrl = () => {
    if (
      ended ||
      disposed ||
      unavailable ||
      currentStorageAccount() !== account ||
      !persist ||
      typeof window === "undefined"
    )
      return;
    const versionParts = (options.hash ?? "")
      .split("&")
      .slice(1)
      .filter(
        (part) =>
          part.startsWith("view=") ||
          part.startsWith("revision=") ||
          part.startsWith("launch="),
      );
    const next = [
      nav.hashFor(state),
      rehearse ? REHEARSE_PARAM : PRESENT_PARAM,
      ...versionParts,
      ...(!rehearse ? [`session=${sessionId}`] : []),
    ].join("&");
    if (window.location.hash !== next)
      window.history.replaceState(window.history.state, "", next);
    saveStorySession(nav, state, storage);
    rememberPresentationBlank(sessionId, blank, manifest.story);
  };

  /** One re-fetch per navigation at most; a revoked current scene is swapped at once. */
  const reauthorize = () => {
    if (!options.refetch || refetching || unavailable) return;
    refetching = true;
    options
      .refetch()
      .then(async (fresh) => {
        if (disposed || ended || unavailable) return;
        const applied = applyRefetchedManifest(manifest, fresh);
        if (!applied.revoked.length) return;
        scenes.finish();
        const titles = new Map(applied.revoked.map((k) => [k, nav.title(k)]));
        for (const [k, t] of titles) removed.set(k, t);
        manifest = applied.manifest;
        nav = createNavigator(manifest, navigationOptions);
        state = dropCaptures(state, applied.revoked);
        resetPointer();
        await runtime.applyManifest(manifest, applied.revoked);
        if (disposed || ended || unavailable) return;
        if (applied.revoked.includes(state.node))
          notice = `Access to ${titles.get(state.node)} was removed`;
        publish();
        changed();
      })
      .catch((error: unknown) => {
        if (!lostStory(error)) return;
        resetPointer();
        unavailable = true;
        scenes.finish();
        link?.end("unavailable");
        changed();
      })
      .finally(() => {
        refetching = false;
      });
  };

  /**
   * Queues a step planned when its turn comes (DG-442): `plan` reads the place reached by the
   * steps before it, so its operation, meaning and connection are that place's. Null: nothing
   * to do there.
   */
  const planned = (plan: () => PlannedStep | null) => {
    void session.start();
    resetPointer();
    queue = queue.then(async () => {
      if (disposed || ended || unavailable || link?.displaced()) return;
      const planStep = plan();
      if (!planStep) return;
      const { operation, meaning, edgeId, key } = planStep;
      busy = true;
      // DG-291: the busy state is shown only when the step outlasts its own task (a scene
      // still loading). Shown at once, it rendered the whole presenter view between the key
      // and the frame the audience waits for, on every step, beats included.
      const showBusy = setTimeout(changed, 0);
      const previous = state;
      const target = operation(undefined).node;
      const left = containers.get(previous.node) ?? null;
      if (target !== previous.node) scenes.prepare(left, container(target));
      try {
        state = await navigate(runtime, nav, state, operation);
      } finally {
        clearTimeout(showBusy);
      }
      if (disposed || ended || unavailable) return;
      motion = null;
      if (previous.node !== state.node) {
        if (blank) scenes.show(container(state.node));
        else
          motion = scenes.play(
            {
              from: previous.node,
              to: state.node,
              nav: meaning,
              edgeId,
              enters: sceneEnters(previous, state, meaning, key),
            },
            left,
            container(state.node),
          ).authored;
      } else if (target !== previous.node)
        scenes.cancel(left, container(target));
      rememberBeats(state.node);
      // Navigation prepares the next scene privately until the presenter resumes.
      if (blank) runtime.adapterOf(state.node)?.pause();
      else covered.record(state);
      showActive();
      notice = state.notice?.message ?? null;
      // Arriving at a scene revoked earlier in the session says so (criterion 6).
      if (!notice && removed.has(state.node))
        notice = `Access to ${removed.get(state.node)} was removed`;
      // A revoked scene left behind keeps its notice only while it is shown.
      if (previous.node === state.node && snap.notice && !notice)
        notice = snap.notice;
      busy = false;
      publish();
      writeUrl();
      changed();
      reauthorize();
    });
    return queue;
  };
  const step = (
    operation: (capture: Capture) => NavState,
    meaning: NavStep = "continue",
    edgeId: string | null = null,
  ) => planned(() => ({ operation, meaning, edgeId }));

  const find = (op: Operation["op"]) =>
    nav.available(state).find((o) => o.op === op);

  const stopAccount = onStorageAccount(() => {
    unavailable = true;
    resetPointer();
    runtime.adapterOf(state.node)?.pause();
    link?.end("unavailable");
    link?.close();
    changed();
  });

  const session: PresenterSession = {
    sessionId,
    nav: () => nav,
    stage,
    rehearse,
    planned: options.planned,
    detourMinutes: options.detourMinutes,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      if (starting) return starting;
      // Discover native beats before queued controls may choose the next scene.
      starting = queue = queue.then(async () => {
        if (disposed || ended || unavailable) return;
        await runtime.enter(state, nav.adjacent(state));
        if (disposed || ended || unavailable) return;
        rememberBeats(state.node);
        if (deferredLink) {
          // Only a loaded adapter knows the complete range of an in-slide walkthrough.
          state = restoreStorySession(nav, hash, storage).state ??
            nav.start() ?? { ...state, beat: 0 };
          deferredLink = null;
          await runtime.enter(state, nav.adjacent(state));
          if (disposed || ended || unavailable) return;
          rememberBeats(state.node);
        }
        busy = false;
        if (blank) runtime.adapterOf(state.node)?.pause();
        else covered.record(state);
        scenes.show(container(state.node));
        showActive();
        publish();
        writeUrl();
        changed();
      });
      return starting;
    },
    run(operation, choice) {
      switch (operation.op) {
        case "continue":
          return step((c) => nav.next(state, { capture: c }));
        case "explore":
          return step(
            (c) =>
              nav.explore(state, choice?.edgeId ?? operation.edgeId ?? null, {
                capture: c,
              }),
            "explore",
            choice?.edgeId ?? operation.edgeId ?? null,
          );
        case "return":
          return step((c) => nav.return(state, { capture: c }), "return");
        case "back":
          return step(() => nav.back(state), "back");
        case "goto":
          return step(
            (c) => nav.goTo(state, operation.edgeId ?? "", { capture: c }),
            "goto",
            operation.edgeId ?? null,
          );
        case "continue-main":
          return step((c) => nav.continueMain(state, { capture: c }));
        case "section-entry":
          return step((c) => nav.sectionEntry(state, { capture: c }));
        case "start-main-route":
          return step(() => nav.start() ?? state, "goto");
        case "overview":
          return queue;
      }
    },
    continue() {
      const op = find("continue");
      return op ? session.run(op) : queue;
    },
    back() {
      const op = find("back");
      return op ? session.run(op) : queue;
    },
    return() {
      const op = find("return");
      return op ? session.run(op) : queue;
    },
    explore(edgeId) {
      const op = find("explore");
      if (!op) return queue;
      const choices = op.choices ?? [];
      const choice =
        choices.find((c) => c.edgeId === edgeId) ??
        (choices.length === 1 ? choices[0] : undefined);
      return choice ? session.run(op, choice) : queue;
    },
    move(direction) {
      return planned(() => {
        const at = state;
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
      return planned(() => {
        const from = state;
        const plan = navigatorMove(nav, from, key);
        if (!plan) return null;
        return {
          operation: (c) =>
            navigatorMove(nav, from, key, { capture: c })?.state ?? from,
          meaning: plan.meaning,
          edgeId: plan.edgeId,
        };
      });
    },
    show(key) {
      return step((c) => nav.jump(state, key, { capture: c }), "goto");
    },
    followLink(scene) {
      const from = state.node;
      const key = nav.linkTarget(from, scene);
      if (!key) return queue;
      const edge = manifest.connections.find(
        (c) => c.derived === "link" && c.from === from && c.to === key,
      );
      return step(
        (c) => nav.followLink(state, key, { capture: c }),
        "goto",
        edge?.id ?? null,
      );
    },
    sceneBeat(beat) {
      if (disposed || ended || unavailable || beat === state.beat) return;
      state = { ...state, beat };
      publish();
      writeUrl();
      changed();
    },
    pointer(point) {
      if (
        point &&
        (busy || blank || ended || unavailable || disposed || link?.displaced())
      )
        return false;
      link?.pointer(point);
      return true;
    },
    onPointerReset(listener) {
      pointerResets.add(listener);
      return () => void pointerResets.delete(listener);
    },
    toggleBlank() {
      if (disposed || ended || unavailable) return;
      blank = !blank;
      if (blank) scenes.finish();
      // Waiting pauses both views; resuming reveals the prepared scene without autoplay.
      if (blank) runtime.adapterOf(state.node)?.pause();
      else covered.record(state);
      publish();
      writeUrl();
      changed();
    },
    end() {
      if (ended) return;
      resetPointer();
      ended = true;
      scenes.finish();
      blank = false;
      link?.end("ended");
      runtime.adapterOf(state.node)?.pause();
      clearStorySession(manifest.story, storage);
      forgetPresentationSession(sessionId);
      changed();
    },
    coverage: () => covered.list(),
    elapsed: () => timer.elapsed(),
    pace() {
      const route = manifest.routes.find((r) => r.id === state.route);
      return paceAt(
        route?.stops ?? [],
        state.routeIndex,
        options.planned,
        timer.elapsed(),
      );
    },
    runtime: () => runtime,
    idle: () => queue,
    dispose() {
      unbindLinks();
      resetPointer();
      pointerResets.clear();
      scenes.finish();
      disposed = true;
      unwatch?.();
      unwatch = null;
      watched = null;
      stopAccount();
      link?.close();
      runtime.dispose();
      listeners.clear();
    },
  };

  const unbindLinks = bindSlideLinks(stage, {
    scene: (id) => void session.followLink(id),
  });

  if (link) {
    link.onChange(() => {
      if (link.displaced()) resetPointer();
      changed();
    });
    // The audience window's keys are the presenter's (DG-412): the arrows press the pad.
    link.onKey((op: ForwardedOp) => {
      if (op === "blank") session.toggleBlank();
      else void session.move(FORWARDED_MOVE[op]);
    });
  }
  return session;
}
