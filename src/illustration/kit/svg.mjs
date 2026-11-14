/**
 * A small SVG reader and geometry helper shared by the renderer (bounds),
 * the icon placer (illustration icon files) and the audit. It reads well-formed
 * SVG as a node tree `{ name, attrs, children, text }`; it is not a
 * security parser (the server validator is). Geometry flattens every shape
 * to polylines in screen space so the audit can measure line ends,
 * crossings and clearances.
 */
import { IDENTITY, applyMatrix, multiply } from "./camera.mjs";
import { FONT } from "./tokens.mjs";

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body) => {
    if (body[0] === "#")
      return String.fromCodePoint(
        body[1] === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1)),
      );
    return ENTITIES[body] ?? whole;
  });
}

/** Parse SVG text into a node tree and return the root `svg` node. */
export function parseSvg(text) {
  const top = { name: "#document", attrs: {}, children: [], text: "" };
  const stack = [top];
  const current = () => stack[stack.length - 1];
  let i = 0;
  const find = (needle, from) => {
    const at = text.indexOf(needle, from);
    if (at < 0) throw new Error(`unterminated markup at ${from}`);
    return at;
  };
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      current().text += decode(text.slice(i));
      break;
    }
    if (lt > i) current().text += decode(text.slice(i, lt));
    if (text.startsWith("<!--", lt)) {
      i = find("-->", lt + 4) + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const end = find("]]>", lt);
      current().text += text.slice(lt + 9, end);
      i = end + 3;
    } else if (text.startsWith("<?", lt)) {
      i = find("?>", lt) + 2;
    } else if (text.startsWith("<!", lt)) {
      i = find(">", lt) + 1;
    } else if (text[lt + 1] === "/") {
      const end = find(">", lt);
      const name = text.slice(lt + 2, end).trim();
      if (stack.length < 2 || current().name !== name)
        throw new Error(`mismatched </${name}>`);
      stack.pop();
      i = end + 1;
    } else {
      let j = lt + 1;
      while (j < text.length && !/[\s/>]/.test(text[j])) j += 1;
      const node = {
        name: text.slice(lt + 1, j),
        attrs: {},
        children: [],
        text: "",
      };
      let closed = false;
      for (;;) {
        while (/\s/.test(text[j] ?? "")) j += 1;
        if (j >= text.length) throw new Error("unterminated start tag");
        if (text.startsWith("/>", j)) {
          closed = true;
          j += 2;
          break;
        }
        if (text[j] === ">") {
          j += 1;
          break;
        }
        let k = j;
        while (k < text.length && !/[\s=/>]/.test(text[k])) k += 1;
        const attr = text.slice(j, k);
        while (/\s/.test(text[k] ?? "")) k += 1;
        if (text[k] !== "=") throw new Error(`attribute ${attr} has no value`);
        k += 1;
        while (/\s/.test(text[k] ?? "")) k += 1;
        const quote = text[k];
        if (quote !== '"' && quote !== "'")
          throw new Error(`attribute ${attr} is not quoted`);
        const end = find(quote, k + 1);
        node.attrs[attr] = decode(text.slice(k + 1, end));
        j = end + 1;
      }
      current().children.push(node);
      if (!closed) stack.push(node);
      i = j;
    }
  }
  if (stack.length !== 1) throw new Error(`unclosed <${current().name}>`);
  const root = top.children.find((n) => localName(n) === "svg");
  if (!root) throw new Error("no svg root element");
  return root;
}

export const localName = (node) => node.name.split(":").pop();

/** `property: value` declarations of a style attribute or CSS block. */
export function styleDecls(text = "") {
  const out = {};
  for (const decl of text.split(";")) {
    const at = decl.indexOf(":");
    if (at < 0) continue;
    const key = decl.slice(0, at).trim().toLowerCase();
    if (key) out[key] = decl.slice(at + 1).trim();
  }
  return out;
}

/** Presentation attributes and the style attribute merged (style wins). */
export function ownStyle(node) {
  const out = {};
  for (const key of [
    "fill",
    "stroke",
    "stroke-width",
    "stroke-dasharray",
    "vector-effect",
    "color",
    "stop-color",
    "font-size",
    "text-anchor",
    "font-weight",
    "fill-rule",
  ])
    if (node.attrs[key] != null) out[key] = node.attrs[key];
  return Object.assign(out, styleDecls(node.attrs.style));
}

/** Parse an SVG transform list into a matrix. */
export function parseTransform(text) {
  let m = IDENTITY;
  if (!text) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (const [, fn, args] of text.matchAll(re)) {
    const v = args
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    let t;
    if (fn === "matrix") t = v;
    else if (fn === "translate") t = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (fn === "scale") t = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else if (fn === "rotate") {
      const r = ((v[0] ?? 0) * Math.PI) / 180;
      const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
      t = multiply(
        multiply(
          [1, 0, 0, 1, cx, cy],
          [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0],
        ),
        [1, 0, 0, 1, -cx, -cy],
      );
    } else if (fn === "skewX")
      t = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else t = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = multiply(m, t);
  }
  return m;
}

// ------------------------------------------------------------- path data

function pathTokens(d) {
  let i = 0;
  const skip = () => {
    while (i < d.length && /[\s,]/.test(d[i])) i += 1;
  };
  return {
    command() {
      skip();
      if (i < d.length && /[A-Za-z]/.test(d[i])) return d[i++];
      return null;
    },
    hasNumber() {
      skip();
      return i < d.length && /[-+.\d]/.test(d[i]);
    },
    number() {
      skip();
      const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(d.slice(i));
      if (!m) throw new Error(`bad path data near "${d.slice(i, i + 12)}"`);
      i += m[0].length;
      return Number(m[0]);
    },
    flag() {
      skip();
      const c = d[i];
      if (c !== "0" && c !== "1") throw new Error("bad arc flag");
      i += 1;
      return c === "1" ? 1 : 0;
    },
    done() {
      skip();
      return i >= d.length;
    },
  };
}

function arcPoints(p0, rx, ry, phiDeg, large, sweep, p1) {
  if (rx === 0 || ry === 0) return [p1];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2;
  const dy = (p0[1] - p1[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cx1 = (coef * rx * y1) / ry;
  const cy1 = (-coef * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0[0] + p1[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0[1] + p1[1]) / 2;
  const angle = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = angle(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
  const out = [];
  for (let s = 1; s <= steps; s += 1) {
    const t = t1 + (dt * s) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push(
      s === steps ? p1 : [cos * ex - sin * ey + cx, sin * ex + cos * ey + cy],
    );
  }
  return out;
}

function bezier(p0, c1, c2, p1, steps = 8) {
  const out = [];
  for (let s = 1; s <= steps; s += 1) {
    const t = s / steps;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] +
        3 * u * u * t * c1[0] +
        3 * u * t * t * c2[0] +
        t * t * t * p1[0],
      u * u * u * p0[1] +
        3 * u * u * t * c1[1] +
        3 * u * t * t * c2[1] +
        t * t * t * p1[1],
    ]);
  }
  return out;
}

/** Flatten path data into subpaths `{ pts, closed }`. */
export function flattenPath(d) {
  const tok = pathTokens(d);
  const subpaths = [];
  let sub = null;
  let cur = [0, 0];
  let start = [0, 0];
  let lastCtrl = null;
  let lastCmd = "";
  let cmd = null;
  const open = (p) => {
    sub = { pts: [p], closed: false };
    subpaths.push(sub);
  };
  const to = (pts) => {
    if (!sub) open(cur);
    sub.pts.push(...pts);
    cur = pts[pts.length - 1];
  };
  while (!tok.done()) {
    const next = tok.command();
    if (next) cmd = next;
    else if (!cmd) throw new Error("path data must start with a command");
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const pt = () => {
      const x = tok.number();
      const y = tok.number();
      return rel ? [cur[0] + x, cur[1] + y] : [x, y];
    };
    if (C === "Z") {
      if (sub) {
        sub.closed = true;
        cur = start;
      }
      sub = null;
      lastCtrl = null;
      lastCmd = C;
      if (!next) throw new Error("numbers after Z");
      continue;
    }
    if (C === "M") {
      const p = pt();
      cur = p;
      start = p;
      open(p);
      cmd = rel ? "l" : "L";
      lastCtrl = null;
    } else if (C === "L") {
      to([pt()]);
      lastCtrl = null;
    } else if (C === "H") {
      const x = tok.number();
      to([[rel ? cur[0] + x : x, cur[1]]]);
      lastCtrl = null;
    } else if (C === "V") {
      const y = tok.number();
      to([[cur[0], rel ? cur[1] + y : y]]);
      lastCtrl = null;
    } else if (C === "C" || C === "S") {
      const c1 =
        C === "C"
          ? pt()
          : lastCtrl && (lastCmd === "C" || lastCmd === "S")
            ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]]
            : cur;
      const c2 = pt();
      const p = pt();
      to(bezier(cur, c1, c2, p));
      lastCtrl = c2;
    } else if (C === "Q" || C === "T") {
      const q =
        C === "Q"
          ? pt()
          : lastCtrl && (lastCmd === "Q" || lastCmd === "T")
            ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]]
            : cur;
      const p = pt();
      const c1 = [
        cur[0] + (2 / 3) * (q[0] - cur[0]),
        cur[1] + (2 / 3) * (q[1] - cur[1]),
      ];
      const c2 = [
        p[0] + (2 / 3) * (q[0] - p[0]),
        p[1] + (2 / 3) * (q[1] - p[1]),
      ];
      to(bezier(cur, c1, c2, p));
      lastCtrl = q;
    } else if (C === "A") {
      const rx = tok.number();
      const ry = tok.number();
      const phi = tok.number();
      const large = tok.flag();
      const sweep = tok.flag();
      const p = pt();
      to(arcPoints(cur, rx, ry, phi, large, sweep, p));
      lastCtrl = null;
    } else throw new Error(`unknown path command ${cmd}`);
    lastCmd = C === "M" ? "L" : C;
    if (!tok.hasNumber() && !tok.done()) cmd = null;
  }
  return subpaths;
}

const nums = (v) =>
  String(v ?? "")
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

function ellipsePoints(cx, cy, rx, ry, n = 32) {
  const pts = [];
  for (let s = 0; s < n; s += 1) {
    const t = (2 * Math.PI * s) / n;
    pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return pts;
}

/** Local-space subpaths of a shape node, or null for a non-shape. */
export function shapeSubpaths(node) {
  const a = node.attrs;
  const n = (k) => Number(a[k] ?? 0);
  switch (localName(node)) {
    case "rect": {
      const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
      return [
        {
          pts: [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ],
          closed: true,
        },
      ];
    }
    case "circle":
      return [
        { pts: ellipsePoints(n("cx"), n("cy"), n("r"), n("r")), closed: true },
      ];
    case "ellipse":
      return [
        {
          pts: ellipsePoints(n("cx"), n("cy"), n("rx"), n("ry")),
          closed: true,
        },
      ];
    case "line":
      return [
        {
          pts: [
            [n("x1"), n("y1")],
            [n("x2"), n("y2")],
          ],
          closed: false,
        },
      ];
    case "polyline":
    case "polygon": {
      const v = nums(a.points);
      const pts = [];
      for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
      return [{ pts, closed: localName(node) === "polygon" }];
    }
    case "path":
      return flattenPath(a.d ?? "");
    default:
      return null;
  }
}

/** Screen-space rectangle a text node occupies (an estimate from the font size). */
export function textRect(node, matrix = IDENTITY, inherited = {}) {
  const style = { ...inherited, ...ownStyle(node) };
  const size = Number.parseFloat(style["font-size"] ?? FONT.size) || FONT.size;
  const content = (
    node.text + node.children.map((c) => c.text).join("")
  ).trim();
  const width = content.length * FONT.advance * size;
  const x = Number(node.attrs.x ?? 0);
  const y = Number(node.attrs.y ?? 0);
  const anchor = style["text-anchor"] ?? "start";
  const x0 =
    anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  const corners = [
    [x0, y - 0.8 * size],
    [x0 + width, y - 0.8 * size],
    [x0 + width, y + 0.2 * size],
    [x0, y + 0.2 * size],
  ].map((p) => applyMatrix(matrix, p));
  return rectOf(corners);
}

/** Bounding rectangle `{ x0, y0, x1, y1 }` of points. */
export function rectOf(points) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

export function unionRect(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/**
 * Walk a node tree with the transform and inherited style, calling
 * `visit(node, { matrix, style, parts })` for every element; `parts` is
 * the chain of enclosing `data-part` groups, outermost first.
 */
export function walk(
  node,
  visit,
  ctx = { matrix: IDENTITY, style: {}, parts: [] },
) {
  const matrix = node.attrs.transform
    ? multiply(ctx.matrix, parseTransform(node.attrs.transform))
    : ctx.matrix;
  const style = { ...ctx.style, ...ownStyle(node) };
  // vector-effect is not inherited.
  if (!("vector-effect" in ownStyle(node))) delete style["vector-effect"];
  const parts = node.attrs["data-part"] ? [...ctx.parts, node] : ctx.parts;
  const here = { matrix, style, parts };
  if (visit(node, here) === false) return;
  for (const child of node.children) walk(child, visit, here);
}

/** Screen-space geometry of a tree: shapes (flattened) and text rectangles. */
export function geometry(root) {
  const shapes = [];
  const texts = [];
  walk(root, (node, ctx) => {
    const name = localName(node);
    if (
      [
        "defs",
        "title",
        "desc",
        "clipPath",
        "mask",
        "pattern",
        "symbol",
        "marker",
      ].includes(name)
    )
      return false;
    if (name === "text") {
      texts.push({ node, rect: textRect(node, ctx.matrix), ...ctx });
      return false;
    }
    const subs = shapeSubpaths(node);
    if (subs)
      shapes.push({
        node,
        subpaths: subs.map((s) => ({
          pts: s.pts.map((p) => applyMatrix(ctx.matrix, p)),
          closed: s.closed,
        })),
        ...ctx,
      });
    return true;
  });
  return { shapes, texts };
}
