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
  LIMITS,
  MOTION_LIMITS,
  MOTION_MODES,
  STROKE_WEIGHTS,
  TOKENS,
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
      if (
        v == null ||
        v === "none" ||
        TOKEN_VAR.test(v.trim()) ||
        /^url\(#[^)]+\)$/.test(v.trim())
      )
        continue;
      add(
        "colour",
        part,
        `${key}="${v}" on <${name}> is not a token (use var(--ink) and the other contract tokens)`,
      );
    }
    if (
      own["stroke-width"] != null &&
      !STROKE_WEIGHTS.includes(Number.parseFloat(own["stroke-width"]))
    )
      add(
        "stroke-weight",
        part,
        `stroke-width ${own["stroke-width"]} on <${name}>; only 0.75, 1 and 1.5 are allowed`,
      );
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
  }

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
