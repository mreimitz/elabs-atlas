/**
 * The Markdown source grammar of a story (DG-221; RS-18 template contract §7): front
 * matter, slides, slide headers, slots, directives, boxes, notes and stable ids. It knows no
 * template: which layouts, regions and primitives exist is the compiler's business
 * (story-compile.mjs), so the same parse serves the save-time id pass and the editor.
 * Pure apart from the `yaml` package (which the client bundle already carries) and the YAML
 * bounds of safe-yaml.mjs: no Node APIs, no I/O, so the hosted editor runs it in the browser
 * exactly as the server does, like document-references.mjs. Offsets are JavaScript string
 * indices; lines are 1-based.
 *
 * Exports
 * - `PRESENTATION_ID` the pattern of every `{#id}`; `ID_PREFIXES` the prefix a generated id of
 *   each kind takes (`s-` slide, `b-` box, `e-` embed, `h-` content heading, `p-` primitive:
 *   any other container or leaf directive, RS-32 identity contract §3).
 * - `EMBED_LEAVES`, `EMBED_CONTAINERS` the embed directives, reused from documents (§6).
 * - `parseAttributes(source, offset)` `{ id, idRange, classes, attributes, problems }` for the
 *   text between `{` and `}`.
 * - `parsePresentation(text)` `{ frontMatter, slides, problems }` (below).
 * - `addPresentationIds(text, { randomId, reserved })` `{ text, added }`: the save-time pass.
 * - `presentationIdsOf(text)` every `{#id}` the slides name, valid or not (a save reserves them).
 *
 * Slides. After the front matter (a first line `---` up to the next line `---`), a line `---`,
 * optionally followed by a header `{…}`, ends the slide before it and starts the next. Text
 * before the first separator is a slide without a header when it is not blank; a header-less
 * slide that is entirely blank (a trailing `---`) is no slide. Separators inside a code fence
 * are text.
 *
 * Inside a slide, line by line: `::notes` opens the speaker notes up to a line `::` or the
 * slide end; `::slot{name=…}` switches the region (closing open containers); `:::name{…}` opens
 * a container and `:::` closes the innermost one; opening a container with the same name as
 * the innermost open one closes that one first (sibling `:::column`s, `:::side`s); `::name{…}`
 * alone on its line is a leaf. Outside containers and before any `::slot`, the first `#`
 * heading is the slide's title and the first `##` its subtitle. Everything else is text,
 * grouped into blocks at blank lines and directive lines. Lines indented 4 columns or more and
 * fenced code hold no directives and no headings.
 */
import { parseDocument } from "yaml";
import { yamlWriteProblem } from "./safe-yaml.mjs";

export const PRESENTATION_ID = /^[a-z][a-z0-9-]{0,63}$/;
export const ID_PREFIXES = Object.freeze({
  slide: "s-",
  box: "b-",
  embed: "e-",
  heading: "h-",
  primitive: "p-",
});
export const EMBED_LEAVES = Object.freeze([
  "diagram",
  "story",
  "element",
  "image",
  "include",
  "slide",
  "catalog",
  // DG-224 (S23): one scene of another story, drawn on the slide as a figure.
  "scene",
  // DG-554: a saved chart (kind `chart`), drawn static at the revision the save pins.
  "chart-asset",
]);
export const EMBED_CONTAINERS = Object.freeze(["chart", "datatable"]);
const EMBEDS = new Set([...EMBED_LEAVES, ...EMBED_CONTAINERS]);
/** Directives that are not elements of a slide and take no generated id (identity §3). */
const UNNAMED_DIRECTIVES = new Set([
  "slot",
  "notes",
  "internal",
  "guidance",
  "incremental",
]);

/**
 * How deep containers nest (DG-SLOW). Every reader of the tree may walk it by calling itself,
 * which a text nested thousands deep overflows. The deepest sample nests 6.
 */
export const MAX_CONTAINER_DEPTH = 64;
/** What is not drawn for every reader. The outermost of each still holds its lines past that depth. */
const HIDING = new Set(["internal", "guidance"]);

const SEPARATOR = /^---(?:[ \t]*(\{.*\}))?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// DG-SLOW: no pattern here lets one run of spaces be split in two ways, which cost its square.
const CONTAINER = /^ {0,3}:::([A-Za-z][A-Za-z0-9-]*)(?:[ \t]*(\{.*\}))?[ \t]*$/;
const LEAF = /^ {0,3}::([A-Za-z][A-Za-z0-9-]*)(?:[ \t]*(\{.*\}))?[ \t]*$/;
const CLOSE = /^ {0,3}:::[ \t]*$/;
const NOTES_END = /^ {0,3}::[ \t]*$/;
// The words keep the spaces after them; `headingNode` takes those off.
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*))?$/;
// From the first of the spaces before `{#id}`.
const HEADING_ID = /(?<![ \t])[ \t]+\{#([^}\s]*)\}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** The lines of `text`: `{ text, start, end, number }`, `end` before the line break. */
function linesOf(text) {
  const lines = [];
  let start = 0;
  while (start <= text.length) {
    const lf = text.indexOf("\n", start);
    const stop = lf === -1 ? text.length : lf;
    const end = stop > start && text[stop - 1] === "\r" ? stop - 1 : stop;
    lines.push({
      text: text.slice(start, end),
      start,
      end,
      number: lines.length + 1,
    });
    if (lf === -1) break;
    start = lf + 1;
  }
  return lines;
}

const indentOf = (line) => {
  let columns = 0;
  for (const char of line) {
    if (char === " ") columns++;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
};

/**
 * The attributes between `{` and `}` (exclusive) starting at `offset` in the whole text:
 * `#id`, `.class`, `key=value`, `key="value"`, `key='value'` and a bare `key` (value `true`).
 * `attributes` keeps source order with the value's range; a repeated key or a malformed token
 * is a problem and the token is skipped.
 */
export function parseAttributes(source, offset = 0) {
  const out = {
    id: null,
    idRange: null,
    classes: [],
    attributes: [],
    problems: [],
  };
  const seen = new Set();
  let at = 0;
  while (at < source.length) {
    if (/\s/.test(source[at])) {
      at++;
      continue;
    }
    const begin = at;
    if (source[at] === "#" || source[at] === ".") {
      let end = at + 1;
      while (end < source.length && !/\s/.test(source[end])) end++;
      const value = source.slice(at + 1, end);
      if (source[at] === "#") {
        if (out.id !== null)
          out.problems.push({ message: "More than one #id.", at: offset + at });
        else {
          out.id = value;
          out.idRange = [offset + at + 1, offset + end];
        }
      } else out.classes.push(value);
      at = end;
      continue;
    }
    let end = at;
    while (end < source.length && /[A-Za-z0-9_-]/.test(source[end])) end++;
    const key = source.slice(at, end);
    if (!KEY.test(key)) {
      while (end < source.length && !/\s/.test(source[end])) end++;
      out.problems.push({
        message: `"${source.slice(begin, end)}" is not an attribute.`,
        at: offset + begin,
      });
      at = end;
      continue;
    }
    let value = "true";
    let valueRange = null;
    at = end;
    if (source[at] === "=") {
      at++;
      const quote = source[at];
      if (quote === '"' || quote === "'") {
        const close = source.indexOf(quote, at + 1);
        if (close === -1) {
          out.problems.push({
            message: `The value of ${key} is not closed.`,
            at: offset + begin,
          });
          break;
        }
        value = source.slice(at + 1, close);
        valueRange = [offset + at + 1, offset + close];
        at = close + 1;
      } else {
        let stop = at;
        while (stop < source.length && !/\s/.test(source[stop])) stop++;
        value = source.slice(at, stop);
        valueRange = [offset + at, offset + stop];
        at = stop;
      }
    }
    if (seen.has(key)) {
      out.problems.push({
        message: `${key} is set twice.`,
        at: offset + begin,
      });
      continue;
    }
    seen.add(key);
    out.attributes.push({ key, value, valueRange, at: offset + begin });
  }
  return out;
}

/** The `{…}` group of a directive or header line, parsed, or empty attributes. */
function attributesOf(line, match, group) {
  const braces = match[group];
  if (braces === undefined)
    return {
      ...parseAttributes("", 0),
      braceRange: null,
      nameEnd: line.start + line.text.trimEnd().length,
    };
  const open = line.start + line.text.lastIndexOf(braces);
  return {
    ...parseAttributes(braces.slice(1, -1), open + 1),
    braceRange: [open, open + braces.length],
    nameEnd: open,
  };
}

function parseFrontMatter(lines, text) {
  const first = lines[0]?.text.replace(/^\uFEFF/, "");
  if (first !== "---") return { frontMatter: null, bodyLine: 0 };
  const close = lines.findIndex(
    (line, index) => index > 0 && line.text.trimEnd() === "---",
  );
  if (close === -1) return { frontMatter: null, bodyLine: 0 };
  const source = text.slice(lines[1]?.start ?? 0, lines[close].start);
  // DG-441: the YAML write bounds hold before the parser runs (a story stored before them may
  // be past one); such a front matter is unreadable, its one error the bound's sentence.
  const bound = yamlWriteProblem(source);
  if (bound !== null)
    return {
      frontMatter: { data: null, errors: [bound.message], line: 1 },
      bodyLine: close + 1,
    };
  const document = parseDocument(source, { uniqueKeys: true });
  const errors = document.errors.map((error) => error.message);
  const data = errors.length ? null : document.toJS();
  return {
    frontMatter: {
      data:
        data && typeof data === "object" && !Array.isArray(data) ? data : null,
      errors:
        !errors.length && (data === null || typeof data !== "object")
          ? ["The front matter is not a map."]
          : errors,
      line: 1,
    },
    bodyLine: close + 1,
  };
}

/**
 * Parses a story. `frontMatter` is `{ data, errors, line }` or null; a front matter past a YAML
 * write bound (safe-yaml.mjs `yamlWriteProblem`, DG-441) is never parsed: `data` null, its one
 * error the bound's sentence. Each slide is
 * `{ index, line, header, attributes, title, subtitle, regions, notes, unclosed }`:
 * - `header` the separator line (`{ line, braceRange, nameEnd }`) or null for a slide before
 *   the first separator; `attributes` its parsed `{…}`.
 * - `title` / `subtitle` `{ text, line, id, idRange, textEnd }` or null.
 * - `regions` `[{ name, explicit, line, nodes }]`; the default region has `name: null`.
 * - nodes: `{ type: "directive", form: "leaf" | "container", name, line, attributes,
 *   braceRange, nameEnd, children, closed }`, `{ type: "text", lines: [{ text, line, start }],
 *   fenced }` and `{ type: "heading", depth, text, line, id, idRange, textEnd }`.
 *   A container inside `MAX_CONTAINER_DEPTH` others takes no children: what it holds stays
 *   with the deepest one, and `tooDeep` is the line of the slide's first such container. The
 *   first `internal` and `guidance` there are the exception (`HIDING`).
 * - `notes` `{ text, line }` or null; `unclosed` the containers the slide end or a `::slot`
 *   closed, and `strayCloses` the lines of a `:::` with nothing open.
 */
export function parsePresentation(text) {
  if (typeof text !== "string")
    throw new TypeError("A story must be a string.");
  const lines = linesOf(text);
  const { frontMatter, bodyLine } = parseFrontMatter(lines, text);
  const chunks = [];
  let current = { header: null, lines: [] };
  let fence = null;
  for (let index = bodyLine; index < lines.length; index++) {
    const line = lines[index];
    if (fence) {
      if (new RegExp(`^ {0,3}${fence}[${fence[0]}]*[ \\t]*$`).test(line.text))
        fence = null;
      current.lines.push(line);
      continue;
    }
    const separator = SEPARATOR.exec(line.text);
    if (separator) {
      chunks.push(current);
      current = { header: { line, match: separator }, lines: [] };
      continue;
    }
    const open = FENCE.exec(line.text);
    if (open) fence = open[1].slice(0, 3);
    current.lines.push(line);
  }
  chunks.push(current);
  const slides = chunks
    .filter(
      (chunk) => chunk.header || chunk.lines.some((line) => line.text.trim()),
    )
    .map((chunk, index) => parseSlide(chunk, index));
  return { frontMatter, slides, problems: [] };
}

function parseSlide(chunk, index) {
  const header = chunk.header
    ? {
        line: chunk.header.line.number,
        ...attributesOf(chunk.header.line, chunk.header.match, 1),
      }
    : null;
  const slide = {
    index,
    line: header?.line ?? chunk.lines.find((l) => l.text.trim())?.number,
    firstLineStart: chunk.lines[0]?.start ?? 0,
    header,
    attributes: header ?? { ...parseAttributes(""), braceRange: null },
    title: null,
    subtitle: null,
    regions: [{ name: null, explicit: false, line: null, nodes: [] }],
    notes: null,
    unclosed: [],
    strayCloses: [],
  };
  let region = slide.regions[0];
  /** The named regions, so that a slide of many slots is not searched again at each. */
  const named = new Map();
  // Every open container, whatever its depth, so that each `:::` closes the one it belongs to.
  // `holder` takes what stands in it: itself, or past the deepest level the one around it.
  const stack = [];
  let text = null;
  let fence = null;
  let notes = null;
  const add = (node) =>
    (stack.at(-1)?.holder.children ?? region.nodes).push(node);
  const flush = () => {
    if (!text) return;
    add(text);
    text = null;
  };
  const closeAll = () => {
    while (stack.length) {
      const { node, holder } = stack.pop();
      if (holder === node) slide.unclosed.push(node);
    }
  };
  for (const line of chunk.lines) {
    if (notes) {
      if (NOTES_END.test(line.text)) {
        slide.notes = slide.notes
          ? { ...slide.notes, text: `${slide.notes.text}\n${notes.join("\n")}` }
          : { text: notes.join("\n"), line: notes.line };
        notes = null;
      } else notes.push(line.text);
      continue;
    }
    if (fence) {
      text.lines.push({
        text: line.text,
        line: line.number,
        start: line.start,
      });
      if (new RegExp(`^ {0,3}${fence}[${fence[0]}]*[ \\t]*$`).test(line.text)) {
        fence = null;
        flush();
      }
      continue;
    }
    const blank = !line.text.trim();
    const code = indentOf(line.text) >= 4;
    const open = !code && FENCE.exec(line.text);
    if (open) {
      flush();
      fence = open[1].slice(0, 3);
      text = {
        type: "text",
        fenced: true,
        lines: [{ text: line.text, line: line.number, start: line.start }],
      };
      continue;
    }
    if (blank) {
      flush();
      continue;
    }
    const leaf = !code && LEAF.exec(line.text);
    if (leaf && leaf[1] === "notes" && !leaf[2]) {
      flush();
      notes = [];
      notes.line = line.number;
      continue;
    }
    if (leaf && leaf[1] === "slot") {
      flush();
      closeAll();
      const attributes = attributesOf(line, leaf, 2);
      const name =
        attributes.attributes.find((a) => a.key === "name")?.value ?? "";
      region = named.get(name);
      if (!region) {
        region = { name, explicit: true, line: line.number, nodes: [] };
        slide.regions.push(region);
        // A `::slot` without a name starts a region of its own each time.
        if (name) named.set(name, region);
      }
      continue;
    }
    if (!code && CLOSE.test(line.text)) {
      flush();
      const closed = stack.pop();
      if (closed) closed.node.closed = true;
      else slide.strayCloses.push(line.number);
      continue;
    }
    const container = !code && CONTAINER.exec(line.text);
    if (container) {
      flush();
      if (stack.at(-1)?.node.name === container[1])
        stack.pop().node.closed = true;
      const node = directiveNode("container", container[1], line, container);
      add(node);
      const outer = stack.at(-1);
      const tooDeep = stack.length >= MAX_CONTAINER_DEPTH;
      if (tooDeep) slide.tooDeep ??= line.number;
      const hides = HIDING.has(node.name) && !outer?.hiding.includes(node.name);
      // A stored story may hold such a block: what it hides stays hidden.
      const holds = !tooDeep || hides;
      if (!holds) node.closed = true;
      stack.push({
        node,
        holder: holds ? node : outer.holder,
        hiding: [...(outer?.hiding ?? []), ...(hides ? [node.name] : [])],
      });
      continue;
    }
    if (leaf) {
      flush();
      add(directiveNode("leaf", leaf[1], line, leaf));
      continue;
    }
    const heading = !code && HEADING.exec(line.text);
    if (heading) {
      flush();
      const node = headingNode(heading, line);
      const top = !stack.length && region.name === null;
      if (top && node.depth === 1 && !slide.title) slide.title = node;
      else if (top && node.depth === 2 && !slide.subtitle)
        slide.subtitle = node;
      else add(node);
      continue;
    }
    if (!text) text = { type: "text", fenced: false, lines: [] };
    text.lines.push({ text: line.text, line: line.number, start: line.start });
  }
  flush();
  if (notes)
    slide.notes = slide.notes
      ? { ...slide.notes, text: `${slide.notes.text}\n${notes.join("\n")}` }
      : { text: notes.join("\n"), line: notes.line };
  closeAll();
  return slide;
}

function directiveNode(form, name, line, match) {
  return {
    type: "directive",
    form,
    name,
    line: line.number,
    column: line.text.indexOf(":") + 1,
    ...attributesOf(line, match, 2),
    children: [],
    closed: form === "leaf",
  };
}

function headingNode(match, line) {
  const words = match[2] ?? "";
  let length = words.length;
  while (words[length - 1] === " " || words[length - 1] === "\t") length--;
  const raw = words.slice(0, length);
  const withId = HEADING_ID.exec(raw);
  const body = withId ? raw.slice(0, withId.index) : raw;
  const bodyAt = raw ? line.start + line.text.indexOf(raw) : line.end;
  const idAt = withId ? bodyAt + raw.lastIndexOf("{#") + 2 : null;
  return {
    type: "heading",
    depth: match[1].length,
    text: body,
    line: line.number,
    id: withId ? withId[1] : null,
    idRange: withId ? [idAt, idAt + withId[1].length] : null,
    textEnd: bodyAt + body.length,
  };
}

/**
 * Every directive and content heading of a parsed slide, depth first. It keeps its own stack: a
 * generator inside a generator hands each node up through every level, which is slow for
 * containers nested thousands deep and overflows the call stack.
 */
export function* walkSlide(slide) {
  for (const region of slide.regions) {
    const open = [region.nodes.values()];
    while (open.length > 0) {
      const { done, value: node } = open.at(-1).next();
      if (done) {
        open.pop();
        continue;
      }
      yield node;
      if (node.type === "directive") open.push(node.children.values());
    }
  }
}

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
let pool = new Uint8Array(0);
let poolAt = 0;
/**
 * A deterministic `randomId(length)` for `addPresentationIds`, seeded by `seed` (FNV-1a over the
 * seed, then mulberry32): the story operations' new ids, so two callers given the same source
 * and arguments write the same bytes.
 */
export function seededRandomId(seed) {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (length) => {
    let out = "";
    while (out.length < length) out += BASE36[Math.floor(next() * 36)];
    return out;
  };
}

/** `length` uniformly random base36 characters from the platform's CSPRNG. */
function cryptoRandomId(length) {
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues)
    throw new Error("No secure random source is available for slide ids.");
  let out = "";
  while (out.length < length) {
    if (poolAt >= pool.length) {
      pool = crypto.getRandomValues(new Uint8Array(4096));
      poolAt = 0;
    }
    const byte = pool[poolAt++];
    if (byte < 252) out += BASE36[byte % 36]; // 252 = 7 * 36: no bias
  }
  return out;
}

/** Every id the source already names (slides, directives, headings), valid or not. */
function idsOf(parsed) {
  const ids = [];
  for (const slide of parsed.slides) {
    if (slide.attributes.id !== null) ids.push(slide.attributes.id);
    for (const heading of [slide.title, slide.subtitle])
      if (heading?.id) ids.push(heading.id);
    for (const node of walkSlide(slide))
      if (node.type === "directive" && node.id !== null) ids.push(node.id);
      else if (node.type === "heading" && node.id) ids.push(node.id);
  }
  return ids;
}

/** Every id the slides of `text` name. */
export function presentationIdsOf(text) {
  return idsOf(parsePresentation(text));
}

/**
 * The save-time pass (template contract §7.2, §7.8; RS-32 identity contract §3): gives every
 * slide, `:::box`, embed, content heading and primitive without an `{#id}` a generated one,
 * editing only those lines. A primitive is any other container or leaf directive except
 * `slot`, `notes`, `internal`, `guidance` and `incremental`; the rule is syntactic, so nested
 * primitives each get one and the pass still knows no template. A slide header
 * `--- {…}` gains `#s-xxx ` after its `{`, a bare `---` gains ` {#s-xxx}`, and a slide before
 * the first separator gains a header line `--- {#s-xxx}`; a directive gains `#b-xxx ` /
 * `#e-xxx ` / `#p-xxx ` after its `{` (or `{#…}` after its name); a content heading gains
 * ` {#h-xxx}` after its text.
 * The title and subtitle headings fill slots and take no id. A line whose attributes do not
 * parse is left for its author. Ids are the prefix and 3 base36 characters, growing to at most
 * 8 when a candidate is taken, never equal to an id in the text or in `reserved`. Running it
 * again adds nothing; every other character stays as it was.
 * `randomId(length)` returns `length` characters [a-z0-9]; it defaults to the platform CSPRNG.
 */
export function addPresentationIds(
  text,
  { randomId = cryptoRandomId, reserved = [] } = {},
) {
  const parsed = parsePresentation(text);
  const avoided = new Set([...idsOf(parsed), ...reserved]);
  const fresh = (prefix) => {
    for (let length = 3; length <= 8; length++)
      for (let attempt = 0; attempt < 8; attempt++) {
        const value = randomId(length);
        if (
          typeof value !== "string" ||
          value.length !== length ||
          !/^[a-z0-9]+$/.test(value)
        )
          throw new TypeError(
            "randomId(length) must return that many lower-case letters or digits.",
          );
        const id = `${prefix}${value}`;
        if (!avoided.has(id)) {
          avoided.add(id);
          return id;
        }
      }
    throw new Error("No free story id was found.");
  };
  const inserts = [];
  const added = [];
  const intoBraces = (owner, kind, line) => {
    if (owner.id !== null || owner.problems.length) return;
    const id = fresh(ID_PREFIXES[kind]);
    if (owner.braceRange) {
      const empty = owner.braceRange[1] - owner.braceRange[0] === 2;
      inserts.push([owner.braceRange[0] + 1, empty ? `#${id}` : `#${id} `]);
    } else inserts.push([owner.nameEnd, `{#${id}}`]);
    added.push({ kind, id, line });
  };
  for (const slide of parsed.slides) {
    if (!slide.header) {
      const id = fresh(ID_PREFIXES.slide);
      const lineEnd = text.indexOf("\n", slide.firstLineStart);
      const eol = text[lineEnd - 1] === "\r" ? "\r\n" : "\n";
      inserts.push([slide.firstLineStart, `--- {#${id}}${eol}`]);
      added.push({ kind: "slide", id, line: slide.line });
    } else if (!slide.header.braceRange) {
      if (slide.attributes.id === null) {
        const id = fresh(ID_PREFIXES.slide);
        inserts.push([slide.header.nameEnd, ` {#${id}}`]);
        added.push({ kind: "slide", id, line: slide.line });
      }
    } else intoBraces(slide.header, "slide", slide.line);
    for (const node of walkSlide(slide)) {
      if (node.type === "heading") {
        if (node.id !== null || !node.text.trim()) continue;
        const id = fresh(ID_PREFIXES.heading);
        inserts.push([node.textEnd, ` {#${id}}`]);
        added.push({ kind: "heading", id, line: node.line });
      } else if (node.type === "directive" && node.name === "box")
        intoBraces(node, "box", node.line);
      else if (node.type === "directive" && EMBEDS.has(node.name))
        intoBraces(node, "embed", node.line);
      else if (node.type === "directive" && !UNNAMED_DIRECTIVES.has(node.name))
        intoBraces(node, "primitive", node.line);
    }
  }
  if (!inserts.length) return { text, added };
  inserts.sort((a, b) => a[0] - b[0]);
  const parts = [];
  let from = 0;
  for (const [at, value] of inserts) {
    parts.push(text.slice(from, at), value);
    from = at;
  }
  parts.push(text.slice(from));
  return { text: parts.join(""), added };
}
