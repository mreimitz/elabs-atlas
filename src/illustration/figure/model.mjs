/**
 * DG-472: the figure model `atlas-figure/1`, an object described as data (RS-15 live figure
 * engine concept, "The model replaces figure code", as amended 2026-11-30). This module checks
 * an already-loaded figure body (the value under an illustration file's `figure:` key) against
 * the closed shape: solids, mounting, one hero or one hero family and its states. It returns
 * findings and never throws on bad input; it reads nothing, runs nothing and keeps no state.
 *
 * A model is data: every value is a number, an id, a word from a closed list or (only
 * `dense`) a boolean. An unknown field, a string where a number belongs, a function, a
 * non-plain object, NaN or an infinity is refused, so there is no room for an expression, a
 * colour, an outside reference or a timing value other than `hold`.
 *
 * Each finding is `{ code, path, message }`; `path` names the field from the body's root
 * (`figure.parts[2].mounts.on`) and `message` begins with it. Findings come in the order the
 * body is read, so the same body always gives the same list.
 */

/** The model identifier a body names in `model`. */
export const FIGURE_MODEL = "atlas-figure/1";

/** The bounds of version 1 (`coordinate` and `degrees` are this module's, see ROUND-TRIP.md). */
export const FIGURE_LIMITS = Object.freeze({
  parts: 24,
  solids: 80,
  states: 4,
  marks: 32,
  family: Object.freeze([2, 12]),
  repeat: Object.freeze([2, 24]),
  polygon: Object.freeze([3, 64]),
  hold: Object.freeze([0, 5000]),
  /** Above this many solids (repeats counted) a figure says `dense: true`, as the kit's line render requires. */
  dense: 16,
  /** Every coordinate, radius, move and step lies within plus or minus this many model units. */
  coordinate: 1000,
  degrees: 360,
});

/** The closed word lists. */
export const FIGURE_WORDS = Object.freeze({
  intro: Object.freeze(["stack", "draw", "none"]),
  from: Object.freeze(["up", "front", "side"]),
  axis: Object.freeze(["x", "y", "z"]),
  tone: Object.freeze(["edge", "mid", "lo"]),
  clock: Object.freeze(["tween", "spring"]),
  face: Object.freeze(["up", "front", "side"]),
  event: Object.freeze(["hover", "click"]),
});

/** The id pattern of a part and a state: the kit's and the audit's part id pattern. */
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** `rest` is the pose every part returns to; no state takes its name. */
const RESERVED_STATE = "rest";
const EPS = 1e-9;

const BODY_FIELDS = ["model", "intro", "hero", "parts", "dense"];
const PART_FIELDS = ["id", "mounts", "solids", "tone", "states", "on", "clock"];
const MOUNT_FIELDS = ["on", "from"];
const SOLID_FIELDS = [
  "rrect",
  "r",
  "circle",
  "at",
  "polygon",
  "axis",
  "span",
  "crease",
  "marks",
  "repeat",
];
const FOOTPRINTS = ["rrect", "circle", "polygon"];
const MARK_FIELDS = ["face", "line", "rrect", "r", "circle", "at"];
const MARK_SHAPES = ["line", "rrect", "circle"];
const REPEAT_FIELDS = ["count", "step"];
const STATE_FIELDS = ["move", "turn"];
const TURN_FIELDS = ["about", "axis", "degrees"];
const CLICK_FIELDS = ["to", "hold"];

/** The world axis a face's outward normal points along, and the two world axes of its plane. */
const FACE = Object.freeze({
  up: Object.freeze({ normal: "z", plane: ["x", "y"] }),
  front: Object.freeze({ normal: "y", plane: ["x", "z"] }),
  side: Object.freeze({ normal: "x", plane: ["y", "z"] }),
});
/** The world axes of a footprint's (u, v) for each extrusion axis (the kit's `axisPoint`). */
const UV = Object.freeze({ z: ["x", "y"], x: ["y", "z"], y: ["x", "z"] });

const isPlain = (v) =>
  v !== null &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const kindOf = (v) =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "a list"
      : isPlain(v)
        ? "a map"
        : typeof v === "object"
          ? "an object that is not plain data"
          : typeof v === "number"
            ? Number.isFinite(v)
              ? "a number"
              : `${v}`
            : `a ${typeof v}`;
const keyPath = (path, key) =>
  /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)
    ? `${path}.${key}`
    : `${path}[${JSON.stringify(key)}]`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const has = (o, k) => Object.hasOwn(o, k);
const quote = (v) => JSON.stringify(v);

/** A JSON text of `v` with sorted keys and numbers rounded to 1e-6, for comparing parts. */
function canonical(v) {
  if (isNum(v)) return String(Math.round(v * 1e6) / 1e6 + 0);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isPlain(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${quote(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  return quote(v);
}

/**
 * Checks a figure body. Returns every finding (an empty list means the body is a valid
 * `atlas-figure/1` model).
 */
export function validateFigure(figure, { path: root = "figure" } = {}) {
  const findings = [];
  const add = (code, path, message) =>
    findings.push({ code, path, message: `${path}: ${message}` });

  /** Refuses a value that is not a plain map, and every field outside `allowed`. */
  const fields = (v, path, allowed, required = []) => {
    if (!isPlain(v)) {
      add("type", path, `must be a map, not ${kindOf(v)}`);
      return false;
    }
    for (const k of Object.keys(v))
      if (!allowed.includes(k))
        add(
          "unknown-field",
          keyPath(path, k),
          `unknown field ${quote(k)}; ${path} takes ${allowed.join(", ")}`,
        );
    for (const k of required)
      if (!has(v, k)) add("required", keyPath(path, k), "is required");
    return true;
  };
  const num = (v, path, { min, max, above, integer = false } = {}) => {
    if (!isNum(v)) {
      add("type", path, `must be a number, not ${kindOf(v)}`);
      return false;
    }
    if (integer && !Number.isInteger(v)) {
      add("bound", path, `must be a whole number, not ${v}`);
      return false;
    }
    if (
      (min != null && v < min) ||
      (above != null && !(v > above)) ||
      (max != null && v > max)
    ) {
      const low =
        above != null ? `above ${above}` : min != null ? `${min}` : null;
      const range =
        low && max != null
          ? above != null
            ? `${low}, at most ${max}`
            : `${low} to ${max}`
          : low
            ? above != null
              ? low
              : `at least ${low}`
            : `at most ${max}`;
      add("bound", path, `${v} is out of bounds: ${range}`);
      return false;
    }
    return true;
  };
  const C = FIGURE_LIMITS.coordinate;
  const coord = (v, path) => num(v, path, { min: -C, max: C });
  const list = (v, path, n, item = coord) => {
    if (!Array.isArray(v)) {
      add("type", path, `must be a list of ${n}, not ${kindOf(v)}`);
      return false;
    }
    if (v.length !== n) {
      add("bound", path, `must have ${n} items, not ${v.length}`);
      return false;
    }
    return v.map((x, i) => item(x, `${path}[${i}]`)).every(Boolean);
  };
  const word = (v, path, words) => {
    if (typeof v !== "string" || !words.includes(v)) {
      add(
        "bound",
        path,
        `must be one of ${words.join(", ")}, not ${typeof v === "string" ? quote(v) : kindOf(v)}`,
      );
      return false;
    }
    return true;
  };
  const id = (v, path, what = "an id") => {
    if (typeof v !== "string") {
      add("type", path, `must be ${what}, not ${kindOf(v)}`);
      return false;
    }
    if (!ID.test(v)) {
      add(
        "bound",
        path,
        `${quote(v)} is not ${what}: a letter, then up to 63 letters, digits, "-" or "_"`,
      );
      return false;
    }
    return true;
  };

  if (!fields(figure, root, BODY_FIELDS, ["model", "intro", "hero", "parts"]))
    return findings;
  if (has(figure, "model") && figure.model !== FIGURE_MODEL)
    add(
      "bound",
      `${root}.model`,
      `must be ${quote(FIGURE_MODEL)}, not ${typeof figure.model === "string" ? quote(figure.model) : kindOf(figure.model)}`,
    );
  if (has(figure, "intro"))
    word(figure.intro, `${root}.intro`, FIGURE_WORDS.intro);
  if (has(figure, "dense") && typeof figure.dense !== "boolean")
    add(
      "type",
      `${root}.dense`,
      `must be true or false, not ${kindOf(figure.dense)}`,
    );

  // Parts: their ids first, so a mount may name any part.
  const parts = has(figure, "parts") ? figure.parts : [];
  const P = `${root}.parts`;
  if (has(figure, "parts")) {
    if (!Array.isArray(parts))
      add("type", P, `must be a list of parts, not ${kindOf(parts)}`);
    else if (parts.length === 0) add("bound", P, "needs at least one part");
    else if (parts.length > FIGURE_LIMITS.parts)
      add(
        "limit",
        P,
        `${parts.length} parts is more than ${FIGURE_LIMITS.parts}`,
      );
  }
  const partList = Array.isArray(parts) ? parts : [];
  /** id -> index of its first part. */
  const index = new Map();
  partList.forEach((p, i) => {
    if (!isPlain(p) || typeof p.id !== "string" || !ID.test(p.id)) return;
    if (index.has(p.id))
      add(
        "duplicate",
        `${P}[${i}].id`,
        `${quote(p.id)} is already the id of ${P}[${index.get(p.id)}]`,
      );
    else index.set(p.id, i);
  });

  // The hero: one part id, or a family of 2 to 12.
  const H = `${root}.hero`;
  let family = [];
  if (has(figure, "hero")) {
    const hero = figure.hero;
    const [lo, hi] = FIGURE_LIMITS.family;
    if (Array.isArray(hero)) {
      if (hero.length < lo || hero.length > hi)
        add(
          "bound",
          H,
          `a hero family has ${lo} to ${hi} parts, not ${hero.length}${hero.length === 1 ? ` (write the one id without a list)` : ""}`,
        );
      hero.forEach((h, k) => {
        const at = `${H}[${k}]`;
        if (Array.isArray(h)) {
          add(
            "hero",
            at,
            "must be a part id: a figure has at most one hero family",
          );
          return;
        }
        if (!id(h, at, "a part id")) return;
        if (!index.has(h))
          add("hero", at, `names ${quote(h)}, which is no part of the figure`);
        else if (hero.indexOf(h) !== k)
          add("hero", at, `${quote(h)} is already in the hero family`);
        else family.push(h);
      });
    } else if (id(hero, H, "a part id or a list of part ids")) {
      if (!index.has(hero))
        add("hero", H, `names ${quote(hero)}, which is no part of the figure`);
      else family = [hero];
    }
  }
  const heroIds = new Set(
    Array.isArray(figure.hero)
      ? figure.hero.filter((h) => typeof h === "string")
      : typeof figure.hero === "string"
        ? [figure.hero]
        : [],
  );

  let solids = 0;
  let marks = 0;
  /** Index -> the part's solids when every one of them is valid (for the family check). */
  const goodSolids = new Map();
  partList.forEach((p, i) => {
    const at = `${P}[${i}]`;
    const required = i === 0 ? ["id", "solids"] : ["id", "mounts", "solids"];
    if (!fields(p, at, PART_FIELDS, required)) return;
    if (has(p, "id")) id(p.id, `${at}.id`, "a part id");

    // Mounting: one tree in order; the first part is the root.
    if (i === 0 && has(p, "mounts"))
      add(
        "mounting",
        `${at}.mounts`,
        "the first part is the root and mounts on nothing",
      );
    else if (i > 0 && has(p, "mounts")) mount(p.mounts, i, `${at}.mounts`);

    if (has(p, "tone")) {
      if (word(p.tone, `${at}.tone`, FIGURE_WORDS.tone) && heroIds.has(p.id))
        add(
          "hero",
          `${at}.tone`,
          "the hero takes no tone: it is drawn in the hero drawing",
        );
    }

    if (has(p, "solids")) {
      if (!Array.isArray(p.solids))
        add(
          "type",
          `${at}.solids`,
          `must be a list of solids, not ${kindOf(p.solids)}`,
        );
      else if (p.solids.length === 0)
        add("bound", `${at}.solids`, "needs at least one solid");
      else {
        const ok = p.solids.map((s, j) => {
          const sp = `${at}.solids[${j}]`;
          const valid = solid(s, sp);
          const n =
            isPlain(s) &&
            isPlain(s.repeat) &&
            Number.isInteger(s.repeat.count) &&
            s.repeat.count >= 1
              ? s.repeat.count
              : 1;
          if (
            solids <= FIGURE_LIMITS.solids &&
            solids + n > FIGURE_LIMITS.solids
          )
            add(
              "limit",
              sp,
              `the figure reaches ${solids + n} solids here (repeats counted), more than ${FIGURE_LIMITS.solids}`,
            );
          solids += n;
          if (isPlain(s) && Array.isArray(s.marks))
            s.marks.forEach((_, k) => {
              marks += 1;
              if (marks === FIGURE_LIMITS.marks + 1)
                add(
                  "limit",
                  `${sp}.marks[${k}]`,
                  `the figure's mark number ${marks}: at most ${FIGURE_LIMITS.marks} marks per figure`,
                );
            });
          return valid;
        });
        if (ok.every(Boolean)) goodSolids.set(i, p.solids);
      }
    }

    // States: only on the hero or a part of its family.
    const hasStates = has(p, "states");
    if (hasStates) {
      if (!heroIds.has(p.id))
        add(
          "states",
          `${at}.states`,
          `only the hero or a part of the hero family has states, and ${quote(p.id)} is not the hero`,
        );
      states(p.states, `${at}.states`);
    }
    if (has(p, "on")) {
      if (!hasStates)
        add(
          "states",
          `${at}.on`,
          "a part without states has no pointer events",
        );
      else events(p.on, `${at}.on`, isPlain(p.states) ? p.states : {});
    }
    if (has(p, "clock")) {
      if (!hasStates)
        add("states", `${at}.clock`, "a part without states has no clock");
      else word(p.clock, `${at}.clock`, FIGURE_WORDS.clock);
    } else if (hasStates)
      add("required", `${at}.clock`, "is required on a part with states");
  });

  // The family: the same solids up to a move, the same states, on and clock.
  if (family.length > 1) {
    const first = index.get(family[0]);
    const ref = partList[first];
    for (const h of family.slice(1)) {
      const k = index.get(h);
      const other = partList[k];
      const at = `${P}[${k}]`;
      const a = goodSolids.get(first);
      const b = goodSolids.get(k);
      if (a && b) {
        const why = sameUpToMove(a, b);
        if (why)
          add(
            "family",
            `${at}.solids${why.at ?? ""}`,
            `${quote(h)} must be the same part as ${quote(family[0])}, the first of the hero family, moved: ${why.message}`,
          );
      }
      for (const f of ["states", "on", "clock"])
        if (canonical(other[f]) !== canonical(ref[f]))
          add(
            "family",
            `${at}.${f}`,
            `must be the same as ${quote(family[0])}'s ${f}, written out on every part of the hero family`,
          );
    }
  }

  if (
    solids > FIGURE_LIMITS.dense &&
    figure.dense !== true &&
    (!has(figure, "dense") || typeof figure.dense === "boolean")
  )
    add(
      "dense",
      `${root}.dense`,
      `the figure has ${solids} solids (repeats counted), more than ${FIGURE_LIMITS.dense}: a figure that dense must say so (dense: true)`,
    );

  return findings;

  function mount(m, i, at) {
    if (!fields(m, at, MOUNT_FIELDS, ["on", "from"])) return;
    if (has(m, "from")) {
      const f = m.from;
      if (Array.isArray(f)) {
        if (
          list(f, `${at}.from`, 3) &&
          !(
            f.filter((x) => x !== 0).length === 1 &&
            f.some((x) => Math.abs(x) === 1)
          )
        )
          add(
            "bound",
            `${at}.from`,
            `${quote(f)} is not a unit axis vector: one of [±1, 0, 0], [0, ±1, 0], [0, 0, ±1]`,
          );
      } else if (typeof f !== "string" || !FIGURE_WORDS.from.includes(f))
        add(
          "bound",
          `${at}.from`,
          `must be one of ${FIGURE_WORDS.from.join(", ")} or a unit axis vector [x, y, z], not ${typeof f === "string" ? quote(f) : kindOf(f)}`,
        );
    }
    if (!has(m, "on") || !id(m.on, `${at}.on`, "a part id")) return;
    const parent = index.get(m.on);
    if (parent == null) {
      add(
        "mounting",
        `${at}.on`,
        `names ${quote(m.on)}, which is no part of the figure`,
      );
      return;
    }
    // Follow the chain of parents: back to this part is a cycle. A legal figure's chain never
    // passes more than FIGURE_LIMITS.parts parts; past that the parts limit is already a finding,
    // so the walk stops there and a figure of thousands of parts is checked in linear time.
    // Over the limit, a cycle longer than the limit gets no cycle finding; the limit and
    // later-part findings still refuse it. A figure within the limit is checked as before.
    const chain = [partList[i].id];
    let j = parent;
    const seen = new Set();
    while (j != null && !seen.has(j) && seen.size < FIGURE_LIMITS.parts) {
      seen.add(j);
      chain.push(partList[j].id);
      if (j === i) {
        add(
          "mounting",
          `${at}.on`,
          `${quote(partList[i].id)} is in a mounting cycle (${chain.join(" -> ")})`,
        );
        return;
      }
      const up = partList[j]?.mounts?.on;
      j = typeof up === "string" ? index.get(up) : undefined;
    }
    if (parent > i)
      add(
        "mounting",
        `${at}.on`,
        `mounts on ${quote(m.on)}, a later part (${P}[${parent}]): a part mounts on an earlier one`,
      );
  }

  /** Checks one solid; true when it is valid. */
  function solid(s, at) {
    const before = findings.length;
    if (!fields(s, at, SOLID_FIELDS, ["span"])) return false;
    const given = FOOTPRINTS.filter((k) => has(s, k));
    if (given.length !== 1)
      add(
        "required",
        at,
        given.length
          ? `has ${given.join(" and ")}: a solid has exactly one footprint (rrect, circle or polygon)`
          : "needs a footprint: rrect, circle or polygon",
      );
    if (has(s, "r") && !has(s, "rrect"))
      add("unknown-field", `${at}.r`, "r rounds an rrect and needs one");
    if (has(s, "at") && !has(s, "circle"))
      add("unknown-field", `${at}.at`, "at places a circle and needs one");
    if (has(s, "circle") && !has(s, "at"))
      add("required", `${at}.at`, "is required with a circle");
    const box = given.length === 1 ? footprint(s, at, given[0]) : null;
    if (has(s, "axis")) word(s.axis, `${at}.axis`, FIGURE_WORDS.axis);
    if (
      has(s, "span") &&
      list(s.span, `${at}.span`, 2) &&
      !(s.span[1] > s.span[0])
    )
      add(
        "bound",
        `${at}.span`,
        `end ${s.span[1]} must be greater than start ${s.span[0]}`,
      );
    if (
      has(s, "repeat") &&
      fields(s.repeat, `${at}.repeat`, REPEAT_FIELDS, REPEAT_FIELDS)
    ) {
      const [lo, hi] = FIGURE_LIMITS.repeat;
      if (has(s.repeat, "count"))
        num(s.repeat.count, `${at}.repeat.count`, {
          min: lo,
          max: hi,
          integer: true,
        });
      if (
        has(s.repeat, "step") &&
        list(s.repeat.step, `${at}.repeat.step`, 3) &&
        s.repeat.step.every((x) => x === 0)
      )
        add("bound", `${at}.repeat.step`, "must move each copy: not [0, 0, 0]");
    }
    if (has(s, "crease")) {
      if (has(s, "repeat"))
        add(
          "bound",
          `${at}.crease`,
          "a repeated solid carries no crease (the dense rule)",
        );
      else if (has(s, "axis") && s.axis !== "z")
        add(
          "bound",
          `${at}.crease`,
          `a solid along ${s.axis} carries no crease: the line look rings only an upright solid's top (axis z)`,
        );
      else if (num(s.crease, `${at}.crease`, { above: 0 }) && box) {
        const side = Math.min(box[2] - box[0], box[3] - box[1]);
        if (!(s.crease < side / 2))
          add(
            "bound",
            `${at}.crease`,
            `${s.crease} must be under half the footprint's shorter side (${side}): under ${side / 2}`,
          );
      }
    }
    if (has(s, "marks")) {
      if (has(s, "repeat"))
        add("mark", `${at}.marks`, "a repeated solid carries no marks");
      else if (!Array.isArray(s.marks))
        add(
          "type",
          `${at}.marks`,
          `must be a list of marks, not ${kindOf(s.marks)}`,
        );
      else if (s.marks.length === 0)
        add("bound", `${at}.marks`, "needs at least one mark, or leave it out");
      else {
        const geometryOk = findings.length === before;
        s.marks.forEach((m, k) =>
          mark(m, `${at}.marks[${k}]`, geometryOk ? s : null),
        );
      }
    }
    return findings.length === before;
  }

  /** Checks a footprint; returns its bounding box [u0, v0, u1, v1] when valid. */
  function footprint(s, at, kind) {
    if (kind === "rrect") return rrect(s, at, "rrect");
    if (kind === "circle") {
      if (!num(s.circle, `${at}.circle`, { above: 0, max: C })) return null;
      if (!has(s, "at") || !list(s.at, `${at}.at`, 2)) return null;
      const [u, v] = s.at;
      return [u - s.circle, v - s.circle, u + s.circle, v + s.circle];
    }
    const pts = s.polygon;
    const p = `${at}.polygon`;
    const [lo, hi] = FIGURE_LIMITS.polygon;
    if (!Array.isArray(pts)) {
      add("type", p, `must be a list of [u, v] points, not ${kindOf(pts)}`);
      return null;
    }
    if (pts.length < lo || pts.length > hi) {
      add("bound", p, `a polygon has ${lo} to ${hi} points, not ${pts.length}`);
      return null;
    }
    if (!pts.map((q, k) => list(q, `${p}[${k}]`, 2)).every(Boolean))
      return null;
    const why = polygonFault(pts);
    if (why) {
      add("bound", p, why);
      return null;
    }
    const us = pts.map((q) => q[0]);
    const vs = pts.map((q) => q[1]);
    return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
  }

  /** Checks `o[key]` as [u0, v0, u1, v1] with its optional `r`; returns the box when valid. */
  function rrect(o, at, key) {
    const p = `${at}.${key}`;
    if (!list(o[key], p, 4)) return null;
    const [u0, v0, u1, v1] = o[key];
    if (!(u1 > u0 && v1 > v0)) {
      add(
        "bound",
        p,
        `must be [u0, v0, u1, v1] with u1 above u0 and v1 above v0`,
      );
      return null;
    }
    if (has(o, "r")) {
      const half = Math.min(u1 - u0, v1 - v0) / 2;
      if (!num(o.r, `${at}.r`, { min: 0, max: half })) return null;
    }
    return [u0, v0, u1, v1];
  }

  function mark(m, at, s) {
    if (!fields(m, at, MARK_FIELDS, ["face"])) return;
    const before = findings.length;
    const shapes = MARK_SHAPES.filter((k) => has(m, k));
    if (shapes.length !== 1)
      add(
        "required",
        at,
        shapes.length
          ? `has ${shapes.join(" and ")}: a mark has exactly one shape (line, rrect or circle)`
          : "needs a shape: line, rrect or circle",
      );
    if (has(m, "r") && !has(m, "rrect"))
      add("unknown-field", `${at}.r`, "r rounds an rrect and needs one");
    if (has(m, "at") && !has(m, "circle"))
      add("unknown-field", `${at}.at`, "at places a circle and needs one");
    if (has(m, "circle") && !has(m, "at"))
      add("required", `${at}.at`, "is required with a circle");
    const faceOk =
      has(m, "face") && word(m.face, `${at}.face`, FIGURE_WORDS.face);
    let shape = null;
    if (shapes.length === 1) {
      const kind = shapes[0];
      if (kind === "line") {
        if (list(m.line, `${at}.line`, 2, (q, p) => list(q, p, 2))) {
          const [[a, b], [c, d]] = m.line;
          if (a === c && b === d)
            add("bound", `${at}.line`, "its two ends must differ");
          else shape = { kind, ends: m.line };
        }
      } else if (kind === "rrect") {
        // Its rounded corners are judged as square ones: a mark whose box fits is never partly outside.
        const box = rrect(m, at, "rrect");
        if (box) shape = { kind, box };
      } else if (
        num(m.circle, `${at}.circle`, { above: 0, max: C }) &&
        has(m, "at") &&
        list(m.at, `${at}.at`, 2)
      )
        shape = { kind, at: m.at, r: m.circle };
    }
    if (!s || !faceOk || !shape || findings.length !== before) return;
    const region = faceRegion(s, m.face);
    if (typeof region === "string") add("mark", `${at}.face`, region);
    else if (!markInside(region, shape))
      add(
        "mark",
        at,
        `lies outside its face: the ${m.face} face of this solid, in the face's (${FACE[m.face].plane.join(", ")}) plane`,
      );
  }

  function states(st, at) {
    if (!isPlain(st)) {
      add("type", at, `must be a map of named states, not ${kindOf(st)}`);
      return;
    }
    const names = Object.keys(st);
    if (names.length === 0)
      add("bound", at, "needs at least one state, or leave it out");
    if (names.length > FIGURE_LIMITS.states)
      add(
        "limit",
        at,
        `${names.length} states is more than ${FIGURE_LIMITS.states} per part`,
      );
    for (const name of names) {
      const sp = keyPath(at, name);
      if (!ID.test(name))
        add(
          "bound",
          sp,
          `${quote(name)} is not a state name: a letter, then up to 63 letters, digits, "-" or "_"`,
        );
      else if (name === RESERVED_STATE)
        add(
          "bound",
          sp,
          `"rest" is the pose every part returns to, not a state`,
        );
      const v = st[name];
      if (!fields(v, sp, STATE_FIELDS)) continue;
      if (!has(v, "move") && !has(v, "turn"))
        add("required", sp, "needs a move, a turn or both");
      if (has(v, "move")) list(v.move, `${sp}.move`, 3);
      if (
        has(v, "turn") &&
        fields(v.turn, `${sp}.turn`, TURN_FIELDS, TURN_FIELDS)
      ) {
        if (has(v.turn, "about")) list(v.turn.about, `${sp}.turn.about`, 3);
        if (has(v.turn, "axis"))
          word(v.turn.axis, `${sp}.turn.axis`, FIGURE_WORDS.axis);
        if (has(v.turn, "degrees")) {
          const D = FIGURE_LIMITS.degrees;
          num(v.turn.degrees, `${sp}.turn.degrees`, { min: -D, max: D });
        }
      }
    }
  }

  function events(on, at, st) {
    if (!fields(on, at, FIGURE_WORDS.event)) return;
    if (Object.keys(on).length === 0)
      add("required", at, "needs hover, click or both, or leave it out");
    const target = (name, p) => {
      if (typeof name !== "string")
        add("type", p, `must be a state name, not ${kindOf(name)}`);
      else if (!has(st, name))
        add(
          "bound",
          p,
          `names ${quote(name)}, which is not a state of this part`,
        );
    };
    if (has(on, "hover")) target(on.hover, `${at}.hover`);
    if (has(on, "click")) {
      const c = on.click;
      if (typeof c === "string") target(c, `${at}.click`);
      else if (fields(c, `${at}.click`, CLICK_FIELDS, CLICK_FIELDS)) {
        if (has(c, "to")) target(c.to, `${at}.click.to`);
        if (has(c, "hold")) {
          const [lo, hi] = FIGURE_LIMITS.hold;
          num(c.hold, `${at}.click.hold`, { min: lo, max: hi, integer: true });
        }
      }
    }
  }
}

/** The number of solids a valid figure draws, repeats counted. */
export function figureSolidCount(figure) {
  return (figure?.parts ?? []).reduce(
    (n, p) =>
      n + (p?.solids ?? []).reduce((m, s) => m + (s?.repeat?.count ?? 1), 0),
    0,
  );
}

/** The number of marks a valid figure draws. */
export function figureMarkCount(figure) {
  return (figure?.parts ?? []).reduce(
    (n, p) =>
      n + (p?.solids ?? []).reduce((m, s) => m + (s?.marks?.length ?? 0), 0),
    0,
  );
}

/** Why a polygon is refused (repeated point, crossing edges, no area), or null. */
function polygonFault(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const [a, b] = pts[i];
    const [c, d] = pts[(i + 1) % n];
    if (a === c && b === d)
      return `points ${i} and ${(i + 1) % n} are the same point`;
  }
  for (let i = 0; i < n; i += 1)
    for (let j = i + 1; j < n; j += 1) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (crosses(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]))
        return `crosses itself: edge ${i} meets edge ${j}`;
    }
  let area = 0;
  for (let i = 0; i < n; i += 1) {
    const [a, b] = pts[i];
    const [c, d] = pts[(i + 1) % n];
    area += a * d - c * b;
  }
  if (Math.abs(area) < EPS) return "has no area: its points lie on one line";
  return null;
}

const orient = (p, q, r) => {
  const v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return Math.abs(v) < EPS ? 0 : Math.sign(v);
};
const onSegment = (p, q, r) =>
  Math.min(p[0], r[0]) - EPS <= q[0] &&
  q[0] <= Math.max(p[0], r[0]) + EPS &&
  Math.min(p[1], r[1]) - EPS <= q[1] &&
  q[1] <= Math.max(p[1], r[1]) + EPS;
/** Whether segments ab and cd touch or cross. */
function crosses(a, b, c, d) {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(a, c, b)) ||
    (o2 === 0 && onSegment(a, d, b)) ||
    (o3 === 0 && onSegment(c, a, d)) ||
    (o4 === 0 && onSegment(c, b, d))
  );
}

/** Whether (u, v) lies in polygon `pts` or on its edge. */
function inPolygon(pts, u, v) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const a = pts[i];
    const b = pts[j];
    if (orient(a, b, [u, v]) === 0 && onSegment(a, [u, v], b)) return true;
    if (
      a[1] > v !== b[1] > v &&
      u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}

/** Whether (u, v) lies in the rounded rectangle [u0, v0, u1, v1] with corner radius r. */
function inRrect([u0, v0, u1, v1], r, u, v) {
  if (u < u0 - EPS || u > u1 + EPS || v < v0 - EPS || v > v1 + EPS)
    return false;
  const cu = Math.min(Math.max(u, u0 + r), u1 - r);
  const cv = Math.min(Math.max(v, v0 + r), v1 - r);
  return Math.hypot(u - cu, v - cv) <= r + EPS;
}

/**
 * The region of a valid solid's face in the face's plane coordinates, or the reason the face
 * takes no mark. The end cap of the extrusion (the face whose normal is the solid's axis) is the
 * footprint itself; a side face is flat only on an rrect, between its rounded corners, along the
 * whole span. A region is { rrect: box, r }, { circle: r, at } or { polygon: points }.
 */
function faceRegion(s, face) {
  const axis = s.axis ?? "z";
  const { normal, plane } = FACE[face];
  if (normal === axis) {
    if (s.rrect) return { rrect: s.rrect, r: s.r ?? 0 };
    if (s.circle != null) return { circle: s.circle, at: s.at };
    return { polygon: s.polygon };
  }
  if (!s.rrect)
    return `the ${face} face of a ${s.circle != null ? "circle" : "polygon"} solid along ${axis} is not flat: only its end cap (${Object.keys(FACE).find((f) => FACE[f].normal === axis)}) takes marks`;
  const [ua, va] = UV[axis];
  const [u0, v0, u1, v1] = s.rrect;
  const r = s.r ?? 0;
  const range = {
    [axis]: s.span,
    [ua]: ua === normal ? [u0, u1] : [u0 + r, u1 - r],
    [va]: va === normal ? [v0, v1] : [v0 + r, v1 - r],
  };
  const [p, q] = plane.map((w) => range[w]);
  return { rrect: [p[0], q[0], p[1], q[1]], r: 0 };
}

/** The corners of box [u0, v0, u1, v1], in order around it. */
const corners = ([u0, v0, u1, v1]) => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

/**
 * Whether a mark shape lies wholly in a face region, edge included. Exact: a rounded or round
 * region is convex, so a line's ends or a box's corners decide it, and a circle is tested against
 * the region shrunk by its radius; on a polygon cap, which may be concave, every segment is also
 * walked across the polygon's edges.
 */
function markInside(region, shape) {
  const boxEdges = (box) =>
    corners(box).map((q, k, all) => [q, all[(k + 1) % 4]]);
  if (region.polygon) {
    const pts = region.polygon;
    if (shape.kind === "line") return segmentInPolygon(pts, ...shape.ends);
    if (shape.kind === "rrect")
      return boxEdges(shape.box).every(([p, q]) => segmentInPolygon(pts, p, q));
    const [u, v] = shape.at;
    return (
      inPolygon(pts, u, v) &&
      pts.every(
        (a, k) =>
          distanceToSegment([u, v], a, pts[(k + 1) % pts.length]) >=
          shape.r - EPS,
      )
    );
  }
  const inRegion = region.rrect
    ? (u, v) => inRrect(region.rrect, region.r, u, v)
    : (u, v) =>
        Math.hypot(u - region.at[0], v - region.at[1]) <= region.circle + EPS;
  if (shape.kind === "line")
    return shape.ends.every(([u, v]) => inRegion(u, v));
  if (shape.kind === "rrect")
    return corners(shape.box).every(([u, v]) => inRegion(u, v));
  const [u, v] = shape.at;
  const rho = shape.r;
  if (region.circle != null)
    return (
      Math.hypot(u - region.at[0], v - region.at[1]) + rho <=
      region.circle + EPS
    );
  // A rounded rectangle shrunk by rho: its box shrunk by rho, its corners rounded by r - rho.
  const [u0, v0, u1, v1] = region.rrect;
  const inner = [u0 + rho, v0 + rho, u1 - rho, v1 - rho];
  if (inner[2] < inner[0] - EPS || inner[3] < inner[1] - EPS) return false;
  return inRrect(inner, Math.max(region.r - rho, 0), u, v);
}

/** The distance from point p to segment ab. */
function distanceToSegment(p, a, b) {
  const du = b[0] - a[0];
  const dv = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * du + (p[1] - a[1]) * dv) / (du * du + dv * dv),
    ),
  );
  return Math.hypot(p[0] - (a[0] + t * du), p[1] - (a[1] + t * dv));
}

/**
 * Whether segment pq lies wholly in polygon `pts`, edge included. Both ends must be inside, it
 * must cross no polygon edge, and between every two points where it meets the polygon's outline
 * (at a vertex, or along an edge) it must stay inside: that catches a segment that leaves through
 * one vertex and comes back through another.
 */
function segmentInPolygon(pts, p, q) {
  if (!inPolygon(pts, ...p) || !inPolygon(pts, ...q)) return false;
  const n = pts.length;
  const du = q[0] - p[0];
  const dv = q[1] - p[1];
  const at = (w) =>
    ((w[0] - p[0]) * du + (w[1] - p[1]) * dv) / (du * du + dv * dv);
  const ts = [0, 1];
  for (let k = 0; k < n; k += 1) {
    const a = pts[k];
    const b = pts[(k + 1) % n];
    const o1 = orient(p, q, a);
    const o2 = orient(p, q, b);
    const o3 = orient(a, b, p);
    const o4 = orient(a, b, q);
    if (o1 * o2 < 0 && o3 * o4 < 0) return false;
    for (const w of [a, b])
      if (orient(p, q, w) === 0 && onSegment(p, w, q)) ts.push(at(w));
  }
  ts.sort((x, y) => x - y);
  for (let k = 1; k < ts.length; k += 1) {
    if (ts[k] - ts[k - 1] < EPS) continue;
    const t = (ts[k] + ts[k - 1]) / 2;
    if (!inPolygon(pts, p[0] + t * du, p[1] + t * dv)) return false;
  }
  return true;
}

/** The world box of one valid solid (its first copy). */
function worldLow(s) {
  const axis = s.axis ?? "z";
  const [ua, va] = UV[axis];
  let u;
  let v;
  if (s.rrect) [u, v] = s.rrect;
  else if (s.circle != null) [u, v] = [s.at[0] - s.circle, s.at[1] - s.circle];
  else
    [u, v] = [
      Math.min(...s.polygon.map((q) => q[0])),
      Math.min(...s.polygon.map((q) => q[1])),
    ];
  return { [ua]: u, [va]: v, [axis]: s.span[0] };
}

/** Solid `s` moved by the world vector `t` ({ x, y, z }). */
function moved(s, t) {
  const axis = s.axis ?? "z";
  const [ua, va] = UV[axis];
  const du = t[ua];
  const dv = t[va];
  const out = { ...s, axis, span: [s.span[0] + t[axis], s.span[1] + t[axis]] };
  if (s.rrect) out.r = s.r ?? 0;
  if (s.rrect)
    out.rrect = [
      s.rrect[0] + du,
      s.rrect[1] + dv,
      s.rrect[2] + du,
      s.rrect[3] + dv,
    ];
  if (s.at) out.at = [s.at[0] + du, s.at[1] + dv];
  if (s.polygon) out.polygon = s.polygon.map(([u, v]) => [u + du, v + dv]);
  if (s.marks)
    out.marks = s.marks.map((m) => {
      const [pa, qa] = FACE[m.face].plane;
      const [dp, dq] = [t[pa], t[qa]];
      const mm = { ...m };
      if (m.line) mm.line = m.line.map(([u, v]) => [u + dp, v + dq]);
      if (m.rrect) mm.r = m.r ?? 0;
      if (m.rrect)
        mm.rrect = [
          m.rrect[0] + dp,
          m.rrect[1] + dq,
          m.rrect[2] + dp,
          m.rrect[3] + dq,
        ];
      if (m.at) mm.at = [m.at[0] + dp, m.at[1] + dq];
      return mm;
    });
  return out;
}

/** Why solids `b` are not solids `a` moved (in order), as { at, message }, or null. */
function sameUpToMove(a, b) {
  if (a.length !== b.length)
    return { message: `it has ${b.length} solids, the first has ${a.length}` };
  const la = worldLow(a[0]);
  const lb = worldLow(b[0]);
  const t = { x: lb.x - la.x, y: lb.y - la.y, z: lb.z - la.z };
  for (let j = 0; j < a.length; j += 1) {
    const want = canonical(moved(a[j], t));
    const got = canonical(moved(b[j], { x: 0, y: 0, z: 0 }));
    if (want !== got)
      return {
        at: `[${j}]`,
        message: `solid ${j} is not solid ${j} of the first moved by [${t.x}, ${t.y}, ${t.z}]`,
      };
  }
  return null;
}
