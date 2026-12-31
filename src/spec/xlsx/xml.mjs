/**
 * DG-592: the SpreadsheetML helpers of the workbook readers. Parts are read as text with no DOM
 * parser; elements are found with indexOf, so a broken or hostile part costs linear time.
 */
import { ReadError, TOO_LARGE, UNREADABLE } from "./zip.mjs";

// ---------------------------------------------------------------- XML

/** Without namespace prefixes on elements (`<x:row>` is `<row>`). */
export const bare = (xml) =>
  xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");

export function attributes(text) {
  const found = {};
  // The look-behind keeps a long run without "=" linear.
  for (const match of text.matchAll(
    /(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  ))
    found[match[1]] = decode(match[2] ?? match[3] ?? "");
  return found;
}

export function decode(text) {
  return text
    .replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, name) => {
      if (name[0] === "#")
        return String.fromCodePoint(
          name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)),
        );
      return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[name];
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

/** The text of every `<t>` in a string item, without phonetic runs. */
export function itemText(xml) {
  let text = "";
  for (const match of xml
    .replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")
    .matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g))
    text += decode(match[1] ?? "");
  return text;
}

export function relationships(xml, base) {
  const byId = new Map();
  for (const match of bare(xml ?? "").matchAll(
    /<Relationship\b([^>]*?)\/?>/g,
  )) {
    const { Id, Target, Type = "" } = attributes(match[1] ?? "");
    if (!Id || !Target) continue;
    byId.set(Id, { target: resolve(base, Target), type: Type });
  }
  return byId;
}

export function resolve(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

// ---------------------------------------------------------------- elements (DG-592)

/** One whole tag; quoted attribute values may hold ">". */
const TAG = /<[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/y;
/** What ends a tag or opens a quoted value in it. */
const STOP = /[<>"']/g;
/** Characters one tag may have: more is not a workbook. */
const TAG_LIMIT = 65_536;

function tagAt(xml, at) {
  TAG.lastIndex = at;
  const tag = TAG.exec(xml)?.[0];
  if (!tag || tag.length > TAG_LIMIT) throw new ReadError(UNREADABLE);
  return tag;
}

/**
 * Every `<name>` element of a bare string, in order: `{ attrs, inner }`. For elements that do
 * not nest in themselves, which is every one the readers ask for.
 */
export function* elements(xml, name) {
  const open = `<${name}`;
  const close = `</${name}>`;
  let at = 0;
  for (;;) {
    at = xml.indexOf(open, at);
    if (at < 0) return;
    const next = xml[at + open.length];
    if (next !== ">" && next !== "/" && !/\s/.test(next ?? "")) {
      at += open.length;
      continue;
    }
    const tag = tagAt(xml, at);
    const attrs = attributes(tag.slice(open.length));
    at += tag.length;
    if (tag.endsWith("/>")) {
      yield { attrs, inner: "" };
      continue;
    }
    const end = xml.indexOf(close, at);
    if (end < 0) throw new ReadError(UNREADABLE);
    yield { attrs, inner: xml.slice(at, end) };
    at = end + close.length;
  }
}

/** The first `<name>` element, or null. */
export function first(xml, name) {
  for (const element of elements(xml, name)) return element;
  return null;
}

/** Past the comment, CDATA section or instruction at `at`, or `at` when none starts there. */
function skipped(xml, at) {
  for (const [open, close] of [
    ["<!--", "-->"],
    ["<![CDATA[", "]]>"],
    ["<?", "?>"],
  ]) {
    if (!xml.startsWith(open, at)) continue;
    const end = xml.indexOf(close, at + open.length);
    if (end < 0) throw new ReadError(UNREADABLE);
    return end + close.length;
  }
  return at;
}

/**
 * The direct children of a bare string, in order: `{ name, attrs, inner, from, to }`, `from`
 * and `to` around the whole element. One pass, however deep they are.
 */
export function* childElements(xml) {
  let at = 0;
  let depth = 0;
  let open = null;
  for (;;) {
    at = xml.indexOf("<", at);
    if (at < 0) break;
    const past = skipped(xml, at);
    if (past !== at) {
      at = past;
      continue;
    }
    const tag = tagAt(xml, at);
    const next = at + tag.length;
    if (tag[1] === "/") {
      if (!depth) throw new ReadError(UNREADABLE);
      depth -= 1;
      if (!depth) {
        const { name, attrs, start, from } = open;
        yield { name, attrs, inner: xml.slice(start, at), from, to: next };
      }
    } else {
      const alone = tag.endsWith("/>");
      if (!depth) {
        const name = /^<([^\s/>]*)/.exec(tag)[1];
        const attrs = attributes(tag.slice(name.length + 1));
        if (alone) yield { name, attrs, inner: "", from: at, to: next };
        else open = { name, attrs, start: next, from: at };
      }
      if (!alone) depth += 1;
    }
    at = next;
  }
  if (depth) throw new ReadError(UNREADABLE);
}

const RELATIONSHIPS =
  /xmlns:([\w.-]+)\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006|http:\/\/purl\.oclc\.org\/ooxml\/officeDocument)\/relationships["']/g;

/** The prefixes a part gives the relationship namespace; "r" when it declares none. */
export function relationPrefixes(xml) {
  const found = new Set();
  for (const match of xml.matchAll(RELATIONSHIPS)) {
    found.add(match[1]);
    if (found.size > 8) throw new ReadError(UNREADABLE);
  }
  return found.size ? [...found] : ["r"];
}

/** An element's relationship attribute (`id`, `embed`, `link`), whatever its prefix. */
export function relationId(attrs, prefixes, name = "id") {
  for (const prefix of prefixes) {
    const found = attrs[`${prefix}:${name}`];
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The character data of an element without children. */
export function textOf(inner) {
  const pieces = [];
  let at = 0;
  for (;;) {
    const from = inner.indexOf("<![CDATA[", at);
    const to = from < 0 ? -1 : inner.indexOf("]]>", from + 9);
    if (to < 0) break;
    pieces.push(decode(inner.slice(at, from)), inner.slice(from + 9, to));
    at = to + 3;
  }
  pieces.push(decode(inner.slice(at)));
  return pieces.join("");
}

/** `itemText` in linear time whatever the file holds, for the workbook reader. */
export function stringText(xml) {
  const kept = [];
  let at = 0;
  for (;;) {
    const from = xml.indexOf("<rPh", at);
    const to = from < 0 ? -1 : xml.indexOf("</rPh>", from);
    if (to < 0) break;
    kept.push(xml.slice(at, from));
    at = to + "</rPh>".length;
  }
  kept.push(xml.slice(at));
  let text = "";
  for (const { inner } of elements(kept.join(""), "t")) text += textOf(inner);
  return text;
}

/**
 * A part read piece by piece, for parts too large to hold as one string (sheets, shared
 * strings). `chunks` yields the part's text. Each piece is joined once, so the cost is linear.
 */
export class Cursor {
  constructor(chunks, elementLimit) {
    this.chunks = chunks[Symbol.asyncIterator]();
    this.limit = elementLimit;
    this.rest = "";
  }

  async next() {
    const { done, value } = await this.chunks.next();
    return done ? null : value;
  }

  /** The text up to and including `marker`, or null when the part ends first. */
  async through(marker) {
    const found = this.rest.indexOf(marker);
    if (found >= 0) {
      const text = this.rest.slice(0, found + marker.length);
      this.rest = this.rest.slice(found + marker.length);
      return text;
    }
    const keep = marker.length - 1;
    const pieces = [this.rest];
    let total = this.rest.length;
    let overlap = keep ? this.rest.slice(-keep) : "";
    for (;;) {
      const chunk = await this.next();
      if (chunk === null) {
        this.rest = pieces.join("");
        return null;
      }
      const probe = overlap + chunk;
      const at = probe.indexOf(marker);
      pieces.push(chunk);
      if (at >= 0) {
        const joined = pieces.join("");
        const cut = total - overlap.length + at + marker.length;
        this.rest = joined.slice(cut);
        return joined.slice(0, cut);
      }
      total += chunk.length;
      if (total > this.limit) throw new ReadError(TOO_LARGE);
      overlap = keep ? probe.slice(-keep) : "";
    }
  }

  /**
   * The next tag, with the text and comments before it left out, or null at the end. Its end is
   * found in one pass that knows quotes, also across the pieces.
   */
  async tag() {
    for (;;) {
      let at = this.rest.indexOf("<");
      while (at < 0) {
        const chunk = await this.next();
        if (chunk === null) {
          this.rest = "";
          return null;
        }
        this.rest = chunk;
        at = chunk.indexOf("<");
      }
      this.rest = this.rest.slice(at);
      while (this.rest.length < 4) {
        const chunk = await this.next();
        if (chunk === null) break;
        this.rest += chunk;
      }
      if (!this.rest.startsWith("<!--")) break;
      if ((await this.through("-->")) === null) return null;
    }
    const pieces = [];
    let chunk = this.rest;
    let from = 1;
    let length = 0;
    let quote = "";
    for (;;) {
      let end = -1;
      while (from < chunk.length) {
        if (quote) {
          const closing = chunk.indexOf(quote, from);
          if (closing < 0) break;
          from = closing + 1;
          quote = "";
          continue;
        }
        STOP.lastIndex = from;
        const found = STOP.exec(chunk);
        if (!found) break;
        from = found.index + 1;
        if (found[0] === ">") {
          end = from;
          break;
        }
        if (found[0] === "<") throw new ReadError(UNREADABLE);
        quote = found[0];
      }
      const piece = end < 0 ? chunk : chunk.slice(0, end);
      pieces.push(piece);
      length += piece.length;
      if (length > TAG_LIMIT) throw new ReadError(UNREADABLE);
      if (end >= 0) {
        this.rest = chunk.slice(end);
        return pieces.join("");
      }
      chunk = await this.next();
      from = 0;
      if (chunk === null) {
        this.rest = "";
        return null;
      }
    }
  }

  /** Everything left. */
  async remainder() {
    const pieces = [this.rest];
    let total = this.rest.length;
    for (;;) {
      const chunk = await this.next();
      if (chunk === null) break;
      total += chunk.length;
      if (total > this.limit) throw new ReadError(TOO_LARGE);
      pieces.push(chunk);
    }
    this.rest = "";
    return pieces.join("");
  }

  /**
   * The `<prefix:name>` elements that follow, until the container's end tag:
   * `{ attrs, inner }` with `inner` bare.
   */
  async *children(prefix, name, container) {
    const open = `<${prefix}${name}`;
    const close = `</${prefix}${name}>`;
    const end = `</${prefix}${container}`;
    for (;;) {
      const tag = await this.tag();
      if (tag === null) throw new ReadError(UNREADABLE);
      if (tag.startsWith(end)) return;
      const next = tag[open.length];
      if (!tag.startsWith(open) || !/[\s/>]/.test(next)) continue;
      const attrs = attributes(tag.slice(open.length));
      if (tag.endsWith("/>")) {
        yield { attrs, inner: "" };
        continue;
      }
      const body = await this.through(close);
      if (body === null) throw new ReadError(UNREADABLE);
      yield { attrs, inner: bare(body.slice(0, -close.length)) };
    }
  }
}
