import { inflateSync } from "node:zlib";

/**
 * The drawn extent of every page of a Chromium PDF, for a check that a page's content fills the
 * page instead of being shrunk into a corner of it (Chromium shrinks the whole print when its
 * layout is wider than the page, up to a factor of two).
 *
 * Answers one entry per page object, in file order: `{ width, height }` of the page (its
 * `/MediaBox`, in points) and `{ drawnWidth, drawnHeight }`, the size of the union of every
 * rectangle the page's content stream paints (`re` then a fill or stroke; a rectangle that only
 * clips, `re W n`, is not counted: Chromium clips every page to its full box first), mapped
 * through the current transformation matrix (`q`, `Q`, `cm`). A page whose sheet has a
 * background therefore measures that background's box. `strokes` counts the page's stroked paths
 * that hold a line or a curve: a drawing's lines, so a check can tell a drawn chart from a page of
 * text or a placeholder. The lines of a form object count for the page that draws it, as often as
 * it does: Chromium writes a group with an opacity or a blend of its own as one. Only what
 * Chromium's PDF writer emits is read: FlateDecode or plain content streams, direct or indirect
 * `/Length`; the extent leaves out text, images and forms.
 */
export function pdfPageExtents(buffer) {
  const text = buffer.toString("latin1");
  const objectAt = (id) => {
    const at = text.search(new RegExp(`(?<!\\d)${id} 0 obj\\b`));
    if (at < 0) return null;
    const end = text.indexOf("endobj", at);
    return { at, end: end < 0 ? text.length : end };
  };
  const integerObject = (id) => {
    const found = objectAt(id);
    if (!found) return NaN;
    const body = text.slice(found.at, found.end);
    return Number(body.match(/obj\s+(\d+)/)?.[1]);
  };
  const streamOf = (id) => {
    const found = objectAt(id);
    if (!found) return "";
    const body = text.slice(found.at, found.end);
    const marker = body.match(/>>\s*stream(\r\n|\n|\r)/);
    if (!marker) return "";
    const direct = body.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
    const indirect = body.match(/\/Length\s+(\d+)\s+\d+\s+R/);
    const length = direct
      ? Number(direct[1])
      : indirect
        ? integerObject(indirect[1])
        : NaN;
    if (!Number.isFinite(length)) return "";
    const start = found.at + marker.index + marker[0].length;
    const raw = buffer.subarray(start, start + length);
    if (/\/Filter\s*\/FlateDecode/.test(body.slice(0, marker.index)))
      return inflateSync(raw).toString("latin1");
    return raw.toString("latin1");
  };
  /** The lines of the form objects that `content` draws, whose names `owner` (an object) explains. */
  const formStrokes = (owner, drawn, within = []) => {
    let count = 0;
    for (const name of drawn) {
      const id = owner.match(
        new RegExp(`/${name.slice(1)}\\s+(\\d+)\\s+\\d+\\s+R`),
      )?.[1];
      const found = id && !within.includes(id) ? objectAt(id) : null;
      if (!found) continue;
      const form = text
        .slice(found.at, found.end)
        .split(/>>\s*stream[\r\n]/)[0];
      if (!/\/Subtype\s*\/Form\b/.test(form)) continue;
      const inner = measure(streamOf(id));
      count += inner.strokes + formStrokes(form, inner.drawn, [...within, id]);
    }
    return count;
  };

  const pages = [];
  for (const match of text.matchAll(
    /(?<!\d)(\d+) 0 obj\s*<<\s*\/Type\s*\/Page(?![A-Za-z])/g,
  )) {
    const found = objectAt(match[1]);
    const body = text.slice(found.at, found.end);
    const box = body
      .match(/\/MediaBox\s*\[([^\]]*)\]/)?.[1]
      ?.trim()
      .split(/\s+/)
      .map(Number);
    const contents = [
      ...(body
        .match(/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/)?.[1]
        ?.matchAll(/(\d+)\s+\d+\s+R/g) ?? []),
    ].map((ref) => ref[1]);
    const {
      box: extent,
      strokes,
      drawn,
    } = measure(contents.map(streamOf).join("\n"));
    pages.push({
      width: box ? box[2] - box[0] : NaN,
      height: box ? box[3] - box[1] : NaN,
      drawnWidth: extent ? extent.maxX - extent.minX : 0,
      drawnHeight: extent ? extent.maxY - extent.minY : 0,
      strokes: strokes + formStrokes(body, drawn),
    });
  }
  return pages;
}

const TOKEN =
  /\((?:\\.|[^\\)])*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s/[\]<>()]+|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z*'"]+/g;

/** The operators that paint the current path (fill, stroke or both); `n` ends it unpainted. */
const PAINT = new Set(["f", "F", "f*", "B", "B*", "b", "b*", "S", "s"]);

/** The operators that stroke the current path. */
const STROKE = new Set(["B", "B*", "b", "b*", "S", "s"]);

/**
 * `box`: the union of the content's painted `re` rectangles in page space, or null when it has
 * none. `strokes`: how many stroked paths hold a line or a curve. `drawn`: the names of the objects
 * (images and forms) it draws, in order.
 */
function measure(content) {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const operands = [];
  let path = [];
  let box = null;
  let hasLine = false;
  let strokes = 0;
  let name = null;
  const drawn = [];
  const point = (x, y) => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];
  for (const [token] of content.matchAll(TOKEN)) {
    const value = Number(token);
    if (/^[-+]?(?:\d|\.\d)/.test(token) && Number.isFinite(value)) {
      operands.push(value);
      continue;
    }
    if (token === "q") stack.push(ctm);
    else if (token === "Q") ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (token === "cm" && operands.length >= 6) {
      const [a, b, c, d, e, f] = operands.slice(-6);
      const [A, B, C, D, E, F] = ctm;
      ctm = [
        a * A + b * C,
        a * B + b * D,
        c * A + d * C,
        c * B + d * D,
        e * A + f * C + E,
        e * B + f * D + F,
      ];
    } else if (token === "re" && operands.length >= 4) {
      const [x, y, w, h] = operands.slice(-4);
      path.push(
        point(x, y),
        point(x + w, y),
        point(x, y + h),
        point(x + w, y + h),
      );
    } else if (["l", "c", "v", "y"].includes(token)) hasLine = true;
    else if (token === "Do" && name) drawn.push(name);
    else if (PAINT.has(token)) {
      if (hasLine && STROKE.has(token)) strokes += 1;
      hasLine = false;
      for (const [px, py] of path) {
        box ??= { minX: px, maxX: px, minY: py, maxY: py };
        box.minX = Math.min(box.minX, px);
        box.maxX = Math.max(box.maxX, px);
        box.minY = Math.min(box.minY, py);
        box.maxY = Math.max(box.maxY, py);
      }
      path = [];
    } else if (token === "n") {
      path = [];
      hasLine = false;
    }
    name = token.startsWith("/") ? token : null;
    operands.length = 0;
  }
  return { box, strokes, drawn };
}
