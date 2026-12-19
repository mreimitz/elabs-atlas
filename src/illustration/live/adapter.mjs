/**
 * DG-474 milestone 2: the adapter from a figure model (`atlas-figure/1`, `../figure/model.mjs`)
 * to the reference engine's figure definition. The model stays the only source: nothing here is
 * stored, and no figure has code of its own. One generic `model` function draws any valid model
 * (its solids, repeats, creases and marks, each part filed under its own assembly row and given
 * pointer hit areas under its id); the assembly rows come from the model's mounting timeline
 * (`assemblyTimeline`, the hero last); one generic state machine moves the hero, or each part of
 * the hero family, between its declared states on the tween or the spring.
 *
 * Pure and deterministic: no DOM, no GPU, no clock of its own. The engine passes its kit `K`
 * (projection, layers, solids, clocks) to `model` and `state`; the mount module
 * (`mount.mjs`) is the only file that loads the engine.
 *
 * Coordinates are model units throughout: the engine's world is z up like the model's, and its
 * plate fit scales the drawing. Lead readings, each named so a reviewer can change it:
 * - Assembly: the engine's stack travels each part `distance` model units along its row's
 *   `from` and starts each row at the timeline's start time; the engine's own travel time
 *   (its tween) is used, not the timeline's 600 ms.
 * - Tones: a part's outline is its `tone` (the hero's is `hi`), its crease the thin mid tone
 *   on every part (the kit's `CREASE.tone`, the hero's too), every mark the thin lo tone.
 * - Plate fit (milestone 3, measured against the still): the fit points are each solid's
 *   footprint ring at both ends of its span, so the fit is the drawn silhouette's, as the still's
 *   is; the drawing's share of the engine plate is `LIVE_FIT`, which makes it the still's share
 *   of the element's width.
 * - The solid accent hero (`solid-accent`) is drawn by an Atlas style (`SOLID_ACCENT_STYLE`)
 *   given to the engine as its rules object: the hero's visible top in the accent, its sides in
 *   the side tone, every other part on the plate. No add-on style file is ever imported.
 * - A rounded rectangle or circle footprint is drawn by the engine's prism (its silhouette and
 *   the front of its crease ring); a polygon footprint, which may be concave, is drawn face by
 *   face so its outline stays true.
 * - States blend: each declared state of a moving part has a weight from 0 (rest) to 1, and the
 *   pose turns by each state's turn times its weight, in model order, then moves by the weighted
 *   moves. At any settled target exactly one weight is 1, so the pose is that state's.
 * - A click with `hold` returns after that many ms to the hover state while the part is still
 *   hovered, else to rest; a bare click stays until the pointer leaves. Leave returns to rest.
 */
import { figureContext } from "../figure/derive.mjs";
import { assemblyTimeline } from "../figure/frames.mjs";
import { depthSort } from "../kit/scene.mjs";
import { DEFAULT_HERO, LINE_HEROES, LINE_LOOK } from "../kit/tokens.mjs";

/** The live tween's length, ms: the motion contract's hold step (RS-15 concept, "Clock"). */
export const LIVE_TWEEN = 720;

/** A settled weight: the hero counts as having reached a state at this weight. */
export const REACHED = 0.99;

/**
 * The engine's staged plate (400 plate units wide) spans the element's height, which is 4/5 of the
 * width of a 5:4 element at least 160 px tall (the engine's layout: the plate is the smallest of
 * the width less 32, 5/4 of the height less 32, and the height). The still fills its own 5:4 plate.
 */
export const PLATE_SHARE = 0.8;

/**
 * The drawing's share of the engine plate's width: the still's (`LINE_LOOK.fit`, 0.7) over
 * `PLATE_SHARE`, so the live drawing spans the same share of the element as the still of its plate.
 */
export const LIVE_FIT = LINE_LOOK.fit / PLATE_SHARE;

/**
 * The engine style rules (its documented rules object: `fill`, `top`, `dot`, `line`, `label`,
 * `glow`, `text`, `fade`) for the solid accent hero drawing (`LINE_HEROES["solid-accent"]`): the
 * hero's faces filled as the kit fills them, its visible top (a cap whose outward normal points
 * up, flagged `capUp` on a prism or `up` on a face) in `accent-top` and every other face in
 * `accent-side`; every other part on the plate, lines in their own tone, no glow, no text, no
 * fade. Given as an object, so the engine loads no add-on style file for it.
 */
export const SOLID_ACCENT_STYLE = Object.freeze({
  fill: (p) => (p.hero ? (p.o?.up ? "accent-top" : "accent-side") : "plate"),
  top: (p) => (p.hero && p.o?.capUp ? "accent-top" : null),
  dot: (p) => p.o?.fillTone,
  line: (p) => p.tone,
  label: () => "mid",
  glow: false,
  text: false,
  fade: 0,
});

/** A face (or a prism's visible cap) whose outward normal `n` points up: the kit's top face. */
const facesUp = (n) => n[2] / (Math.hypot(n[0], n[1], n[2]) || 1) > 0.5;

/**
 * Each engine tone variable and the illustration token it takes. `hi`, the hero's line, is the
 * hero drawing's line token (`LINE_HEROES`); `glow-alpha` is 0 (the standard has no glow).
 */
export const ENGINE_TONES = Object.freeze({
  plate: "paper",
  edge: "ink-edge",
  mid: "ink-mid",
  lo: "ink-mark",
  ink: "ink",
  "ink-edge": "ink-edge",
  "accent-top": "accent",
  "accent-side": "accent-side",
  "accent-edge": "accent",
  "accent-tint": "wash",
  "accent-glow": "accent",
  "label-hero": "paper",
});

/**
 * The engine's tone variables (`--name` to a colour) for the illustration tokens `tokens`
 * (`resolveIllustrationTokens` on a page) and the hero drawing `hero` (default the kit's).
 */
export function engineTones(tokens, { hero = DEFAULT_HERO } = {}) {
  const look = LINE_HEROES[hero];
  if (!look) throw new TypeError(`engineTones: unknown hero drawing "${hero}"`);
  const out = {};
  const take = (token) => {
    const value = tokens?.[token];
    if (typeof value !== "string" || !value.trim())
      throw new TypeError(`engineTones: no value for the token "${token}"`);
    return value;
  };
  for (const [name, token] of Object.entries(ENGINE_TONES))
    out[`--${name}`] = take(token);
  out["--hi"] = take(look.line);
  out["--glow-alpha"] = "0";
  return out;
}

// ------------------------------------------------------------ geometry

const BASIS = Object.freeze({
  z: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  x: [
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 0],
  ],
  y: [
    [1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
});
const FACE_NORMAL = Object.freeze({
  up: [0, 0, 1],
  front: [0, 1, 0],
  side: [1, 0, 0],
});
const RAD = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

/** `v` turned `degrees` about `axis` (right-hand rule, as the still's poses). */
function rotate(axis, degrees, [x, y, z]) {
  const t = degrees * RAD;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  if (axis === "x") return [x, c * y - s * z, s * y + c * z];
  if (axis === "y") return [c * x + s * z, y, -s * x + c * z];
  return [c * x - s * y, s * x + c * y, z];
}

/** The rest pose. A pose is `{ turns: [{ about, axis, degrees }], move }`, turns first. */
const REST_POSE = Object.freeze({ turns: [], move: [0, 0, 0] });

const posePoint = (pose, p) => {
  let q = p;
  for (const { about, axis, degrees } of pose.turns)
    q = add3(rotate(axis, degrees, add3(q, scale3(about, -1))), about);
  return add3(q, pose.move);
};
const poseVector = (pose, v) =>
  pose.turns.reduce((q, t) => rotate(t.axis, t.degrees, q), v);

/** A chain of poses (the part's own first, then each carrier's) applied to a point or vector. */
const chainPoint = (chain, p) =>
  chain.reduce((q, pose) => posePoint(pose, q), p);
const chainVector = (chain, v) =>
  chain.reduce((q, pose) => poseVector(pose, q), v);

/** A ring of footprint samples `{ u, v, nu, nv }` round a rounded rectangle (6 per corner). */
export function rrectRing(u0, v0, u1, v1, r = 0, n = 6) {
  const rr = Math.max(0, Math.min(r, (u1 - u0) / 2, (v1 - v0) / 2));
  const out = [];
  for (const [cu, cv, a0] of [
    [u1 - rr, v1 - rr, 0],
    [u0 + rr, v1 - rr, 90],
    [u0 + rr, v0 + rr, 180],
    [u1 - rr, v0 + rr, 270],
  ])
    for (let k = 0; k <= n; k += 1) {
      const a = (a0 + (90 * k) / n) * RAD;
      out.push({
        u: cu + rr * Math.cos(a),
        v: cv + rr * Math.sin(a),
        nu: Math.cos(a),
        nv: Math.sin(a),
      });
    }
  return out;
}

/** A ring of `n` footprint samples round a circle of radius `radius` at `[u, v]`. */
export function circleRing([u, v], radius, n = 120) {
  return Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return {
      u: u + radius * Math.cos(a),
      v: v + radius * Math.sin(a),
      nu: Math.cos(a),
      nv: Math.sin(a),
    };
  });
}

/** The signed area of a polygon `[[u, v], ...]` (positive when counter-clockwise). */
const area = (pts) =>
  pts.reduce((s, [u, v], i) => {
    const [u2, v2] = pts[(i + 1) % pts.length];
    return s + u * v2 - u2 * v;
  }, 0) / 2;

/** A simple polygon moved `inset` units inward at each vertex (along the corner's bisector). */
function insetPolygon(pts, inset) {
  const ccw = area(pts) > 0 ? 1 : -1;
  const n = pts.length;
  const inward = (a, b) => {
    const [du, dv] = [b[0] - a[0], b[1] - a[1]];
    const len = Math.hypot(du, dv) || 1;
    return [(-dv / len) * ccw, (du / len) * ccw];
  };
  return pts.map((p, i) => {
    const a = inward(pts[(i + n - 1) % n], p);
    const b = inward(p, pts[(i + 1) % n]);
    const k = 1 + a[0] * b[0] + a[1] * b[1];
    const m = k > 1e-6 ? inset / k : inset;
    return [p[0] + (a[0] + b[0]) * m, p[1] + (a[1] + b[1]) * m];
  });
}

/**
 * The one cyclic run of footprint samples `ring` (`{ u, v, nu, nv }`) whose side faces the viewer
 * (view direction `DV`) in frame `F`: the front of the cap's edge.
 */
export function frontRun(ring, F, DV) {
  const n = ring.length;
  const keep = (q) =>
    dot(
      [0, 1, 2].map((i) => q.nu * F.U[i] + q.nv * F.V[i]),
      DV,
    ) >= -1e-6;
  const start = ring.findIndex(
    (q, i) => keep(q) && !keep(ring[(i + n - 1) % n]),
  );
  if (start < 0) return keep(ring[0]) ? ring.slice() : [];
  const out = [];
  for (let k = 0; k < n && keep(ring[(start + k) % n]); k += 1)
    out.push(ring[(start + k) % n]);
  return out;
}

/** A solid's footprint outline as `[u, v]` points: its polygon, or its ring's samples. */
function footprint(s) {
  if (s.polygon) return s.polygon;
  const ring = s.rrect
    ? rrectRing(...s.rrect, s.r ?? 0)
    : circleRing(s.at, s.circle);
  return ring.map((q) => [q.u, q.v]);
}

/** One copy of one solid, posed by `chain`: its frame and its world box corners. */
function copyFrame(copy, chain) {
  const [U, V, W] = BASIS[copy.solid.axis ?? "z"];
  const F = {
    o: chainPoint(chain, copy.offset),
    U: chainVector(chain, U),
    V: chainVector(chain, V),
    W: chainVector(chain, W),
  };
  const b = copy.box;
  const corners = [];
  for (const x of [b[0], b[3]])
    for (const y of [b[1], b[4]])
      for (const z of [b[2], b[5]]) corners.push(chainPoint(chain, [x, y, z]));
  return { F, corners };
}

const at3 = (F, u, v, w) =>
  [0, 1, 2].map((i) => F.o[i] + u * F.U[i] + v * F.V[i] + w * F.W[i]);

/** The 2D convex hull of plate points. */
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  const up = [];
  for (const q of p) {
    while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i -= 1) {
    const q = p[i];
    while (up.length > 1 && cross(up.at(-2), up.at(-1), q) <= 0) up.pop();
    up.push(q);
  }
  lo.pop();
  up.pop();
  return lo.concat(up);
}

/**
 * The plate outline of one copy posed by `chain`, drawn nowhere: the hull of its section at both
 * ends of its span, through `project`. The hovered hero member away from rest also takes its rest
 * outline as a hit area, so a part that moves from under the pointer stays the part under it (no
 * hover flicker at its edge); an unhovered one leaves what it reveals to the pointer.
 */
function outlineOf(project, copy, chain) {
  const { F } = copyFrame(copy, chain);
  const s = copy.solid;
  const ring = s.polygon
    ? s.polygon.map(([u, v]) => ({ u, v }))
    : s.rrect
      ? rrectRing(...s.rrect, s.r ?? 0)
      : circleRing(s.at, s.circle, 48);
  const pts = [];
  for (const w of s.span)
    for (const { u, v } of ring) pts.push(project(at3(F, u, v, w)));
  return hull(pts);
}

const det3 = ([a, b, c]) =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) -
  a[1] * (b[0] * c[2] - b[2] * c[0]) +
  a[2] * (b[0] * c[1] - b[1] * c[0]);

/**
 * The engine's projection (affine: a turn, a tilt, a scale and an offset) read off boxes it has
 * already projected, `[{ corners, screen }]` with `copyFrame`'s corner order, so an outline that
 * is not drawn costs no projection call. Null when no box has volume.
 */
function affineFrom(boxes) {
  let best = null;
  for (const { corners, screen } of boxes) {
    const o = corners[0];
    const rows = [4, 2, 1].map((i) => corners[i].map((v, k) => v - o[k]));
    const det = det3(rows);
    if (Math.abs(det) > Math.abs(best?.det ?? 1e-9))
      best = { o, s0: screen[0], rows, det, screen };
  }
  if (!best) return null;
  const { o, s0, rows, det, screen } = best;
  // Cramer's rule for each screen axis r: rows . m = screen difference along r.
  const m = [0, 1].map((r) => {
    const b = [4, 2, 1].map((i) => screen[i][r] - s0[r]);
    return [0, 1, 2].map(
      (col) =>
        det3(rows.map((row, k) => row.map((v, c) => (c === col ? b[k] : v)))) /
        det,
    );
  });
  return (p) => {
    const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    return [0, 1].map(
      (r) => s0[r] + m[r][0] * d[0] + m[r][1] * d[1] + m[r][2] * d[2],
    );
  };
}

/** Whether plate point `pt` is inside polygon `poly` (even-odd). */
export function insidePolygon(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[j];
    if (
      y1 > pt[1] !== y2 > pt[1] &&
      pt[0] < ((x2 - x1) * (pt[1] - y1)) / (y2 - y1) + x1
    )
      c = !c;
  }
  return c;
}

/**
 * The part id under plate point `pt` in a list of hit areas `[{ id, poly }]` (in paint order, the
 * nearest last), as the engine reads a pointer: the nearest area containing the point, else the
 * area whose edge is nearest within `tolerance` plate units; null when none.
 */
export function partAtPoint(hits, pt, tolerance = 0) {
  for (let i = hits.length - 1; i >= 0; i -= 1)
    if (insidePolygon(pt, hits[i].poly)) return hits[i].id;
  let best = null;
  let bd = tolerance;
  for (const h of hits) {
    const poly = h.poly;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [ax, ay] = poly[j];
      const [bx, by] = poly[i];
      const [dx, dy] = [bx - ax, by - ay];
      const len = dx * dx + dy * dy;
      const t = len
        ? Math.max(
            0,
            Math.min(1, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len),
          )
        : 0;
      const d = Math.hypot(pt[0] - ax - t * dx, pt[1] - ay - t * dy);
      if (d < bd) {
        bd = d;
        best = h.id;
      }
    }
  }
  return best;
}

// ------------------------------------------------------------ the hero

/**
 * The state machine of the hero, or of each part of the hero family, for a prepared figure.
 * Every moving part has one weight per declared state (0 rest, 1 in that state), each driven on
 * the part's clock: `tween` (`LIVE_TWEEN` ms on the engine's tween curve, from the weight it
 * had) or `spring` (the engine's spring). Reduced motion (`K.REDUCED`) puts every weight at its
 * target at once. Pointer events select states as the part's `on` says; `select` is the host's
 * way to name a state (`null` for rest).
 *
 * DG-475: `hold` is a driving host's named state. A held part is in that state at once (no tween,
 * no spring), and stays there through the engine's `reset` (each re-simulation of a driven figure
 * starts with one), hover, leave, click and `select`, until `unhold` lets it go.
 */
export function heroController(ctx) {
  const { figure, index, heroIds } = ctx;
  const members = new Map();
  for (const id of heroIds) {
    const part = figure.parts[index.get(id)];
    if (!part.states) continue;
    const names = Object.keys(part.states);
    members.set(id, {
      part,
      names,
      target: null,
      hovered: false,
      until: null,
      // DG-475: a driving host's named state (a name, or null for rest); undefined when not held
      held: undefined,
      ch: new Map(names.map((n) => [n, channel()])),
    });
  }
  function channel() {
    return { x: 0, v: 0, t: 0, m: 1, from: 0, t0: 0 };
  }
  const now = (K) => (Number.isFinite(K?.t) ? K.t : 0);
  /** A held part, in its held state at once: every weight at its target, nothing in flight. */
  function settleHeld(m) {
    m.target = m.held;
    m.until = null;
    for (const [n, c] of m.ch) {
      const to = n === m.held ? 1 : 0;
      Object.assign(c, { x: to, v: 0, t: to, from: to });
    }
  }
  function aim(m, name, K) {
    if (m.held !== undefined) return;
    m.target = name;
    for (const [n, c] of m.ch) {
      const to = n === name ? 1 : 0;
      if (c.t === to) continue;
      c.from = c.x;
      c.t0 = now(K);
      c.t = to;
    }
  }
  const clickOf = (part) => {
    const c = part.on?.click;
    if (c === undefined) return null;
    return typeof c === "string" ? { to: c, hold: null } : c;
  };
  const api = {
    /** The ids of the parts that move between states. */
    members: [...members.keys()],
    /** The declared state names of a moving part, in model order. */
    statesOf: (id) => members.get(id)?.names ?? [],
    /** The state a moving part is heading to, or null for rest. */
    targetOf: (id) => members.get(id)?.target ?? null,
    hover(id, K) {
      const m = members.get(id);
      if (!m) return false;
      m.hovered = true;
      if (m.until !== null) return true;
      aim(m, m.part.on?.hover ?? null, K);
      return true;
    },
    leave(id, K) {
      const m = members.get(id);
      if (!m) return false;
      m.hovered = false;
      m.until = null;
      aim(m, null, K);
      return true;
    },
    click(id, K) {
      const m = members.get(id);
      const c = m && clickOf(m.part);
      if (!c) return false;
      aim(m, c.to, K);
      m.until = c.hold === null ? null : now(K) + c.hold;
      return true;
    },
    select(id, name, K) {
      const m = members.get(id);
      if (!m || (name !== null && !m.names.includes(name))) return false;
      if (m.held !== undefined) return false;
      m.until = null;
      aim(m, name, K);
      return true;
    },
    /**
     * DG-475: holds moving part `id` in its declared state `name` (`null`: rest) at once, through
     * reset, pointer events and `select`, until `unhold`; false for an unknown part or state.
     */
    hold(id, name) {
      const m = members.get(id);
      if (!m || (name !== null && !m.names.includes(name))) return false;
      m.held = name;
      settleHeld(m);
      return true;
    },
    /** DG-475: lets held part `id` go (every held part when `id` is left out); it stays put. */
    unhold(id) {
      for (const [mid, m] of members)
        if (id === undefined || mid === id) m.held = undefined;
    },
    /** DG-475: the state part `id` is held in (`null`: rest), or undefined when it is not held. */
    heldOf: (id) => members.get(id)?.held,
    reset() {
      for (const m of members.values()) {
        m.target = null;
        m.hovered = false;
        m.until = null;
        for (const c of m.ch.values()) Object.assign(c, channel());
        if (m.held !== undefined) settleHeld(m);
      }
    },
    /**
     * Steps every weight to clock `K` and returns the flat state `{ "id/state": weight }`, with
     * each moving part's target as `{ "id#target": n }` (0 rest, else 1 + the state's index): the
     * engine's sleeping loop reads the state with no time step and wakes only when a value
     * changes, so a hold that ends while nothing moves must change a value of its own.
     */
    state(K) {
      const t = now(K);
      const st = {};
      for (const [id, m] of members) {
        if (m.until !== null && t >= m.until) {
          m.until = null;
          aim(m, m.hovered ? (m.part.on?.hover ?? null) : null, K);
        }
        if (m.held !== undefined) settleHeld(m);
        for (const [n, c] of m.ch) {
          if (K?.REDUCED || m.held !== undefined) {
            c.x = c.t;
            c.v = 0;
          } else if (m.part.clock === "spring") K.step(c, K.dt ?? 0);
          else {
            const share = Math.min(1, Math.max(0, (t - c.t0) / LIVE_TWEEN));
            c.x = c.from + (c.t - c.from) * K.tween(share);
          }
          st[`${id}/${n}`] = c.x;
        }
        st[`${id}#target`] =
          m.target === null ? 0 : m.names.indexOf(m.target) + 1;
      }
      return st;
    },
    /** Whether any moving part has reached its click state in state `st`. */
    opened(st) {
      for (const [id, m] of members) {
        const c = clickOf(m.part);
        if (c && (st[`${id}/${c.to}`] ?? 0) >= REACHED) return true;
      }
      return false;
    },
  };
  return api;
}

/** A moving part's pose for the flat state `st`: each state's turn and move times its weight. */
function poseOf(part, id, st) {
  if (!part.states) return REST_POSE;
  const turns = [];
  let move = [0, 0, 0];
  for (const [name, s] of Object.entries(part.states)) {
    const w = st?.[`${id}/${name}`] ?? 0;
    if (!w) continue;
    if (s.turn)
      turns.push({
        about: s.turn.about,
        axis: s.turn.axis,
        degrees: s.turn.degrees * w,
      });
    if (s.move) move = add3(move, scale3(s.move, w));
  }
  return { turns, move };
}

// ------------------------------------------------------------ drawing

/** The tones a part draws in: its outline, its crease (thin) and its marks (thin). */
function tonesOf(part, isHero) {
  if (isHero) return { line: "hi", crease: "mid~", mark: "lo~" };
  return { line: part.tone ?? "edge", crease: "mid~", mark: "lo~" };
}

/** A face mark of `copy` (box in model units) as plate polylines through `project`. */
function markLines(mark, box, project) {
  const plane = (a, b) =>
    mark.face === "up"
      ? [a, b, box[5]]
      : mark.face === "front"
        ? [a, box[4], b]
        : [box[3], a, b];
  if (mark.line)
    return [{ pts: mark.line.map(([a, b]) => project(plane(a, b))) }];
  const ring =
    mark.circle != null
      ? circleRing(mark.at, mark.circle, 48)
      : rrectRing(...mark.rrect, mark.r ?? 0);
  return [
    {
      pts: ring.map((q) => project(plane(q.u, q.v))),
      closed: true,
    },
  ];
}

/** Draws one posed solid copy through the engine kit; returns its plate hit polygons. */
function drawCopy(K, item) {
  const { copy, F, chain, tones, hero } = item;
  const s = copy.solid;
  const [w0, w1] = s.span;
  const o = hero ? { hero: true } : {};
  const DV = K.DV;
  const polys = [];
  if (s.polygon) {
    const ring = s.polygon;
    const ccw = area(ring) > 0 ? 1 : -1;
    const cap = (w) => ring.map(([u, v]) => at3(F, u, v, w));
    const near = dot(F.W, DV) >= 0 ? w1 : w0;
    const far = near === w1 ? w0 : w1;
    const face = (pts) => pts.map((q) => K.P(...q));
    const farCap = face(cap(far));
    K.add(farCap, [{ pts: farCap, closed: true }], tones.line, o);
    const towards = (w) => (w === w1 ? F.W : scale3(F.W, -1));
    const sides = [];
    ring.forEach(([u, v], i) => {
      const [u2, v2] = ring[(i + 1) % ring.length];
      const n = [(v2 - v) * ccw, -(u2 - u) * ccw];
      const nw = [0, 1, 2].map((k) => n[0] * F.U[k] + n[1] * F.V[k]);
      if (dot(nw, DV) <= 1e-9) return;
      const quad = [
        at3(F, u, v, w0),
        at3(F, u2, v2, w0),
        at3(F, u2, v2, w1),
        at3(F, u, v, w1),
      ];
      const depth = quad.reduce((d, q) => d + dot(q, DV), 0) / 4;
      sides.push({ quad, depth, up: facesUp(nw) });
    });
    sides.sort((a, b) => a.depth - b.depth);
    for (const { quad, up } of sides) {
      const pts = face(quad);
      K.add(pts, [{ pts, closed: true }], tones.line, up ? { ...o, up } : o);
      polys.push(pts);
    }
    const nearCap = face(cap(near));
    const nearUp = facesUp(towards(near));
    K.add(
      nearCap,
      [{ pts: nearCap, closed: true }],
      tones.line,
      nearUp ? { ...o, up: true } : o,
    );
    polys.push(nearCap);
    if (s.crease != null) {
      const inner = insetPolygon(ring, s.crease).map(([u, v]) =>
        K.P(...at3(F, u, v, near)),
      );
      K.add(null, [{ pts: inner, closed: true }], tones.crease, o);
    }
  } else {
    let ring;
    let inner = null;
    if (s.rrect) {
      const [u0, v0, u1, v1] = s.rrect;
      const r = s.r ?? 0;
      ring = rrectRing(u0, v0, u1, v1, r);
      if (s.crease != null) {
        const c = s.crease;
        inner = rrectRing(u0 + c, v0 + c, u1 - c, v1 - c, Math.max(0.3, r - c));
      }
    } else {
      ring = circleRing(s.at, s.circle);
      if (s.crease != null) inner = circleRing(s.at, s.circle - s.crease);
    }
    const frame = K.axes(F.o, F.U, F.V, F.W);
    const nearW = dot(F.W, DV) >= 0 ? w1 : w0;
    const capUp = facesUp(dot(F.W, DV) >= 0 ? F.W : scale3(F.W, -1));
    polys.push(
      K.solid(
        frame,
        [ring, null],
        w0,
        w1,
        tones.line,
        tones.crease,
        capUp ? { ...o, capUp } : o,
      ),
    );
    // The edge between the visible cap and the sides the viewer sees: the still draws it in the
    // outline (an edge between faces of different smooth groups); the engine's prism does not.
    const capEdge = frontRun(ring, F, DV).map((q) =>
      K.P(...at3(F, q.u, q.v, nearW)),
    );
    if (capEdge.length > 1) K.add(null, [{ pts: capEdge }], tones.line, o);
    // The crease: its whole ring on the visible cap, as the still draws it (the engine's prism
    // would draw only its front run), like a polygon's crease above.
    if (inner)
      K.add(
        null,
        [
          {
            pts: inner.map((q) => K.P(...at3(F, q.u, q.v, nearW))),
            closed: true,
          },
        ],
        tones.crease,
        o,
      );
  }
  for (const mark of s.marks ?? []) {
    const normal = chainVector(chain, FACE_NORMAL[mark.face]);
    if (dot(normal, DV) <= 1e-9) continue;
    const project = (p) => K.P(...chainPoint(chain, p));
    K.add(null, markLines(mark, copy.box, project), tones.mark, o);
  }
  return polys;
}

// ------------------------------------------------------------ the definition

/**
 * The engine's figure definition for figure body `figure`, or `{ ok: false, findings }` with the
 * findings the still would refuse it with (`figureContext`). Options: `id` (the engine figure's
 * id), `name` (its accessible name, the illustration file's title), `action` (a hero action the
 * page reacts to; leave it out for none), `onPart(id, event)` (every pointer event on a part
 * that is not a moving hero part: `hover`, `leave`, `click`). Returns `{ ok: true, findings: [],
 * definition, hero, order, corners }`: `hero` the state machine (`heroController`), `order` the
 * assembly rows' part ids, `corners(id, st)` each copy's eight world corners of part `id` in the
 * flat state `st` (what `model` and the plate fit draw from). Each call makes a new state machine, so two figures never share state.
 */
export function toEngineDefinition(figure, options = {}) {
  const ctx = figureContext(figure);
  if (!ctx.ok) return { ok: false, findings: ctx.findings };
  const line = assemblyTimeline(figure);
  if (!line.ok) return { ok: false, findings: line.findings };
  const { index, heroIds, copiesOf, object } = ctx;
  const parts = ctx.figure.parts;
  const hero = heroController(ctx);
  const onPart = typeof options.onPart === "function" ? options.onPart : null;

  // Each part's carriers: itself and every part it mounts on, nearest first.
  const chainIds = new Map(
    parts.map((p) => {
      const ids = [];
      for (let q = p; q; q = q.mounts ? parts[index.get(q.mounts.on)] : null)
        ids.push(q.id);
      return [p.id, ids];
    }),
  );
  const chainFor = (id, st) =>
    chainIds
      .get(id)
      .map((c) => poseOf(parts[index.get(c)], c, st))
      .filter((p) => p.turns.length || p.move.some((v) => v !== 0));

  const ASSEMBLY = line.order.map(({ id, start, from }) => ({
    name: id,
    from,
    at: start,
    ...(heroIds.has(id) ? { hero: true } : {}),
  }));

  // The plate fit: every copy's footprint ring at both ends of its span (its drawn silhouette),
  // at rest and in every declared state of its carriers.
  const fitPoints = () => {
    const pts = [];
    const posesOf = (id) => {
      const out = [{}];
      for (const c of chainIds.get(id)) {
        const p = parts[index.get(c)];
        for (const name of Object.keys(p.states ?? {}))
          out.push({ [`${c}/${name}`]: 1 });
      }
      return out;
    };
    for (const p of parts)
      for (const st of posesOf(p.id)) {
        const chain = chainFor(p.id, st);
        for (const copy of copiesOf.get(p.id)) {
          const { F } = copyFrame(copy, chain);
          for (const w of copy.solid.span)
            for (const [u, v] of footprint(copy.solid))
              pts.push(at3(F, u, v, w));
        }
      }
    return pts;
  };

  function model(K, st) {
    const items = [];
    for (const p of parts) {
      const chain = chainFor(p.id, st);
      const isHero = heroIds.has(p.id);
      const tones = tonesOf(p, isHero);
      for (const copy of copiesOf.get(p.id)) {
        const { F, corners } = copyFrame(copy, chain);
        const screen = corners.map((c) => K.P(...c));
        const xs = screen.map((q) => q[0]);
        const ys = screen.map((q) => q[1]);
        items.push({
          id: p.id,
          copy,
          corners,
          screen,
          F,
          chain,
          tones,
          hero: isHero,
          box: [0, 1, 2, 0, 1, 2].map((i, n) =>
            (n < 3 ? Math.min : Math.max)(...corners.map((c) => c[i])),
          ),
          rect: {
            x0: Math.min(...xs),
            y0: Math.min(...ys),
            x1: Math.max(...xs),
            y1: Math.max(...ys),
          },
        });
      }
    }
    for (const item of depthSort(items, K.DV)) {
      K.layer(item.id);
      for (const poly of drawCopy(K, item)) K.hit(item.id, poly);
    }
    // Last, so on top: the hovered hero member away from rest keeps its rest outline under the
    // pointer. Only while hovered: otherwise what the moved hero reveals is under the pointer.
    let project = null;
    for (const id of hero.members) {
      if (id !== K.hover) continue;
      const away = chainIds
        .get(id)
        .some((c) =>
          Object.entries(st).some(
            ([k, w]) => k.startsWith(`${c}/`) && Math.abs(w) > 1e-6,
          ),
        );
      if (!away) continue;
      project ??= affineFrom(items);
      if (!project) break;
      const rest = chainFor(id, {});
      for (const copy of copiesOf.get(id))
        K.hit(id, outlineOf(project, copy, rest));
    }
  }

  const tell = (id, event) => {
    if (onPart) onPart(id, event);
  };
  const HERO = {
    onHover: (id, _p, K) => {
      if (!hero.hover(id, K)) tell(id, "hover");
    },
    onLeave: (id, K) => {
      if (!hero.leave(id, K)) tell(id, "leave");
    },
    onClick: (id, _p, K) => {
      if (!hero.click(id, K)) tell(id, "click");
    },
    opened: (st) => hero.opened(st),
    ...(options.action ? { action: options.action } : {}),
  };

  const center = [0, 1, 2].map((i) => (object[i] + object[i + 3]) / 2);
  const definition = {
    id: options.id ?? "figure",
    ...(options.name ? { name: options.name } : {}),
    intros: ["stack", "draw"],
    intro: ctx.figure.intro,
    center,
    fit: { points: fitPoints, width: LIVE_FIT },
    ...(options.hero === "solid-accent" ? { style: SOLID_ACCENT_STYLE } : {}),
    ASSEMBLY,
    stack: { travel: line.distance, stagger: line.step, inRow: 0 },
    // No hero intro move: the hand turns on once the stack has landed (draw: once the lines are in).
    release: 0,
    liveAt: ctx.figure.intro === "draw" ? 1200 : 0,
    state: (K) => hero.state(K),
    model,
    HERO,
    onReplay: () => hero.reset(),
    // A host's named state, `{ part, state }` (`state: null` for rest): the motion contract's
    // `state(partId, name)`.
    onState: (value, K) => {
      if (value && typeof value.part === "string")
        hero.select(value.part, value.state ?? null, K);
    },
  };
  return {
    ok: true,
    findings: [],
    definition,
    hero,
    order: ASSEMBLY.map((r) => r.name),
    corners: (id, st = {}) =>
      (copiesOf.get(id) ?? []).map(
        (c) => copyFrame(c, chainFor(id, st)).corners,
      ),
  };
}
