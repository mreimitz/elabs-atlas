import type {
  FlowAnimation,
  FlowDirection,
  FlowFrequency,
  FlowKind,
} from "../edges/data-flow-edge-data";

/**
 * DG-243 (owner decision 2026-10-25): a flow's motion is a short gradient beam along its thin
 * line, never a sprite. `pulse` sends one beam now and then; `continuous` keeps a steady, softly
 * pulsing stream; `none` is still. Only `data` flows move by default.
 */
export type FlowMotionStyle = Exclude<FlowAnimation, "none">;

export interface FlowMotion {
  animation: FlowAnimation;
  frequency: FlowFrequency;
}

export interface FlowMotionInput {
  kind?: FlowKind;
  schedule?: string;
  animation?: FlowAnimation;
  frequency?: FlowFrequency;
  /**
   * An edge object's own `animated` (React Flow). The dialect's `animated` alias arrives as
   * `animation`; the compiled flow's `animated` (false unless written) is never read here.
   */
  edgeAnimated?: boolean;
}

/** The theme accent the beam is painted in; it fades to transparent towards the tail. */
export const BEAM_COLOR = "var(--primary)";

/**
 * DG-243 (owner decision 2026-10-25): with no beam (paused, reduced motion, a still export) a
 * flow that would move draws its whole line in the beam's accent instead; a still flow stays
 * gray. A selected flow keeps the selection look and a muted one (DG-231) stays muted. The
 * canvas does this in `index.css` (keyed on the same selector); `stillFlows` does it for an export.
 */
export const STILL_MOVING_FLOW =
  '[data-slot="data-flow-edge"][data-motion]:not([data-muted])';

/** Paint every moving flow under `root` in the accent, for a picture with no beams. */
export function stillFlows(root: ParentNode): void {
  for (const path of root.querySelectorAll<SVGElement>(STILL_MOVING_FLOW))
    path.style.stroke = BEAM_COLOR;
}

/** `schedule` stays free text; its leading words pick a frequency, anything else is medium. */
export function scheduleFrequency(schedule = ""): FlowFrequency {
  const value = schedule.trim().toLowerCase();
  if (/^(real[- ]?time|stream)/.test(value)) return "fast";
  if (/^(hourly|every hour)/.test(value)) return "medium";
  if (/^(nightly|daily|batch)/.test(value)) return "slow";
  return "medium";
}

/** What a flow draws: the authored style, else `pulse` for data and `none` for every other kind. */
export function resolveFlowMotion({
  kind = "data",
  schedule,
  animation,
  frequency,
  edgeAnimated,
}: FlowMotionInput): FlowMotion {
  return {
    animation:
      animation ??
      (edgeAnimated ? "continuous" : kind === "data" ? "pulse" : "none"),
    frequency: frequency ?? scheduleFrequency(schedule),
  };
}

/** The attributes `DataFlowEdge` writes on its path and the engine reads (`data-motion` absent: still). */
export function flowMotionAttributes(input: FlowMotionInput): {
  "data-motion"?: FlowMotionStyle;
  "data-frequency"?: FlowFrequency;
} {
  const motion = resolveFlowMotion(input);
  return motion.animation === "none"
    ? {}
    : {
        "data-motion": motion.animation,
        "data-frequency": motion.frequency,
      };
}

/**
 * Timing, normalised to the path (the reference's `pathLength="1"`): a beam crosses every flow
 * in the same time whatever its length, so a long route never crawls and a short one never darts.
 */
export const TRAVEL_MS: Readonly<Record<FlowFrequency, number>> = {
  slow: 2400,
  medium: 1900,
  fast: 1400,
};
/** `pulse`: one beam per interval (per direction). */
export const PULSE_INTERVAL_MS: Readonly<Record<FlowFrequency, number>> = {
  slow: 7000,
  medium: 3600,
  fast: 1800,
};
/** `continuous`: beams on the path at once (per direction), evenly spaced. */
export const STREAM_BEAMS: Readonly<Record<FlowFrequency, number>> = {
  slow: 2,
  medium: 3,
  fast: 4,
};
export const PULSE_ALPHA = 0.95;
/** A continuous stream is softer than a pulse and breathes between these two. */
export const STREAM_ALPHA = { low: 0.35, high: 0.7 } as const;
export const STREAM_BREATH_MS = 2400;
/** Beam length in flow px, bounded to a share of the path so a short flow still reads as a line. */
export const BEAM_LENGTH = 56;
export const BEAM_FRACTION = { min: 0.12, max: 0.45 } as const;
/** Beams one track may draw in a frame: continuous fast, both directions. */
export const MAX_BEAMS_PER_TRACK = STREAM_BEAMS.fast * 2;
export const MAX_PARTICLE_EDGES = 240;
/** Floats per beam in a draw plan: tail and head as path fractions (0 = `from`), then alpha. */
export const BEAM_STRIDE = 3;

export interface BeamTrack {
  animation: FlowMotionStyle;
  frequency: FlowFrequency;
  direction: FlowDirection;
  length: number;
  /** A per-flow offset in ms so equal flows do not fire in step. */
  offset: number;
}

/** Deterministic per-flow stagger from its id. */
export function beamOffset(id: string, period: number): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % Math.max(1, Math.round(period));
}

/** The period a track's stagger is drawn from. */
export function beamPeriod(
  animation: FlowMotionStyle,
  frequency: FlowFrequency,
): number {
  return animation === "pulse"
    ? PULSE_INTERVAL_MS[frequency]
    : TRAVEL_MS[frequency];
}

/**
 * The beams of one track at `time` (ms), written into `out` (tail, head, alpha per beam, as
 * fractions of the path from its `from` end) without allocating. The head leads in the flow's
 * direction: `back` travels from `to` to `from`, `both` sends beams each way. Returns the count.
 */
export function beamPlan(
  track: BeamTrack,
  time: number,
  out: Float32Array,
): number {
  if (!(track.length > 0)) return 0;
  const travel = TRAVEL_MS[track.frequency];
  const span = Math.min(
    BEAM_FRACTION.max,
    Math.max(BEAM_FRACTION.min, BEAM_LENGTH / track.length),
  );
  const directions = track.direction === "both" ? 2 : 1;
  const t = time + track.offset;
  let count = 0;
  for (let d = 0; d < directions; d++) {
    const reverse = (track.direction === "back") !== (d === 1);
    if (track.animation === "pulse") {
      const interval = PULSE_INTERVAL_MS[track.frequency];
      // The return beam of `both` leaves half an interval later.
      const age = mod(t - (d * interval) / 2, interval);
      if (age < travel)
        count = emitBeam(out, count, span, age / travel, reverse, PULSE_ALPHA);
    } else {
      const beams = STREAM_BEAMS[track.frequency];
      const breath =
        0.5 -
        0.5 *
          Math.cos((2 * Math.PI * mod(t, STREAM_BREATH_MS)) / STREAM_BREATH_MS);
      const alpha =
        STREAM_ALPHA.low + (STREAM_ALPHA.high - STREAM_ALPHA.low) * breath;
      for (let k = 0; k < beams; k++) {
        const progress = mod(t / travel + k / beams + d / (2 * beams), 1);
        count = emitBeam(out, count, span, progress, reverse, alpha);
      }
    }
  }
  return count;
}

/**
 * Write one beam at `progress` into `out` after the `count` already there; returns the new
 * count. Module level so `beamPlan` allocates nothing per track per frame.
 */
function emitBeam(
  out: Float32Array,
  count: number,
  span: number,
  progress: number,
  reverse: boolean,
  alpha: number,
): number {
  // The head runs from the start to past the end, so the tail leaves the line too.
  const head = progress * (1 + span);
  const tail = head - span;
  const from = Math.max(0, tail),
    to = Math.min(1, head);
  if (to <= from || count * BEAM_STRIDE + 2 >= out.length) return count;
  const at = count * BEAM_STRIDE;
  out[at] = reverse ? 1 - tail : tail;
  out[at + 1] = reverse ? 1 - head : head;
  out[at + 2] = alpha;
  return count + 1;
}

function mod(value: number, by: number): number {
  return ((value % by) + by) % by;
}
