/**
 * The Present timer and pace (DG-291 scope 5): elapsed time since Present started, the planned
 * minutes per route stop when the author wrote them (DG-287 envelope), and how far ahead or
 * behind the presenter is. Kept in the tab only (S16): nothing here stores or sends anything.
 * Pure arithmetic over milliseconds; the view ticks it once a second (also under reduced
 * motion: a clock is not motion).
 */

/** `m:ss`, or `h:mm:ss` from one hour; negative input counts as 0. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Planned minutes per route stop (a scene key or a linked-section instance key). */
export type PlannedMinutes = Readonly<Record<string, number>>;

export type PaceKind = "ahead" | "behind" | "on-time";

export interface Pace {
  readonly kind: PaceKind;
  /** How far ahead or behind, in ms (0 on time). */
  readonly by: number;
  /** Planned ms for the stops before the current one. */
  readonly plannedBefore: number;
  /** Planned ms up to and including the current stop. */
  readonly plannedThrough: number;
}

const minutes = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value * 60_000
    : 0;

/**
 * The pace at a route stop: ahead when less time has passed than the stops before it were
 * planned to take, behind when more has passed than the stops up to and including it were
 * planned to take, else on time. Null when the route has no planned time at all.
 */
export function paceAt(
  stops: readonly string[],
  stopIndex: number | null,
  planned: PlannedMinutes | undefined,
  elapsed: number,
): Pace | null {
  if (!planned || stopIndex === null || stopIndex < 0) return null;
  if (!stops.some((stop) => minutes(planned[stop]) > 0)) return null;
  let before = 0;
  for (let i = 0; i < Math.min(stopIndex, stops.length); i++)
    before += minutes(planned[stops[i] as string]);
  const through = before + minutes(planned[stops[stopIndex] as string]);
  if (elapsed < before)
    return {
      kind: "ahead",
      by: before - elapsed,
      plannedBefore: before,
      plannedThrough: through,
    };
  if (elapsed > through)
    return {
      kind: "behind",
      by: elapsed - through,
      plannedBefore: before,
      plannedThrough: through,
    };
  return {
    kind: "on-time",
    by: 0,
    plannedBefore: before,
    plannedThrough: through,
  };
}

/** The pace line the presenter view shows: "Ahead by 1:05", "Behind by 0:40", "On time". */
export function paceLabel(pace: Pace | null): string | null {
  if (!pace) return null;
  if (pace.kind === "on-time") return "On time";
  return `${pace.kind === "ahead" ? "Ahead" : "Behind"} by ${formatClock(pace.by)}`;
}

export interface PresentTimer {
  /** ms since `start`. */
  elapsed(): number;
}

/** Starts the clock now; `now` is injectable for tests. */
export function createPresentTimer(
  now: () => number = () => Date.now(),
): PresentTimer {
  const started = now();
  return { elapsed: () => Math.max(0, now() - started) };
}
