/**
 * DG-472 milestone 4: the named frames of a figure model (RS-15 live figure engine concept,
 * "MCP": frames of the kit still at named assembly positions and states, so a client without a
 * browser can check motion). `deriveFrames` derives the still (`deriveStill`) and four frames
 * from the same parts: `assembly-25`, `assembly-50` and `assembly-75`, the assembly timeline at
 * 25, 50 and 75 % of its length, and `click`, the hero in its click state. Frames are derived
 * views, never stored illustration assets. Everything here is pure and deterministic: no file,
 * no clock, no random number, no GPU and no DOM; the same model gives the same bytes.
 *
 * Lead decisions for milestone 4 (settled):
 * - `intro: stack`. The assembly order is model order with the hero, or every member of the
 *   hero family, moved last (family members in model order). Each part travels 20 % of the
 *   object's largest rest extent (model units) along its `mounts.from` direction; the first
 *   part, which has no mount, arrives from `up`. A travel takes 600 ms on an ease-out cubic,
 *   and the parts start 150 ms apart; if the total would exceed 2000 ms, the step shrinks so
 *   the total is 2000 ms. A part whose start time is reached (time >= start) is drawn at its
 *   remaining offset (the full offset at its start); a part not yet started is not drawn.
 *   Frame n is the timeline at n % of the total.
 * - `intro: draw`. No dash or animation attribute: a part is drawn, at rest, once its start
 *   time is reached (the same start times, no travel).
 * - `intro: none`. Every assembly frame equals the still.
 * - `click`. Every part at rest and the hero (each family member) in the state its
 *   `on.click` names (`to`, or the bare state name), a turn drawn through the kit's
 *   `turnSolid`. A hero without a click gives no click frame; the result says so in `omitted`.
 * - Every frame is drawn into the still's plate (`render`'s `plate: still.meta`), so it lines
 *   up with the still; a frame without the hero is drawn `heroless`. The still is unchanged.
 * - Frames pass the SVG contract and carry, for each part they draw, the still's `data-part`
 *   id. They need not pass the audits: a frame drawn into the still's plate is not centred on
 *   it, and a part in motion may meet another.
 *
 * Two readings of this module where the decisions are silent, each named so a reviewer can
 * change it: a part mounted on the hero moves last with it (in model order), so no part is ever
 * drawn before the part it mounts on; and in the click frame the parts mounted on the hero take
 * its pose, as the still's plate fit already assumes. A travelling part's offset is its own,
 * not added to its parent's remaining offset.
 */
import {
  deriveStill,
  drawFigure,
  figureContext,
  figureParts,
  figureSolids,
} from "./derive.mjs";

/** The named frames, in order. */
export const FRAME_NAMES = Object.freeze([
  "assembly-25",
  "assembly-50",
  "assembly-75",
  "click",
]);

/** The assembly timeline's constants (lead decision for milestone 4). */
export const ASSEMBLY = Object.freeze({
  /** A part's travel: this share of the object's largest rest extent. */
  travel: 0.2,
  /** One part's travel, ms. */
  duration: 600,
  /** The start of one part after the one before it, ms, unless the total is too long. */
  step: 150,
  /** The longest timeline, ms. */
  total: 2000,
});

/** The assembly positions of the named assembly frames, as shares of the timeline. */
const POSITIONS = Object.freeze([
  ["assembly-25", 0.25],
  ["assembly-50", 0.5],
  ["assembly-75", 0.75],
]);

const FROM = Object.freeze({
  up: [0, 0, 1],
  front: [0, 1, 0],
  side: [1, 0, 0],
});

/** Ease-out cubic of p in [0, 1]. */
const easeOut = (p) => 1 - (1 - p) ** 3;

/** The assembly timeline of a prepared figure (see `assemblyTimeline`). */
function timeline(ctx) {
  const { figure, heroIds, carried, object } = ctx;
  const late = new Set([...heroIds].flatMap(carried));
  const ordered = [
    ...figure.parts.filter((p) => !late.has(p.id)),
    ...figure.parts.filter((p) => late.has(p.id)),
  ];
  const n = ordered.length;
  const { duration, total: longest } = ASSEMBLY;
  const step =
    n > 1 && (n - 1) * ASSEMBLY.step + duration > longest
      ? (longest - duration) / (n - 1)
      : ASSEMBLY.step;
  const extent = Math.max(
    object[3] - object[0],
    object[4] - object[1],
    object[5] - object[2],
  );
  const distance = ASSEMBLY.travel * extent;
  const order = ordered.map((p, i) => {
    const from = p.mounts?.from ?? "up";
    return {
      id: p.id,
      start: i * step,
      from: [...(typeof from === "string" ? FROM[from] : from)],
    };
  });
  return {
    intro: figure.intro,
    order,
    step,
    duration,
    total: (n - 1) * step + duration,
    distance,
  };
}

/**
 * The assembly timeline of figure body `figure`: `{ ok: true, findings: [], intro, order,
 * step, duration, total, distance }`, `order` each part's `{ id, start, from }` in assembly
 * order (start in ms, `from` the unit direction it arrives from), `distance` the travel in
 * model units; or `{ ok: false, findings }` as `deriveStill` refuses the model.
 */
export function assemblyTimeline(figure) {
  const ctx = figureContext(figure);
  if (!ctx.ok) return { ok: false, findings: ctx.findings };
  return { ok: true, findings: [], ...timeline(ctx) };
}

/**
 * Where each part is at `time` ms on a figure's timeline `line`: the parts started, each
 * `{ id, offset }` with its remaining offset in model units ([0, 0, 0] at rest), in assembly
 * order.
 */
function placesAt(line, time) {
  const out = [];
  for (const { id, start, from } of line.order) {
    if (line.intro !== "none" && time < start) continue;
    let left = 0;
    if (line.intro === "stack") {
      const p = Math.min(1, Math.max(0, (time - start) / line.duration));
      left = (1 - easeOut(p)) * line.distance;
    }
    out.push({ id, offset: from.map((v) => (left ? v * left : 0)) });
  }
  return out;
}

/** A frame drawn into the still's plate from `places` ({ id, move?, turn? } per drawn part). */
function drawPlaces(ctx, still, places, { title, hero, source, what }) {
  const solidsOf = new Map(
    places.map(({ id, move, turn }) => [
      id,
      figureSolids(ctx, id, { move, turn }),
    ]),
  );
  const drawn = places.map((p) => p.id);
  const heroless = !drawn.some((id) => ctx.heroIds.has(id));
  const { parts, lineTones } = figureParts(ctx, { drawn, solidsOf });
  return drawFigure(ctx, parts, lineTones, {
    title,
    ...(heroless ? {} : { hero }),
    source,
    plate: still.meta,
    heroless,
    what,
  });
}

/** The assembly frame at `share` of a prepared figure's timeline. */
function assemblyFrame(ctx, still, line, name, share, options) {
  const time = share * line.total;
  const places = placesAt(line, time);
  const out = drawPlaces(
    ctx,
    still,
    places.map(({ id, offset }) => ({
      id,
      ...(offset.some((v) => v !== 0) ? { move: offset } : {}),
    })),
    { ...options, what: `frame ${name ?? `at ${share}`}` },
  );
  if (!out.ok) return out;
  return {
    ok: true,
    findings: [],
    frame: {
      name,
      at: share,
      time,
      parts: places,
      svg: out.svg,
      meta: out.meta,
    },
  };
}

/** The state a hero part's click selects, or null. */
function clickState(p) {
  const click = p.on?.click;
  if (click == null) return null;
  return typeof click === "string" ? click : (click.to ?? null);
}

/** The click frame of a prepared figure, or the reason there is none. */
function clickFrame(ctx, still, options) {
  const { figure, index, heroIds, carried } = ctx;
  const heroes = figure.parts.filter((p) => heroIds.has(p.id));
  const pose = new Map();
  const states = new Map();
  for (const h of heroes) {
    const name = clickState(h);
    if (name === null)
      return {
        ok: true,
        findings: [],
        omitted: {
          name: "click",
          reason: `the hero "${h.id}" has no on.click, so it has no click state`,
        },
      };
    const state = h.states[name];
    states.set(h.id, name);
    for (const id of carried(h.id)) pose.set(id, state);
  }
  const places = figure.parts.map((p) => {
    const state = pose.get(p.id);
    return state
      ? {
          id: p.id,
          ...(state.move ? { move: state.move } : {}),
          ...(state.turn ? { turn: state.turn } : {}),
        }
      : { id: p.id };
  });
  const out = drawPlaces(ctx, still, places, {
    ...options,
    what: "frame click",
  });
  if (!out.ok) return out;
  return {
    ok: true,
    findings: [],
    frame: {
      name: "click",
      parts: [...index.keys()].map((id) => ({
        id,
        state: states.get(id) ?? null,
      })),
      svg: out.svg,
      meta: out.meta,
    },
  };
}

/**
 * The assembly of figure body `figure` at `share` (0 to 1) of its timeline, drawn into the
 * still's plate: `{ ok: true, findings: [], still, frame }`, `frame` as in `deriveFrames`
 * (`name` null), or `{ ok: false, findings }`. Options as `deriveStill`'s.
 */
export function deriveAssemblyAt(figure, share, options = {}) {
  if (!(Number.isFinite(share) && share >= 0 && share <= 1))
    throw new RangeError(
      `deriveAssemblyAt: share must be 0 to 1, not ${JSON.stringify(share)}`,
    );
  const still = deriveStill(figure, options);
  if (!still.ok) return still;
  const ctx = figureContext(figure);
  const line = timeline(ctx);
  const out = assemblyFrame(ctx, still, line, null, share, options);
  if (!out.ok) return out;
  return {
    ok: true,
    findings: [],
    still: { svg: still.svg, meta: still.meta },
    frame: out.frame,
  };
}

/**
 * The still and the named frames of figure body `figure`. Options as `deriveStill`'s (`title`
 * required, `hero`, `source`). Returns `{ ok: true, findings: [], still: { svg, meta }, frames,
 * omitted }`: `frames` the frames in `FRAME_NAMES` order, each `{ name, svg, meta, parts }`
 * (an assembly frame also `at`, its share of the timeline, and `time` in ms; its `parts` the
 * parts drawn, `{ id, offset }` in model units; the click frame's `parts` every part,
 * `{ id, state }`, `state` null at rest), and `omitted` each named frame not drawn,
 * `{ name, reason }`. Or `{ ok: false, findings }`: the still's refusal, or the kit's refusal of
 * a frame (`code: "derive"`, path `figure`, naming the frame).
 */
export function deriveFrames(figure, options = {}) {
  const still = deriveStill(figure, options);
  if (!still.ok) return still;
  const ctx = figureContext(figure);
  const line = timeline(ctx);
  const frames = [];
  const omitted = [];
  for (const [name, share] of POSITIONS) {
    const out = assemblyFrame(ctx, still, line, name, share, options);
    if (!out.ok) return out;
    frames.push(out.frame);
  }
  const click = clickFrame(ctx, still, options);
  if (!click.ok) return click;
  if (click.frame) frames.push(click.frame);
  else omitted.push(click.omitted);
  return {
    ok: true,
    findings: [],
    still: { svg: still.svg, meta: still.meta },
    frames,
    omitted,
  };
}
