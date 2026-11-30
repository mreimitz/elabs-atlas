#!/usr/bin/env node
/**
 * Audits for one illustration: the server's upload validator, the element
 * and colour contract, the part attributes, stroke weights, size and
 * element caps, loose line ends, arrowheads and leader dots that touch
 * nothing, label clearance, part overlaps and clearances (flat: screen
 * rectangles; iso: the sidecar's world boxes) and the sidecar itself.
 * DG-182: transparency (`opacity`, `fill-opacity`, `stroke-opacity`) is
 * allowed only inside the decorative floor grid (role `decor`), and the
 * decor takes no part in the geometry rules.
 *
 *   node kit/audit.mjs <file.svg> [more.svg ...]
 *
 * Reads `<name>.meta.json` beside each file. Prints one line per finding;
 * exits 1 when there are findings, 2 on a usage error.
 */
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  CLEARANCE,
  CLOCK,
  HERO_DRAWINGS,
  LIMITS,
  LINE_HEROES,
  LINE_LOOK,
  LINE_PROFILE,
  LINE_TONES,
  MOTION_LIMITS,
  MOTION_MODES,
  REGISTERED_PROFILES,
  THIN_STROKE,
  TOKENS,
  strokeWeightsOf,
  weightWords,
} from "./tokens.mjs";
import {
  geometry,
  localName,
  parseSvg,
  rectOf,
  unionRect,
  walk,
} from "./svg.mjs";
import { CONTRACT } from "./scene.mjs";

const VALIDATOR = new URL(
  "../../../../server/managed/asset-validation.mjs",
  import.meta.url,
);
const ALLOWED = new Set([
  "svg",
  "g",
  "title",
  "desc",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
]);
const ROLES = /^(slab|prop|label|connector|group|decor)$/;
const OPACITY_KEYS = ["opacity", "fill-opacity", "stroke-opacity"];
const HOVERS = /^(lift|tint|glow|float|none)$/;
const SLOTS = /^(label|icon|accent)$/;
const MOTIONS = /^(draw|flow|pulse)(?: (draw|flow|pulse)){0,2}$/;
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const TOKEN_VAR = new RegExp(
  `^var\\(--(${TOKENS.join("|")})(?:,\\s*#[0-9A-Fa-f]{3,8})?\\)$`,
);
const COLOUR_KEYS = ["fill", "stroke", "color", "stop-color"];
const TOL = 2;

const nameOf = (node) => node?.attrs?.["data-part"] ?? null;
const partOf = (ctx) => ctx.parts[ctx.parts.length - 1] ?? null;
const topPartOf = (ctx) => ctx.parts[0] ?? null;
const inDecor = (ctx) =>
  ctx.parts.some((p) => p.attrs?.["data-role"] === "decor");

// ------------------------------------------------------------- geometry

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function segments(sp) {
  const out = [];
  for (let i = 1; i < sp.pts.length; i += 1)
    out.push([sp.pts[i - 1], sp.pts[i]]);
  if (sp.closed && sp.pts.length > 2)
    out.push([sp.pts[sp.pts.length - 1], sp.pts[0]]);
  if (sp.pts.length === 1) out.push([sp.pts[0], sp.pts[0]]);
  return out;
}

function inside(p, pts) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (
      yi > p[1] !== yj > p[1] &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    )
      hit = !hit;
  }
  return hit;
}

const near = (p, shape, tol = TOL) =>
  shape.subpaths.some((sp) =>
    segments(sp).some(([a, b]) => segDist(p, a, b) <= tol),
  );
const filled = (shape) => shape.style.fill && shape.style.fill !== "none";
const within = (p, shape) =>
  filled(shape) && shape.subpaths.some((sp) => sp.closed && inside(p, sp.pts));
const isDot = (shape) =>
  localName(shape.node) === "circle" &&
  (Number(shape.node.attrs.r) <= 4 ||
    /\bdot\b/.test(shape.node.attrs.class ?? ""));
const hasClass = (shape, cls) =>
  new RegExp(`\\b${cls}\\b`).test(shape.node.attrs.class ?? "");

function rectsOverlap(a, b) {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}
const inflate = (r, d) => ({
  x0: r.x0 - d,
  y0: r.y0 - d,
  x1: r.x1 + d,
  y1: r.y1 + d,
});
const rectDist = (r, p) =>
  Math.hypot(
    Math.max(r.x0 - p[0], 0, p[0] - r.x1),
    Math.max(r.y0 - p[1], 0, p[1] - r.y1),
  );

function segmentHitsRect([a, b], r) {
  const inR = (p) =>
    p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
  if (inR(a) || inR(b)) return true;
  const edges = [
    [
      [r.x0, r.y0],
      [r.x1, r.y0],
    ],
    [
      [r.x1, r.y0],
      [r.x1, r.y1],
    ],
    [
      [r.x1, r.y1],
      [r.x0, r.y1],
    ],
    [
      [r.x0, r.y1],
      [r.x0, r.y0],
    ],
  ];
  const cross = (o, p, q) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  return edges.some(([c, d]) => {
    const d1 = cross(c, d, a);
    const d2 = cross(c, d, b);
    const d3 = cross(a, b, c);
    const d4 = cross(a, b, d);
    return d1 * d2 < 0 && d3 * d4 < 0;
  });
}

// ---------------------------------------------------------------- audit

/**
 * Audit SVG text. `meta` is the parsed sidecar (or null when missing).
 * Returns `{ findings: [{ rule, part, message }], stats }`.
 */
export async function audit(svgText, { meta = null, validate = true } = {}) {
  const findings = [];
  const add = (rule, part, message) =>
    findings.push({ rule, part: part ?? null, message });
  const bytes = new TextEncoder().encode(svgText);
  // DG-471: the sidecar's profile chooses the weights; only `atlas-line/1` adds the thin 0.5.
  const weights = strokeWeightsOf(meta?.authoring?.themeProfile);
  // DG-471: the line tones, and the line look's rules, belong to the line profile alone.
  const line = meta?.authoring?.themeProfile === LINE_PROFILE;
  // Every rule of the line look applies to every figure under the line profile; the checks that
  // read the line record `render` writes report a missing record as a meta finding.
  const look = line;

  if (validate) {
    try {
      const { validateImageUpload } = await import(VALIDATOR.href);
      const result = validateImageUpload({
        bytes,
        declaredType: "image/svg+xml",
      });
      if (!result.ok)
        add(
          "validator",
          null,
          `the upload validator refuses the file: ${result.reason} (${result.message})`,
        );
    } catch (error) {
      add(
        "validator",
        null,
        `could not run the upload validator: ${error.message}`,
      );
    }
  }
  if (bytes.length > LIMITS.bytes)
    add(
      "size",
      null,
      `${bytes.length} bytes is over the ${LIMITS.bytes} byte cap`,
    );

  let root;
  try {
    root = parseSvg(svgText);
  } catch (error) {
    add("parse", null, `not well-formed SVG: ${error.message}`);
    return { findings, stats: { bytes: bytes.length, elements: 0, parts: 0 } };
  }

  // Elements, colours, strokes, part attributes.
  let elements = 0;
  const partIds = new Map();
  walk(root, (node, ctx) => {
    elements += 1;
    const name = localName(node);
    const part = nameOf(partOf(ctx));
    if (!ALLOWED.has(name)) {
      add("element", part, `<${name}> is outside the illustration contract`);
      return false;
    }
    for (const key of Object.keys(node.attrs)) {
      if (key === "href" || key.endsWith(":href"))
        add("external", part, `${key} is not allowed`);
      if (key.startsWith("on")) add("script", part, `event attribute ${key}`);
    }
    const own = { ...node.attrs };
    for (const decl of (node.attrs.style ?? "").split(";")) {
      const at = decl.indexOf(":");
      if (at > 0) own[decl.slice(0, at).trim()] = decl.slice(at + 1).trim();
    }
    for (const key of COLOUR_KEYS) {
      const v = own[key];
      if (v == null || v === "none" || /^url\(#[^)]+\)$/.test(v.trim()))
        continue;
      const tone = TOKEN_VAR.exec(v.trim())?.[1];
      if (tone && (line || !LINE_TONES.includes(tone))) continue;
      add(
        "colour",
        part,
        `${key}="${v}" on <${name}> is not a token (use var(--ink) and the other contract tokens)`,
      );
    }
    if (
      own["stroke-width"] != null &&
      !weights.includes(Number.parseFloat(own["stroke-width"]))
    )
      add(
        "stroke-weight",
        part,
        `stroke-width ${own["stroke-width"]} on <${name}>; only ${weightWords(weights, "and")} are allowed`,
      );
    if (look && (name === "text" || name === "tspan"))
      add("line-look", part, `<${name}> in a line figure: it stays wordless`);
    // No wash or shade anywhere, the decor included (the floor grid has no fill); the decor
    // keeps its own weights, which the faded grid's 0.75 needs.
    const fill = look ? TOKEN_VAR.exec((own.fill ?? "").trim())?.[1] : null;
    if (fill === "wash" || fill === "shade")
      add(
        "line-look",
        part,
        `fill ${fill} on <${name}>: a line figure's faces are ${LINE_LOOK.face}, with no wash or shade`,
      );
    if (look && !inDecor(ctx)) {
      const w =
        own["stroke-width"] == null
          ? null
          : Number.parseFloat(own["stroke-width"]);
      if (
        w != null &&
        w !== LINE_LOOK.outline &&
        w !== THIN_STROKE &&
        !(w === LINE_LOOK.seam && own.stroke === own.fill)
      )
        add(
          "line-look",
          part,
          `stroke-width ${w} on <${name}> in a line figure: outlines are ${LINE_LOOK.outline} px and thin lines ${THIN_STROKE} px; ${LINE_LOOK.seam} is only a seam, stroked in its face's fill`,
        );
    }
    for (const key of OPACITY_KEYS)
      if (own[key] != null && !inDecor(ctx))
        add(
          "opacity",
          part,
          `${key} on <${name}>; transparency is allowed only in the floor grid (role decor)`,
        );
    const stroked = ctx.style.stroke && ctx.style.stroke !== "none";
    if (
      stroked &&
      name !== "g" &&
      name !== "svg" &&
      name !== "text" &&
      name !== "tspan" &&
      own["vector-effect"] !== "non-scaling-stroke"
    )
      add(
        "stroke-scaling",
        part,
        `stroked <${name}> without vector-effect="non-scaling-stroke"`,
      );
    if (
      stroked &&
      ctx.style["stroke-width"] == null &&
      name !== "g" &&
      name !== "svg"
    )
      add(
        "stroke-weight",
        part,
        `stroked <${name}> without an explicit stroke-width`,
      );
    if (
      ["path", "rect", "circle", "ellipse", "polygon", "text"].includes(name) &&
      ctx.style.fill == null
    )
      add("colour", part, `<${name}> has no fill and would paint black`);
    if (name === "text" && (ctx.style.fill ?? "none") === "none")
      add("colour", part, "text with no fill is invisible");
    if (node.attrs["data-part"] != null) {
      const id = node.attrs["data-part"];
      if (name !== "g")
        add("part", id, `data-part on <${name}>; parts are g elements`);
      if (!ID.test(id)) add("part", id, `part id "${id}" is not a valid name`);
      if (partIds.has(id)) add("part", id, `part id "${id}" is used twice`);
      partIds.set(id, node);
      if (!ROLES.test(node.attrs["data-role"] ?? ""))
        add("part", id, "missing or unknown data-role");
      if (
        node.attrs["data-hover"] != null &&
        !HOVERS.test(node.attrs["data-hover"])
      )
        add("part", id, "unknown data-hover");
      if (
        node.attrs["data-axis"] != null &&
        !/^[xyz]$/.test(node.attrs["data-axis"])
      )
        add("part", id, "unknown data-axis");
      if (
        node.attrs["data-slot"] != null &&
        !SLOTS.test(node.attrs["data-slot"])
      )
        add("part", id, "unknown data-slot");
      if (
        node.attrs["data-motion"] != null &&
        !MOTIONS.test(node.attrs["data-motion"])
      )
        add("part", id, "unknown data-motion");
    } else if (
      ["data-role", "data-hover", "data-axis", "data-slot", "data-motion"].some(
        (k) => node.attrs[k] != null,
      )
    )
      add("part", null, `<${name}> has part attributes but no data-part`);
    return true;
  });
  if (elements > LIMITS.elements)
    add(
      "size",
      null,
      `${elements} elements is over the ${LIMITS.elements} cap`,
    );
  if (root.attrs.fill !== "none")
    add("colour", null, 'the root svg must set fill="none"');
  for (const child of root.children) {
    const name = localName(child);
    if (name === "title" || name === "desc") continue;
    if (name !== "g" || !child.attrs["data-part"])
      add(
        "part",
        null,
        `top-level <${name}> is not a part (a g with data-part)`,
      );
  }
  if (!root.children.some((c) => localName(c) === "title"))
    add("part", null, "no <title> (the accessible name)");

  // Geometry rules.
  const { shapes, texts } = geometry(root);
  const decor = (s) => topPartOf(s)?.attrs?.["data-role"] === "decor";
  const solid = shapes.filter((s) => !hasClass(s, "texture") && !decor(s));
  const others = (part) => solid.filter((s) => nameOf(topPartOf(s)) !== part);
  for (const shape of shapes) {
    if (decor(shape)) continue;
    const role = partOf(shape)?.attrs["data-role"];
    const part = nameOf(partOf(shape));
    const top = nameOf(topPartOf(shape));
    if (hasClass(shape, "arrowhead")) {
      const tip = shape.subpaths[0]?.pts[0];
      if (tip && !others(top).some((s) => near(tip, s) || within(tip, s)))
        add(
          "loose-end",
          part,
          `arrowhead at ${tip.map((v) => v.toFixed(1)).join(",")} points at nothing`,
        );
      continue;
    }
    if (isDot(shape) && role === "label") {
      const centre = rectOf(shape.subpaths[0].pts);
      const p = [(centre.x0 + centre.x1) / 2, (centre.y0 + centre.y1) / 2];
      if (!others(top).some((s) => near(p, s) || within(p, s)))
        add("loose-end", part, "leader dot sits on nothing");
      continue;
    }
    if (
      (role !== "connector" && role !== "label") ||
      hasClass(shape, "texture")
    )
      continue;
    const ownTexts = texts.filter((t) => nameOf(partOf(t)) === part);
    for (const sp of shape.subpaths) {
      if (sp.closed || sp.pts.length < 2) continue;
      for (const end of [sp.pts[0], sp.pts[sp.pts.length - 1]]) {
        const ok =
          solid.some(
            (s) =>
              s !== shape &&
              (near(end, s) ||
                (nameOf(topPartOf(s)) !== top && within(end, s)) ||
                (isDot(s) && within(end, { ...s, style: { fill: "x" } }))),
          ) || ownTexts.some((t) => rectDist(t.rect, end) <= 6);
        if (!ok)
          add(
            "loose-end",
            part,
            `line end at ${end.map((v) => v.toFixed(1)).join(",")} touches nothing`,
          );
      }
    }
  }

  // Label clearance: text against other parts' lines and other text.
  texts.forEach((t, i) => {
    const top = nameOf(topPartOf(t));
    const r = inflate(t.rect, 2);
    for (const s of others(top)) {
      if (
        s.subpaths.some((sp) =>
          segments(sp).some((seg) => segmentHitsRect(seg, r)),
        )
      ) {
        add(
          "label-clearance",
          nameOf(partOf(t)),
          `"${t.node.text.trim()}" crosses part ${nameOf(partOf(s))}`,
        );
        break;
      }
    }
    texts.slice(i + 1).forEach((u) => {
      if (nameOf(topPartOf(u)) !== top && rectsOverlap(r, inflate(u.rect, 2)))
        add(
          "label-clearance",
          nameOf(partOf(t)),
          `"${t.node.text.trim()}" collides with "${u.node.text.trim()}"`,
        );
    });
  });

  // Overlaps and clearances between top-level solid parts.
  const tops = root.children.filter(
    (c) =>
      c.attrs?.["data-part"] &&
      /^(slab|prop|group)$/.test(c.attrs["data-role"] ?? ""),
  );
  const projection = meta?.projection ?? "flat";
  if (projection === "iso") {
    const boxes = new Map(
      (meta?.parts ?? []).filter((p) => p.box).map((p) => [p.id, p.box]),
    );
    for (let i = 0; i < tops.length; i += 1)
      for (let j = i + 1; j < tops.length; j += 1) {
        const a = boxes.get(tops[i].attrs["data-part"]);
        const b = boxes.get(tops[j].attrs["data-part"]);
        if (!a || !b) continue;
        const depth = [0, 1, 2].map(
          (k) => Math.min(a[k + 3], b[k + 3]) - Math.max(a[k], b[k]),
        );
        if (depth.every((d) => d > 0.5))
          add(
            "overlap",
            tops[i].attrs["data-part"],
            `occupies the same space as ${tops[j].attrs["data-part"]}`,
          );
      }
  } else {
    const rect = new Map();
    for (const node of tops) {
      let r = null;
      for (const s of shapes)
        if (topPartOf(s) === node)
          for (const sp of s.subpaths) r = unionRect(r, rectOf(sp.pts));
      for (const t of texts)
        if (topPartOf(t) === node) r = unionRect(r, t.rect);
      if (r) rect.set(node, r);
    }
    const contains = (a, b) =>
      a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1;
    for (let i = 0; i < tops.length; i += 1)
      for (let j = i + 1; j < tops.length; j += 1) {
        const a = rect.get(tops[i]);
        const b = rect.get(tops[j]);
        if (!a || !b || contains(a, b) || contains(b, a)) continue;
        const gap = Math.max(
          b.x0 - a.x1,
          a.x0 - b.x1,
          b.y0 - a.y1,
          a.y0 - b.y1,
        );
        const [pa, pb] = [
          tops[i].attrs["data-part"],
          tops[j].attrs["data-part"],
        ];
        if (gap < 0) add("overlap", pa, `overlaps ${pb} without containing it`);
        else if (gap < CLEARANCE)
          add(
            "clearance",
            pa,
            `is ${gap.toFixed(1)} px from ${pb}; keep ${CLEARANCE} px`,
          );
      }
  }

  // Sidecar.
  if (!meta) add("meta", null, "no sidecar <name>.meta.json");
  else {
    if (meta.contract !== CONTRACT)
      add(
        "meta",
        null,
        `sidecar contract is ${meta.contract}, expected ${CONTRACT}`,
      );
    const metaIds = new Set((meta.parts ?? []).map((p) => p.id));
    for (const id of partIds.keys())
      if (!metaIds.has(id)) add("meta", id, "part missing from the sidecar");
    for (const id of metaIds)
      if (!partIds.has(id))
        add("meta", id, "sidecar names a part the SVG does not have");
    const profile = meta.authoring?.themeProfile;
    if (profile != null && !REGISTERED_PROFILES.includes(profile))
      add(
        "meta",
        null,
        `sidecar themeProfile ${JSON.stringify(profile)} is not a registered profile (${REGISTERED_PROFILES.join(", ")})`,
      );
  }
  if (look) lineFindings(root, meta, shapes, partIds, add);

  // DG-237: the static frame shows every part; the motion sequence keeps to the clock.
  for (const [id, node] of partIds) {
    const why = hiddenReason(node);
    if (why) add("static-frame", id, why);
  }
  if (meta?.motion) motionFindings(meta.motion, partIds, add);

  return {
    findings,
    stats: { bytes: bytes.length, elements, parts: partIds.size },
  };
}

// ---------------------------------------------------------------- the line look (DG-471)

/** The outermost parts with the accent slot: the hero, or each of one family of identical parts. */
function heroNodes(node, inHero = false, out = []) {
  for (const c of node.children ?? []) {
    const isHero = !inHero && c.attrs?.["data-slot"] === "accent";
    if (isHero) out.push(c);
    heroNodes(c, inHero || isHero, out);
  }
  return out;
}

const shapeRect = (shapes) => {
  let r = null;
  for (const s of shapes)
    for (const sp of s.subpaths) r = unionRect(r, rectOf(sp.pts));
  return r;
};

/** A shape's drawing and its points relative to `[x, y]`, to compare two parts moved apart. */
const shapeTrace = (s, [x, y]) => ({
  kind: [
    localName(s.node),
    s.node.attrs.fill,
    s.node.attrs.stroke,
    s.node.attrs["stroke-width"],
  ].join("|"),
  pts: s.subpaths.flatMap((sp) => sp.pts.map(([p, q]) => [p - x, q - y])),
});

const sameTraces = (a, b) =>
  a.length === b.length &&
  a.every(
    (t, i) =>
      t.kind === b[i].kind &&
      t.pts.length === b[i].pts.length &&
      t.pts.every(
        ([p, q], j) =>
          Math.abs(p - b[i].pts[j][0]) <= 0.05 &&
          Math.abs(q - b[i].pts[j][1]) <= 0.05,
      ),
  );

/**
 * DG-471: the line look's figure rules (RS-15 line look, rule 8), checked only under
 * `atlas-line/1`: a 5:4 plate with no background, the figure's recorded bounds taking its share of
 * the width and centred, no label part, one hero (or one family of identical parts) outlined in its
 * hero drawing's token, no crease on congruent solids, and the solid cap unless the sidecar says
 * the figure is dense.
 */
function lineFindings(root, meta, shapes, partIds, add) {
  for (const [id, node] of partIds)
    if (node.attrs["data-role"] === "label")
      add("line-look", id, "a label part in a line figure: it stays wordless");

  // The plate: its ratio and no background, read from the drawing alone.
  const [pw, ph] = LINE_LOOK.plate;
  const vb = (root.attrs.viewBox ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const plateOk =
    vb.length === 4 &&
    vb.every(Number.isFinite) &&
    Math.abs(vb[2] * ph - vb[3] * pw) < 1e-6 &&
    Math.abs(Number(root.attrs.width) * ph - Number(root.attrs.height) * pw) <
      1e-6;
  if (!plateOk)
    add(
      "plate",
      null,
      `viewBox "${root.attrs.viewBox}" at ${root.attrs.width} x ${root.attrs.height} is not the ${pw}:${ph} plate`,
    );
  else {
    const [vx, vy, vw, vh] = vb;
    for (const s of shapes) {
      const r = shapeRect([s]);
      if (r && r.x0 <= vx && r.y0 <= vy && r.x1 >= vx + vw && r.y1 >= vy + vh)
        add(
          "plate",
          nameOf(partOf(s)),
          `<${localName(s.node)}> covers the whole plate: a line figure has no background`,
        );
    }
  }

  // The hero: one part, or one family of identical parts, read from the drawing alone.
  const heroes = heroNodes(root);
  if (!heroes.length)
    add(
      "hero",
      null,
      "a line figure has no hero: one part, or one family of identical parts, takes the accent slot",
    );
  const traces = heroes.map((h) => {
    const own = shapes.filter((s) => s.parts.includes(h));
    const r = shapeRect(own) ?? { x0: 0, y0: 0 };
    return own.map((s) => shapeTrace(s, [r.x0, r.y0]));
  });
  if (traces.some((t) => !sameTraces(t, traces[0])))
    add(
      "hero",
      null,
      `a line figure has one hero, or one family of identical parts: ${heroes.map((h) => `"${nameOf(h)}"`).join(", ")} are not the same part`,
    );

  // The dense rule: a crease on congruent solids.
  const creases = shapes.filter(
    (s) =>
      TOKEN_VAR.exec((s.node.attrs.stroke ?? "").trim())?.[1] === "ink-mid" &&
      Number.parseFloat(s.node.attrs["stroke-width"]) === THIN_STROKE,
  );
  const groups = [];
  for (const s of creases) {
    const first = s.subpaths[0]?.pts[0] ?? [0, 0];
    const trace = [shapeTrace(s, first)];
    const g = groups.find((x) => sameTraces(x.trace, trace));
    if (g) g.shapes.push(s);
    else groups.push({ trace, shapes: [s] });
  }
  for (const g of groups)
    if (g.shapes.length > 1)
      add(
        "dense",
        nameOf(partOf(g.shapes[0])),
        `a crease on ${g.shapes.length} congruent solids (${g.shapes.map((s) => `"${nameOf(partOf(s))}"`).join(", ")}): repeated parts carry no crease (the dense rule)`,
      );

  // The checks below read the line record `render` writes.
  const line = meta?.line;
  if (line === null || typeof line !== "object" || Array.isArray(line)) {
    add("meta", null, "sidecar line is not a line record (hero, fit, bounds)");
    return;
  }
  if (!HERO_DRAWINGS.includes(line.hero))
    add(
      "meta",
      null,
      `sidecar line.hero ${JSON.stringify(line.hero)} is not a hero drawing (${HERO_DRAWINGS.join(", ")})`,
    );
  if (
    typeof line.solids === "number" &&
    line.solids > LINE_LOOK.solids &&
    line.dense !== true
  )
    add(
      "dense",
      null,
      `${line.solids} solids is more than ${LINE_LOOK.solids} and the sidecar does not say the figure is dense`,
    );

  // The figure's recorded bounds: its share of the plate width, centred, holding the drawing.
  if (plateOk) {
    const [vx, vy, vw, vh] = vb;
    const b = line.bounds;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite))
      add("meta", null, "sidecar line.bounds is not [x, y, width, height]");
    else {
      const [lo, hi] = LINE_LOOK.fits;
      const share = b[2] / vw;
      if (share < lo - 1e-9 || share > hi + 1e-9)
        add(
          "plate",
          null,
          `the figure takes ${(share * 100).toFixed(1)} % of the plate width; it must take ${lo * 100} to ${hi * 100} %`,
        );
      if (
        Math.abs(b[0] + b[2] / 2 - (vx + vw / 2)) > 1 ||
        Math.abs(b[1] + b[3] / 2 - (vy + vh / 2)) > 1
      )
        add("plate", null, "the figure is not centred on the plate");
      const drawn = shapeRect(shapes);
      if (
        drawn &&
        (drawn.x0 < b[0] - TOL ||
          drawn.y0 < b[1] - TOL ||
          drawn.x1 > b[0] + b[2] + TOL ||
          drawn.y1 > b[1] + b[3] + TOL)
      )
        add("plate", null, "the drawing reaches outside its recorded bounds");
    }
  }

  // The hero's outline in its hero drawing's token.
  const want = LINE_HEROES[line.hero]?.line;
  if (want)
    for (const h of heroes)
      for (const s of shapes.filter((x) => x.parts.includes(h))) {
        const tone = TOKEN_VAR.exec((s.node.attrs.stroke ?? "").trim())?.[1];
        if (
          Number.parseFloat(s.node.attrs["stroke-width"]) ===
            LINE_LOOK.outline &&
          tone !== want
        )
          add(
            "hero",
            nameOf(h),
            `the hero's outline is ${tone}, not ${want} (hero drawing ${line.hero})`,
          );
      }

  // The tints: accent and accent-side fill only a solid accent hero's faces, its tops accent and
  // its sides accent-side; every other face stays paper (wash and shade are refused above). A face
  // is a shape stroked in its own fill (the seam); a mark on a hero face (a dot, a slot) keeps its
  // own fill in every hero drawing, as the kit draws it (rule 9: the drawing is how a figure is
  // shown, not its model). In a solid accent hero a paper fill is a face left paper whether or not
  // it is drawn with its seam, so it is refused either way.
  const faces = LINE_HEROES[line.hero]?.faces;
  const tints = ["accent", "accent-side"];
  const paintOf = (node, key) => {
    let v = node.attrs[key];
    for (const decl of (node.attrs.style ?? "").split(";")) {
      const at = decl.indexOf(":");
      if (at > 0 && decl.slice(0, at).trim() === key) v = decl.slice(at + 1);
    }
    return TOKEN_VAR.exec((v ?? "").trim())?.[1] ?? null;
  };
  const fillOf = (node) => paintOf(node, "fill");
  const isFace = (node) =>
    fillOf(node) != null && fillOf(node) === paintOf(node, "stroke");
  for (const s of shapes) {
    const fill = fillOf(s.node);
    if (fill == null || fill === "wash" || fill === "shade") continue;
    const hero = heroes.find((h) => s.parts.includes(h));
    const name = localName(s.node);
    if (!hero) {
      if (tints.includes(fill))
        add(
          "hero",
          nameOf(partOf(s)),
          `fill ${fill} on <${name}> outside the hero: only a solid accent hero's faces are tinted`,
        );
    } else if (!faces) {
      if (tints.includes(fill))
        add(
          "hero",
          nameOf(hero),
          `fill ${fill} on <${name}> in the hero: hero drawing ${line.hero} fills nothing accent or accent-side; only a solid accent hero is tinted`,
        );
    } else if (
      (isFace(s.node) || fill === LINE_LOOK.face) &&
      fill !== faces.top &&
      fill !== faces.side
    )
      add(
        "hero",
        nameOf(hero),
        `fill ${fill} on <${name}> in the hero: hero drawing ${line.hero} fills its tops ${faces.top} and its sides ${faces.side}`,
      );
  }
  if (faces)
    for (const h of heroes)
      for (const tone of [faces.top, faces.side]) {
        const own = shapes.filter((s) => s.parts.includes(h));
        if (!own.some((s) => isFace(s.node) && fillOf(s.node) === tone))
          add(
            "hero",
            nameOf(h),
            `the hero has no face filled ${tone}: hero drawing ${line.hero} fills its tops ${faces.top} and its sides ${faces.side}`,
          );
      }

  // The top above its sides: where a face filled the top tone and one filled the side tone meet
  // (an edge, two or more shared points), the top lies above that edge on the plate, as a solid's
  // top face lies above the edges its sides hang from (a solid stacked on it stands on its top, so
  // its side rises from the edge too). A swap of the two tones puts the top below and is refused.
  if (faces)
    for (const h of heroes) {
      const rings = (tone) =>
        shapes
          .filter(
            (s) =>
              s.parts.includes(h) && isFace(s.node) && fillOf(s.node) === tone,
          )
          .flatMap((s) =>
            s.subpaths.filter((sp) => sp.closed && sp.pts.length),
          );
      const tops = rings(faces.top);
      const sides = rings(faces.side);
      const near = ([p, q], [u, v]) =>
        Math.abs(p - u) <= 0.05 && Math.abs(q - v) <= 0.05;
      const mean = (pts, i) => pts.reduce((n, p) => n + p[i], 0) / pts.length;
      let below = 0;
      for (const t of tops)
        for (const s of sides) {
          const edge = t.pts
            .filter((p) => s.pts.some((q) => near(p, q)))
            .sort((p, q) => p[0] - q[0]);
          if (edge.length < 2) continue;
          // The top's centre against the edge at its own x: along the edge where the edge spans
          // it (a curved rim), else on the chord between the edge's outermost points.
          const [ax, ay] = edge[0];
          const [bx, by] = edge.at(-1);
          if (bx - ax < 0.5) continue;
          const x = mean(t.pts, 0);
          const i = edge.findIndex(([p]) => p >= x);
          const [[px, py], [qx, qy]] =
            i > 0 && edge[i][0] - edge[i - 1][0] > 1e-9
              ? [edge[i - 1], edge[i]]
              : [
                  [ax, ay],
                  [bx, by],
                ];
          if (mean(t.pts, 1) > py + ((x - px) * (qy - py)) / (qx - px) + 0.05)
            below++;
        }
      if (below)
        add(
          "hero",
          nameOf(h),
          `${below} ${below === 1 ? "face" : "faces"} filled ${faces.top} ${below === 1 ? "lies" : "lie"} below the edge ${below === 1 ? "it shares" : "they share"} with a face filled ${faces.side}: hero drawing ${line.hero} fills a solid's top ${faces.top}, above its sides ${faces.side}`,
        );
    }
}

// ---------------------------------------------------------------- motion

const DRAWN = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
]);

/** Why a part's authored (static) frame hides something, or null when it is complete. */
function hiddenReason(partNode) {
  let drawn = false;
  let why = null;
  const visit = (node) => {
    const own = { ...node.attrs };
    for (const decl of (node.attrs.style ?? "").split(";")) {
      const at = decl.indexOf(":");
      if (at > 0) own[decl.slice(0, at).trim()] = decl.slice(at + 1).trim();
    }
    const name = localName(node);
    if (own.display === "none") why ??= `<${name}> has display:none`;
    if (own.visibility === "hidden" || own.visibility === "collapse")
      why ??= `<${name}> is visibility:${own.visibility}`;
    if (node.attrs.hidden != null) why ??= `<${name}> is hidden`;
    for (const key of OPACITY_KEYS)
      if (own[key] != null && Number.parseFloat(own[key]) === 0)
        why ??= `<${name}> has ${key} 0`;
    if (
      own["stroke-dashoffset"] != null &&
      Number.parseFloat(own["stroke-dashoffset"]) !== 0
    )
      why ??= `<${name}> starts with a stroke-dashoffset (a half-drawn line)`;
    if (DRAWN.has(name) || (name === "text" && (node.text ?? "").trim()))
      drawn = true;
    if (name === "text" && !(node.text ?? "").trim() && !node.children.length)
      return;
    for (const child of node.children) visit(child);
  };
  visit(partNode);
  return why ?? (drawn ? null : "draws nothing in the static frame");
}

/** The sidecar's motion sequence against the contract: modes, one clock, step limits. */
function motionFindings(motion, partIds, add) {
  if (!MOTION_MODES.includes(motion.mode))
    add("motion", null, `unknown motion mode "${motion.mode}"`);
  for (const [key, value] of Object.entries(CLOCK))
    if (motion.clock?.[key] !== value)
      add(
        "motion",
        null,
        `clock ${key} must be ${value} ms (one clock for every figure)`,
      );
  const steps = motion.steps ?? [];
  if (motion.mode === "none" || motion.mode === "loop") {
    if (steps.length) add("motion", null, `mode ${motion.mode} has no steps`);
  }
  if (steps.length > MOTION_LIMITS.steps)
    add(
      "motion",
      null,
      `${steps.length} motion steps; at most ${MOTION_LIMITS.steps}`,
    );
  const seen = new Set();
  steps.forEach((ids, i) => {
    if (ids.length > MOTION_LIMITS.perStep)
      add(
        "motion",
        null,
        `motion step ${i + 1} has ${ids.length} items; at most ${MOTION_LIMITS.perStep}`,
      );
    for (const id of ids) {
      const node = partIds.get(id);
      if (!node) add("motion", id, `motion step ${i + 1} names no such part`);
      else if (
        motion.mode === "reveal" &&
        !/\bdraw\b/.test(node.attrs["data-motion"] ?? "")
      )
        add("motion", id, "a reveal step needs data-motion draw on the part");
      if (seen.has(id)) add("motion", id, "part is in two motion steps");
      seen.add(id);
    }
  });
}

/** Audit a file and its sidecar `<name>.meta.json`. */
export async function auditFile(file, options = {}) {
  const text = readFileSync(file, "utf8");
  const metaPath = file.replace(/\.svg$/i, ".meta.json");
  let meta = null;
  if (existsSync(metaPath)) meta = JSON.parse(readFileSync(metaPath, "utf8"));
  return audit(text, { ...options, meta });
}

/** One printable line per finding. */
export function formatFindings(file, findings) {
  return findings.map(
    (f) => `${file}: ${f.rule}${f.part ? ` [${f.part}]` : ""}: ${f.message}`,
  );
}

async function main(argv) {
  const files = argv.filter((a) => !a.startsWith("-"));
  if (!files.length) {
    console.error("usage: node kit/audit.mjs <file.svg> [more.svg ...]");
    return 2;
  }
  let total = 0;
  for (const file of files) {
    if (!existsSync(file)) {
      console.error(`${file}: no such file`);
      return 2;
    }
    const { findings, stats } = await auditFile(file);
    total += findings.length;
    for (const line of formatFindings(file, findings)) console.log(line);
    console.log(
      `${file}: ${findings.length} finding(s); ${stats.parts} parts, ${stats.elements} elements, ${stats.bytes} bytes`,
    );
  }
  return total ? 1 : 0;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  process.exitCode = await main(process.argv.slice(2));
}
