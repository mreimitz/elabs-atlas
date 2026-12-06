import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";

/**
 * DG-139 step 5: the images a document's Markdown names. Pure, like
 * document-references.mjs (whose fence and container rules it follows), so
 * the hosted editor could run it as the server does. Offsets are JavaScript
 * string indices (UTF-16 code units).
 *
 * `documentImageReferences(text)` returns every `asset:<id>` that is the
 * destination of a Markdown image (and, below, every directive picture), `![alt](asset:<id>)` or
 * `![alt](<asset:<id>> "title")`, in document order, as `{ id, range }` with
 * `range` the `asset:<id>` text. The id is a lower-case canonical UUID, as
 * the server writes asset ids; any other spelling is not an image reference.
 * Nothing in the front matter, in fenced code or in an inline code span
 * counts. A link `[text](asset:<id>)`, a reference-style image and raw HTML
 * `<img>` do not count either.
 *
 * Code. Fences are found line by line with the rules of
 * document-references.mjs: 3 or more backticks or tildes indented at most 3
 * spaces (a backtick fence's info string holds no backtick), closed by a line
 * of at least as many of the same character and nothing else, by the closing
 * `:::` of the container directive the fence opened in, or by the end of the
 * text. The lines between blank lines, fences and directive lines form one
 * block; inside a block a backtick run opens a code span that the next run
 * of the same length closes (CommonMark), and a run with no such partner is
 * text. Indented code and code inside block quotes and list items are read
 * as text: an approximation that can only find more references, never hide
 * one.
 *
 * Parts (DG-146, research bundles). The marker line and the front matter of
 * every part the shared parser finds (`parseDocumentBody(...).parts`) are
 * skipped like the document's own front matter, and the scan starts afresh
 * at the part's body (a boundary stands at the top level, outside code and
 * containers). A part's front matter that is never closed takes the rest of
 * the text, as in the parser. `parsed` may be passed when the caller has
 * the text's own parse; a text without a `::part` line is never parsed.
 *
 * Linear: every line, backtick run and bracket is visited a bounded number
 * of times; nothing searches backwards.
 *
 * Image assets (DG-145). `documentImageDestinations(text, parsed)` makes the
 * same single pass and returns `{ assets, images }`: `assets` the Markdown
 * images among what `documentImageReferences` returns (it adds the directive
 * pictures below), and `images` every Markdown image whose
 * destination is `ws/<id>` (a reference to an Image asset), as `{ id, range }`
 * with `range` the `ws/<id>` text, under the same rules: a lower-case
 * canonical UUID, the `<…>` angle form, the same closing characters, nothing
 * in front matter, part heads, fences or code spans, and a link
 * `[text](ws/<id>)` (no `!`) is not an image. `documentWorkspaceImages` is
 * its `images` alone.
 *
 * Directive pictures. A directive attribute that names an attached picture,
 * `::image{src="asset:<id>"}`, `:::hero{image="asset:<id>"}`,
 * `:::band{image="asset:<id>"}` and `:::quote{tone="dark"
 * image="asset:<id>"}` (DIRECTIVE_PICTURES, the `src` and `image` keys of
 * document-references.mjs SPECS, DG-161 and DG-249), is an image reference
 * too: `documentImageReferences` returns it beside the Markdown images, in
 * document order (by range start), as `{ id, range }` with `range` the
 * attribute's `asset:<id>` value. Only the directives the shared parser
 * reads count (`parseDocumentBody(...).directives`), so nothing in front
 * matter, part heads, fences or a hero's data body does; a value is the
 * whole attribute, `asset:` and a lower-case canonical UUID, exactly as
 * IMAGE_SRC admits it; a quote's `image` counts only with `tone="dark"`, the
 * one quote that takes it. A `ws/<id>` value is an Image asset, never an
 * attached picture, and is not returned. `documentImageDestinations` stays
 * the Markdown images alone (the editor's image inspector reads it). A text
 * without `asset:` is never parsed for this.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX = "asset:";
const WORKSPACE = "ws/";
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CONTAINER_OPEN = /^ {0,3}:::[A-Za-z][A-Za-z0-9_-]*(?:\{.*\})?[ \t]*$/;
const CONTAINER_CLOSE = /^ {0,3}:::[ \t]*$/;
const BLANK = /^[ \t]*$/;

function fenceOf(line) {
  const match = FENCE.exec(line);
  if (!match) return null;
  const char = match[1][0];
  if (char === "`" && match[2].includes("`")) return null;
  return { char, length: match[1].length };
}
function closesFence(line, fence) {
  const match = FENCE.exec(line);
  return (
    match !== null &&
    match[1][0] === fence.char &&
    match[1].length >= fence.length &&
    BLANK.test(match[2])
  );
}

/** The [start, end) code spans of one block, in order. */
function codeSpans(text, start, end) {
  const runs = [];
  for (let i = start; i < end;) {
    if (text.charCodeAt(i) !== 96) {
      i++;
      continue;
    }
    let j = i;
    while (j < end && text.charCodeAt(j) === 96) j++;
    runs.push({ start: i, length: j - i });
    i = j;
  }
  const byLength = new Map();
  runs.forEach((run, index) => {
    const list = byLength.get(run.length) ?? [];
    list.push(index);
    byLength.set(run.length, list);
  });
  const next = new Map();
  const spans = [];
  for (let k = 0; k < runs.length;) {
    const list = byLength.get(runs[k].length);
    let p = next.get(runs[k].length) ?? 0;
    while (p < list.length && list[p] <= k) p++;
    next.set(runs[k].length, p);
    if (p < list.length) {
      const closer = runs[list[p]];
      spans.push([runs[k].start, closer.start + closer.length]);
      k = list[p] + 1;
    } else k++;
  }
  return spans;
}

const space = (code) => code === 32 || code === 9;

/**
 * The `asset:<id>` or `ws/<id>` destination starting the link destination at
 * `at`, as `{ id, range, workspace }`, else null.
 */
function destination(text, at, end) {
  let i = at;
  while (i < end && space(text.charCodeAt(i))) i++;
  if (text.charCodeAt(i) === 13) i++;
  if (text.charCodeAt(i) === 10) {
    i++;
    while (i < end && space(text.charCodeAt(i))) i++;
  }
  const angle = text.charCodeAt(i) === 60;
  if (angle) i++;
  const workspace = text.startsWith(WORKSPACE, i);
  if (!workspace && !text.startsWith(PREFIX, i)) return null;
  const idStart = i + (workspace ? WORKSPACE.length : PREFIX.length),
    idEnd = idStart + 36;
  if (idEnd > end) return null;
  const id = text.slice(idStart, idEnd);
  if (!UUID.test(id)) return null;
  const after = text.charCodeAt(idEnd);
  const closes = angle
    ? after === 62
    : after === 41 || space(after) || after === 10 || after === 13;
  return closes ? { id, range: [i, idEnd], workspace } : null;
}

function blockImages(text, start, end, found) {
  const spans = codeSpans(text, start, end);
  const openers = [];
  let span = 0;
  for (let i = start; i < end; i++) {
    if (span < spans.length && i === spans[span][0]) {
      i = spans[span][1] - 1;
      span++;
      continue;
    }
    const code = text.charCodeAt(i);
    if (code === 92) {
      // A backslash escapes the next character (never a code span's start).
      if (span >= spans.length || i + 1 !== spans[span][0]) i++;
      continue;
    }
    if (code === 91) {
      const image =
        i > start &&
        text.charCodeAt(i - 1) === 33 &&
        !(i - 1 > start && text.charCodeAt(i - 2) === 92);
      openers.push(image);
      continue;
    }
    if (code === 93 && openers.length) {
      const image = openers.pop();
      if (text.charCodeAt(i + 1) !== 40) continue;
      const target = destination(text, i + 2, end);
      if (image && target)
        (target.workspace ? found.images : found.assets).push({
          id: target.id,
          range: target.range,
        });
    }
  }
}

/** The `[start, bodyStart)` marker-and-front-matter stretch of every part, in text order. */
function partHeads(text, bodyStart, parsed) {
  if (!parsed && !text.includes("::part")) return [];
  const { parts = [] } = parsed ?? parseDocumentBody(text, bodyStart);
  return parts.map((part) => [part.start, part.bodyStart]);
}

/** The directive attribute that names a directive's attached picture. */
const DIRECTIVE_PICTURES = Object.freeze({
  image: "src",
  hero: "image",
  band: "image",
  quote: "image",
});
const ASSET_VALUE =
  /^asset:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The `asset:<id>` pictures the parsed directives name, in document order. */
function directivePictures(text, parsed) {
  if (typeof text !== "string" || !text.includes(PREFIX)) return [];
  const { directives = [] } =
    parsed ?? parseDocumentBody(text, documentBodyStart(text));
  const found = [];
  for (const directive of directives) {
    if (!Object.hasOwn(DIRECTIVE_PICTURES, directive.name)) continue;
    const key = DIRECTIVE_PICTURES[directive.name];
    const { attributes = {}, attributeRanges = {} } = directive;
    if (!Object.hasOwn(attributes, key)) continue;
    if (directive.name === "quote" && attributes.tone !== "dark") continue;
    const value = attributes[key];
    const range = attributeRanges[key]?.value;
    if (!ASSET_VALUE.test(value) || !range) continue;
    found.push({
      id: value.slice(PREFIX.length),
      range: [range[0], range[1]],
    });
  }
  return found.sort((a, b) => a.range[0] - b.range[0]);
}

export function documentImageReferences(text, parsed) {
  const images = documentImageDestinations(text, parsed).assets;
  const directives = directivePictures(text, parsed);
  if (directives.length === 0) return images;
  const merged = [];
  let i = 0,
    j = 0;
  while (i < images.length || j < directives.length)
    merged.push(
      j >= directives.length ||
        (i < images.length && images[i].range[0] < directives[j].range[0])
        ? images[i++]
        : directives[j++],
    );
  return merged;
}

export function documentWorkspaceImages(text, parsed) {
  return documentImageDestinations(text, parsed).images;
}

export function documentImageDestinations(text, parsed) {
  const found = { assets: [], images: [] };
  if (typeof text !== "string") return found;
  const bodyStart = documentBodyStart(text);
  const heads = partHeads(text, bodyStart, parsed);
  let head = 0;
  let fence = null,
    depth = 0,
    blockStart = -1,
    blockEnd = -1;
  const flush = () => {
    if (blockStart >= 0) blockImages(text, blockStart, blockEnd, found);
    blockStart = -1;
  };
  for (let at = bodyStart; at <= text.length;) {
    while (head < heads.length && heads[head][1] <= at) head++;
    if (head < heads.length && heads[head][0] <= at) {
      // A part's marker and front matter are data; its body starts at the top level.
      flush();
      fence = null;
      depth = 0;
      at = heads[head++][1];
      if (at >= text.length) break;
      continue;
    }
    const newline = text.indexOf("\n", at);
    const end = newline < 0 ? text.length : newline;
    const lineEnd = end > at && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    const line = text.slice(at, lineEnd);
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      else if (fence.depth > 0 && CONTAINER_CLOSE.test(line)) {
        fence = null;
        depth--;
      }
    } else if (fenceOf(line)) {
      flush();
      fence = { ...fenceOf(line), depth };
    } else if (CONTAINER_CLOSE.test(line)) {
      flush();
      if (depth > 0) depth--;
    } else if (CONTAINER_OPEN.test(line)) {
      flush();
      depth++;
    } else if (BLANK.test(line)) flush();
    else {
      if (blockStart < 0) blockStart = at;
      blockEnd = lineEnd;
    }
    if (newline < 0) break;
    at = newline + 1;
  }
  flush();
  return found;
}
