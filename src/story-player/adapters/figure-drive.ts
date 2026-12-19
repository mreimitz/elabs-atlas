/**
 * DG-475 milestone 2: an illustration scene's beats drive its live figure (the host contract,
 * `src/illustration/live/runtime.d.mts` `LiveFigureHandle`). The canvas scene adapter
 * (`canvas-scene.tsx`) owns one drive per scene; the figure node's live figure
 * (`use-live-figure.ts`) attaches to it through `LiveFigureDriveContext` while it runs.
 *
 * - Targets: the manifest's `beatFigures`, one per beat. A beat that names no figure keeps the
 *   figure where the last earlier figure beat left it, its progress and its state (progress 0
 *   when none came before) (`figureBeatTargets`).
 * - Moves: one beat forward tweens the progress from the value shown to the beat's, about
 *   600 ms on animation frames, then names the state. Going back, a restore, a deep link, a
 *   jump of more than one beat, the first beat shown after entering the stage, and every move
 *   under reduced motion settle at once (`figureMove`).
 * - A beat's state: `progress(target)` first, then `state(part, name)`, which holds the part in
 *   that state whatever the progress (`name: null` holds it at rest); a beat without a state
 *   lets go of every part an earlier beat held (`release(part)`), which follows the progress
 *   again.
 * - Stage: off stage no live figure runs (the node disposes it and its still shows); entering
 *   again mounts it, and the drive settles the new figure at the beat's value as it attaches.
 *
 * - Read-only signal: the host element a figure attaches with carries the drive's value while it
 *   is driven, `data-figure-progress` (the progress shown, set on every tween frame) and
 *   `data-figure-state` (the held parts as `part:name`, `part:rest` for the rest pose, space
 *   separated; absent when none is held). Both go when the figure is let go. Nothing reads them
 *   back; the hosted walk (`storyFigureWalk`) does.
 *
 * The drive copies nothing of the figure: it names progress values and the part ids and state
 * names the manifest carries, which the server checked against the figure model.
 */
import type { BeatFigure } from "../manifest";
import type { LiveFigureHandle } from "../../illustration/live/runtime.mjs";
import type { LiveFigureDrive } from "../../nodes/illustration/use-live-figure";

/** How long one forward beat's progress tween runs. */
export const FIGURE_TWEEN_MS = 600;

/** Where the figure stands at one beat. */
export interface FigureTarget {
  readonly progress: number;
  readonly state: {
    readonly part: string;
    readonly name: string | null;
  } | null;
}

const REST: FigureTarget = { progress: 0, state: null };

const unit = (value: number) =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/**
 * The figure's target at each of `count` beats. A null entry (or one past the list) carries the
 * last earlier figure beat forward; before any, the figure stands at progress 0.
 */
export function figureBeatTargets(
  beatFigures: readonly (BeatFigure | null)[],
  count: number = beatFigures.length,
): FigureTarget[] {
  const out: FigureTarget[] = [];
  let last = REST;
  for (let index = 0; index < Math.max(1, count); index++) {
    const figure = beatFigures[index];
    if (figure)
      last = {
        progress: unit(figure.progress),
        state: figure.state
          ? { part: figure.state.part, name: figure.state.name }
          : null,
      };
    out.push(last);
  }
  return out;
}

/**
 * How a move from beat `from` to beat `to` shows: `tween` only for one beat forward, on a stage
 * already showing `from`, with motion on; every other move settles at once.
 */
export function figureMove(
  from: number,
  to: number,
  { entering, reduced }: { entering: boolean; reduced: boolean },
): "tween" | "settle" {
  return !entering && !reduced && to === from + 1 ? "tween" : "settle";
}

/** Ease in and out (cubic), 0..1 onto 0..1. */
function ease(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** The progress `elapsed` ms into a tween from `from` to `to` lasting `duration` ms. */
export function tweenProgress(
  from: number,
  to: number,
  elapsed: number,
  duration: number = FIGURE_TWEEN_MS,
): number {
  if (!(duration > 0) || !(elapsed < duration)) return to;
  if (!(elapsed > 0)) return from;
  return from + (to - from) * ease(elapsed / duration);
}

/** What the drive moves: a live figure's host contract. */
export type DrivenFigure = Pick<
  LiveFigureHandle,
  "progress" | "state" | "release"
>;

export interface FigureDriveClock {
  request(callback: () => void): number;
  cancel(id: number): void;
  now(): number;
}

const defaultClock = (): FigureDriveClock => ({
  request: (callback) =>
    typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(() => callback())
      : (setTimeout(callback, 16) as unknown as number),
  cancel: (id) =>
    typeof cancelAnimationFrame === "function"
      ? cancelAnimationFrame(id)
      : clearTimeout(id),
  now: () =>
    typeof performance !== "undefined" ? performance.now() : Date.now(),
});

/** A scene's figure drive: the stage the live figure needs, and the beat's target. */
export interface FigureDrive extends LiveFigureDrive {
  /** Shows `target` on every attached figure, tweened or at once; null drives nothing. */
  show(target: FigureTarget | null, move: "tween" | "settle"): void;
  /** On stage a live figure may run; off stage it is disposed and its still shows. */
  setStage(on: boolean): void;
  /** The progress the figure shows (or will show once one attaches); null when not driven. */
  shown(): number | null;
  /** True while a tween runs. */
  tweening(): boolean;
  /** Ends any tween and lets every figure go (the scene is disposed). */
  dispose(): void;
}

/** The value `data-figure-progress` shows: at most four decimals. */
export function figureProgressMark(t: number): string {
  return String(Number(t.toFixed(4)));
}

/** The value `data-figure-state` shows for the held parts, or null when none is held. */
export function figureStateMark(
  held: ReadonlyMap<string, string | null>,
): string | null {
  if (held.size === 0) return null;
  return [...held].map(([part, name]) => `${part}:${name ?? "rest"}`).join(" ");
}

const PROGRESS_MARK = "data-figure-progress";
const STATE_MARK = "data-figure-state";

export function createFigureDrive(
  clock: FigureDriveClock = defaultClock(),
): FigureDrive {
  const figures = new Set<DrivenFigure>();
  /** The elements of attached figures that carry the drive's value (read-only signal). */
  const hosts = new Map<DrivenFigure, HTMLElement>();
  const listeners = new Set<() => void>();
  let stage = true;
  let target: FigureTarget | null = null;
  let shownAt: number | null = null;
  /** The parts a beat put in a state (null: rest), which the drive holds until a beat lets go. */
  const held = new Map<string, string | null>();
  let frame: number | null = null;

  const stop = () => {
    if (frame !== null) clock.cancel(frame);
    frame = null;
  };

  const markProgress = (host: HTMLElement, t: number) =>
    host.setAttribute(PROGRESS_MARK, figureProgressMark(t));
  const markState = (host: HTMLElement) => {
    const mark = figureStateMark(held);
    if (mark === null) host.removeAttribute(STATE_MARK);
    else host.setAttribute(STATE_MARK, mark);
  };
  const unmark = (host: HTMLElement) => {
    host.removeAttribute(PROGRESS_MARK);
    host.removeAttribute(STATE_MARK);
  };

  const progressAll = (t: number) => {
    shownAt = t;
    for (const figure of figures) figure.progress(t);
    for (const host of hosts.values()) markProgress(host, t);
  };

  /** The target's state on every figure, after its progress; other held parts let go. */
  const stateAll = (next: FigureTarget) => {
    for (const part of [...held.keys()]) {
      if (next.state?.part === part) continue;
      held.delete(part);
      for (const figure of figures) figure.release(part);
    }
    if (next.state) {
      const { part, name } = next.state;
      held.set(part, name);
      for (const figure of figures) figure.state(part, name);
    }
    for (const host of hosts.values()) markState(host);
  };

  const settle = (next: FigureTarget) => {
    stop();
    progressAll(next.progress);
    stateAll(next);
  };

  const drive: FigureDrive = {
    onStage: () => stage,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    attach(handle, host) {
      figures.add(handle);
      if (host) hosts.set(handle, host);
      if (target) {
        // A figure mounted (again): at the value shown (a running tween moves it on from
        // there), then the states the drive holds. Progress first: a state named before the
        // drive starts is not carried in.
        const at = shownAt ?? target.progress;
        handle.progress(at);
        for (const [part, name] of held) handle.state(part, name);
        if (host) {
          markProgress(host, at);
          markState(host);
        }
      }
      return () => {
        figures.delete(handle);
        const mine = hosts.get(handle);
        hosts.delete(handle);
        if (mine) unmark(mine);
      };
    },

    show(next, move) {
      target = next;
      if (!next) {
        stop();
        return;
      }
      const from = shownAt;
      if (
        move === "settle" ||
        from === null ||
        figures.size === 0 ||
        from === next.progress
      ) {
        settle(next);
        return;
      }
      stop();
      const start = clock.now();
      const step = () => {
        frame = null;
        if (target !== next) return;
        const elapsed = clock.now() - start;
        if (elapsed >= FIGURE_TWEEN_MS) {
          settle(next);
          return;
        }
        progressAll(tweenProgress(from, next.progress, elapsed));
        frame = clock.request(step);
      };
      frame = clock.request(step);
    },

    setStage(on) {
      if (on === stage) return;
      stage = on;
      if (!on && target) {
        // Leaving mid-tween: the figure comes back settled at the beat.
        stop();
        shownAt = target.progress;
      }
      for (const listener of [...listeners]) listener();
    },

    shown: () => shownAt,

    tweening: () => frame !== null,

    dispose() {
      stop();
      for (const host of hosts.values()) unmark(host);
      hosts.clear();
      figures.clear();
      listeners.clear();
      held.clear();
    },
  };
  return drive;
}
