/**
 * DG-371 (RS-32 autoplay contract sections 2 and 3, owner decisions 2026-11-24): plays a story
 * by itself over a presenter session opened without a channel (`rehearse`) and without writing
 * the address or the tab's session (`persist: false`).
 *
 * Each press shows for its share of the scene's seconds (`timing.ts`); when it runs out the
 * controller presses Continue. It never takes a detour or a go-to. After the route's last stop
 * it stops there (`ended`), or with `loop` starts again at the route's first stop. The visitor's
 * own steps (the arrows) start the timer again for the press reached; pause keeps the time
 * left and resume plays it out. A hidden tab keeps its timer: nothing else pauses it.
 *
 * React-free; the clock is injectable for tests.
 */
import type { StoryManifest } from "../manifest";
import type { Navigator, NavState } from "../navigation";
import type { PresenterSession } from "../present/presenter-session";
import { pressMilliseconds, sceneSeconds } from "./timing";

export type AutoplayStatus = "starting" | "playing" | "paused" | "ended";

export interface AutoplaySnapshot {
  readonly status: AutoplayStatus;
  /** The current press's whole time, in milliseconds. */
  readonly pressMs: number;
  /** What is left of it when the snapshot was taken (paused: what resume plays out). */
  readonly remainingMs: number;
  /** Counts every timer (re)start, so a view restarts its progress line. */
  readonly run: number;
}

export interface AutoplayClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AutoplayOptions {
  readonly session: PresenterSession;
  readonly manifest: StoryManifest;
  /** `&autoplay=loop`: after the last stop, start again at the route's first stop. */
  readonly loop?: boolean;
  readonly clock?: AutoplayClock;
}

export interface AutoplayController {
  snapshot(): AutoplaySnapshot;
  subscribe(listener: () => void): () => void;
  /** Starts the session and the first press's timer. */
  start(): Promise<void>;
  pause(): void;
  resume(): void;
  toggle(): void;
  /** One press forward or back; the timer starts again for the press reached. */
  step(direction: "next" | "back"): Promise<void>;
  dispose(): void;
}

const systemClock: AutoplayClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Where autoplay starts: the address's scene (`#story/<id>/<scene>`, at its entry) on the
 * address's route (`&route=<id>`, else the default route), or that route's first stop. Null for
 * a story with neither.
 */
export function autoplayStartState(
  nav: Navigator,
  hash: string,
): NavState | null {
  const [head = "", ...parts] = hash.split("&");
  const named = parts.find((part) => part.startsWith("route="));
  const routeId = named ? decodeURIComponent(named.slice("route=".length)) : "";
  const base = (routeId ? nav.start(routeId) : null) ?? nav.start();
  const deep = nav.enterDeepLink(head, { deferBeatValidation: true });
  if (!deep) return base;
  if (!base) return { ...deep, beat: 0 };
  return {
    ...nav.jump(base, deep.node),
    beat: 0,
    history: [],
    entry: "deep-link",
  };
}

const placeOf = (state: NavState) =>
  `${state.node}\u0000${state.beat}\u0000${state.stack.length}`;

export function createAutoplayController(
  options: AutoplayOptions,
): AutoplayController {
  const { session, manifest } = options;
  const clock = options.clock ?? systemClock;
  const listeners = new Set<() => void>();
  let status: AutoplayStatus = "starting";
  let pressMs = 0;
  let remainingMs = 0;
  let deadline = 0;
  let run = 0;
  let timer: unknown = null;
  let armedAt: string | null = null;
  let acting = false;
  let disposed = false;
  let snap: AutoplaySnapshot = { status, pressMs, remainingMs, run };

  const publish = () => {
    snap = { status, pressMs, remainingMs, run };
    for (const listener of listeners) listener();
  };
  const clear = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  const pressOf = (state: NavState) => {
    const scene = manifest.scenes.find((entry) => entry.id === state.node) as
      { duration?: unknown } | undefined;
    const seconds = sceneSeconds(scene, manifest.defaults);
    return pressMilliseconds(seconds, session.nav().beatsOf(state.node));
  };
  const stopped = () => {
    const shown = session.snapshot();
    return shown.ended || shown.unavailable;
  };
  const schedule = (ms: number) => {
    clear();
    deadline = clock.now() + ms;
    timer = clock.setTimeout(() => {
      timer = null;
      void expire();
    }, ms);
  };
  /** The timer starts again, in full, for the press the session shows now. */
  const arm = () => {
    if (disposed) return;
    clear();
    if (stopped()) {
      status = "ended";
      armedAt = null;
      remainingMs = 0;
      publish();
      return;
    }
    const state = session.snapshot().state;
    armedAt = placeOf(state);
    pressMs = pressOf(state);
    remainingMs = pressMs;
    run += 1;
    if (status !== "paused") {
      status = "playing";
      schedule(pressMs);
    }
    publish();
  };
  const act = async (action: () => Promise<void>) => {
    acting = true;
    try {
      await action();
    } finally {
      acting = false;
    }
  };
  const expire = async () => {
    if (disposed || status !== "playing") return;
    const state = session.snapshot().state;
    const nav = session.nav();
    const next = nav.successor(state);
    if (next.kind === "end") {
      const first = options.loop
        ? (nav.start(state.route ?? undefined) ?? nav.start())
        : null;
      if (!first) {
        status = "ended";
        remainingMs = 0;
        publish();
        return;
      }
      await act(() => session.show(first.node));
    } else {
      const before = placeOf(state);
      await act(() => session.continue());
      // Continue found nothing to do (a scene without a way on): the story stops here.
      if (!disposed && placeOf(session.snapshot().state) === before) {
        status = "ended";
        remainingMs = 0;
        publish();
        return;
      }
    }
    arm();
  };

  const unsubscribe = session.subscribe(() => {
    if (disposed || acting || status === "starting" || status === "ended")
      return;
    const shown = session.snapshot();
    if (shown.busy) return;
    // A step the session took by itself (a demo's Leave demo, a canvas beat): time it afresh.
    if (stopped() || placeOf(shown.state) !== armedAt) arm();
  });

  const controller: AutoplayController = {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async start() {
      await session.start();
      if (disposed) return;
      status = "playing";
      arm();
    },
    pause() {
      if (status !== "playing") return;
      remainingMs = Math.max(0, deadline - clock.now());
      clear();
      status = "paused";
      publish();
    },
    resume() {
      if (status !== "paused") return;
      status = "playing";
      schedule(remainingMs);
      publish();
    },
    toggle() {
      if (status === "playing") controller.pause();
      else if (status === "paused") controller.resume();
    },
    async step(direction) {
      if (disposed || status === "starting") return;
      clear();
      await act(() =>
        direction === "next" ? session.continue() : session.back(),
      );
      if (disposed) return;
      // Stepping back from the end plays again from there.
      if (status === "ended" && !stopped()) status = "playing";
      arm();
    },
    dispose() {
      disposed = true;
      clear();
      unsubscribe();
      listeners.clear();
    },
  };
  return controller;
}
