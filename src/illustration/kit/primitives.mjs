/**
 * Primitives. Each takes a camera (`flat()` or `iso()`) and options and
 * returns a part: `{ id, role, hover, axis, slot, for, box, elements, parts }`.
 * `elements` are contract SVG nodes in screen space (`{ name, attrs,
 * children, text }`); `parts` are child parts (groups only); `box` is the
 * part's world box `[x0, y0, z0, x1, y1, z1]` in pixels (iso only), which
 * the renderer depth-sorts and the sidecar records.
 *
 * Positions: flat `at` is `[x, y]` pixels on the 8 px grid, sizes are
 * pixels; iso `at` is `[col, row, level]` cells, sizes are cells (width,
 * depth) and levels (height). Colours are token names only.
 *
 * DG-470: what this file says of iso holds for the 2:1 `dimetric()` camera too: the solid
 * primitives (marked "iso only") draw in any 3D camera that sees the +x, +y and +z faces.
 */
import { applyMatrix, multiply } from "./camera.mjs";
import {
  ARROW,
  DOT_PITCH,
  DOT_R,
  DOUBLE_OFFSET,
  DROP,
  FONT,
  RADIUS,
  SLAB,
  LINE_PROFILE,
  STROKE,
  paint,
  strokeWeightsOf,
  weightWords,
} from "./tokens.mjs";
import { iconElementFrom } from "./icon-core.mjs";
import {
  boxSolid,
  cylinderSolid,
  decal,
  drawSolids,
  extrudeSolid,
  recordSolids,
  recordStageDefault,
  frustumSolid,
  roundRectProfile,
} from "./solid.mjs";

const ROLES = new Set(["slab", "prop", "label", "connector", "group", "decor"]);
const HOVERS = new Set(["lift", "tint", "glow", "float", "none"]);
const SLOTS = new Set(["label", "icon", "accent"]);
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** DG-183: the motions Atlas plays on a part (`data-motion`), up to all three. */
const MOTION = /^(draw|flow|pulse)(?: (draw|flow|pulse)){0,2}$/;
const DEFAULT_HOVER = { slab: "lift", prop: "tint" };

/**
 * An icon drawn by `screen` and `icon`. `o.icons(name, { weight })` returns
 * the converted icon (`icon-core.mjs`): the kit reads it from a file, the
 * app from the text it fetched, so this module stays free of Node APIs.
 */
function iconElement(o, name, matrix, options = {}) {
  if (typeof o.icons !== "function")
    throw new Error(`icon ${name}: no icon source was given (o.icons)`);
  const { ink, ...rest } = options;
  const element = iconElementFrom(o.icons(name, rest), matrix);
  // On a solid fill (`ink: "paper"`) every ink of the icon is drawn in paper.
  return ink === "paper" ? repaint(element, ink) : element;
}

// Every ink token, the line tones of a line figure and the hero's side tone (DG-471) included.
const INKS = [
  "ink",
  "ink-faint",
  "accent",
  "accent-2",
  "ink-edge",
  "ink-mid",
  "ink-mark",
  "accent-side",
].map((t) => paint(t));

/** A copy of `node` with every ink paint (fill and stroke) replaced by `token`. */
export function repaint(node, token) {
  const attrs = { ...node.attrs };
  for (const key of ["fill", "stroke"])
    if (INKS.includes(attrs[key])) attrs[key] = paint(token);
  return {
    ...node,
    attrs,
    children: (node.children ?? []).map((c) => repaint(c, token)),
  };
}

// ------------------------------------------------------------ elements

/** A contract element node; undefined attributes are dropped. */
export function el(name, attrs = {}, children = [], text = "") {
  const clean = {};
  for (const [k, v] of Object.entries(attrs)) if (v != null) clean[k] = v;
  return { name, attrs: clean, children, text };
}

/**
 * Stroke attributes for a token at one of the three weights. DG-471: under `profile`
 * `LINE_PROFILE` ("atlas-line/1") the thin 0.5 is a fourth; any other profile keeps the three.
 */
export function strokeOf(token = "ink", weight = STROKE.hairline, profile) {
  if (token === "none") return { stroke: "none" };
  const weights = strokeWeightsOf(profile);
  if (!weights.includes(weight))
    throw new Error(
      profile === LINE_PROFILE
        ? `stroke weight must be ${weightWords(weights, "or")} under ${LINE_PROFILE}, not ${weight}`
        : `stroke weight must be 0.75, 1 or 1.5, not ${weight}`,
    );
  return {
    stroke: paint(token),
    "stroke-width": weight,
    "vector-effect": "non-scaling-stroke",
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
  };
}

const pointList = (pts) => pts.map(([x, y]) => `${x},${y}`).join(" ");

/** A closed polygon in screen space. */
export function polygon(
  pts,
  { fill = "paper", stroke = "ink", weight, cls } = {},
) {
  return el("polygon", {
    class: cls,
    points: pointList(pts),
    fill: paint(fill),
    ...strokeOf(stroke, weight),
  });
}

/** An open polyline (one path) in screen space. */
export function polyline(pts, { stroke = "ink", weight, dash, cls } = {}) {
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
  return el("path", {
    class: cls,
    d,
    fill: "none",
    ...strokeOf(stroke, weight),
    "stroke-dasharray": dash,
  });
}

/** A text label in screen space. */
export function text(
  at,
  content,
  { anchor = "start", weight, size = FONT.size, fill = "ink" } = {},
) {
  return el(
    "text",
    {
      x: at[0],
      y: at[1],
      "font-size": size,
      "font-weight": weight,
      "text-anchor": anchor === "start" ? undefined : anchor,
      fill: paint(fill),
    },
    [],
    String(content),
  );
}

/**
 * Lines of `content` wrapped at `width` pixels (an estimate from FONT.advance): words are kept
 * whole, a word longer than the width stands on its own line.
 */
export function wrapText(content, width, size = FONT.size) {
  const fits = (line) => line.length * FONT.advance * size <= width;
  const lines = [];
  for (const paragraph of String(content).split(/\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (!line || fits(next)) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Text as one `text` element per line (wrapped at `width` when given), `lineHeight` apart. */
export function textBlock(at, content, { width, lineHeight, ...o } = {}) {
  const size = o.size ?? FONT.size;
  const lines = width ? wrapText(content, width, size) : [String(content)];
  const step = lineHeight ?? Math.round(size * 1.3);
  return lines.map((line, i) => text([at[0], at[1] + i * step], line, o));
}

/** The ink drawn on a fill: paper on the solid fills, else the ink token. */
export function inkOn(fill) {
  return fill === "accent" || fill === "accent-2" || fill === "ink"
    ? "paper"
    : "ink";
}

// ---------------------------------------------------------------- parts

/** Build a part, checking the closed attribute vocabulary. */
export function part(
  cam,
  {
    id,
    role,
    hover,
    axis,
    slot,
    motion,
    for: target,
    box,
    elements = [],
    parts = [],
    solids,
    icons,
    arcs,
    profile,
    object,
  },
) {
  if (!ID.test(id ?? "")) throw new Error(`part id "${id}" must match ${ID}`);
  if (!ROLES.has(role)) throw new Error(`part ${id}: unknown role "${role}"`);
  const h = hover ?? DEFAULT_HOVER[role] ?? "none";
  if (!HOVERS.has(h)) throw new Error(`part ${id}: unknown hover "${h}"`);
  const a =
    axis ??
    (h === "lift" || h === "float" ? (is3d(cam) ? "z" : "y") : undefined);
  if (a != null && !["x", "y", "z"].includes(a))
    throw new Error(`part ${id}: unknown axis "${a}"`);
  if (slot != null && !SLOTS.has(slot))
    throw new Error(`part ${id}: unknown slot "${slot}"`);
  if (motion != null && !MOTION.test(motion))
    throw new Error(
      `part ${id}: unknown motion "${motion}" (draw, flow or pulse, space separated)`,
    );
  if (solids != null) {
    // DG-471: a part drawn from its solids, so `render`'s line look can draw them again.
    if (!Array.isArray(solids) || !solids.length)
      throw new Error(`part ${id}: solids must be a list of solids`);
    if (elements.length)
      throw new Error(`part ${id}: give solids or elements, not both`);
    const made = {
      id,
      role,
      hover: h,
      axis: a,
      slot,
      ...(motion != null ? { motion } : {}),
      for: target,
      box: box ?? unionBox(solids.map((x) => x.box)),
      elements: [],
      parts,
    };
    return drawnFrom(cam, made, solids, { icons, arcs, profile, object });
  }
  return {
    id,
    role,
    hover: h,
    axis: a,
    slot,
    ...(motion != null ? { motion } : {}),
    for: target,
    box,
    elements,
    parts,
  };
}

/**
 * DG-471: draw `made`'s solids and record them. A creased part given no `object` box, under the
 * line profile or no profile, is drawn by `render` under the line profile, which takes the box
 * from the whole figure: reading its elements anywhere else refuses it, so a crease is never
 * dropped. A part given its box (the direct kit call) is drawn now, as before.
 */
function drawnFrom(cam, made, solids, options, after = []) {
  const record = { solids, options, after };
  recordSolids(made, record);
  const later =
    solids.some((x) => x.crease) &&
    options.object == null &&
    (options.profile == null || options.profile === LINE_PROFILE);
  if (!later) {
    made.elements = [...drawSolids(cam, solids, options), ...after];
    // What was drawn, as text, so `render` can tell a part whose elements changed afterwards.
    record.drawn = JSON.stringify(made.elements);
    return made;
  }
  Object.defineProperty(made, "elements", {
    enumerable: true,
    configurable: true,
    get() {
      throw new Error(
        `part ${made.id}: a crease is drawn only under the line profile, which takes the object's box from the whole figure: render it with profile "${LINE_PROFILE}", or pass profile and object to draw it here`,
      );
    },
  });
  return made;
}

/** A group of parts (role `group`). */
export function group(cam, { id, parts, hover = "none", axis, slot, motion }) {
  return part(cam, {
    id,
    role: "group",
    hover,
    axis,
    slot,
    motion,
    parts,
    box: unionBox(parts.map((p) => p.box)),
  });
}

export function unionBox(boxes) {
  const list = boxes.filter(Boolean);
  if (!list.length) return undefined;
  const out = [...list[0]];
  for (const b of list.slice(1))
    for (let i = 0; i < 3; i += 1) {
      out[i] = Math.min(out[i], b[i]);
      out[i + 3] = Math.max(out[i + 3], b[i + 3]);
    }
  return out;
}

// ------------------------------------------------------------- geometry

function centroid(pts) {
  const n = pts.length;
  return pts.reduce((acc, [x, y]) => [acc[0] + x / n, acc[1] + y / n], [0, 0]);
}

/** Convex hull (monotone chain) of screen points. */
export function hull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9
    )
      lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (const p of pts.reverse()) {
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9
    )
      upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const DEFAULT_FACES = { top: "paper", left: "wash", right: "shade" };

/**
 * A prism over a convex world-xy polygon from z0 to z1 (pixels): visible
 * side faces, then the top. Faces facing +y shade `left`, +x `right`.
 */
export function prism(
  cam,
  base,
  z0,
  z1,
  { faces = {}, stroke = "ink", weight, drop = false } = {},
) {
  const shade = { ...DEFAULT_FACES, ...faces };
  const out = [];
  const corners = base.flatMap(([x, y]) => [
    cam.project([x, y, z0]),
    cam.project([x, y, z1]),
  ]);
  if (drop) {
    const sil = hull(corners).map(([x, y]) => [x, y + DROP]);
    out.push(polygon(sil, { fill: "ink-faint", stroke: "none", cls: "drop" }));
  }
  const [cx, cy] = centroid(base);
  if (z1 > z0)
    base.forEach((p, i) => {
      const q = base[(i + 1) % base.length];
      let nx = q[1] - p[1];
      let ny = -(q[0] - p[0]);
      const mx = (p[0] + q[0]) / 2 - cx;
      const my = (p[1] + q[1]) / 2 - cy;
      if (nx * mx + ny * my < 0) {
        nx = -nx;
        ny = -ny;
      }
      if (nx + ny <= 1e-9) return;
      const quad = [
        [p[0], p[1], z1],
        [q[0], q[1], z1],
        [q[0], q[1], z0],
        [p[0], p[1], z0],
      ].map((w) => cam.project(w));
      out.push(
        polygon(quad, {
          fill: ny >= nx ? shade.left : shade.right,
          stroke,
          weight,
        }),
      );
    });
  out.push(
    polygon(
      base.map(([x, y]) => cam.project([x, y, z1])),
      { fill: shade.top, stroke, weight },
    ),
  );
  return out;
}

function boxBase(x0, y0, x1, y1) {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** Dotted texture: one path of zero-length round-capped segments. */
function dots(points) {
  if (!points.length) return [];
  const d = points.map(([x, y]) => `M${x} ${y}h0`).join("");
  return [
    el("path", {
      class: "texture",
      d,
      fill: "none",
      ...strokeOf("ink-faint", STROKE.emphasis),
    }),
  ];
}

function dotGrid(x0, y0, x1, y1, z, project, pitch = DOT_PITCH) {
  const pts = [];
  for (let y = y0 + pitch; y <= y1 - pitch + 1e-9; y += pitch)
    for (let x = x0 + pitch; x <= x1 - pitch + 1e-9; x += pitch)
      pts.push(project([x, y, z]));
  return pts;
}

const outline = (o) =>
  o.emphasis
    ? { stroke: "accent", weight: STROKE.emphasis }
    : { stroke: "ink", weight: STROKE.hairline };
const slotOf = (o) => o.slot ?? (o.emphasis ? "accent" : undefined);

// --------------------------------------------------------------- solids

/** A solid's outline: ink, or the accent for the subject, at the emphasis weight. */
const solidLine = (o) => ({
  stroke: o.emphasis ? "accent" : "ink",
  weight: STROKE.emphasis,
});

/**
 * DG-471: a primitive's `crease` (inset px) for its solid, or nothing. The ring is drawn only
 * when the primitive also names `profile: "atlas-line/1"` and the whole object's world box as
 * `object` (`drawOptions`); `solid.mjs` checks the rules and refuses a crease that breaks one.
 */
const creaseOf = (o) => (o.crease != null ? { crease: o.crease } : {});

/** The `drawSolids` options of a primitive: its icons, and the line profile's crease inputs. */
const drawOptions = (o) => ({
  icons: o.icons,
  profile: o.profile,
  object: o.object,
});

/** A crease asked of a primitive that gives none of its solids one is refused, not dropped. */
function noCrease(o, solids) {
  if (o.crease != null && !solids.some((s) => s.crease))
    throw new Error(`part ${o.id}: this primitive draws no crease`);
}

/** The flat camera draws no solid, so a crease asked of a part it draws is refused, not dropped. */
function flatNoCrease(o) {
  if (o.crease != null)
    throw new Error(
      `part ${o.id}: a flat camera draws no solid, so this part carries no crease`,
    );
}

/** Face details `{ top, left, right }` (lists of `solid.mjs` details) on a solid. */
function withDetails(solid, details) {
  for (const where of ["top", "left", "right"])
    if (details?.[where]?.length) decal(solid, where, details[where]);
  return solid;
}

/**
 * DG-470: true for a 3D camera (`iso`, the 2:1 `dimetric` or any `orthographic` one), false
 * for `flat`.
 */
function is3d(cam) {
  return cam.kind !== "flat" && Boolean(cam.view);
}

/**
 * True when the primitives draw solids for `cam`, false for the flat camera. The primitives
 * name the +y face `left` and the +x face `right` and draw the +z face as `top`, so a 3D
 * camera must see all three (`iso` and `dimetric` do: azimuth 45); another one is refused.
 */
function solid3d(cam, what) {
  if (!is3d(cam)) return false;
  if (cam.kind === "iso") return true;
  if (!cam.view.every((v) => v > 0))
    throw new Error(
      `${what} draws the +x, +y and +z faces; this camera (azimuth ${cam.azimuth}, elevation ${cam.elevation}) does not see all three`,
    );
  return true;
}

function isoOnly(cam, what) {
  if (!solid3d(cam, what))
    throw new Error(
      `${what} is a solid; it needs a 3D camera (iso or dimetric)`,
    );
}

/** A part drawn from solids; it lifts on hover (tint would flatten its shading). */
function solidPart(cam, o, solids, extra = {}) {
  noCrease(o, solids);
  const made = part(cam, {
    ...o,
    role: o.role ?? "prop",
    hover: o.hover ?? "lift",
    slot: slotOf(o),
    box: unionBox(solids.map((x) => x.box)),
    elements: [],
    solids: undefined,
    ...extra,
  });
  return drawnFrom(cam, made, solids, drawOptions(o));
}

function isoBox(cam, at, size, heightPx) {
  const [x0, y0, z0] = cam.place(at);
  const x1 = x0 + cam.span(size[0], "width");
  const y1 = y0 + cam.span(size[1], "depth");
  return [x0, y0, z0, x1, y1, z0 + heightPx];
}

function flatRect(cam, at, size) {
  const [x, y] = cam.place(at);
  return [x, y, cam.span(size[0], "width"), cam.span(size[1], "height")];
}

/** A rounded rectangle in screen space (`rx` defaults to RADIUS, fill to paper). */
export const roundRect = (x, y, w, h, o = {}) =>
  el("rect", {
    x,
    y,
    width: w,
    height: h,
    rx: o.rx ?? RADIUS,
    fill: paint(o.fill ?? "paper"),
    class: o.cls,
    ...strokeOf(o.stroke ?? "ink", o.weight),
    "stroke-dasharray": o.dash,
  });

// ----------------------------------------------------------- primitives

/**
 * A slab: iso, a SLAB-thick solid plate `size` [w, d] cells (with
 * `thickness` in levels to override, `radius` px to round its corners);
 * flat, a rounded plate with an SLAB-deep edge. `texture: true` adds the
 * dotted top; `details` puts face details on it (`solid.mjs`). DG-182: no
 * drop band; `drop: true` keeps the old one-step drop in flat.
 */
export function slab(cam, o) {
  const line = outline(o);
  if (solid3d(cam, "slab")) {
    const h = o.thickness != null ? o.thickness * cam.level : SLAB;
    const box = isoBox(cam, o.at, o.size, h);
    const [x0, y0, x1, y1, z1] = [box[0], box[1], box[3], box[4], box[5]];
    const solid = withDetails(
      boxSolid(box, {
        radius: o.radius,
        faces: o.faces,
        ...solidLine(o),
        ...creaseOf(o),
      }),
      o.details,
    );
    const after = o.texture
      ? dots(dotGrid(x0, y0, x1, y1, z1, cam.project))
      : [];
    const made = part(cam, {
      ...o,
      role: o.role ?? "slab",
      slot: slotOf(o),
      box,
      elements: [],
      solids: undefined,
    });
    return drawnFrom(cam, made, [solid], drawOptions(o), after);
  }
  flatNoCrease(o);
  const [x, y, w, h] = flatRect(cam, o.at, o.size);
  const elements = [];
  if (o.drop === true)
    elements.push(
      roundRect(x, y + SLAB + DROP, w, h, {
        fill: "ink-faint",
        stroke: "none",
        cls: "drop",
      }),
    );
  elements.push(
    roundRect(x, y + SLAB, w, h, { fill: o.faces?.left ?? "wash", ...line }),
  );
  elements.push(
    roundRect(x, y, w, h, { fill: o.faces?.top ?? "paper", ...line }),
  );
  if (o.texture)
    elements.push(...dots(dotGrid(x, y, x + w, y + h, 0, cam.project)));
  return part(cam, { ...o, role: o.role ?? "slab", slot: slotOf(o), elements });
}

/**
 * A stack of slabs exploded by `gap` (levels in iso, pixels in flat),
 * bottom first. `layers` is `[{ id, emphasis?, texture? }]`; the result is
 * a group whose layers lift along z (iso) or y (flat).
 */
export function stack(cam, o) {
  // DG-471: a stack's layers are repeated slabs, so the dense rule gives them no crease.
  if (o.crease != null || o.layers.some((layer) => layer.crease != null))
    throw new Error(
      `part ${o.id}: a stack's layers are repeated parts, so they carry no crease (the dense rule)`,
    );
  const layers = o.layers.map((layer, i) => {
    if (solid3d(cam, "stack")) {
      const t = (layer.thickness ?? SLAB / cam.level) + (o.gap ?? 1);
      return slab(cam, {
        size: o.size,
        texture: o.texture,
        ...layer,
        at: [o.at[0], o.at[1], (o.at[2] ?? 0) + i * t],
        hover: layer.hover ?? "lift",
        axis: "z",
      });
    }
    const step = cam.span(o.size[1]) + SLAB + DROP + (o.gap ?? 16);
    return slab(cam, {
      size: o.size,
      texture: o.texture,
      ...layer,
      at: [o.at[0], o.at[1] - i * step],
      hover: layer.hover ?? "lift",
      axis: "y",
    });
  });
  return group(cam, {
    id: o.id,
    parts: layers,
    hover: o.hover ?? "none",
    slot: o.slot,
  });
}

/** A card: flat, a rounded panel with an optional title; iso, a sheet on the floor. */
export function card(cam, o) {
  noCrease(o, []);
  const line = outline(o);
  if (solid3d(cam, "card")) {
    const box = isoBox(cam, o.at, o.size, 0);
    const [x0, y0, z0, x1, y1] = box;
    const elements = [
      polygon(
        boxBase(x0, y0, x1, y1).map(([x, y]) => cam.project([x, y, z0])),
        { fill: o.fill ?? "paper", ...line },
      ),
    ];
    return part(cam, {
      ...o,
      role: o.role ?? "prop",
      slot: slotOf(o),
      box,
      elements,
    });
  }
  const [x, y, w, h] = flatRect(cam, o.at, o.size);
  const elements = [
    roundRect(x, y, w, h, { fill: o.fill ?? "paper", ...line }),
  ];
  if (o.title)
    elements.push(
      text([x + 8, y + 20], o.title, {
        weight: o.emphasis ? FONT.subjectWeight : undefined,
        fill: inkOn(o.fill),
      }),
    );
  return part(cam, { ...o, role: o.role ?? "prop", slot: slotOf(o), elements });
}

/**
 * A screen: flat, a bezel, a display and a stand; iso, an upright panel
 * `size` [w cells, h levels] facing +y with the display on its front.
 * `icon` (an illustration icon name) is placed on the display.
 */
export function screen(cam, o) {
  const line = outline(o);
  if (solid3d(cam, "screen")) {
    const [x0, y0, z0] = cam.place(o.at);
    const w = cam.span(o.size[0], "width");
    const h = o.size[1] * cam.level;
    const depth = 4;
    const box = [x0, y0, z0, x0 + w, y0 + depth, z0 + h];
    const inset = 4;
    const front = [{ screen: [inset, inset, w - 2 * inset, h - 2 * inset] }];
    if (o.icon) {
      const s = Math.min(w, h) - 4 * inset;
      front.push({ icon: o.icon, at: [(w - s) / 2, (h - s) / 2], size: s });
    }
    const solid = decal(
      boxSolid(box, {
        faces: { left: "paper", ...o.faces },
        ...solidLine(o),
      }),
      "left",
      front,
    );
    noCrease(o, [solid]);
    const made = part(cam, {
      ...o,
      role: o.role ?? "prop",
      hover: o.hover ?? "lift",
      slot: o.slot ?? (o.icon ? "icon" : slotOf(o)),
      box,
      elements: [],
      solids: undefined,
    });
    return drawnFrom(cam, made, [solid], { icons: o.icons });
  }
  flatNoCrease(o);
  const [x, y, w, h] = flatRect(cam, o.at, o.size);
  const elements = [
    polygon(
      [
        [x + w / 2 - 4, y + h],
        [x + w / 2 + 4, y + h],
        [x + w / 2 + 8, y + h + 8],
        [x + w / 2 - 8, y + h + 8],
      ],
      { fill: "wash", ...line },
    ),
    roundRect(x, y, w, h, { fill: "paper", ...line }),
    roundRect(x + 4, y + 4, w - 8, h - 8, { fill: "wash", rx: 2 }),
  ];
  if (o.icon) {
    const s = Math.min(w, h) - 24;
    elements.push(
      iconElement(o, o.icon, [s, 0, 0, s, x + (w - s) / 2, y + (h - s) / 2]),
    );
  }
  return part(cam, {
    ...o,
    role: o.role ?? "prop",
    slot: o.slot ?? (o.icon ? "icon" : slotOf(o)),
    elements,
  });
}

/** A cube: iso, a prism `size` cells on a side; flat, a front face with an oblique top and side. */
export function cube(cam, o) {
  const line = outline(o);
  if (solid3d(cam, "cube")) {
    const s = cam.span(o.size);
    const box = isoBox(cam, o.at, [o.size, o.size], s);
    const solid = withDetails(
      boxSolid(box, {
        radius: o.radius,
        faces: o.faces,
        ...solidLine(o),
        ...creaseOf(o),
      }),
      o.details,
    );
    return solidPart(cam, o, [solid]);
  }
  flatNoCrease(o);
  const [x, y] = cam.place(o.at);
  const s = cam.span(o.size);
  const k = cam.grid;
  const elements = [
    polygon(
      [
        [x, y],
        [x + s, y],
        [x + s + k, y - k],
        [x + k, y - k],
      ],
      { fill: o.faces?.top ?? "paper", ...line },
    ),
    polygon(
      [
        [x + s, y],
        [x + s + k, y - k],
        [x + s + k, y + s - k],
        [x + s, y + s],
      ],
      { fill: o.faces?.right ?? "ink-faint", ...line },
    ),
    polygon(
      [
        [x, y],
        [x + s, y],
        [x + s, y + s],
        [x, y + s],
      ],
      { fill: o.faces?.left ?? "wash", ...line },
    ),
  ];
  return part(cam, { ...o, role: o.role ?? "prop", slot: slotOf(o), elements });
}

const ISO_RX = Math.SQRT2 * Math.cos(Math.PI / 6);
const ISO_RY = Math.SQRT2 * 0.5;

function drum(cx, topY, botY, rx, ry, line, fills) {
  const body = el("path", {
    d: `M${cx - rx} ${topY}L${cx - rx} ${botY}A${rx} ${ry} 0 0 0 ${cx + rx} ${botY}L${cx + rx} ${topY}A${rx} ${ry} 0 0 1 ${cx - rx} ${topY}Z`,
    fill: paint(fills.side),
    ...strokeOf(line.stroke, line.weight),
  });
  const top = el("ellipse", {
    cx,
    cy: topY,
    rx,
    ry,
    fill: paint(fills.top),
    ...strokeOf(line.stroke, line.weight),
  });
  return [body, top];
}

function cylinderShapes(cam, center, radius, z0, z1, line, faces) {
  const fills = { top: "paper", side: "wash", ...faces };
  if (cam.kind === "iso") {
    const [sx, topY] = cam.project([center[0], center[1], z1]);
    const [, botY] = cam.project([center[0], center[1], z0]);
    return drum(sx, topY, botY, radius * ISO_RX, radius * ISO_RY, line, fills);
  }
  const ry = radius / 3;
  return drum(
    center[0],
    center[1] - z1,
    center[1] - z0,
    radius,
    ry,
    line,
    fills,
  );
}

/**
 * A cylinder. iso: `at` is the centre cell `[col, row, level]`, `radius`
 * in cells, `height` in levels. flat: `at` is the centre of the base
 * ellipse `[x, y]`, `radius` and `height` in pixels.
 */
export function cylinder(cam, o) {
  const line = outline(o);
  if (solid3d(cam, "cylinder")) {
    const [cx, cy, z0] = cam.place(o.at);
    const r = cam.span(o.radius, "radius");
    const z1 = z0 + o.height * cam.level;
    const solid = withDetails(
      cylinderSolid([cx, cy], r, z0, z1, {
        faces: o.faces,
        ...solidLine(o),
        ...creaseOf(o),
      }),
      o.details,
    );
    return solidPart(cam, o, [solid]);
  }
  flatNoCrease(o);
  const [cx, cy] = cam.place(o.at);
  const elements = cylinderShapes(
    cam,
    [cx, cy],
    o.radius,
    0,
    o.height,
    line,
    o.faces,
  );
  return part(cam, { ...o, role: o.role ?? "prop", slot: slotOf(o), elements });
}

/** A stack of `count` discs (a database), bottom first, `gap` apart (levels or pixels). */
export function discStack(cam, o) {
  const line = outline(o);
  const count = o.count ?? 3;
  const elements = [];
  if (solid3d(cam, "discStack")) {
    const [cx, cy, z0] = cam.place(o.at);
    const r = cam.span(o.radius, "radius");
    const t = (o.thickness ?? 0.5) * cam.level;
    const g = (o.gap ?? 0.25) * cam.level;
    const discs = Array.from({ length: count }, (_, i) =>
      cylinderSolid([cx, cy], r, z0 + i * (t + g), z0 + i * (t + g) + t, {
        faces: o.faces,
        ...solidLine(o),
        // DG-471: the discs of a stack are repeated parts (the dense rule): no crease.
        ...(o.crease != null ? { crease: o.crease, repeated: true } : {}),
      }),
    );
    // Opt-in top placement mounts the entire LED inside the circular face.
    // The absent-option branch retains legacy output byte for byte.
    if (o.emphasis) {
      if (o.indicatorFace === "top")
        decal(discs[count - 1], "top", [
          { led: [r, r], r: Math.min(2, r / 4) },
        ]);
      else decal(discs[count - 1], "left", [{ led: [r * 0.5, t / 2], r: 2 }]);
    }
    return solidPart(cam, o, discs);
  }
  flatNoCrease(o);
  const [cx, cy] = cam.place(o.at);
  const t = o.thickness ?? 8;
  const g = o.gap ?? 4;
  for (let i = 0; i < count; i += 1)
    elements.push(
      ...cylinderShapes(
        cam,
        [cx, cy],
        o.radius,
        i * (t + g),
        i * (t + g) + t,
        line,
        o.faces,
      ),
    );
  return part(cam, { ...o, role: o.role ?? "prop", slot: slotOf(o), elements });
}

function hexPoints(cx, cy, r, pointy) {
  const start = pointy ? -90 : 0;
  return Array.from({ length: 6 }, (_, i) => {
    const t = ((start + 60 * i) * Math.PI) / 180;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });
}

/**
 * A hexagon. flat: centre `at` [x, y], `radius` px, optional `title`
 * centred. iso: a hexagonal prism, centre cell `at`, `radius` cells,
 * `height` levels (default half a level).
 */
export function hexagon(cam, o) {
  const line = outline(o);
  if (solid3d(cam, "hexagon")) {
    const [cx, cy, z0] = cam.place(o.at);
    const r = cam.span(o.radius, "radius");
    const z1 = z0 + (o.height ?? 0.5) * cam.level;
    const base = hexPoints(cx, cy, r, o.pointy);
    const solid = withDetails(
      extrudeSolid(base, "z", z0, z1, {
        faces: o.faces,
        ...solidLine(o),
        ...creaseOf(o),
      }),
      o.details,
    );
    return solidPart(cam, o, [solid]);
  }
  flatNoCrease(o);
  const [cx, cy] = cam.place(o.at);
  const ink = inkOn(o.fill);
  const elements = [
    polygon(hexPoints(cx, cy, o.radius, o.pointy ?? true), {
      fill: o.fill ?? "paper",
      ...line,
    }),
  ];
  // An icon (`icon`, through `icons`) sits above the title, both centred on the hexagon.
  const withIcon = o.icon && typeof o.icons === "function";
  if (withIcon) {
    const s = Math.max(20, Math.min(40, Math.round(o.radius * 0.45)));
    const iy = cy - (o.title ? s - 2 : s / 2);
    elements.push(
      iconElement(o, o.icon, [s, 0, 0, s, cx - s / 2, iy], {
        weight: STROKE.hairline,
        ink,
      }),
    );
  }
  if (o.title)
    elements.push(
      ...textBlock([cx, cy + (withIcon ? 18 : 4)], o.title, {
        anchor: "middle",
        weight: o.emphasis ? FONT.subjectWeight : undefined,
        fill: ink,
        width: o.radius * 1.5,
      }),
    );
  return part(cam, { ...o, role: o.role ?? "prop", slot: slotOf(o), elements });
}

function sector(r0, r1, a0, a1) {
  const p = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [ox0, oy0] = p(r1, a0);
  const [ox1, oy1] = p(r1, a1);
  const [ix1, iy1] = p(r0, a1);
  const [ix0, iy0] = p(r0, a0);
  return `M${ox0} ${oy0}A${r1} ${r1} 0 ${large} 1 ${ox1} ${oy1}L${ix1} ${iy1}A${r0} ${r0} 0 ${large} 0 ${ix0} ${iy0}Z`;
}

/**
 * A ring of segments. `segments` is `[{ id, label?, emphasis? }]`; each is
 * a child part (tinting on hover) with its label outside the ring. flat:
 * centre `at` [x, y], `radius` and `thickness` px. iso: the ring lies on
 * the floor at centre cell `at`, `radius` and `thickness` in cells.
 */
export function ring(cam, o) {
  const n = o.segments.length;
  const gap = ((o.gapDeg ?? 4) * Math.PI) / 180;
  const start = ((o.startDeg ?? -90) * Math.PI) / 180;
  const iso = solid3d(cam, "ring");
  const centre = cam.place(o.at);
  const R = iso ? cam.span(o.radius, "radius") : o.radius;
  const T = iso ? cam.span(o.thickness, "thickness") : o.thickness;
  const m = iso
    ? cam.planeMatrix("top", centre)
    : [1, 0, 0, 1, centre[0], centre[1]];
  const cycle = o.line === "dashed";
  const parts = o.segments.map((seg, i) => {
    const withIcon = seg.icon && typeof o.icons === "function";
    if (cycle) return cycleSegment(cam, o, seg, i, n, start, R, m, withIcon);
    const a0 = start + (2 * Math.PI * i) / n + gap / 2;
    const a1 = start + (2 * Math.PI * (i + 1)) / n - gap / 2;
    const line = outline(seg);
    const shape = el("path", {
      d: sector(R - T, R, a0, a1),
      fill: paint(seg.fill ?? (seg.emphasis ? "wash" : "paper")),
      ...strokeOf(line.stroke, line.weight),
    });
    const elements = [
      el("g", { transform: `matrix(${m.join(" ")})` }, [shape]),
    ];
    // The segment's icon (through `o.icons`) sits just outside the ring at its middle, and the
    // label beyond it; without an icon the label sits where the icon would.
    if (seg.label || withIcon) {
      const mid = (a0 + a1) / 2;
      const c = Math.cos(mid);
      const s = Math.sin(mid);
      const size = 24;
      if (withIcon) {
        const ip = applyMatrix(m, [
          (R + 4 + size / 2) * c,
          (R + 4 + size / 2) * s,
        ]);
        elements.push(
          iconElement(o, seg.icon, [
            size,
            0,
            0,
            size,
            ip[0] - size / 2,
            ip[1] - size / 2,
          ]),
        );
      }
      if (seg.label) {
        const d = R + 12 + (withIcon ? size + 8 : 0);
        const lp = applyMatrix(m, [d * c, d * s]);
        const anchor = Math.abs(c) < 0.2 ? "middle" : c > 0 ? "start" : "end";
        elements.push(
          text([lp[0], lp[1] + (s > 0.2 ? 12 : s < -0.2 ? 0 : 4)], seg.label, {
            anchor,
          }),
        );
      }
    }
    return part(cam, {
      ...seg,
      role: "prop",
      hover: seg.hover ?? "tint",
      slot: slotOf(seg),
      elements,
    });
  });
  const box = iso
    ? [
        centre[0] - R,
        centre[1] - R,
        centre[2],
        centre[0] + R,
        centre[1] + R,
        centre[2],
      ]
    : undefined;
  const g = group(cam, { id: o.id, parts, hover: o.hover ?? "none" });
  return { ...g, box };
}

/**
 * One stage of a cycle ring (`line: dashed`): the segment is a dashed arc from this stage to the
 * next, ending in an arrowhead; the stage's icon stands on the ring where the segment starts (a
 * paper disc behind it) and its label beyond the ring, bold as a stage name.
 */
function cycleSegment(cam, o, seg, i, n, start, R, m, withIcon) {
  const ink = o.labelInk ?? "ink";
  const size = 28;
  const a = start + (2 * Math.PI * i) / n;
  const next = start + (2 * Math.PI * (i + 1)) / n;
  // The arc clears the discs at both ends.
  const clear = (size / 2 + 10) / R;
  const a0 = a + clear;
  const a1 = next - clear;
  const p = (r, t) => applyMatrix(m, [r * Math.cos(t), r * Math.sin(t)]);
  const [x0, y0] = p(R, a0);
  const [x1, y1] = p(R, a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const token = seg.emphasis ? "accent" : ink;
  const elements = [
    el("path", {
      d: `M${x0} ${y0}A${R} ${R} 0 ${large} 1 ${x1} ${y1}`,
      fill: "none",
      ...strokeOf(token, STROKE.hairline),
      "stroke-dasharray": DASHES.dashed,
      "stroke-linecap": "butt",
    }),
    arrowhead([x1, y1], p(R, a1 - 0.02), ARROW.half, token).shape,
  ];
  const [cx, cy] = p(R, a);
  if (withIcon) {
    elements.push(
      el("circle", {
        cx,
        cy,
        r: size / 2 + 4,
        fill: paint("paper"),
        stroke: "none",
      }),
      iconElement(o, seg.icon, [
        size,
        0,
        0,
        size,
        cx - size / 2,
        cy - size / 2,
      ]),
    );
  }
  if (seg.label) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const d = R + size / 2 + 14;
    const lp = applyMatrix(m, [d * c, d * s]);
    const anchor = Math.abs(c) < 0.2 ? "middle" : c > 0 ? "start" : "end";
    elements.push(
      text([lp[0], lp[1] + (s > 0.2 ? 12 : s < -0.2 ? 0 : 4)], seg.label, {
        anchor,
        weight: FONT.subjectWeight,
        fill: ink,
      }),
    );
  }
  return part(cam, {
    ...seg,
    role: "prop",
    hover: seg.hover ?? "tint",
    slot: slotOf(seg),
    elements,
  });
}

/** A badge: a circled letter at a free point `at`. */
export function badge(cam, o) {
  const [x, y] = cam.project(cam.point(o.at));
  const token = o.token ?? "accent";
  const elements = [
    el("circle", {
      cx: x,
      cy: y,
      r: 8,
      fill: paint("paper"),
      ...strokeOf(token, STROKE.hairline),
    }),
    text([x, y + 3.5], o.letter, {
      anchor: "middle",
      size: FONT.small,
      weight: FONT.subjectWeight,
      fill: token,
    }),
  ];
  return part(cam, {
    ...o,
    role: o.role ?? "label",
    hover: o.hover ?? "none",
    slot: o.slot ?? "accent",
    elements,
  });
}

/** A text label at a free point `at` (role `label`). */
export function label(cam, o) {
  const p = cam.project(cam.point(o.at));
  const elements = textBlock(p, o.text, {
    anchor: o.anchor,
    weight: o.subject || o.strong ? FONT.subjectWeight : undefined,
    size: o.size ?? (o.small ? FONT.small : undefined),
    width: o.width,
    fill: o.token ?? "ink",
  });
  return part(cam, {
    ...o,
    role: "label",
    hover: o.hover ?? "none",
    slot: o.slot ?? "label",
    elements,
  });
}

/**
 * A leader: a dot on the target at free point `from`, an elbow line, a 16
 * px horizontal tail and the text 6 px beyond it. `to` is the free point
 * where the tail ends, or `offset` [dx, dy] screen pixels from the dot.
 */
export function leader(cam, o) {
  const P = cam.project(cam.point(o.from));
  let S = o.to
    ? cam.project(cam.point(o.to))
    : [P[0] + o.offset[0], P[1] + o.offset[1]];
  const dir = o.side === "left" || (o.side == null && S[0] < P[0]) ? -1 : 1;
  if (dir * (S[0] - P[0]) < 16) S = [P[0] + dir * 16, S[1]];
  const K = [S[0] - dir * 16, S[1]];
  const pts =
    Math.abs(K[0] - P[0]) < 1e-6 && Math.abs(K[1] - P[1]) < 1e-6
      ? [P, S]
      : Math.abs(K[1] - P[1]) < 1e-6
        ? [P, S]
        : [P, K, S];
  const elements = [
    polyline(pts, { stroke: o.token ?? "ink" }),
    el("circle", {
      class: "dot",
      cx: P[0],
      cy: P[1],
      r: DOT_R,
      fill: paint(o.token ?? "ink"),
      stroke: "none",
    }),
    ...textBlock([S[0] + dir * 6, S[1] + 4], o.text, {
      width: o.width,
      anchor: dir > 0 ? "start" : "end",
      weight: o.subject ? FONT.subjectWeight : undefined,
      fill: o.token ?? "ink",
    }),
  ];
  return part(cam, {
    ...o,
    role: "label",
    hover: o.hover ?? "none",
    slot: o.slot ?? "label",
    for: o.for,
    elements,
  });
}

/** A dotted surface on a flat rectangle or the iso floor at `at` (role `prop`). */
export function dottedSurface(cam, o) {
  noCrease(o, []);
  if (solid3d(cam, "dottedSurface")) {
    const box = isoBox(cam, o.at, o.size, 0);
    const [x0, y0, z0, x1, y1] = box;
    return part(cam, {
      ...o,
      role: o.role ?? "prop",
      hover: o.hover ?? "none",
      box,
      elements: dots(
        dotGrid(
          x0 - DOT_PITCH,
          y0 - DOT_PITCH,
          x1 + DOT_PITCH,
          y1 + DOT_PITCH,
          z0,
          cam.project,
        ),
      ),
    });
  }
  const [x, y, w, h] = flatRect(cam, o.at, o.size);
  return part(cam, {
    ...o,
    role: o.role ?? "prop",
    hover: o.hover ?? "none",
    elements: dots(
      dotGrid(
        x - DOT_PITCH,
        y - DOT_PITCH,
        x + w + DOT_PITCH,
        y + h + DOT_PITCH,
        0,
        cam.project,
      ),
    ),
  });
}

// ---------------------------------------------------------- connectors

function orthogonal(a, b, order) {
  const out = [a];
  let cur = [...a];
  for (const axis of order) {
    if (Math.abs(cur[axis] - b[axis]) > 1e-9) {
      cur = [...cur];
      cur[axis] = b[axis];
      out.push(cur);
    }
  }
  return out;
}

function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1e-6) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const cross =
        (last[0] - a[0]) * (p[1] - last[1]) -
        (last[1] - a[1]) * (p[0] - last[0]);
      if (Math.abs(cross) < 1e-6) out.pop();
    }
    out.push(p);
  }
  return out;
}

function unit([x, y]) {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

/** Offset a polyline sideways by `d` pixels with mitred corners. */
export function offsetPolyline(pts, d) {
  const normals = pts.slice(1).map((p, i) => {
    const [ux, uy] = unit([p[0] - pts[i][0], p[1] - pts[i][1]]);
    return [-uy, ux];
  });
  return pts.map((p, i) => {
    const n0 = normals[Math.max(0, i - 1)];
    const n1 = normals[Math.min(normals.length - 1, i)];
    const m = unit([n0[0] + n1[0], n0[1] + n1[1]]);
    const k = d / Math.max(0.2, m[0] * n1[0] + m[1] * n1[1]);
    return [p[0] + m[0] * k, p[1] + m[1] * k];
  });
}

/** Dash patterns per connector variant (solid and double draw unbroken). */
const DASHES = { dotted: "1 3", dashed: "4 4" };

function arrowhead(tip, from, half, token) {
  const [ux, uy] = unit([tip[0] - from[0], tip[1] - from[1]]);
  const base = [tip[0] - ux * ARROW.length, tip[1] - uy * ARROW.length];
  const tri = [
    tip,
    [base[0] - uy * half, base[1] + ux * half],
    [base[0] + uy * half, base[1] - ux * half],
  ];
  return {
    base,
    shape: polygon(tri, { fill: token, stroke: "none", cls: "arrowhead" }),
  };
}

/**
 * A connector (pipe): an orthogonal route in world axes from `from` through
 * `via` to `to` (free points), `order` the axis order of each elbow
 * ("xy", "yx"; iso may add "z"). `straight: true` joins the points
 * directly instead (a diagonal is allowed). `arrow` is end, start, both or
 * none; `variant` solid, double, dashed or dotted.
 */
export function connector(cam, o) {
  const order = (o.order ?? "xyz").split("").map((c) => "xyz".indexOf(c));
  const world = [o.from, ...(o.via ?? []), o.to].map((p) => cam.point(p));
  let route = [world[0]];
  for (let i = 1; i < world.length; i += 1)
    route = route.concat(
      o.straight
        ? [world[i]]
        : orthogonal(world[i - 1], world[i], order).slice(1),
    );
  let pts = simplify(route.map((p) => cam.project(p)));
  if (pts.length < 2) throw new Error(`connector ${o.id} has no length`);
  const token = o.emphasis ? "accent" : (o.token ?? "ink");
  const weight = o.emphasis ? STROKE.emphasis : STROKE.hairline;
  const variant = o.variant ?? "solid";
  const half = variant === "double" ? ARROW.doubleHalf : ARROW.half;
  const arrow = o.arrow ?? "end";
  const heads = [];
  if (arrow === "end" || arrow === "both") {
    const h = arrowhead(pts[pts.length - 1], pts[pts.length - 2], half, token);
    heads.push(h.shape);
    pts = [...pts.slice(0, -1), h.base];
  }
  if (arrow === "start" || arrow === "both") {
    const h = arrowhead(pts[0], pts[1], half, token);
    heads.push(h.shape);
    pts = [h.base, ...pts.slice(1)];
  }
  const lines =
    variant === "double"
      ? [
          offsetPolyline(pts, DOUBLE_OFFSET),
          offsetPolyline(pts, -DOUBLE_OFFSET),
        ]
      : [pts];
  const elements = [
    ...lines.map((l) =>
      polyline(l, {
        stroke: token,
        weight,
        dash: DASHES[variant],
      }),
    ),
    ...heads,
  ];
  let box;
  if (solid3d(cam, "connector")) {
    const xs = route.map((p) => p[0]);
    const ys = route.map((p) => p[1]);
    const zs = route.map((p) => p[2]);
    box = [
      Math.min(...xs),
      Math.min(...ys),
      Math.min(...zs),
      Math.max(...xs),
      Math.max(...ys),
      Math.max(...zs),
    ];
  }
  return part(cam, {
    ...o,
    role: "connector",
    hover: o.hover ?? "none",
    slot: o.slot ?? (o.emphasis ? "accent" : undefined),
    box,
    elements,
  });
}

// ------------------------------------------------------- free drawing

function shapeFrom(s) {
  const line = {
    stroke: s.stroke ?? "ink",
    weight: s.weight ?? STROKE.hairline,
  };
  const paintAttrs = {
    fill: paint(s.fill ?? "none"),
    ...strokeOf(line.stroke, line.weight),
    class: s.cls,
  };
  if (s.d) return el("path", { d: s.d, ...paintAttrs });
  if (s.rect)
    return el("rect", {
      x: s.rect[0],
      y: s.rect[1],
      width: s.rect[2],
      height: s.rect[3],
      rx: s.rx,
      ...paintAttrs,
    });
  if (s.circle)
    return el("circle", {
      cx: s.circle[0],
      cy: s.circle[1],
      r: s.circle[2],
      ...paintAttrs,
    });
  if (s.line)
    return el("line", {
      x1: s.line[0],
      y1: s.line[1],
      x2: s.line[2],
      y2: s.line[3],
      ...paintAttrs,
    });
  if (s.points)
    return el(s.closed === false ? "polyline" : "polygon", {
      points: pointList(s.points),
      ...paintAttrs,
    });
  throw new Error("a freehand shape needs d, rect, circle, line or points");
}

function localBounds(shapes) {
  const xs = [];
  const ys = [];
  for (const s of shapes) {
    if (s.rect) {
      xs.push(s.rect[0], s.rect[0] + s.rect[2]);
      ys.push(s.rect[1], s.rect[1] + s.rect[3]);
    }
    if (s.circle) {
      xs.push(s.circle[0] - s.circle[2], s.circle[0] + s.circle[2]);
      ys.push(s.circle[1] - s.circle[2], s.circle[1] + s.circle[2]);
    }
    if (s.line) {
      xs.push(s.line[0], s.line[2]);
      ys.push(s.line[1], s.line[3]);
    }
    for (const [x, y] of s.points ?? []) {
      xs.push(x);
      ys.push(y);
    }
    if (s.d) {
      const v = s.d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) ?? [];
      for (let i = 0; i + 1 < v.length; i += 2) {
        xs.push(v[i]);
        ys.push(v[i + 1]);
      }
    }
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * A freehand prop: `shapes` in local plane coordinates (pixels), each
 * `{ d | rect | circle | line | points, fill, stroke, weight }`, placed at
 * `at` (flat: grid pixels; iso: a cell) on `face` (iso: top, left, right).
 * In iso, `d` coordinates are only estimated for the world box; prefer
 * rect, circle, line and points there.
 */
export function freehand(cam, o) {
  const origin = cam.place(o.at);
  const m = cam.planeMatrix(o.face ?? "top", origin);
  const elements = [
    el("g", { transform: `matrix(${m.join(" ")})` }, o.shapes.map(shapeFrom)),
  ];
  let box;
  if (solid3d(cam, "freehand")) {
    const [u0, v0, u1, v1] = localBounds(o.shapes);
    const [x, y, z] = origin;
    const face = o.face ?? "top";
    const corners =
      face === "top"
        ? [
            [x + u0, y + v0, z],
            [x + u1, y + v1, z],
          ]
        : face === "left"
          ? [
              [x + u0, y, z - v0],
              [x + u1, y, z - v1],
            ]
          : [
              [x, y - u0, z - v0],
              [x, y - u1, z - v1],
            ];
    box = [0, 1, 2]
      .map((i) => Math.min(corners[0][i], corners[1][i]))
      .concat([0, 1, 2].map((i) => Math.max(corners[0][i], corners[1][i])));
  }
  return part(cam, {
    ...o,
    role: o.role ?? "prop",
    slot: slotOf(o),
    box,
    elements,
  });
}

/**
 * An illustration icon re-emitted under the contract. flat: `at` [x, y]
 * grid pixels, `size` pixels. iso: `at` a cell, `size` pixels on the
 * plane, `face` top, left or right (sheared onto that face).
 */
export function icon(cam, o) {
  const s = o.size ?? 24;
  const origin = cam.place(o.at);
  const m = multiply(cam.planeMatrix(o.face ?? "top", origin), [
    s,
    0,
    0,
    s,
    0,
    0,
  ]);
  const elements = [
    iconElement(o, o.name, m, { weight: o.weight ?? STROKE.hairline }),
  ];
  let box;
  if (solid3d(cam, "icon")) {
    const [x, y, z] = origin;
    const face = o.face ?? "top";
    box =
      face === "top"
        ? [x, y, z, x + s, y + s, z]
        : face === "left"
          ? [x, y, z - s, x + s, y, z]
          : [x, y - s, z - s, x, y, z];
  }
  return part(cam, {
    ...o,
    role: o.role ?? "prop",
    slot: o.slot ?? "icon",
    box,
    elements,
  });
}

// ------------------------------------------------------- DG-182 solids

/**
 * A block: a solid box `size` [w, d] cells, `height` levels (default 1),
 * `radius` px rounding its upright edges, `details` `{ top, left, right }`
 * drawn on its faces. iso only.
 */
export function block(cam, o) {
  isoOnly(cam, "block");
  const box = isoBox(cam, o.at, o.size, (o.height ?? 1) * cam.level);
  const solid = boxSolid(box, {
    radius: o.radius,
    faces: o.faces,
    ...solidLine(o),
    ...creaseOf(o),
  });
  return solidPart(cam, o, [withDetails(solid, o.details)]);
}

/**
 * An extrusion: the outline `shape` ([[col, row], ...] cells, relative to
 * `at`) raised `height` levels; `smooth: true` hides the seams of a curved
 * side. Its top takes `details.top`. iso only.
 */
export function extrusion(cam, o) {
  isoOnly(cam, "extrusion");
  const [x, y, z0] = cam.place(o.at);
  const profile = o.shape.map(([c, r]) => [x + c * cam.cell, y + r * cam.cell]);
  const solid = extrudeSolid(
    profile,
    "z",
    z0,
    z0 + (o.height ?? 1) * cam.level,
    {
      smooth: o.smooth,
      faces: o.faces,
      ...solidLine(o),
      ...creaseOf(o),
    },
  );
  return solidPart(cam, o, [withDetails(solid, o.details)]);
}

/**
 * A cone or frustum: centre cell `at`, `radius` cells at the base,
 * `top` cells at the top (default 0, a point), `height` levels. iso only.
 */
export function cone(cam, o) {
  isoOnly(cam, "cone");
  const [cx, cy, z0] = cam.place(o.at);
  const r0 = cam.span(o.radius, "radius");
  const r1 = (o.top ?? 0) * cam.cell;
  const solid = frustumSolid(
    cx,
    cy,
    z0,
    z0 + (o.height ?? 2) * cam.level,
    r0,
    r1,
    {
      faces: o.faces,
      ...solidLine(o),
      ...creaseOf(o),
    },
  );
  return solidPart(cam, o, [solid]);
}

/**
 * A panel: an upright board, `size` [w cells, h levels], `thickness` px
 * (default 4), rounded by `radius` px (default 4) in its own plane. `facing`
 * `left` puts its front on the +y face (it runs along x), `right` on the +x
 * face (it runs along y). `details` are drawn on the front. With `lift`
 * levels it hangs in the air: a floating card. iso only.
 */
export function panel(cam, o) {
  isoOnly(cam, "panel");
  const [x0, y0, zb] = cam.place(o.at);
  const z0 = zb + (o.lift ?? 0) * cam.level;
  const w = cam.span(o.size[0], "width");
  const h = o.size[1] * cam.level;
  const t = o.thickness ?? 4;
  const facing = o.facing ?? "left";
  if (!["left", "right"].includes(facing))
    throw new Error(`panel ${o.id}: facing must be left or right`);
  const r = o.radius ?? RADIUS;
  const solid =
    facing === "left"
      ? extrudeSolid(roundRectProfile(x0, z0, w, h, r), "y", y0, y0 + t, {
          smooth: r > 0,
          faces: { left: "paper", ...o.faces },
          ...solidLine(o),
        })
      : extrudeSolid(roundRectProfile(y0, z0, w, h, r), "x", x0, x0 + t, {
          smooth: r > 0,
          faces: { right: "paper", ...o.faces },
          ...solidLine(o),
        });
  if (o.details?.length) decal(solid, facing, o.details);
  return solidPart(cam, o, [solid]);
}

/**
 * A pipe through cell points `path` ([[col, row, level], ...], each leg
 * along one axis), `radius` px (default 4). Legs run past their ends by the
 * radius so the elbows close. iso only.
 */
export function pipe(cam, o) {
  isoOnly(cam, "pipe");
  const r = o.radius ?? 4;
  const pts = o.path.map((p) => cam.point(p));
  if (pts.length < 2) throw new Error(`pipe ${o.id}: a path needs two points`);
  const legs = [];
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const moved = [0, 1, 2].filter((k) => Math.abs(a[k] - b[k]) > 1e-6);
    if (moved.length !== 1)
      throw new Error(`pipe ${o.id}: leg ${i} must run along one axis`);
    const k = moved[0];
    const axis = "xyz"[k];
    const lo = Math.min(a[k], b[k]) - r;
    const hi = Math.max(a[k], b[k]) + r;
    // The profile plane's coordinates: z (x, y); x (y, z); y (x, z).
    const centre =
      k === 2 ? [a[0], a[1]] : k === 0 ? [a[1], a[2]] : [a[0], a[2]];
    legs.push(
      cylinderSolid(centre, r, lo, hi, {
        axis,
        segments: 24,
        faces: o.faces,
        ...solidLine(o),
      }),
    );
  }
  return solidPart(cam, o, legs);
}

/**
 * A plinth: the low rounded base a scene stands on, `size` [w, d] cells,
 * `height` levels (default 1), `radius` px (default 12). Role `slab`, no
 * hover: the things on it play, not the floor they stand on.
 */
export function plinth(cam, o) {
  isoOnly(cam, "plinth");
  const box = isoBox(cam, o.at, o.size, (o.height ?? 1) * cam.level);
  const solid = boxSolid(box, {
    radius: o.radius ?? 12,
    faces: o.faces,
    ...solidLine(o),
    ...creaseOf(o),
  });
  return solidPart(cam, { role: "slab", hover: "none", ...o }, [
    withDetails(solid, o.details),
  ]);
}

/** The opacity of the floor grid's three bands, centre outwards. */
export const GRID_BANDS = Object.freeze([0.7, 0.4, 0.15]);

/**
 * The floor grid: dashed hairlines every `pitch` cells over `size` [w, d]
 * cells from `at`, fading in three bands from the centre outwards. It is the
 * one decorative layer (role `decor`): no hover, drawn behind everything,
 * never a keyboard stop, and the only place an asset may use `opacity`.
 */
export function floorGrid(cam, o) {
  isoOnly(cam, "floorGrid");
  const [x0, y0, z] = cam.place(o.at);
  const w = cam.span(o.size[0], "width");
  const d = cam.span(o.size[1], "depth");
  const step = (o.pitch ?? 1) * cam.cell;
  const cx = x0 + w / 2;
  const cy = y0 + d / 2;
  const band = (x, y) => {
    const t = Math.hypot((x - cx) / (w / 2), (y - cy) / (d / 2));
    return t < 0.55 ? 0 : t < 0.85 ? 1 : 2;
  };
  const paths = GRID_BANDS.map(() => []);
  const seg = (a, b) => {
    const k = band((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    if (
      Math.hypot((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy) >
      Math.max(w, d) / 2
    )
      return;
    const [p, q] = [cam.project(a), cam.project(b)];
    paths[k].push(`M${p[0]} ${p[1]}L${q[0]} ${q[1]}`);
  };
  for (let x = x0; x <= x0 + w + 1e-6; x += step)
    for (let y = y0; y < y0 + d - 1e-6; y += step)
      seg([x, y, z], [x, y + step, z]);
  for (let y = y0; y <= y0 + d + 1e-6; y += step)
    for (let x = x0; x < x0 + w - 1e-6; x += step)
      seg([x, y, z], [x + step, y, z]);
  const elements = paths
    .map((list, k) =>
      list.length
        ? el("path", {
            class: "grid",
            d: list.join(""),
            fill: "none",
            ...strokeOf("ink-faint", STROKE.detail),
            "stroke-dasharray": "2.5 3",
            opacity: GRID_BANDS[k],
          })
        : null,
    )
    .filter(Boolean);
  return part(cam, { id: o.id, role: "decor", hover: "none", elements });
}

/**
 * A scene in the house style: the faded floor grid (unless `grid: false`),
 * then one group that floats as a whole (unless `float: false`) holding
 * `parts`. `floor` { at, size } is the scene's footprint in cells, its level
 * the ground the parts stand on; the grid spreads `margin` cells (default 3)
 * past it. A plinth is opt-in (owner, 2026-10-20: no enforced baseplate):
 * `plinth: true` slips one under the floor, so the parts keep their places
 * and the grid drops to the plinth's foot; an object passes `plinth()`'s
 * options, and with no `floor` its own `at` and `size` are the footprint.
 * Returns the parts to render, grid first.
 */
export function stage(cam, o) {
  isoOnly(cam, "stage");
  const opts = isPlainObject(o.plinth) ? o.plinth : {};
  const floor = o.floor ?? (opts.at && opts.size ? opts : null);
  const inner = [...o.parts];
  let ground = floor?.at;
  if (o.plinth) {
    if (!floor) throw new Error("stage: a plinth needs a floor");
    let at = opts.at;
    if (!at) {
      const [c, r, l] = floor.at;
      at = [c, r, l - (opts.height ?? 1)];
      ground = at;
    }
    inner.unshift(
      plinth(cam, { id: `${o.id}-plinth`, size: floor.size, ...opts, at }),
    );
  }
  // DG-471: a line figure stands on nothing: no grid and no float unless asked for.
  const line = o.profile === LINE_PROFILE;
  const still = o.float === false || (line && o.float !== true);
  const scene = group(cam, {
    id: o.id,
    parts: inner,
    hover: still ? "none" : "float",
    axis: still ? undefined : "z",
  });
  // What a stage without the line profile adds unasked, which the line profile refuses.
  if (!line && o.float === undefined) recordStageDefault(scene, "float");
  if (o.grid === false || (line && !o.grid)) return [scene];
  if (!floor) throw new Error("stage: the floor grid needs a floor");
  const m = o.grid?.margin ?? 3;
  const [c, r, l] = ground;
  const [w, d] = floor.size;
  const grid = floorGrid(cam, {
    id: `${o.id}-grid`,
    at: [c - m, r - m, l],
    size: [w + 2 * m, d + 2 * m],
    pitch: o.grid?.pitch,
  });
  if (!line && o.grid === undefined) recordStageDefault(grid, "grid");
  return [grid, scene];
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
