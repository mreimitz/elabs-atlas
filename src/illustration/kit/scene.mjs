/**
 * The renderer: orders parts (depth sort along the camera's view in iso, role
 * order in flat), wraps each in a `g` carrying the contract's part
 * attributes, sizes the view box to the drawing plus padding, and serialises
 * SVG plus its sidecar meta.
 */
import { iso } from "./camera.mjs";
import {
  CELL,
  CLOCK,
  DEFAULT_HERO,
  FONT,
  LEVEL,
  LINE_HEROES,
  LINE_LOOK,
  LINE_PROFILE,
  REGISTERED_PROFILES,
} from "./tokens.mjs";
import {
  drawSolids,
  lineSolid,
  solidShape,
  solidsOf,
  stageDefaultOf,
} from "./solid.mjs";
import { geometry, rectOf, unionRect } from "./svg.mjs";

export const CONTRACT = "atlas-illustration/1";

// DG-182: the decorative floor grid (`decor`) is drawn first, behind everything.
const ROLE_RANK = {
  decor: -1,
  group: 0,
  slab: 0,
  connector: 1,
  prop: 2,
  label: 3,
};

// DG-470: depth comes from a camera's view direction (`camera.mjs`); without one, the iso view.
const ISO_VIEW = iso().view;

/**
 * Is world box `a` drawn behind `b` for the view direction `view` (default iso)? true, false,
 * or null (no separating axis).
 */
export function behind(a, b, view = ISO_VIEW) {
  for (let i = 0; i < 3; i += 1) {
    if (view[i] === 0) continue;
    // Wholly lower on an axis is farther when the viewer is on its + side.
    if (a[i + 3] <= b[i] + 1e-6) return view[i] > 0;
    if (b[i + 3] <= a[i] + 1e-6) return view[i] < 0;
  }
  return null;
}

/** A box centre's nearness along `v` (larger is nearer). */
const centreSum = (b, v) =>
  (b[0] * v[0] +
    b[3] * v[0] +
    b[1] * v[1] +
    b[4] * v[1] +
    b[2] * v[2] +
    b[5] * v[2]) /
  2;
const overlaps = (r, s) =>
  r.x0 < s.x1 && s.x0 < r.x1 && r.y0 < s.y1 && s.y0 < r.y1;

/**
 * Depth-sort items `{ box, rect }` (world box, screen rect) for the view
 * direction `view` (default iso): only pairs whose screen rectangles overlap
 * constrain the order; ties keep the input order; a cycle breaks at the
 * farthest remaining item.
 */
export function depthSort(items, view = ISO_VIEW) {
  const n = items.length;
  const after = Array.from({ length: n }, () => new Set());
  const indegree = new Array(n).fill(0);
  for (let i = 0; i < n; i += 1)
    for (let j = i + 1; j < n; j += 1) {
      if (!overlaps(items[i].rect, items[j].rect)) continue;
      let order = behind(items[i].box, items[j].box, view);
      if (order === null)
        order = centreSum(items[i].box, view) <= centreSum(items[j].box, view);
      const [first, second] = order ? [i, j] : [j, i];
      if (!after[first].has(second)) {
        after[first].add(second);
        indegree[second] += 1;
      }
    }
  const done = new Array(n).fill(false);
  const out = [];
  while (out.length < n) {
    let pick = -1;
    for (let i = 0; i < n; i += 1)
      if (!done[i] && indegree[i] === 0) {
        pick = i;
        break;
      }
    if (pick < 0) {
      let best = Infinity;
      for (let i = 0; i < n; i += 1)
        if (!done[i] && centreSum(items[i].box, view) < best) {
          best = centreSum(items[i].box, view);
          pick = i;
        }
    }
    done[pick] = true;
    out.push(items[pick]);
    for (const k of after[pick]) indegree[k] -= 1;
  }
  return out;
}

// ------------------------------------------------------------ serialise

const ROUNDED = new Set([
  "d",
  "points",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "width",
  "height",
  "transform",
]);

/** A number as short text: `digits` decimals, no trailing zeros, no -0. */
export function num(value, digits = 2) {
  const f = 10 ** digits;
  let v = Math.round(value * f) / f;
  if (Object.is(v, -0)) v = 0;
  return String(v);
}

function roundIn(text, digits) {
  return text.replace(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi, (m) =>
    num(Number(m), digits),
  );
}

const escape = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function attrText(key, value) {
  let v = value;
  if (typeof v === "number") v = num(v, key === "transform" ? 4 : 2);
  else if (ROUNDED.has(key))
    v = roundIn(String(v), key === "transform" ? 4 : 2);
  return `${key}="${escape(v)}"`;
}

/** Serialise an element node with two-space indentation. */
export function serialize(node, depth = 0) {
  const pad = "  ".repeat(depth);
  const attrs = Object.entries(node.attrs).map(([k, v]) => attrText(k, v));
  const open = `${pad}<${node.name}${attrs.length ? ` ${attrs.join(" ")}` : ""}`;
  if (node.text && !node.children.length)
    return `${open}>${escape(node.text)}</${node.name}>`;
  if (!node.children.length) return `${open}/>`;
  return `${open}>\n${node.children.map((c) => serialize(c, depth + 1)).join("\n")}\n${pad}</${node.name}>`;
}

// --------------------------------------------------------------- render

function partNode(p, view) {
  const attrs = { "data-part": p.id, "data-role": p.role };
  if (p.hover && p.hover !== "none") attrs["data-hover"] = p.hover;
  if (p.axis) attrs["data-axis"] = p.axis;
  if (p.slot) attrs["data-slot"] = p.slot;
  if (p.motion) attrs["data-motion"] = p.motion;
  const children = [
    ...p.elements,
    ...orderChildren(p.parts ?? [], view).map((c) => partNode(c, view)),
  ];
  return { name: "g", attrs, children, text: "" };
}

/**
 * A group's children back to front: the decor first, then the boxed parts
 * depth-sorted like the top level (DG-182: a scene group holds a plinth, a
 * hero and floating cards that overlap on screen), then the rest in order.
 */
function orderChildren(parts, view) {
  const decor = parts.filter((p) => p.role === "decor");
  const boxed = parts.filter((p) => p.box && p.role !== "decor");
  const rest = parts.filter((p) => !decor.includes(p) && !boxed.includes(p));
  const sorted = depthSort(
    boxed.map((p) => ({
      part: p,
      box: p.box,
      rect: nodeRect(partNode(p, view)) ?? { x0: 0, y0: 0, x1: 0, y1: 0 },
    })),
    view,
  ).map((i) => i.part);
  return [...decor, ...sorted, ...rest];
}

/** Screen rectangle of a part node (shapes and text estimates). */
export function nodeRect(node) {
  const { shapes, texts } = geometry({
    name: "g",
    attrs: {},
    children: [node],
    text: "",
  });
  let r = null;
  for (const s of shapes)
    for (const sp of s.subpaths)
      if (sp.pts.length) r = unionRect(r, rectOf(sp.pts));
  for (const t of texts) r = unionRect(r, t.rect);
  return r;
}

function collect(parts, parent, out = []) {
  for (const p of parts) {
    out.push({ part: p, parent });
    collect(p.parts ?? [], p.id, out);
  }
  return out;
}

/**
 * The sidecar's camera. iso keeps its fixed record. DG-470: another 3D camera (the 2:1
 * `dimetric` one, or any `orthographic` one) records its kind, cells, the screen angle of its
 * x ground axis below the horizontal (degrees, two decimals; 26.57 for 2:1) and the azimuth
 * and elevation it was made with.
 */
function cameraMeta(camera) {
  if (camera.kind === "iso")
    return {
      kind: "iso",
      cell: camera.cell ?? CELL,
      level: camera.level ?? LEVEL,
      angle: 30,
    };
  if (camera.kind === "flat" || !camera.view)
    return { kind: "flat", grid: camera.grid };
  const [ax, ay] = camera.axes.x;
  const angle = (Math.atan2(Math.abs(ay), Math.abs(ax)) * 180) / Math.PI;
  return {
    kind: camera.kind,
    cell: camera.cell ?? CELL,
    level: camera.level ?? LEVEL,
    angle: Number(angle.toFixed(2)),
    azimuth: camera.azimuth,
    elevation: camera.elevation,
  };
}

/**
 * The sidecar's projection: the space its parts live in, `flat` (the page) or `iso` (the 3D
 * world in cells and levels, parts placed by world boxes). DG-470: every 3D camera draws in the
 * `iso` space, the 2:1 one too; `camera.kind` in the sidecar names the camera itself. The
 * vocabulary stays the two values the dialect and the audit know.
 */
function projectionOf(camera) {
  return camera.kind === "flat" || !camera.view ? camera.kind : "iso";
}

/**
 * Render parts to `{ svg, meta }`. Options: `camera` (required), `title`
 * (required; the accessible name), `family`, `source`, `anchor`
 * ("centre" default), `bleed` (false), `padding` (16 px). `motion` (DG-237) is
 * `{ mode, steps }`: the sequence the sidecar records (part ids per step) beside the
 * one clock; the audit checks it. Omitted, the sidecar carries no `motion` key.
 *
 * DG-471: `profile: "atlas-line/1"` draws the figure in the line look (`lineRender`), with its
 * own options `hero`, `fit`, `poses`, `plateWidth` and `dense`. Without it, nothing changes.
 *
 * DG-472: under the line profile, `lineTones` (`{ partId: token }`, optional) outlines a part that
 * is not the hero in another line tone of `LINE_PART_TONES` instead of `ink-edge`. Left out,
 * every outline is drawn exactly as before.
 *
 * DG-472: two more line options, each read only when given. `heroless: true` draws a line figure
 * with no hero (no part in the accent slot; one that is there is refused). `plate` draws into the
 * plate of an earlier line render instead of fitting one: give that render's `meta` (or
 * `{ viewBox, size }` from it), and the view box, the drawn size and the crease scale are taken
 * from it unchanged, so a frame lines up with its still.
 */
export function render(parts, options = {}) {
  const {
    profile,
    hero,
    fit,
    poses,
    plateWidth,
    dense,
    lineTones,
    heroless,
    plate,
    ...rest
  } = options;
  if (profile !== undefined && !REGISTERED_PROFILES.includes(profile))
    throw new Error(
      `render: unknown profile ${JSON.stringify(profile)}: use ${REGISTERED_PROFILES.join(", ")}, or leave it out`,
    );
  if (profile === LINE_PROFILE)
    return lineRender(parts, rest, {
      hero,
      fit,
      poses,
      plateWidth,
      dense,
      lineTones,
      heroless,
      plate,
    });
  const extra = LINE_OPTIONS.find((k) => options[k] !== undefined);
  if (extra)
    throw new Error(
      `render: "${extra}" is a line profile option: pass profile "${LINE_PROFILE}" with it`,
    );
  return renderParts(parts, rest, null);
}

const LINE_OPTIONS = [
  "hero",
  "fit",
  "poses",
  "plateWidth",
  "dense",
  "lineTones",
  "heroless",
  "plate",
];

/**
 * DG-472: the line tones a part that is not the hero may be outlined in under `render`'s
 * `lineTones` option: the silhouette (the default), the inner line and the flat mark tone.
 */
export const LINE_PART_TONES = Object.freeze([
  "ink-edge",
  "ink-mid",
  "ink-mark",
]);

/** The first `wash` or `shade` fill among `elements` and their children, or null. */
function washOf(elements) {
  for (const e of elements ?? []) {
    const tone = /^var\(--(wash|shade)\b/.exec(
      String(e.attrs?.fill ?? ""),
    )?.[1];
    if (tone) return tone;
    const inner = washOf(e.children);
    if (inner) return inner;
  }
  return null;
}

function renderParts(
  parts,
  {
    camera,
    title,
    family = "illustration",
    source,
    anchor = "centre",
    bleed = false,
    padding = 16,
    motion,
  } = {},
  plate,
) {
  if (!camera) throw new Error("render needs a camera");
  if (!title) throw new Error("render needs a title (the accessible name)");
  const all = collect(parts, null);
  const seen = new Set();
  for (const { part } of all) {
    if (seen.has(part.id)) throw new Error(`duplicate part id "${part.id}"`);
    seen.add(part.id);
  }
  // A 3D camera depth-sorts along its view; group children of a flat drawing keep the iso order.
  const view = camera.kind === "flat" ? null : camera.view;
  const nodes = new Map(parts.map((p) => [p, partNode(p, view ?? ISO_VIEW)]));
  const rects = new Map(parts.map((p) => [p, nodeRect(nodes.get(p))]));
  let ordered;
  if (view) {
    const boxed = parts.filter((p) => p.box);
    const rest = parts.filter((p) => !boxed.includes(p));
    const sorted = depthSort(
      boxed.map((p) => ({
        part: p,
        box: p.box,
        rect: rects.get(p) ?? { x0: 0, y0: 0, x1: 0, y1: 0 },
      })),
      view,
    ).map((i) => i.part);
    rest.sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role]);
    ordered = [
      ...rest.filter((p) => p.role === "decor"),
      ...sorted,
      ...rest.filter((p) => p.role !== "decor"),
    ];
  } else {
    ordered = parts
      .map((p, i) => ({ p, i }))
      .sort((a, b) => ROLE_RANK[a.p.role] - ROLE_RANK[b.p.role] || a.i - b.i)
      .map((x) => x.p);
  }
  let bounds = null;
  for (const r of rects.values()) if (r) bounds = unionRect(bounds, r);
  if (!bounds) throw new Error("nothing to draw");
  let x0, y0, width, height;
  if (plate) [x0, y0, width, height] = plate.viewBox;
  else {
    x0 = Math.floor(bounds.x0 - 1 - padding);
    y0 = Math.floor(bounds.y0 - 1 - padding);
    width = Math.ceil(bounds.x1 + 1 + padding) - x0;
    height = Math.ceil(bounds.y1 + 1 + padding) - y0;
  }
  const size = plate ? plate.size : { width, height };
  const root = {
    name: "svg",
    attrs: {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `${x0} ${y0} ${width} ${height}`,
      width: size.width,
      height: size.height,
      fill: "none",
      "font-family": FONT.family,
      role: "img",
      "aria-label": title,
    },
    children: [
      { name: "title", attrs: {}, children: [], text: title },
      ...ordered.map((p) => nodes.get(p)),
    ],
    text: "",
  };
  const svg = `${serialize(root)}\n`;
  const slots = {};
  const hover = {};
  const metaParts = all.map(({ part, parent }) => {
    if (part.slot) (slots[part.slot] ??= []).push(part.id);
    if (part.hover && part.hover !== "none")
      (hover[part.hover] ??= []).push(part.id);
    const entry = { id: part.id, role: part.role };
    if (parent) entry.parent = parent;
    if (part.hover && part.hover !== "none") entry.hover = part.hover;
    if (part.axis) entry.axis = part.axis;
    if (part.slot) entry.slot = part.slot;
    if (part.motion) entry.motion = part.motion;
    if (part.for) entry.for = part.for;
    if (part.box) entry.box = part.box.map((v) => Number(num(v)));
    return entry;
  });
  const meta = {
    contract: CONTRACT,
    title,
    family,
    projection: projectionOf(camera),
    camera: cameraMeta(camera),
    size: { width: size.width, height: size.height },
    viewBox: [x0, y0, width, height],
    anchor,
    bleed,
    source: source ?? null,
    slots,
    hover,
    parts: metaParts,
  };
  if (motion)
    meta.motion = {
      mode: motion.mode,
      clock: { ...CLOCK },
      steps: (motion.steps ?? []).map((ids) => [...ids]),
    };
  return { svg, meta };
}

// ------------------------------------------------------------ the line look (DG-471)

/**
 * DG-472: for a hero family of two or more members, the parts of each later member that are drawn
 * as the first member's, moved: `Map(part, { from: first member's part, by: [dx, dy] })`, `by`
 * the screen offset of the members' low corners in hundredths of a pixel. A member matches when
 * its parts pair with the first member's part for part: the same solids at the same place from
 * the member's low corner (`solidShape`), and the same drawing options. Empty when there is no
 * family, or no member matches.
 */
function familyCopies(cam, heroParts, recOf, solidsUnder) {
  const copies = new Map();
  if (heroParts.length < 2) return copies;
  const lowOf = (p) =>
    [0, 1, 2].map((i) => Math.min(...solidsUnder(p).map((x) => x.box[i])));
  const placed = (x, low) =>
    JSON.stringify([
      solidShape(x),
      x.box.map((v, i) => Number(num(v - low[i % 3]))),
      x.repeated === true,
    ]);
  const sameOptions = (a, b) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
      (k) => k === "object" || k === "profile" || a[k] === b[k],
    );
  const [first, ...rest] = heroParts;
  const low0 = lowOf(first);
  const [fx, fy] = cam.project(low0);
  for (const member of rest) {
    const low = lowOf(member);
    const pairs = [];
    const match = (a, b) => {
      const ra = recOf.get(a);
      const rb = recOf.get(b);
      if (!ra !== !rb) return false;
      if (ra) {
        if (
          ra.solids.length !== rb.solids.length ||
          !sameOptions(ra.options, rb.options) ||
          ra.solids.some(
            (x, i) => placed(x, low0) !== placed(rb.solids[i], low),
          )
        )
          return false;
        pairs.push([a, b]);
      }
      const ca = a.parts ?? [];
      const cb = b.parts ?? [];
      return ca.length === cb.length && ca.every((c, i) => match(c, cb[i]));
    };
    if (!match(first, member)) continue;
    const [mx, my] = cam.project(low);
    const by = [Number(num(mx - fx)), Number(num(my - fy))];
    for (const [from, part] of pairs) copies.set(part, { from, by });
  }
  return copies;
}

/** A path's data moved by `[dx, dy]`: its absolute M, L and A commands; null for any other. */
function shiftPath(d, [dx, dy]) {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens || tokens.join("").length !== d.replace(/[\s,]/g, "").length)
    return null;
  const shift = (v, by) => String(Number(num(Number(v) + by)));
  let out = "";
  let command = null;
  let at = 0;
  let last = "";
  for (const t of tokens) {
    if (/^[A-Za-z]$/.test(t)) {
      if (!"MLAZ".includes(t)) return null;
      command = t;
      at = 0;
      out += t;
      last = "command";
      continue;
    }
    if (command === null || command === "Z") return null;
    const size = command === "A" ? 7 : 2;
    const k = at % size;
    const x = size === 7 ? k === 5 : k === 0;
    const y = size === 7 ? k === 6 : k === 1;
    const value = x ? shift(t, dx) : y ? shift(t, dy) : t;
    out += last === "number" ? ` ${value}` : value;
    at += 1;
    last = "number";
  }
  return out;
}

/**
 * DG-472: drawn element nodes moved on screen by `[dx, dy]`: path data, and the translation of
 * a `matrix(...)` transform (what it holds is left as drawn). Null when a node places itself any
 * other way, so its member is drawn on its own instead.
 */
function shiftNodes(nodes, by) {
  const out = [];
  for (const n of nodes) {
    const attrs = { ...n.attrs };
    let children = n.children;
    if (attrs.transform != null) {
      const m = /^matrix\(([^)]*)\)$/.exec(String(attrs.transform).trim());
      const v = m?.[1]
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (!v || v.length !== 6 || !v.every(Number.isFinite)) return null;
      attrs.transform = `matrix(${[...v.slice(0, 4), v[4] + by[0], v[5] + by[1]].join(" ")})`;
    } else {
      const placing = ["x", "y", "cx", "cy", "x1", "y1", "x2", "y2", "points"];
      if (placing.some((k) => attrs[k] != null)) return null;
      if (attrs.d != null) {
        attrs.d = shiftPath(String(attrs.d), by);
        if (attrs.d === null) return null;
      }
      children = shiftNodes(children ?? [], by);
      if (!children) return null;
    }
    out.push({ ...n, attrs, children });
  }
  return out;
}

/**
 * DG-472: the structure of drawn element nodes: the node tree and every attribute, with the
 * numbers in path data and transforms masked (the command letters stay), so two drawings that
 * differ only in where they stand read the same, and any other difference does not.
 */
function drawnShape(nodes) {
  const mask = (v) =>
    String(v).replace(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi, "#");
  const shape = (list) =>
    (list ?? []).map((n) => ({
      ...n,
      attrs: Object.fromEntries(
        Object.entries(n.attrs ?? {}).map(([k, v]) => [
          k,
          k === "d" || k === "transform" ? mask(v) : v,
        ]),
      ),
      children: shape(n.children),
    }));
  return JSON.stringify(shape(nodes));
}

/**
 * DG-471: render under the line profile (RS-15 line look). Every part drawn from solids is drawn
 * again in the line look: faces `paper`, outlines 1 px (`ink-edge`, or the hero drawing's token on
 * the hero; the solid-accent drawing also fills the hero's tops `accent` and its sides
 * `accent-side`), flat marks thin, seams in the face's fill. A part whose elements were changed
 * after it was built is refused, since drawing it again would lose them. The crease `object` box is the whole
 * figure's (the union of its solids at rest); a part that gives its own must give the same one.
 * The plate is 5:4 and the figure's bounds, over the rest pose and every pose in `poses`
 * (`{ partId: [dx, dy, dz] }` in world pixels), take `fit` of its width, centred. The plate is
 * drawn `plateWidth` pixels wide (default its own width), and the crease thin rule is measured at
 * that width. No background, no plinth, and decor only where a part asks for it.
 */
function lineRender(parts, rest, o) {
  const cam = rest.camera;
  if (!cam) throw new Error("render needs a camera");
  if (cam.kind === "flat" || !cam.view)
    throw new Error(
      `render: the line profile draws solids, which need a 3D camera such as iso`,
    );
  // DG-472: a figure drawn with no hero, only when asked.
  if (o.heroless !== undefined && typeof o.heroless !== "boolean")
    throw new Error(`render: heroless must be true or false`);
  const heroless = o.heroless === true;
  if (heroless && o.hero !== undefined)
    throw new Error(
      `render: hero names the hero's drawing, and a heroless figure has no hero: leave hero out`,
    );
  const given = givenPlate(o.plate);
  if (given && o.plateWidth !== undefined)
    throw new Error(
      `render: plate and plateWidth both set the drawn width: give one of them`,
    );
  if (given && o.fit !== undefined)
    throw new Error(
      `render: plate is the plate drawn into, so fit (the share of a fitted plate) has no effect: give one of them`,
    );
  const names = Object.keys(LINE_HEROES);
  const heroes = `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  const hero = o.hero ?? DEFAULT_HERO;
  if (!Object.hasOwn(LINE_HEROES, hero))
    throw new Error(
      `render: unknown hero drawing ${JSON.stringify(hero)}: use ${heroes}`,
    );
  const [lo, hi] = LINE_LOOK.fits;
  const fit = o.fit ?? LINE_LOOK.fit;
  if (!(typeof fit === "number" && fit >= lo && fit <= hi))
    throw new Error(
      `render: fit must be ${lo} to ${hi} (the figure's share of the plate width), not ${JSON.stringify(fit)}`,
    );
  if (o.dense !== undefined && typeof o.dense !== "boolean")
    throw new Error(`render: dense must be true or false`);
  const poses = o.poses ?? [];
  if (!Array.isArray(poses))
    throw new Error(`render: poses must be a list of { partId: [dx, dy, dz] }`);

  // The parts drawn from solids, which of them the hero holds, and the hero itself.
  const records = [];
  const heroParts = [];
  const byId = new Map();
  const walk = (p, inHero) => {
    byId.set(p.id, p);
    const unasked = stageDefaultOf(p);
    if (unasked === "grid")
      throw new Error(
        `render: part "${p.id}" is a floor grid its stage added unasked: a line figure stands on nothing (build the stage with profile "${LINE_PROFILE}", and grid: {} to keep the grid)`,
      );
    if (unasked === "float")
      throw new Error(
        `render: part "${p.id}" floats on hover because its stage was built without the line profile: a line figure floats only when asked (build the stage with profile "${LINE_PROFILE}", and float: true to keep the float)`,
      );
    const rec = solidsOf(p);
    const isHero = !inHero && p.slot === "accent";
    if (isHero) heroParts.push(p);
    if (rec) {
      if (rec.after.length)
        throw new Error(
          `render: part "${p.id}" carries a texture: a line figure's faces stay plain`,
        );
      // The line profile draws the part again from its solids: elements changed after it was
      // built would be lost, so they are refused (a part still waiting for its crease has none).
      const own = Object.getOwnPropertyDescriptor(p, "elements");
      if (own && "value" in own && JSON.stringify(own.value) !== rec.drawn)
        throw new Error(
          `render: part "${p.id}" has elements its solids do not draw: the line profile draws a part again from its solids, so elements added or changed after it was built would be lost (leave its elements as built, or keep a shaded profile)`,
        );
      records.push({ part: p, rec, hero: inHero || isHero });
    } else if (p.role === "label")
      throw new Error(
        `render: part "${p.id}" is a label: a line figure stays wordless`,
      );
    else if (p.role === "decor" && washOf(p.elements))
      throw new Error(
        `render: decor part "${p.id}" is filled with ${washOf(p.elements)}: a line figure has no wash or shade fill, its decor included`,
      );
    else if (p.role !== "decor" && p.elements.length)
      throw new Error(
        `render: part "${p.id}" is drawn from elements, not solids: the line profile draws again only parts built from solids (technical parts and hand-drawn elements keep a shaded profile)`,
      );
    for (const c of p.parts ?? []) walk(c, inHero || isHero);
  };
  for (const p of parts) walk(p, false);
  // DG-472: an outline tone per part, read only when given.
  const lineTones = o.lineTones !== undefined ? o.lineTones : {};
  if (
    lineTones === null ||
    typeof lineTones !== "object" ||
    Array.isArray(lineTones)
  )
    throw new Error(`render: lineTones must be { partId: token }`);
  for (const [id, token] of Object.entries(lineTones)) {
    const rec = records.find((r) => r.part.id === id);
    if (!rec)
      throw new Error(
        `render: lineTones names "${id}", which is not a part drawn from solids`,
      );
    if (rec.hero)
      throw new Error(
        `render: lineTones names "${id}", which the hero holds: the hero is outlined in its hero drawing`,
      );
    if (!LINE_PART_TONES.includes(token))
      throw new Error(
        `render: lineTones gives "${id}" ${JSON.stringify(token)}: use ${LINE_PART_TONES.join(", ")}`,
      );
  }
  if (heroless && heroParts.length)
    throw new Error(
      `render: heroless: true draws a figure with no hero, but ${heroParts.map((p) => `"${p.id}"`).join(", ")} ${heroParts.length === 1 ? "takes" : "take"} the accent slot: leave heroless out, or the accent slot`,
    );
  if (!heroParts.length && !heroless)
    throw new Error(
      `render: a line figure needs one hero: give one part, or one family of identical parts, the accent slot`,
    );
  const solidsUnder = (p) => [
    ...(solidsOf(p)?.solids ?? []),
    ...(p.parts ?? []).flatMap(solidsUnder),
  ];
  const shapes = heroParts.map((p) => {
    const solids = solidsUnder(p);
    if (!solids.length)
      throw new Error(`render: hero "${p.id}" must be drawn from solids`);
    const low = [0, 1, 2].map((i) => Math.min(...solids.map((x) => x.box[i])));
    return JSON.stringify(
      solids.map((x) => [
        solidShape(x),
        x.box.map((v, i) => Number(num(v - low[i % 3]))),
      ]),
    );
  });
  if (shapes.some((x) => x !== shapes[0]))
    throw new Error(
      `render: a line figure has one hero, or one family of identical parts: ${heroParts.map((p) => `"${p.id}"`).join(", ")} are not the same part`,
    );
  const count = records.reduce((n, r) => n + r.rec.solids.length, 0);
  if (count > LINE_LOOK.solids && o.dense !== true)
    throw new Error(
      `render: ${count} solids is more than ${LINE_LOOK.solids}: a line figure that dense must say so (dense: true)`,
    );

  // The crease object box: the whole figure's.
  const all = records.flatMap((r) => r.rec.solids);
  const object = [0, 1, 2, 3, 4, 5].map((i) =>
    (i < 3 ? Math.min : Math.max)(...all.map((x) => x.box[i])),
  );
  for (const { part: p, rec } of records) {
    const given = rec.options.object;
    if (given == null) continue;
    if (
      !Array.isArray(given) ||
      given.length !== 6 ||
      given.some((v, i) => Math.abs(v - object[i]) > 1e-9)
    )
      throw new Error(
        `render: part "${p.id}" gives object ${JSON.stringify(given)}, but the figure's box is ${JSON.stringify(object.map((v) => Number(num(v))))}: under render the object box is the whole figure's, so leave it out or give the same box`,
      );
  }

  const lineOf = new Map(
    records.map((r) => [
      r.part,
      r.hero
        ? LINE_HEROES[hero].line
        : Object.hasOwn(lineTones, r.part.id)
          ? lineTones[r.part.id]
          : LINE_LOOK.edge,
    ]),
  );
  // A filled hero drawing (solid-accent) paints the hero's tops and sides; every other part stays paper.
  const facesOf = new Map(
    records.map((r) => [r.part, r.hero ? LINE_HEROES[hero].faces : undefined]),
  );
  const recOf = new Map(records.map((r) => [r.part, r.rec]));
  // DG-472: each later member of a hero family is drawn as the first member, moved on screen by
  // the projected offset of its low corner, so float noise at another position cannot change its
  // face order or its arcs. A member whose parts do not match the first one's part for part is
  // drawn on its own, as before.
  const copyOf = familyCopies(cam, heroParts, recOf, solidsUnder);
  const redraw = (p, crease, scale, drawn = new Map()) => {
    const q = {};
    for (const k of Object.keys(p))
      if (k !== "elements" && k !== "parts") q[k] = p[k];
    const rec = recOf.get(p);
    q.elements = rec
      ? drawSolids(
          cam,
          rec.solids.map((x) =>
            lineSolid(x, lineOf.get(p), { crease, faces: facesOf.get(p) }),
          ),
          { ...rec.options, profile: LINE_PROFILE, object, scale },
        )
      : p.elements;
    drawn.set(p, q.elements);
    q.parts = (p.parts ?? []).map((c) => redraw(c, crease, scale, drawn));
    return q;
  };
  const drawAll = (crease, scale) => {
    const drawn = new Map();
    const out = parts.map((p) => redraw(p, crease, scale, drawn));
    if (!copyOf.size) return out;
    const place = (q, p) => {
      const copy = copyOf.get(p);
      const shifted = copy && shiftNodes(drawn.get(copy.from), copy.by);
      // The copy stands in only for a drawing of the same structure: a member authored another
      // way (exact curves, smooth groups) keeps its own drawing, so the audit still sees it.
      const moved =
        shifted && drawnShape(shifted) === drawnShape(q.elements)
          ? shifted
          : null;
      const own = p.parts ?? [];
      return {
        ...q,
        ...(moved ? { elements: moved } : {}),
        parts: q.parts.map((c, i) => place(c, own[i])),
      };
    };
    return out.map((q, i) => place(q, parts[i]));
  };

  // The fit, measured without creases (a crease lies inside its top face).
  const view = cam.view;
  const measured = drawAll(false, 1);
  const rectOfPart = new Map();
  const index = (q) => {
    rectOfPart.set(q.id, nodeRect(partNode(q, view)));
    for (const c of q.parts) index(c);
  };
  measured.forEach(index);
  let bounds = null;
  for (const q of measured) {
    const r = rectOfPart.get(q.id);
    if (r) bounds = unionRect(bounds, r);
  }
  if (!bounds) throw new Error("nothing to draw");
  const [ox, oy] = cam.project([0, 0, 0]);
  poses.forEach((pose, i) => {
    if (pose === null || typeof pose !== "object" || Array.isArray(pose))
      throw new Error(`render: pose ${i} must be { partId: [dx, dy, dz] }`);
    for (const [id, d] of Object.entries(pose)) {
      if (!byId.has(id))
        throw new Error(`render: pose ${i} names an unknown part "${id}"`);
      if (!Array.isArray(d) || d.length !== 3 || !d.every(Number.isFinite))
        throw new Error(
          `render: pose ${i} moves "${id}" by ${JSON.stringify(d)}, not [dx, dy, dz]`,
        );
      const r = rectOfPart.get(id);
      if (!r) continue;
      const [px, py] = cam.project(d);
      const dx = px - ox;
      const dy = py - oy;
      bounds = unionRect(bounds, {
        x0: r.x0 + dx,
        y0: r.y0 + dy,
        x1: r.x1 + dx,
        y1: r.y1 + dy,
      });
    }
  });
  const bx0 = bounds.x0 - 1;
  const by0 = bounds.y0 - 1;
  const bw = bounds.x1 + 1 - bx0;
  const bh = bounds.y1 + 1 - by0;
  // DG-472: a given plate is drawn into unchanged, its view box, drawn size and crease scale.
  const { x0, y0, W, H, drawnWidth } = given
    ? {
        x0: given.viewBox[0],
        y0: given.viewBox[1],
        W: given.viewBox[2],
        H: given.viewBox[3],
        drawnWidth: given.size.width,
      }
    : fittedPlate(o, { bx0, by0, bw, bh }, fit);
  const final = drawAll(true, drawnWidth / W);
  const out = renderParts(final, rest, {
    viewBox: [x0, y0, W, H],
    size: {
      width: drawnWidth,
      height: (drawnWidth * LINE_LOOK.plate[1]) / LINE_LOOK.plate[0],
    },
  });
  out.meta.authoring = { themeProfile: LINE_PROFILE };
  out.meta.line = {
    hero: heroless ? null : hero,
    ...(heroless ? { heroless: true } : {}),
    fit,
    share: Number(num(bw / W, 3)),
    bounds: [bx0, by0, bw, bh].map((v) => Number(num(v))),
    plate: [W, H],
    drawnWidth,
    solids: count,
    dense: o.dense === true,
    poses: poses.length,
  };
  return out;
}

/**
 * The plate `render` fits to a figure's bounds (`bx0`, `by0`, `bw`, `bh`) at `fit`: `{ x0, y0, W,
 * H, drawnWidth }`.
 */
function fittedPlate(o, { bx0, by0, bw, bh }, fit) {
  const [lo, hi] = LINE_LOOK.fits;
  // The plate width: a multiple of 5 (its 4/5 height stays whole) holding the share in range.
  const least = Math.ceil(bw / hi / 5) * 5;
  const most = Math.floor(bw / lo / 5) * 5;
  if (least > most)
    throw new Error(`render: the figure is too small for a plate`);
  const W = Math.min(most, Math.max(least, Math.round(bw / fit / 5) * 5));
  const H = (W * LINE_LOOK.plate[1]) / LINE_LOOK.plate[0];
  if (bh > H)
    throw new Error(
      `render: the figure is too tall for the ${LINE_LOOK.plate.join(":")} plate at fit ${fit}: lower fit (down to ${lo}) or draw it wider`,
    );
  const drawnWidth = o.plateWidth ?? W;
  if (
    !Number.isInteger(drawnWidth) ||
    drawnWidth <= 0 ||
    drawnWidth % LINE_LOOK.plate[0] !== 0
  )
    throw new Error(
      `render: plateWidth must be a whole number of pixels divisible by ${LINE_LOOK.plate[0]}, not ${JSON.stringify(o.plateWidth)}`,
    );
  const x0 = Math.round(bx0 + bw / 2 - W / 2);
  const y0 = Math.round(by0 + bh / 2 - H / 2);
  return { x0, y0, W, H, drawnWidth };
}

/**
 * DG-472: the plate of an earlier line render, given as `render`'s `plate` option (that render's
 * `meta`, or `{ viewBox, size }` from it), checked: a whole-pixel view box whose width is a
 * multiple of the plate's 5 and whose height is 4/5 of it, and a drawn size of the same kind.
 * Null when none is given.
 */
function givenPlate(plate) {
  if (plate === undefined) return null;
  const [pw, ph] = LINE_LOOK.plate;
  const refuse = (what) =>
    new Error(
      `render: plate ${what}: give an earlier line render's meta, or { viewBox, size } from it`,
    );
  if (plate === null || typeof plate !== "object" || Array.isArray(plate))
    throw refuse(`must be an object, not ${JSON.stringify(plate)}`);
  const vb = plate.viewBox;
  if (!Array.isArray(vb) || vb.length !== 4 || !vb.every(Number.isInteger))
    throw refuse(
      `viewBox must be four whole numbers [x, y, width, height], not ${JSON.stringify(vb)}`,
    );
  if (!(vb[2] > 0) || vb[2] % pw !== 0 || vb[3] * pw !== vb[2] * ph)
    throw refuse(
      `viewBox ${JSON.stringify(vb)} is not a ${pw}:${ph} plate whose width is a multiple of ${pw}`,
    );
  const size = plate.size;
  if (
    size === null ||
    typeof size !== "object" ||
    !Number.isInteger(size.width) ||
    !(size.width > 0) ||
    size.width % pw !== 0 ||
    size.height !== (size.width * ph) / pw
  )
    throw refuse(
      `size must be { width, height }, a ${pw}:${ph} drawn size whose width is a whole multiple of ${pw}, not ${JSON.stringify(size)}`,
    );
  return { viewBox: [...vb], size: { width: size.width, height: size.height } };
}

// ------------------------------------------------------------ meta JSON

/**
 * JSON in the layout Prettier gives it: objects expanded, arrays of
 * primitives on one line when they fit in 80 columns.
 */
export function metaJson(value) {
  const write = (v, indent, used = 0) => {
    const pad = "  ".repeat(indent);
    const inner = "  ".repeat(indent + 1);
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      if (v.every((x) => x === null || typeof x !== "object")) {
        const flat = `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
        if (used + flat.length <= 80) return flat;
      }
      // DG-237: arrays of short arrays (motion steps) stay on one line unless Prettier breaks them
      // (more than one element and every element holds more than one entry).
      const rows = (x) =>
        Array.isArray(x) && x.every((y) => y === null || typeof y !== "object");
      if (v.every(rows) && !(v.length > 1 && v.every((x) => x.length > 1))) {
        const flat = `[${v.map((x) => `[${x.map((y) => JSON.stringify(y)).join(", ")}]`).join(", ")}]`;
        if (used + flat.length <= 80) return flat;
      }
      return `[\n${v.map((x, i) => inner + write(x, indent + 1, inner.length + (i < v.length - 1 ? 1 : 0))).join(",\n")}\n${pad}]`;
    }
    if (v && typeof v === "object") {
      const keys = Object.keys(v);
      if (!keys.length) return "{}";
      return `{\n${keys.map((k, i) => `${inner}${JSON.stringify(k)}: ${write(v[k], indent + 1, inner.length + JSON.stringify(k).length + 2 + (i < keys.length - 1 ? 1 : 0))}`).join(",\n")}\n${pad}}`;
    }
    return JSON.stringify(v);
  };
  return `${write(value, 0)}\n`;
}
