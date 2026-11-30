/**
 * DG-472 milestone 3: the still of a figure model. `deriveStill` validates an `atlas-figure/1`
 * body (`model.mjs`) and refuses it with the validator's findings on any error. A valid model
 * becomes kit parts drawn under the line look profile `atlas-line/1` at the 2:1 camera, at rest:
 * each model part is one `data-part` named by its id, role `prop`; the hero, or each part of the
 * hero family, takes the accent slot; marks are face decals, which the line look draws thin in
 * `ink-mark`. The plate is fitted over the rest pose and every declared state. The result is SVG
 * text and its sidecar meta, the same for the same model whatever the order of its parts. The
 * still is derived on demand and never stored.
 *
 * Three rules the validator cannot check, because they depend on the derived geometry, are
 * checked here and each refusal names its field: a part is seated on the face it mounts on; a
 * crease is 1 to 2.5 % of the object's width; a solid whose shorter top side is drawn under
 * 4 px carries no crease. A crease on a solid that does not run along z is refused too (the
 * validator refuses it first; this guard stays): the kit rings only an upright solid's top.
 * The kit applies the crease rules again when it draws. The paint order is the kit's: `render`
 * depth-sorts the parts along the camera's view (`depthSort` in `kit/scene.mjs`), and the id
 * order given to it decides only between parts whose drawings do not overlap.
 */
import { dimetric } from "../kit/camera.mjs";
import { part } from "../kit/primitives.mjs";
import { render } from "../kit/scene.mjs";
import {
  CREASE,
  cylinderSolid,
  decal,
  extrudeSolid,
  faceFrame,
  roundRectProfile,
  turnSolid,
} from "../kit/solid.mjs";
import { LINE_PROFILE } from "../kit/tokens.mjs";
import { validateFigure } from "./model.mjs";

/** World pixels per model unit: the line look fixtures' scale. */
export const FIGURE_SCALE = 2.4;
/** Points round every circle footprint (the fixtures' discs; the arcs are drawn exact). */
export const FIGURE_SEGMENTS = 72;
/** The outline token of each model `tone` (a part that is not the hero). */
export const FIGURE_TONES = Object.freeze({
  edge: "ink-edge",
  mid: "ink-mid",
  lo: "ink-mark",
});
/** The `family` a derived still records in its sidecar. */
export const FIGURE_FAMILY = "figure";

const S = FIGURE_SCALE;
const EPS = 1e-9;
const FROM = Object.freeze({
  up: [0, 0, 1],
  front: [0, 1, 0],
  side: [1, 0, 0],
});
/** A model face word and the kit's face of a world box. */
const FACE = Object.freeze({ up: "top", front: "left", side: "right" });
const r2 = (v) => Math.round(v * 100) / 100;

/** World coordinates of footprint (u, v) at `a` along `axis` (the kit's `axisPoint`). */
function point(axis, u, v, a) {
  if (axis === "x") return [a, u, v];
  if (axis === "y") return [u, a, v];
  return [u, v, a];
}

/** A world move written in footprint coordinates for `axis`: [du, dv, da]. */
function along(axis, [dx, dy, dz]) {
  if (axis === "x") return [dy, dz, dx];
  if (axis === "y") return [dx, dz, dy];
  return [dx, dy, dz];
}

/** The footprint's box [u0, v0, u1, v1] in model units. */
function footprintBox(s) {
  if (s.rrect) return s.rrect;
  if (s.circle != null)
    return [
      s.at[0] - s.circle,
      s.at[1] - s.circle,
      s.at[0] + s.circle,
      s.at[1] + s.circle,
    ];
  const us = s.polygon.map((p) => p[0]);
  const vs = s.polygon.map((p) => p[1]);
  return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
}

/** Each copy of each solid of a part: `{ j, k, solid, offset, box }`, box in model units. */
function copies(p) {
  const out = [];
  p.solids.forEach((s, j) => {
    const axis = s.axis ?? "z";
    const [u0, v0, u1, v1] = footprintBox(s);
    const lo = point(axis, u0, v0, s.span[0]);
    const hi = point(axis, u1, v1, s.span[1]);
    const count = s.repeat?.count ?? 1;
    for (let k = 0; k < count; k += 1) {
      const offset = (s.repeat?.step ?? [0, 0, 0]).map((d) => d * k);
      const box = [0, 1, 2, 0, 1, 2].map(
        (i, n) => (n < 3 ? Math.min : Math.max)(lo[i], hi[i]) + offset[i],
      );
      out.push({ j, k, solid: s, offset, box });
    }
  });
  return out;
}

/** The kit solid of one copy, in world pixels, with its crease and marks. */
function kitSolid({ solid: s, offset }) {
  const axis = s.axis ?? "z";
  const [du, dv, da] = along(axis, offset);
  const a0 = (s.span[0] + da) * S;
  const a1 = (s.span[1] + da) * S;
  const o = {};
  if (s.crease != null) o.crease = s.crease * S;
  if (s.repeat) o.repeated = true;
  let made;
  if (s.rrect) {
    const [u0, v0, u1, v1] = s.rrect;
    const x0 = (u0 + du) * S;
    const y0 = (v0 + dv) * S;
    const r = (s.r ?? 0) * S;
    const profile = roundRectProfile(
      x0,
      y0,
      (u1 + du) * S - x0,
      (v1 + dv) * S - y0,
      r,
    );
    made = extrudeSolid(profile, axis, a0, a1, { ...o, smooth: r > 0 });
  } else if (s.circle != null)
    made = cylinderSolid(
      [(s.at[0] + du) * S, (s.at[1] + dv) * S],
      s.circle * S,
      a0,
      a1,
      { ...o, axis, segments: FIGURE_SEGMENTS },
    );
  else
    made = extrudeSolid(
      s.polygon.map(([u, v]) => [(u + du) * S, (v + dv) * S]),
      axis,
      a0,
      a1,
      o,
    );
  for (const face of ["up", "front", "side"]) {
    const marks = (s.marks ?? []).filter((m) => m.face === face);
    if (marks.length)
      decal(
        made,
        FACE[face],
        marks.map((m) => markShape(made.box, m)),
      );
  }
  return made;
}

/** A model mark as a kit face decal, in pixels from the face's back top corner. */
function markShape(box, m) {
  const frame = faceFrame(box, FACE[m.face]);
  const world = ([a, b]) =>
    m.face === "up"
      ? [a * S, b * S, box[5]]
      : m.face === "front"
        ? [a * S, box[4], b * S]
        : [box[3], a * S, b * S];
  const uv = (q) => {
    const w = world(q);
    const d = [0, 1, 2].map((i) => w[i] - frame.o[i]);
    const dot = (e) => d[0] * e[0] + d[1] * e[1] + d[2] * e[2];
    return [dot(frame.u), dot(frame.v)];
  };
  if (m.line) return { line: m.line.map(uv) };
  if (m.circle != null) return { circle: [...uv(m.at), m.circle * S] };
  const [a0, b0, a1, b1] = m.rrect;
  const [p, q] = [uv([a0, b0]), uv([a1, b1])];
  return {
    rect: [
      Math.min(p[0], q[0]),
      Math.min(p[1], q[1]),
      Math.abs(q[0] - p[0]),
      Math.abs(q[1] - p[1]),
    ],
    ...(m.r != null ? { r: m.r * S } : {}),
  };
}

/** `p` turned by `turn` (model units, right-hand rule) then moved by `move`, in world pixels. */
function posed(p, { move, turn }) {
  let q = p;
  if (turn) {
    const c = turn.about.map((v) => v * S);
    const t = (turn.degrees * Math.PI) / 180;
    const [cs, sn] = [Math.cos(t), Math.sin(t)];
    const [x, y, z] = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
    const r =
      turn.axis === "x"
        ? [x, cs * y - sn * z, sn * y + cs * z]
        : turn.axis === "y"
          ? [cs * x + sn * z, y, -sn * x + cs * z]
          : [cs * x - sn * y, sn * x + cs * y, z];
    q = [r[0] + c[0], r[1] + c[1], r[2] + c[2]];
  }
  if (move) q = q.map((v, i) => v + move[i] * S);
  return q;
}

/** The screen rectangle of world points under `cam`. */
function screenRect(cam, pts) {
  const xs = [];
  const ys = [];
  for (const p of pts) {
    const [x, y] = cam.project(p);
    xs.push(x);
    ys.push(y);
  }
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/**
 * Boxes `child` and `parent` ({ box } in model units) along the outward normal `from` of the
 * face the child mounts on: the normal's axis `k`, `out(c)` a box's [near, far] signed so that
 * outward is larger, the parent's `face` (its outermost side) and the child's `near` side. The
 * child reaches into the parent past that face by `face - near` when that is above EPS.
 */
function alongMount(child, parent, from) {
  const n = typeof from === "string" ? FROM[from] : from;
  const k = n.findIndex((v) => v !== 0);
  const sign = Math.sign(n[k]);
  // Coordinates along the normal, signed so that outward is larger.
  const out = (c) =>
    sign > 0 ? [c.box[k], c.box[k + 3]] : [-c.box[k + 3], -c.box[k]];
  const face = Math.max(...parent.map((p) => out(p)[1]));
  const near = Math.min(...child.map((c) => out(c)[0]));
  return { k, out, face, near };
}

/**
 * Whether a box of `child` overlaps a parent solid that reaches the face, sideways: in the two
 * axes other than the normal's axis `k`, each by more than EPS (`alongMount`'s values).
 */
function overFace(child, parent, { k, out, face }) {
  const others = [0, 1, 2].filter((i) => i !== k);
  const faced = parent.filter((p) => Math.abs(out(p)[1] - face) <= EPS);
  return child.some((c) =>
    faced.some((p) =>
      others.every(
        (i) =>
          Math.min(c.box[i + 3], p.box[i + 3]) - Math.max(c.box[i], p.box[i]) >
          EPS,
      ),
    ),
  );
}

/**
 * Why a part is not seated on the face it mounts on, or null when it is (lead decision for
 * milestone 3; the draft says only that a part is "seated"). Along the mount normal the part
 * must not reach into its parent's extent past the face; its footprint must overlap that face
 * in projection; and the gap between the face and the part's near side may be at most the
 * part's own extent along the normal (a lid sitting one ring's rhythm above the rings it
 * closes). The face is the parent's outermost side along the normal, and every solid of the
 * parent that reaches it; all in model units, each repeat copy counted.
 */
function mountFault(child, parent, from) {
  const { k, out, face, near } = alongMount(child, parent, from);
  const far = Math.max(...child.map((c) => out(c)[1]));
  const extent = far - near;
  if (near < face - EPS)
    return `reaches ${r2(face - near)} units into it past that face`;
  if (!overFace(child, parent, { k, out, face }))
    return "has no solid over that face";
  const gap = near - face;
  if (gap > extent + EPS)
    return `sits ${r2(gap)} units away from that face, more than its own extent of ${r2(extent)} units along it`;
  return null;
}

/**
 * A valid figure body checked and prepared for drawing (shared with `frames.mjs`; the dialect's
 * figure normaliser, `src/spec/dialect/normalize-illustration-figure.ts`, uses it for findings).
 * Returns `{ ok: false, findings }` with the validator's findings or this module's, or
 * `{ ok: true, findings: [], figure: <the figure>, cam, ids, index, heroIds, copiesOf, solidsOf,
 * object, children, carried }`: `ids` the part ids sorted, `index` the model position of each,
 * `copiesOf` each part's solid copies (model units), `solidsOf` each part's kit solids at rest,
 * `object` the object's rest box in model units, `children` the parts mounted on each part and
 * `carried(id)` the part with everything mounted on it, in mounting depth order.
 */
export function figureContext(figure) {
  const invalid = validateFigure(figure);
  if (invalid.length) return { ok: false, findings: invalid };

  const findings = [];
  const add = (path, message) =>
    findings.push({ code: "derive", path, message: `${path}: ${message}` });
  const cam = dimetric();
  const heroIds = new Set(
    Array.isArray(figure.hero) ? figure.hero : [figure.hero],
  );
  const index = new Map(figure.parts.map((p, i) => [p.id, i]));
  const copiesOf = new Map(figure.parts.map((p) => [p.id, copies(p)]));
  const all = [...copiesOf.values()].flat();
  const object = [0, 1, 2, 3, 4, 5].map((i) =>
    (i < 3 ? Math.min : Math.max)(...all.map((c) => c.box[i])),
  );
  const width = Math.max(object[3] - object[0], object[4] - object[1]);
  const [lo, hi] = CREASE.share;
  const origin = cam.project([0, 0, 0]);
  const drawn = (v) =>
    Math.hypot(...cam.project(v).map((x, i) => x - origin[i]));

  figure.parts.forEach((p, i) => {
    const at = `figure.parts[${i}]`;
    if (p.mounts) {
      const fault = mountFault(
        copiesOf.get(p.id),
        copiesOf.get(p.mounts.on),
        p.mounts.from,
      );
      if (fault !== null)
        add(
          `${at}.mounts`,
          `part "${p.id}" is not seated on the ${JSON.stringify(p.mounts.from)} face of "${p.mounts.on}" it mounts on: it ${fault}`,
        );
    }
    p.solids.forEach((s, j) => {
      if (s.crease == null) return;
      const path = `${at}.solids[${j}].crease`;
      const axis = s.axis ?? "z";
      if (axis !== "z") {
        add(
          path,
          `a crease on a solid along ${axis}: the kit rings only an upright solid's top (axis z), so this crease cannot be drawn`,
        );
        return;
      }
      const share = s.crease / width;
      if (!(share >= lo - EPS && share <= hi + EPS))
        add(
          path,
          `crease ${s.crease} is ${r2(share * 100)} % of the object's width (${r2(width)} units); the line look allows ${lo * 100} to ${hi * 100} %: ${r2(lo * width)} to ${r2(hi * width)}`,
        );
      const [u0, v0, u1, v1] = footprintBox(s);
      const side = Math.min(
        drawn([(u1 - u0) * S, 0, 0]),
        drawn([0, (v1 - v0) * S, 0]),
      );
      if (side < CREASE.thin)
        add(
          path,
          `a thin solid carries no crease: its shorter top side is drawn ${r2(side)} px, under ${CREASE.thin}`,
        );
    });
  });
  if (findings.length) return { ok: false, findings };

  const solidsOf = new Map(
    figure.parts.map((p) => [p.id, copiesOf.get(p.id).map(kitSolid)]),
  );

  // A state may not push a part into the part it mounts on (lead decisions, milestone 4): the
  // part is posed as the frames draw it (`poseSolids`), its parent at rest, and only the reach
  // check applies (a raised state may leave a wider gap than the rest pose allows). A state's
  // reach counts only where the posed part overlaps a face-reaching parent solid sideways, as the
  // footprint test reads it: a lid swung open behind the case reaches below its top face without
  // entering it. The rest pose keeps its reach check without that condition.
  figure.parts.forEach((p, i) => {
    if (!p.mounts || !p.states) return;
    for (const [name, state] of Object.entries(p.states)) {
      const posed = state.turn
        ? poseSolids(copiesOf.get(p.id), solidsOf.get(p.id), state).map(
            (x) => ({ box: x.box.map((v) => v / S) }),
          )
        : copiesOf
            .get(p.id)
            .map((c) => ({ box: c.box.map((v, j) => v + state.move[j % 3]) }));
      const parent = copiesOf.get(p.mounts.on);
      const along = alongMount(posed, parent, p.mounts.from);
      const { face, near } = along;
      if (near < face - EPS && overFace(posed, parent, along))
        add(
          `figure.parts[${i}].states.${name}`,
          `part "${p.id}" in its state "${name}" reaches ${r2(face - near)} units into "${p.mounts.on}" past the ${JSON.stringify(p.mounts.from)} face it mounts on: a state may not push a part into the part it mounts on`,
        );
    }
  });
  if (findings.length) return { ok: false, findings };

  const ids = [...index.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const children = new Map(ids.map((id) => [id, []]));
  for (const p of figure.parts)
    if (p.mounts) children.get(p.mounts.on).push(p.id);
  const carried = (id) => [id, ...children.get(id).flatMap(carried)];
  return {
    ok: true,
    findings: [],
    figure,
    cam,
    ids,
    index,
    heroIds,
    copiesOf,
    solidsOf,
    object,
    children,
    carried,
  };
}

/**
 * The kit solids of part `id` of a prepared figure moved by `move` (model units, `[dx, dy, dz]`)
 * and then turned by `turn` (model units, right-hand rule, `posed`'s order) (shared with
 * `frames.mjs`). With neither, the rest solids themselves, so a part at rest is drawn as in the
 * still.
 */
export function figureSolids(ctx, id, pose = {}) {
  return poseSolids(ctx.copiesOf.get(id), ctx.solidsOf.get(id), pose);
}

/** `figureSolids` for one part's copies and its rest kit solids. */
function poseSolids(copyList, rest, { move, turn } = {}) {
  if (!move && !turn) return rest;
  const m = move ?? [0, 0, 0];
  const made = move
    ? copyList.map((c) =>
        kitSolid({ ...c, offset: c.offset.map((v, i) => v + m[i]) }),
      )
    : rest;
  if (!turn) return made;
  // Turned about the moved line: a turn then a move is a move then a turn about the moved point.
  const about = turn.about.map((v, i) => (v + m[i]) * S);
  return made.map((x) =>
    turnSolid(x, { axis: turn.axis, about, degrees: turn.degrees }),
  );
}

/**
 * The kit parts of a prepared figure, one per id in `drawn` (default every part), each built
 * from `solidsOf.get(id)` (default the rest solids), and the line tones of those parts (shared
 * with `frames.mjs`). Parts come in id order, so the order of the model's parts changes nothing.
 */
export function figureParts(
  ctx,
  { drawn = ctx.ids, solidsOf = ctx.solidsOf } = {},
) {
  const { figure, index, heroIds, cam } = ctx;
  const ids = ctx.ids.filter((id) => drawn.includes(id));
  const parts = ids.map((id) => {
    const p = figure.parts[index.get(id)];
    const isHero = heroIds.has(id);
    return part(cam, {
      id,
      role: "prop",
      hover: isHero && p.on?.hover ? "lift" : "none",
      solids: solidsOf.get(id),
      arcs: true,
      ...(isHero ? { slot: "accent" } : {}),
    });
  });
  const lineTones = {};
  for (const id of ids) {
    const tone = figure.parts[index.get(id)].tone;
    if (tone && tone !== "edge") lineTones[id] = FIGURE_TONES[tone];
  }
  return { parts, lineTones };
}

/**
 * The still of figure body `figure`. Options: `title` (required, the accessible name; an
 * illustration file's own `title`), `hero` (the hero drawing, the kit's default when left out)
 * and `source`. Returns `{ ok: true, findings: [], svg, meta }`, or `{ ok: false, findings }`
 * with the validator's findings, or this module's (`code: "derive"`, each naming its field).
 */
export function deriveStill(figure, { title, hero, source = null } = {}) {
  if (typeof title !== "string" || !title.trim())
    throw new TypeError(
      "deriveStill needs a title (the still's accessible name)",
    );
  const ctx = figureContext(figure);
  if (!ctx.ok) return { ok: false, findings: ctx.findings };
  const { cam, ids, index, solidsOf, carried } = ctx;
  const { parts, lineTones } = figureParts(ctx);

  // The poses: every declared state of a part, with the parts mounted on it following.
  const origin = cam.project([0, 0, 0]);
  const e1 = cam.project([1, 0, 0]).map((v, i) => v - origin[i]);
  const e2 = cam.project([0, 1, 0]).map((v, i) => v - origin[i]);
  const det = e1[0] * e2[1] - e1[1] * e2[0];
  /** A ground move (world pixels) that shifts the screen by (sx, sy). */
  const shift = (sx, sy) => [
    (sx * e2[1] - sy * e2[0]) / det,
    (e1[0] * sy - e1[1] * sx) / det,
    0,
  ];
  const poses = [];
  for (const id of ids) {
    const states = figure.parts[index.get(id)].states ?? {};
    for (const name of Object.keys(states).sort()) {
      const state = states[name];
      const moved = carried(id).sort();
      if (!state.turn) {
        poses.push(
          Object.fromEntries(
            moved.map((m) => [m, state.move.map((v) => v * S)]),
          ),
        );
        continue;
      }
      // A turn is not a move: its screen bounds are measured from the turned faces, and two
      // moves of the rest bounds give the fit the same box.
      const low = {};
      const high = {};
      for (const m of moved) {
        const pts = solidsOf
          .get(m)
          .flatMap((x) => x.faces.flatMap((f) => f.pts));
        const rest = screenRect(cam, pts);
        const turned = screenRect(
          cam,
          pts.map((q) => posed(q, state)),
        );
        low[m] = shift(turned.x0 - rest.x0, turned.y0 - rest.y0);
        high[m] = shift(turned.x1 - rest.x1, turned.y1 - rest.y1);
      }
      poses.push(low, high);
    }
  }

  return drawFigure(ctx, parts, lineTones, {
    title,
    hero,
    source,
    poses,
    what: "the still",
  });
}

/**
 * Draws kit parts of a prepared figure under the line look (shared with `frames.mjs`):
 * `render`'s line options from `options` (`poses`, `plate`, `heroless`; `hero` only when
 * given) and the figure's own `dense`. Returns `{ ok: true, findings: [], svg, meta }`, or a
 * refusal naming `what` the kit refused.
 */
export function drawFigure(
  ctx,
  parts,
  lineTones,
  { title, hero, source = null, poses, plate, heroless, what },
) {
  const { figure, cam } = ctx;
  let out;
  try {
    out = render(parts, {
      camera: cam,
      title,
      family: FIGURE_FAMILY,
      source,
      profile: LINE_PROFILE,
      ...(hero !== undefined ? { hero } : {}),
      ...(poses !== undefined ? { poses } : {}),
      ...(plate !== undefined ? { plate } : {}),
      ...(heroless ? { heroless: true } : {}),
      ...(figure.dense !== undefined ? { dense: figure.dense } : {}),
      ...(Object.keys(lineTones).length ? { lineTones } : {}),
    });
  } catch (error) {
    const message = `the kit refused ${what}: ${error.message}`;
    return {
      ok: false,
      findings: [
        { code: "derive", path: "figure", message: `figure: ${message}` },
      ],
    };
  }
  return { ok: true, findings: [], svg: out.svg, meta: out.meta };
}
