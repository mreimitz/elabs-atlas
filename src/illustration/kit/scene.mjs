/**
 * The renderer: orders parts (depth sort along the camera's view in iso, role
 * order in flat), wraps each in a `g` carrying the contract's part
 * attributes, sizes the view box to the drawing plus padding, and serialises
 * SVG plus its sidecar meta.
 */
import { iso } from "./camera.mjs";
import { CELL, CLOCK, FONT, LEVEL } from "./tokens.mjs";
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
 */
export function render(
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
  const x0 = Math.floor(bounds.x0 - 1 - padding);
  const y0 = Math.floor(bounds.y0 - 1 - padding);
  const width = Math.ceil(bounds.x1 + 1 + padding) - x0;
  const height = Math.ceil(bounds.y1 + 1 + padding) - y0;
  const root = {
    name: "svg",
    attrs: {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `${x0} ${y0} ${width} ${height}`,
      width,
      height,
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
    size: { width, height },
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
