/**
 * The slide editor's source-edit engine (DG-225 deliverable a; RS-18 template contract §7,
 * PLAN-presentations §2). The story Markdown is the model: every edit is a span-scoped splice
 * of the source keyed by slide, region and box ids, never a re-serialisation. Pure TypeScript:
 * no React, no DOM, no I/O; it reads the source through the shared parser
 * (server/managed/story-source.mjs), so the editor, the server and the tests see one grammar.
 *
 * Every operation returns `{ ok: true, text, changed }` or a typed refusal
 * `{ ok: false, reason, message, line? }`. `changed` is the span `{ from, to }` of the new text
 * that the edit wrote (string offsets), or null when the edit is a no-op and `text` is the
 * input, byte for byte. Everything outside `changed` is the input's bytes: comments, other
 * attributes and their order, quoting, line endings (LF or CRLF) and the trailing newline.
 *
 * - `setSlotText` rewrites one slot: `title` only the text of the `#` line, `subtitle` only the
 *   `##` line, a named region only the body under its `::slot{name=…}`, the default region only
 *   its body (`{ region: null }`).
 * - `setNotes` rewrites only the body of the slide's `::notes` block (adds one when missing).
 * - `setBoxGeometry` and `nudge` rewrite only the `x y w h` values of one `:::box{#id …}`: one
 *   source line changes per drop (P14). Values are per cent of the region, written canonically
 *   (at most two decimals, no trailing zeros), clamped so the compiler's L-005 range holds.
 * - `setLayout` rewrites only `layout=` of the slide header; regions keep their content by name
 *   (`::slot{name=…}` is untouched), and with a template contract it returns the L-003
 *   diagnostics the compiler (story-compile.mjs) reports for the slide and the regions they
 *   orphan. The rule itself lives only in the compiler.
 * - `locate` and `locateOffset` map ids to source spans and a cursor offset back to ids.
 * - For the DG-227 slide operations (src/spec/story-ops/slide-ops.ts): `setHeaderAttribute`
 *   and `setBoxAttribute` rewrite one attribute token of a slide header or a box line;
 *   `appendSlotText` adds a block after a region's last line of content; `insertBox` appends a
 *   new `:::box` … `:::` to a region; `deleteBox` removes a box's lines.
 *
 * Slides without an `{#id}` (before the save-time id pass) cannot be addressed.
 */
import {
  parseAttributes,
  parsePresentation,
  walkSlide,
} from "../../server/managed/story-source.mjs";
import type {
  PresentationAttributes,
  PresentationSourceNode,
  PresentationSourceSlide,
} from "../../server/managed/story-source.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import type { PresentationDiagnostic } from "../../server/managed/story-compile.mjs";

export type SlideEditRefusalReason =
  | "unknown-slide"
  | "duplicate-slide"
  | "unknown-box"
  | "duplicate-box"
  | "unknown-slot"
  | "ambiguous-slot"
  | "fixed-chrome"
  | "malformed-attributes"
  | "invalid-value"
  | "invalid-geometry"
  | "unknown-layout";

export interface SlideEditRefusal {
  ok: false;
  reason: SlideEditRefusalReason;
  message: string;
  /** The 1-based source line the refusal is about, when there is one. */
  line?: number;
}

/** The span of the new text an edit wrote, string offsets; null when nothing changed. */
export type SlideEditSpan = { from: number; to: number } | null;

export interface SlideEditSuccess {
  ok: true;
  text: string;
  changed: SlideEditSpan;
}

export type SlideEditResult = SlideEditSuccess | SlideEditRefusal;

/** `title` / `subtitle` are the slide's `#` / `##` headings; `{ region }` a `::slot` region, null the default one. */
export type SlideSlot = "title" | "subtitle" | { region: string | null };

/** A box's geometry: per cent of its region (template contract §1, §7.5). */
export interface BoxGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxEditOptions {
  /**
   * The template's fixed chrome zone names (`contract.fixed[].zone`). Addressing one is refused
   * with `fixed-chrome`: chrome belongs to the template and no slide moves it (P13).
   */
  chrome?: readonly string[];
}

/** The minimal template contract `setLayout` needs (verb contract's shape). */
export interface SlideLayoutContract {
  layouts?: readonly { id: string; regions?: readonly { name: string }[] }[];
  [key: string]: unknown;
}

export interface SetLayoutSuccess extends SlideEditSuccess {
  /** The compiler's L-003 diagnostics for this slide under the new layout; null without a contract. */
  diagnostics: PresentationDiagnostic[] | null;
  /**
   * The source regions the new layout has no place for (from those L-003 diagnostics): a
   * region name, or null for the default region of a layout without one. Null without a contract.
   */
  orphans: (string | null)[] | null;
}

export type SetLayoutResult = SetLayoutSuccess | SlideEditRefusal;

export interface SourceLocation {
  /** 1-based first and last line. */
  line: number;
  endLine: number;
  /** String offsets: start of the first line, end of the last line (before its line break). */
  from: number;
  to: number;
}

export interface SourcePosition {
  slideId: string | null;
  slideIndex: number;
  /** The innermost box, embed or content heading with an id that holds the offset. */
  nodeId: string | null;
}

// --- Lines and grammar (the parser's line rules; story-source.mjs keeps them private) ---

interface Line {
  text: string;
  start: number;
  end: number;
}

const SEPARATOR = /^---(?:[ \t]*(\{.*\}))?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LEAF = /^ {0,3}::([A-Za-z][A-Za-z0-9-]*)(?:[ \t]*(\{.*\}))?[ \t]*$/;
const NOTES_END = /^ {0,3}::[ \t]*$/;
const HEADING_ONE = /^ {0,3}#[ \t]/;
const HEADING_TWO = /^ {0,3}##[ \t]/;
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;
const LAYOUT_VALUE = /^[a-z][a-z0-9-]{0,63}$/;
const GEOMETRY_KEYS = ["x", "y", "w", "h"] as const;

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= text.length) {
    const lf = text.indexOf("\n", start);
    const stop = lf === -1 ? text.length : lf;
    const end = stop > start && text[stop - 1] === "\r" ? stop - 1 : stop;
    lines.push({ text: text.slice(start, end), start, end });
    if (lf === -1) break;
    start = lf + 1;
  }
  return lines;
}

/** The document's line break: the first one it uses, LF when it has none. */
function eolOf(text: string): string {
  const lf = text.indexOf("\n");
  return lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
}

const indentOf = (line: string): number => {
  let columns = 0;
  for (const char of line) {
    if (char === " ") columns++;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
};

const fenceCloses = (fence: string, line: string): boolean =>
  new RegExp(`^ {0,3}${fence}[${fence[0]}]*[ \\t]*$`).test(line);

type LineKind =
  | "blank"
  | "content"
  | "slot"
  | "notes-open"
  | "notes-body"
  | "notes-close"
  | "separator";

/** Classifies the lines of one slide body the way parseSlide reads them. */
function classify(
  lines: Line[],
  from: number,
  to: number,
): { index: number; kind: LineKind; slot?: string }[] {
  const out: { index: number; kind: LineKind; slot?: string }[] = [];
  let fence: string | null = null;
  let notes = false;
  for (let index = from; index < to; index++) {
    const text = lines[index]!.text;
    if (notes) {
      if (NOTES_END.test(text)) {
        notes = false;
        out.push({ index, kind: "notes-close" });
      } else out.push({ index, kind: "notes-body" });
      continue;
    }
    if (fence) {
      if (fenceCloses(fence, text)) fence = null;
      out.push({ index, kind: "content" });
      continue;
    }
    if (SEPARATOR.test(text)) {
      out.push({ index, kind: "separator" });
      continue;
    }
    const code = indentOf(text) >= 4;
    const open = !code && FENCE.exec(text);
    if (open) {
      fence = open[1]!.slice(0, 3);
      out.push({ index, kind: "content" });
      continue;
    }
    if (!text.trim()) {
      out.push({ index, kind: "blank" });
      continue;
    }
    const leaf = !code && LEAF.exec(text);
    if (leaf && leaf[1] === "notes" && !leaf[2]) {
      notes = true;
      out.push({ index, kind: "notes-open" });
      continue;
    }
    if (leaf && leaf[1] === "slot") {
      const braces = leaf[2];
      const name = braces
        ? (parseAttributes(braces.slice(1, -1)).attributes.find(
            (a) => a.key === "name",
          )?.value ?? "")
        : "";
      out.push({ index, kind: "slot", slot: name });
      continue;
    }
    out.push({ index, kind: "content" });
  }
  return out;
}

// --- Splices ---

interface Splice {
  from: number;
  to: number;
  insert: string;
}

/** Applies non-overlapping splices; drops the ones that change nothing. */
function applySplices(text: string, splices: Splice[]): SlideEditSuccess {
  const real = splices
    .filter((s) => text.slice(s.from, s.to) !== s.insert)
    .sort((a, b) => a.from - b.from);
  if (!real.length) return { ok: true, text, changed: null };
  const parts: string[] = [];
  let at = 0;
  let shift = 0;
  for (const splice of real) {
    parts.push(text.slice(at, splice.from), splice.insert);
    at = splice.to;
    shift += splice.insert.length - (splice.to - splice.from);
  }
  parts.push(text.slice(at));
  const first = real[0]!;
  const last = real[real.length - 1]!;
  return {
    ok: true,
    text: parts.join(""),
    changed: { from: first.from, to: last.to + shift },
  };
}

const refuse = (
  reason: SlideEditRefusalReason,
  message: string,
  line?: number,
): SlideEditRefusal =>
  line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };

// --- Lookups ---

interface Context {
  text: string;
  lines: Line[];
  slides: PresentationSourceSlide[];
  slide: PresentationSourceSlide;
  /** 0-based index of the first body line and one past the last line of the slide. */
  bodyFrom: number;
  bodyTo: number;
}

function contextOf(text: string, slideId: string): Context | SlideEditRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "The story source must be a string.");
  if (typeof slideId !== "string" || !slideId)
    return refuse("unknown-slide", "A slide id is required.");
  const parsed = parsePresentation(text);
  const matches = parsed.slides.filter((s) => s.attributes.id === slideId);
  if (!matches.length)
    return refuse("unknown-slide", `No slide has the id ${slideId}.`);
  if (matches.length > 1)
    return refuse(
      "duplicate-slide",
      `${matches.length} slides have the id ${slideId}; fix the duplicate first.`,
      matches[1]!.line,
    );
  const slide = matches[0]!;
  const lines = linesOf(text);
  const next = parsed.slides[slide.index + 1];
  return {
    text,
    lines,
    slides: parsed.slides,
    slide,
    bodyFrom: slide.header ? slide.header.line : 0,
    bodyTo: next?.header ? next.header.line - 1 : lines.length,
  };
}

const isRefusal = (value: unknown): value is SlideEditRefusal =>
  typeof value === "object" &&
  value !== null &&
  (value as { ok?: unknown }).ok === false;

type DirectiveNode = Extract<PresentationSourceNode, { type: "directive" }>;

function boxOf(
  context: Context,
  boxId: string,
  options: BoxEditOptions | undefined,
): DirectiveNode | SlideEditRefusal {
  if (options?.chrome?.includes(boxId))
    return refuse(
      "fixed-chrome",
      `${boxId} is fixed chrome; the template places it and a slide cannot move or resize it.`,
    );
  const boxes: DirectiveNode[] = [];
  for (const node of walkSlide(context.slide))
    if (node.type === "directive" && node.name === "box" && node.id === boxId)
      boxes.push(node);
  if (!boxes.length)
    return refuse(
      "unknown-box",
      `Slide ${context.slide.attributes.id} has no box ${boxId}.`,
    );
  if (boxes.length > 1)
    return refuse(
      "duplicate-box",
      `Slide ${context.slide.attributes.id} has ${boxes.length} boxes ${boxId}.`,
      boxes[1]!.line,
    );
  const box = boxes[0]!;
  if (box.problems.length || !box.braceRange)
    return refuse(
      "malformed-attributes",
      `The attributes of box ${boxId} do not parse: ${box.problems.map((p) => p.message).join(" ")}`,
      box.line,
    );
  return box;
}

// --- Numbers ---

/** A per-cent value as the source writes it: at most two decimals, no trailing zeros. */
export function formatPercent(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const text = String(rounded === 0 ? 0 : rounded);
  return text;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** The current geometry of a box, per key; undefined for a missing or malformed value. */
function geometryOf(box: PresentationAttributes): Partial<BoxGeometry> {
  const out: Partial<BoxGeometry> = {};
  for (const key of GEOMETRY_KEYS) {
    const value = box.attributes.find((a) => a.key === key)?.value;
    if (value !== undefined && PERCENT.test(value) && Number(value) <= 100)
      out[key] = Number(value);
  }
  return out;
}

// --- Box geometry ---

/** The box's `x y w h` as the source has them (per cent of the region), or a refusal. */
export function readBoxGeometry(
  text: string,
  slideId: string,
  boxId: string,
  options?: BoxEditOptions,
):
  | { ok: true; geometry: Partial<BoxGeometry>; line: number }
  | SlideEditRefusal {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const box = boxOf(context, boxId, options);
  if (isRefusal(box)) return box;
  return { ok: true, geometry: geometryOf(box), line: box.line };
}

/**
 * Writes the given `x y w h` of box `boxId` on slide `slideId` (P14). Only the values of the
 * keys given change; a key the box lacks is appended after its last geometry attribute (or after
 * its id). Values are rounded to two decimals and clamped to 0–100, and a box is kept inside its
 * region (`x + w <= 100`, `y + h <= 100`: a given position yields to the size, a given size to
 * the position), so the source never takes a value the compiler's L-005 rejects. A value equal
 * to the current one (as a number) keeps its bytes. Exactly one source line changes.
 */
export function setBoxGeometry(
  text: string,
  slideId: string,
  boxId: string,
  geometry: Partial<BoxGeometry>,
  options?: BoxEditOptions,
): SlideEditResult {
  for (const key of GEOMETRY_KEYS) {
    const value = geometry[key];
    if (
      value !== undefined &&
      (typeof value !== "number" || !Number.isFinite(value))
    )
      return refuse("invalid-value", `${key} must be a finite number.`);
  }
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const box = boxOf(context, boxId, options);
  if (isRefusal(box)) return box;
  const current = geometryOf(box);
  const next: Partial<BoxGeometry> = {};
  for (const key of GEOMETRY_KEYS) {
    const given = geometry[key];
    if (given === undefined) continue;
    const value = round2(clamp(given, 0, 100));
    // Writing back the current value is a no-op, even for a box the compiler rejects.
    if (value !== current[key]) next[key] = value;
  }
  for (const [start, size] of [
    ["x", "w"],
    ["y", "h"],
  ] as const) {
    const s = next[start] ?? current[start];
    const z = next[size] ?? current[size];
    if (next[start] === undefined && next[size] === undefined) continue;
    if (s === undefined || z === undefined || s + z <= 100) continue;
    if (next[start] !== undefined) next[start] = round2(100 - z);
    else next[size] = round2(100 - s);
  }
  const splices: Splice[] = [];
  const missing: string[] = [];
  for (const key of GEOMETRY_KEYS) {
    const value = next[key];
    if (value === undefined) continue;
    const attribute = box.attributes.find((a) => a.key === key);
    if (!attribute) {
      missing.push(` ${key}=${formatPercent(value)}`);
      continue;
    }
    if (!attribute.valueRange)
      return refuse(
        "malformed-attributes",
        `${key.toUpperCase()} of box ${boxId} has no value.`,
        box.line,
      );
    if (current[key] === value) continue;
    splices.push({
      from: attribute.valueRange[0],
      to: attribute.valueRange[1],
      insert: formatPercent(value),
    });
  }
  if (missing.length) {
    const geometryAttributes = box.attributes.filter((a) =>
      (GEOMETRY_KEYS as readonly string[]).includes(a.key),
    );
    const last = geometryAttributes.at(-1);
    const at = last
      ? (last.valueRange?.[1] ?? last.at + last.key.length) +
        (text[last.valueRange?.[1] ?? -1] === '"' ||
        text[last.valueRange?.[1] ?? -1] === "'"
          ? 1
          : 0)
      : (box.idRange?.[1] ?? box.braceRange![0] + 1);
    const insert = missing.join("");
    // Right after `{` there is no separating space to keep.
    splices.push({
      from: at,
      to: at,
      insert: at === box.braceRange![0] + 1 ? `${insert.slice(1)} ` : insert,
    });
  }
  return applySplices(text, splices);
}

/**
 * Moves box `boxId` by `dx`, `dy` per cent of its region (arrow-key nudges): rewrites only its
 * `x` and `y`, clamped inside the region, like `setBoxGeometry`. A box whose current `x` or `y`
 * is missing or malformed is refused (`invalid-geometry`).
 */
export function nudge(
  text: string,
  slideId: string,
  boxId: string,
  dx: number,
  dy: number,
  options?: BoxEditOptions,
): SlideEditResult {
  if (!Number.isFinite(dx) || !Number.isFinite(dy))
    return refuse("invalid-value", "A nudge must be finite.");
  const read = readBoxGeometry(text, slideId, boxId, options);
  if (!read.ok) return read;
  const { x, y } = read.geometry;
  if (x === undefined || y === undefined)
    return refuse(
      "invalid-geometry",
      `Box ${boxId} has no valid x and y to nudge from.`,
      read.line,
    );
  // A box already past the region edge keeps its place when the nudge points further out:
  // a nudge never moves the box against its arrow.
  const toward = (start: number, size: number | undefined, d: number) => {
    const target = start + d;
    return d > 0 && size !== undefined && target + size > 100
      ? Math.max(start, 100 - size)
      : target;
  };
  return setBoxGeometry(
    text,
    slideId,
    boxId,
    {
      x: toward(x, read.geometry.w, dx),
      y: toward(y, read.geometry.h, dy),
    },
    options,
  );
}

// --- Layout ---

/**
 * Sets the slide's `layout=` (template contract §7.2): rewrites its value in the header, or adds
 * ` layout=…` after the slide id. Nothing else moves: `::slot{name=…}` regions keep their content
 * and the compiler maps them onto the new layout by name. With `contract`, an unknown layout is
 * refused and the result carries the compiler's L-003 diagnostics for this slide and the
 * regions they orphan, for the editor to flag.
 */
export function setLayout(
  text: string,
  slideId: string,
  layout: string,
  contract?: SlideLayoutContract | null,
): SetLayoutResult {
  if (typeof layout !== "string" || !LAYOUT_VALUE.test(layout))
    return refuse("invalid-value", `"${String(layout)}" is not a layout name.`);
  const target = contract?.layouts?.find((l) => l.id === layout);
  if (contract && !target)
    return refuse("unknown-layout", `The template has no layout ${layout}.`);
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const header = context.slide.header!;
  if (header.problems.length || !header.braceRange || !header.idRange)
    return refuse(
      "malformed-attributes",
      `The header of slide ${slideId} does not parse: ${header.problems.map((p) => p.message).join(" ")}`,
      header.line,
    );
  const attribute = header.attributes.find((a) => a.key === "layout");
  let splice: Splice;
  if (attribute) {
    if (!attribute.valueRange)
      return refuse(
        "malformed-attributes",
        `layout of slide ${slideId} has no value.`,
        header.line,
      );
    splice = {
      from: attribute.valueRange[0],
      to: attribute.valueRange[1],
      insert: layout,
    };
  } else
    splice = {
      from: header.idRange[1],
      to: header.idRange[1],
      insert: ` layout=${layout}`,
    };
  const result = applySplices(text, [splice]);
  if (!contract || !target)
    return { ...result, diagnostics: null, orphans: null };
  const names = new Set((target.regions ?? []).map((r) => r.name));
  // DG-329: `contract` is the design the story follows, named or the tenant's default.
  const diagnostics = compilePresentation(result.text, contract, undefined, {
    purpose: "save",
    defaultTemplate: true,
    // DG-SLOW: every orphan of the slide is needed, so the list is not limited.
    everyFinding: true,
  }).diagnostics.filter((d) => d.code === "L-003" && d.slide === slideId);
  const orphans = diagnostics
    .filter((d) => d.region === null || !names.has(d.region))
    .map((d) => d.region);
  return { ...result, diagnostics, orphans };
}

// --- Slots and notes ---

/** Value lines that would change the slide's structure outside the edited span. */
function structuralProblem(
  value: string,
  where: "region" | "notes",
): string | null {
  let fence: string | null = null;
  for (const line of value.split("\n")) {
    if (fence) {
      if (fenceCloses(fence, line)) fence = null;
      continue;
    }
    if (SEPARATOR.test(line)) return "A line --- would end the slide.";
    const open = indentOf(line) < 4 && FENCE.exec(line);
    if (open) {
      fence = open[1]!.slice(0, 3);
      continue;
    }
    if (where === "notes") {
      if (NOTES_END.test(line)) return "A line :: would end the notes.";
      continue;
    }
    const leaf = indentOf(line) < 4 && LEAF.exec(line);
    if (leaf && leaf[1] === "slot")
      return "A ::slot line would start another region.";
    if (leaf && leaf[1] === "notes" && !leaf[2])
      return "A ::notes line would start the notes.";
  }
  return fence ? "A code fence is not closed." : null;
}

/** The lines of `value` that are not inside (or on the edge of) a code fence. */
function linesOutsideFences(value: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of value.split("\n")) {
    if (fence) {
      if (fenceCloses(fence, line)) fence = null;
      continue;
    }
    const open = indentOf(line) < 4 && FENCE.exec(line);
    if (open) {
      fence = open[1]!.slice(0, 3);
      continue;
    }
    out.push(line);
  }
  return out;
}

/** Normalises a block value: LF inside, no leading or trailing blank lines. */
const blockValue = (value: string): string =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/(?:\n[ \t]*)+$/, "")
    .replace(/^[ \t]+$/, "");

/**
 * Replaces the body lines `[from, to)` (0-based line indices, blank or content), anchored after
 * line `anchor`, with `value`. Leading and trailing blank lines stay; an empty body gets the
 * value right after the anchor line.
 */
function replaceBody(
  context: Context,
  anchor: number,
  from: number,
  to: number,
  value: string,
): SlideEditSuccess {
  const { text, lines } = context;
  const eol = eolOf(text);
  let first = -1;
  let last = -1;
  for (let index = from; index < to; index++)
    if (lines[index]!.text.trim()) {
      if (first === -1) first = index;
      last = index;
    }
  if (first === -1) {
    if (!value) return { ok: true, text, changed: null };
    const at = lines[anchor]!.end;
    return applySplices(text, [
      { from: at, to: at, insert: `${eol}${value.replace(/\n/g, eol)}` },
    ]);
  }
  const currentText = text.slice(lines[first]!.start, lines[last]!.end);
  if (currentText.replace(/\r\n?/g, "\n") === value)
    return { ok: true, text, changed: null };
  const before = lines[first - 1]!;
  const lineBreak = text.slice(before.end, lines[first]!.start);
  return applySplices(text, [
    {
      from: before.end,
      to: lines[last]!.end,
      insert: value ? `${lineBreak}${value.replace(/\n/g, eol)}` : "",
    },
  ]);
}

function setHeading(
  context: Context,
  slot: "title" | "subtitle",
  raw: string,
): SlideEditResult {
  if (/[\r\n]/.test(raw))
    return refuse("invalid-value", `The ${slot} is one line.`);
  const value = raw.trim();
  if (/[ \t]\{#[^}\s]*\}$/.test(` ${value}`))
    return refuse(
      "invalid-value",
      `The ${slot} cannot end in {#…}; that would read as an id.`,
    );
  const { text, lines, slide } = context;
  const heading = slot === "title" ? slide.title : slide.subtitle;
  const hashes = slot === "title" ? "#" : "##";
  if (!heading) {
    if (!value) return { ok: true, text, changed: null };
    const after =
      slot === "subtitle" && slide.title ? slide.title.line : context.bodyFrom;
    const eol = eolOf(text);
    const next = lines[after];
    const insert = `${hashes} ${value}`;
    return next
      ? applySplices(text, [
          { from: next.start, to: next.start, insert: `${insert}${eol}` },
        ])
      : applySplices(text, [
          { from: text.length, to: text.length, insert: `${eol}${insert}` },
        ]);
  }
  if (!value && heading.id)
    return refuse(
      "invalid-value",
      `A heading with an id needs text; remove the id in the source.`,
      heading.line,
    );
  const line = lines[heading.line - 1]!;
  if (heading.text === "") {
    // `#` alone (or with trailing blanks): write after the hashes.
    const at = line.start + line.text.indexOf("#") + heading.depth;
    return applySplices(text, [
      {
        from: at,
        to: line.end,
        insert: value ? ` ${value}` : line.text.slice(at - line.start),
      },
    ]);
  }
  const start = heading.textEnd - heading.text.length;
  return applySplices(text, [
    { from: start, to: heading.textEnd, insert: value },
  ]);
}

interface BodySpan {
  /** 0-based line the body follows, first body line, one past the last. */
  anchor: number;
  start: number;
  end: number;
}

/** Where a region's body lies; `region: null` the default region after the title and subtitle. */
function regionSpan(
  context: Context,
  region: string | null,
): BodySpan | SlideEditRefusal {
  const { slide } = context;
  const kinds = classify(context.lines, context.bodyFrom, context.bodyTo);
  let anchor: number;
  if (region === null) {
    const skip = new Set(
      [slide.title?.line, slide.subtitle?.line]
        .filter((l): l is number => l !== undefined)
        .map((l) => l - 1),
    );
    anchor = Math.max(context.bodyFrom - 1, ...skip);
    if (anchor < 0)
      return refuse(
        "unknown-slot",
        "The slide has no header line to anchor its body.",
      );
    for (const entry of kinds) {
      if (entry.kind === "slot" || entry.kind === "separator") break;
      if (
        entry.kind === "content" &&
        entry.index < anchor &&
        !skip.has(entry.index)
      )
        return refuse(
          "ambiguous-slot",
          "The default region has content before the title or subtitle; edit it in the source.",
          entry.index + 1,
        );
    }
  } else {
    const slots = kinds.filter((k) => k.kind === "slot" && k.slot === region);
    if (!slots.length)
      return refuse(
        "unknown-slot",
        `Slide ${slide.attributes.id} has no ::slot{name=${region}}.`,
      );
    if (slots.length > 1)
      return refuse(
        "ambiguous-slot",
        `Slide ${slide.attributes.id} opens region ${region} ${slots.length} times.`,
        slots[1]!.index + 1,
      );
    anchor = slots[0]!.index;
  }
  // The body: blank and content lines after the anchor up to notes, a ::slot or the slide end.
  const start = anchor + 1;
  let end = start;
  let afterNotes = false;
  for (const entry of kinds) {
    if (entry.index < start) continue;
    if (entry.kind === "slot" || entry.kind === "separator") break;
    if (entry.kind.startsWith("notes-")) {
      afterNotes = true;
      continue;
    }
    if (!afterNotes) {
      end = entry.index + 1;
      continue;
    }
    if (entry.kind === "content")
      return refuse(
        "ambiguous-slot",
        "The region continues after the speaker notes; edit it in the source.",
        entry.index + 1,
      );
  }
  return { anchor, start, end };
}

/** Where the notes body lies, or `missing` with the line to add a block after. */
function notesSpan(
  context: Context,
): BodySpan | { missing: true; after: number } | SlideEditRefusal {
  const kinds = classify(context.lines, context.bodyFrom, context.bodyTo);
  const stop =
    kinds.find((k) => k.kind === "separator")?.index ?? context.bodyTo;
  const opens = kinds.filter((k) => k.kind === "notes-open" && k.index < stop);
  if (opens.length > 1)
    return refuse(
      "ambiguous-slot",
      `Slide ${context.slide.attributes.id} has ${opens.length} ::notes blocks; merge them in the source.`,
      opens[1]!.index + 1,
    );
  if (!opens.length) {
    let after = context.bodyFrom - 1;
    for (const entry of kinds)
      if (entry.index < stop && entry.kind !== "blank") after = entry.index;
    return { missing: true, after };
  }
  const open = opens[0]!.index;
  const close =
    kinds.find((k) => k.kind === "notes-close" && k.index > open)?.index ??
    stop;
  return { anchor: open, start: open + 1, end: close };
}

/** The body text of a span: its non-blank first to last line, LF line breaks. */
function bodyText(context: Context, span: BodySpan): string {
  const { lines, text } = context;
  let first = -1;
  let last = -1;
  for (let index = span.start; index < span.end; index++)
    if (lines[index]!.text.trim()) {
      if (first === -1) first = index;
      last = index;
    }
  if (first === -1) return "";
  return text
    .slice(lines[first]!.start, lines[last]!.end)
    .replace(/\r\n?/g, "\n");
}

/** Why a block value cannot go into a region: a structural line, or a would-be title. */
function regionValueProblem(
  context: Context,
  region: string | null,
  value: string,
): SlideEditRefusal | null {
  const problem = structuralProblem(value, "region");
  if (problem) return refuse("invalid-value", problem);
  const { slide } = context;
  const unfenced = linesOutsideFences(value);
  if (
    region === null &&
    ((!slide.title && unfenced.some((l) => HEADING_ONE.test(l))) ||
      (!slide.subtitle && unfenced.some((l) => HEADING_TWO.test(l))))
  )
    return refuse(
      "invalid-value",
      "A top-level # or ## heading here would become the slide's title or subtitle.",
    );
  return null;
}

function setRegion(
  context: Context,
  region: string | null,
  raw: string,
): SlideEditResult {
  const value = blockValue(raw);
  const problem = regionValueProblem(context, region, value);
  if (problem) return problem;
  const span = regionSpan(context, region);
  if (isRefusal(span)) return span;
  return replaceBody(context, span.anchor, span.start, span.end, value);
}

/**
 * Sets one slot of slide `slideId` to `value`. `title` / `subtitle` rewrite only the text of the
 * `#` / `##` line (keeping the hashes, any `{#id}` and the rest of the line; a missing one is
 * added after the header, or after the title); the value is one line, trimmed. `{ region }`
 * rewrites only the body lines under `::slot{name=region}`, `{ region: null }` the default
 * region's body after the title and subtitle; leading and trailing blank lines around the body
 * stay. A block value may not contain a line that would end the slide, open another region or
 * the notes, or leave a code fence open.
 */
export function setSlotText(
  text: string,
  slideId: string,
  slot: SlideSlot,
  value: string,
): SlideEditResult {
  if (typeof value !== "string")
    return refuse("invalid-value", "A slot value must be a string.");
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  if (slot === "title" || slot === "subtitle")
    return setHeading(context, slot, value);
  if (slot && typeof slot === "object" && "region" in slot)
    return setRegion(context, slot.region, value);
  return refuse("unknown-slot", "A slot is title, subtitle or { region }.");
}

/**
 * The current value of a slot, as `setSlotText` takes it: a heading's text (empty when the
 * slide has none), a region body's text from its first to last non-blank line with LF breaks.
 * Writing it back with `setSlotText` changes nothing.
 */
export function readSlotText(
  text: string,
  slideId: string,
  slot: SlideSlot,
): { ok: true; value: string } | SlideEditRefusal {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  if (slot === "title" || slot === "subtitle") {
    const heading =
      slot === "title" ? context.slide.title : context.slide.subtitle;
    return { ok: true, value: heading?.text.trim() ?? "" };
  }
  if (!slot || typeof slot !== "object" || !("region" in slot))
    return refuse("unknown-slot", "A slot is title, subtitle or { region }.");
  const span = regionSpan(context, slot.region);
  if (isRefusal(span)) return span;
  return { ok: true, value: bodyText(context, span) };
}

/** The slide's speaker notes as `setNotes` takes them (empty when it has none). */
export function readNotes(
  text: string,
  slideId: string,
): { ok: true; value: string } | SlideEditRefusal {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const span = notesSpan(context);
  if (isRefusal(span)) return span;
  return { ok: true, value: "missing" in span ? "" : bodyText(context, span) };
}

/**
 * Sets the speaker notes of slide `slideId` (template contract §7.7): rewrites only the lines
 * between `::notes` and its closing `::` (or the slide end when it is not closed). A slide with
 * no notes gains a `::notes` … `::` block after its last line of content; an empty value leaves
 * the block in place, empty. Notes may not contain a line `::` or `---` or an open code fence.
 */
export function setNotes(
  text: string,
  slideId: string,
  raw: string,
): SlideEditResult {
  if (typeof raw !== "string")
    return refuse("invalid-value", "Notes must be a string.");
  const value = blockValue(raw);
  const problem = structuralProblem(value, "notes");
  if (problem) return refuse("invalid-value", problem);
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const span = notesSpan(context);
  if (isRefusal(span)) return span;
  if ("missing" in span) {
    if (!value) return { ok: true, text, changed: null };
    const eol = eolOf(text);
    const block = ["::notes", ...value.split("\n"), "::"].join(eol);
    const at = context.lines[span.after]!.end;
    return applySplices(text, [{ from: at, to: at, insert: `${eol}${block}` }]);
  }
  return replaceBody(context, span.anchor, span.start, span.end, value);
}

// --- Attributes, appends, box insert and delete (DG-227 slide operations) ---

const BARE_VALUE = /^[A-Za-z0-9._:/-]+$/;
const STEPS =
  /^(?:[1-9]\d{0,2}(?:-(?:[1-9]\d{0,2})?)?|[1-9]\d{0,2}(?:,[1-9]\d{0,2})+)$/;
const INTEGER = /^-?\d{1,6}$/;
const NAME_VALUE = /^[a-z][a-z0-9-]{0,63}$/;
const ELEMENT_ID = /^[a-z][a-z0-9-]{0,63}$/;
const CONTAINER_OPEN = /^ {0,3}:::[A-Za-z]/;
const CONTAINER_CLOSE = /^ {0,3}:::[ \t]*$/;
/** The class prefix of the template's fixed chrome (`FIXED_CHROME_CLASS`, story-html.mjs). */
const FIXED_CHROME_PREFIX = "pr-fixed-";

/** The build attributes a box takes besides its geometry (the compiler's BUILD_KEYS and `z`). */
export const BOX_BUILD_KEYS = ["z", "reveal", "only", "animate"] as const;
export type BoxBuildKey = (typeof BOX_BUILD_KEYS)[number];

/** An attribute value as the source writes it: bare when it can be, else quoted; null when it cannot. */
export function attributeToken(value: string): string | null {
  if (BARE_VALUE.test(value)) return value;
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return null;
}

type AttributeOwner = PresentationAttributes & {
  braceRange: [number, number] | null;
};

/**
 * Sets attribute `key` of `owner` (a slide header or a directive) to `value`; null removes it.
 * Only that attribute's token changes, as `setEmbedAttribute` writes it: the value in place
 * (rewritten with fresh quoting), a new token before the closing `}`, a removed one with the
 * space before it. Writing the current value is a no-op.
 */
function spliceAttribute(
  text: string,
  owner: AttributeOwner,
  key: string,
  value: string | null,
  line: number,
): SlideEditResult {
  const all = owner.attributes.filter((a) => a.key === key);
  if (all.length > 1)
    return refuse(
      "malformed-attributes",
      `${key} is written ${all.length} times; fix the duplicate first.`,
      line,
    );
  const attribute = all[0];
  if (value !== null && attribute && attribute.value === value)
    return { ok: true, text, changed: null };
  if (value === null && !attribute) return { ok: true, text, changed: null };
  const token = value === null ? "" : attributeToken(value);
  if (token === null)
    return refuse(
      "invalid-value",
      "A value cannot hold both kinds of quotation marks.",
      line,
    );
  if (attribute) {
    const start = attribute.at;
    const quoted =
      text[attribute.valueRange[1]] === '"' ||
      text[attribute.valueRange[1]] === "'";
    const end = attribute.valueRange[1] + (quoted ? 1 : 0);
    if (value === null) {
      const from = /[ \t]/.test(text[start - 1] ?? "") ? start - 1 : start;
      return applySplices(text, [{ from, to: end, insert: "" }]);
    }
    return applySplices(text, [
      { from: start, to: end, insert: `${key}=${token}` },
    ]);
  }
  const close = owner.braceRange![1] - 1;
  const before = text[close - 1];
  const space = before === "{" || before === " " ? "" : " ";
  return applySplices(text, [
    { from: close, to: close, insert: `${space}${key}=${token}` },
  ]);
}

/**
 * Sets one attribute of slide `slideId`'s header (`transition=`, `hidden=`, `footnote=` …);
 * null removes it. `layout` goes through `setLayout`, and `#id` and classes are not attributes
 * here. Only that token of the header line changes.
 */
export function setHeaderAttribute(
  text: string,
  slideId: string,
  key: string,
  value: string | null,
): SlideEditResult {
  if (!/^[a-z][a-z0-9-]*$/.test(key) || key === "layout")
    return refuse("invalid-value", `${key} cannot be set here.`);
  if (value !== null && (typeof value !== "string" || /[\r\n]/.test(value)))
    return refuse("invalid-value", `${key} is one line of text.`);
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const header = context.slide.header!;
  if (header.problems.length || !header.braceRange)
    return refuse(
      "malformed-attributes",
      `The header of slide ${slideId} does not parse: ${header.problems.map((p) => p.message).join(" ")}`,
      header.line,
    );
  return spliceAttribute(text, header, key, value, header.line);
}

/** A refusal when `box` wears a fixed-chrome class (L-110); null otherwise. */
function chromeClassOf(box: DirectiveNode): SlideEditRefusal | null {
  const chrome = box.classes.find((c) => c.startsWith(FIXED_CHROME_PREFIX));
  return chrome
    ? refuse(
        "fixed-chrome",
        `${box.id} carries the fixed-chrome class ${chrome}; the template places it.`,
        box.line,
      )
    : null;
}

/**
 * Sets one build attribute of box `boxId` (`z` a whole number, `reveal` / `only` a step, range
 * or list, `animate` an animation name); null removes it. One token of the box line changes.
 */
export function setBoxAttribute(
  text: string,
  slideId: string,
  boxId: string,
  key: BoxBuildKey,
  value: string | number | null,
  options?: BoxEditOptions,
): SlideEditResult {
  if (!(BOX_BUILD_KEYS as readonly string[]).includes(key))
    return refuse("invalid-value", `${String(key)} is not a box attribute.`);
  const written = value === null ? null : String(value);
  if (written !== null) {
    if (key === "z" && !INTEGER.test(written))
      return refuse("invalid-value", `z must be a whole number.`);
    if ((key === "reveal" || key === "only") && !STEPS.test(written))
      return refuse(
        "invalid-value",
        `${key}="${written}" is not a step, range or list.`,
      );
    if (key === "animate" && !NAME_VALUE.test(written))
      return refuse("invalid-value", `${written} is not an animation name.`);
  }
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const box = boxOf(context, boxId, options);
  if (isRefusal(box)) return box;
  const chrome = chromeClassOf(box);
  if (chrome) return chrome;
  return spliceAttribute(text, box, key, written, box.line);
}

/** The last non-blank line of a body span, or -1. */
function lastFilled(context: Context, span: BodySpan): number {
  for (let index = span.end - 1; index >= span.start; index--)
    if (context.lines[index]!.text.trim()) return index;
  return -1;
}

/** Appends a block `value` (LF, normalised) after the region's last line of content. */
function appendToRegion(
  context: Context,
  region: string | null,
  value: string,
): SlideEditResult {
  const span = regionSpan(context, region);
  if (isRefusal(span)) return span;
  const last = lastFilled(context, span);
  if (last === -1)
    return replaceBody(context, span.anchor, span.start, span.end, value);
  const eol = eolOf(context.text);
  const at = context.lines[last]!.end;
  return applySplices(context.text, [
    { from: at, to: at, insert: `${eol}${eol}${value.replace(/\n/g, eol)}` },
  ]);
}

/**
 * Appends `value` to a region of slide `slideId` (`{ region: name }` a `::slot`, `{ region: null }`
 * the default region): a blank line, then the value, after the region's last line of content;
 * an empty region takes it as `setSlotText` would. Every existing byte stays. The value follows
 * the rules of `setSlotText`'s block values.
 */
export function appendSlotText(
  text: string,
  slideId: string,
  region: string | null,
  raw: string,
): SlideEditResult {
  if (typeof raw !== "string")
    return refuse("invalid-value", "A slot value must be a string.");
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const value = blockValue(raw);
  if (!value) return { ok: true, text, changed: null };
  const problem = regionValueProblem(context, region, value);
  if (problem) return problem;
  return appendToRegion(context, region, value);
}

/** A new positioned box: its id and geometry, and optional build attributes. */
export interface NewBox extends BoxGeometry {
  id: string;
  z?: number;
  reveal?: string;
  only?: string;
  animate?: string;
}

/** Why `body` cannot be a box's content: a `:::` that would close the box, or an open container. */
function containerProblem(body: string): string | null {
  let depth = 0;
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    if (fence) {
      if (fenceCloses(fence, line)) fence = null;
      continue;
    }
    const open = indentOf(line) < 4 && FENCE.exec(line);
    if (open) {
      fence = open[1]!.slice(0, 3);
      continue;
    }
    if (CONTAINER_CLOSE.test(line)) {
      depth--;
      if (depth < 0) return "A line ::: would close the box early.";
    } else if (CONTAINER_OPEN.test(line)) depth++;
  }
  return depth ? "A ::: container in the box is not closed." : null;
}

/**
 * Inserts a positioned box at the end of a region of slide `slideId`: `:::box{#id x y w h …}`,
 * the body, `:::`, after a blank line. The geometry must lie inside the region (0–100 per cent,
 * `x + w` and `y + h` at most 100); nothing is clamped. The id must be free in the source.
 */
export function insertBox(
  text: string,
  slideId: string,
  region: string | null,
  box: NewBox,
  rawBody: string,
  options?: BoxEditOptions,
): SlideEditResult {
  if (!box || typeof box !== "object")
    return refuse("invalid-value", "Name the box to insert.");
  if (typeof box.id !== "string" || !ELEMENT_ID.test(box.id))
    return refuse("invalid-value", `${String(box.id)} is not an element id.`);
  for (const key of GEOMETRY_KEYS) {
    const value = box[key];
    if (typeof value !== "number" || !Number.isFinite(value))
      return refuse("invalid-geometry", `A new box needs ${key}, a number.`);
    if (value < 0 || value > 100 || round2(value) !== value)
      return refuse(
        "invalid-geometry",
        `${key}=${value} is not a per-cent value with at most two decimals.`,
      );
  }
  if (box.x + box.w > 100 || box.y + box.h > 100)
    return refuse(
      "invalid-geometry",
      "The box must lie inside its region: x + w and y + h at most 100.",
    );
  if (typeof rawBody !== "string")
    return refuse("invalid-value", "A box body must be a string.");
  if (region !== null && options?.chrome?.includes(region))
    return refuse(
      "fixed-chrome",
      `${region} is fixed chrome; the template places it.`,
    );
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const taken = new Set<string>();
  for (const slide of context.slides) {
    if (slide.attributes.id) taken.add(slide.attributes.id);
    for (const node of walkSlide(slide))
      if (node.type !== "text" && node.id) taken.add(node.id);
  }
  if (taken.has(box.id))
    return refuse("duplicate-box", `The id ${box.id} is already taken.`);
  const tokens = [
    `#${box.id}`,
    ...GEOMETRY_KEYS.map((key) => `${key}=${formatPercent(box[key])}`),
  ];
  for (const key of BOX_BUILD_KEYS) {
    const value = box[key];
    if (value === undefined) continue;
    const written = String(value);
    const bad =
      key === "z"
        ? !INTEGER.test(written)
        : key === "animate"
          ? !NAME_VALUE.test(written)
          : !STEPS.test(written);
    if (bad)
      return refuse("invalid-value", `${key}=${written} is not valid here.`);
    tokens.push(`${key}=${attributeToken(written)}`);
  }
  const body = blockValue(rawBody);
  const problem = structuralProblem(body, "region") ?? containerProblem(body);
  if (problem) return refuse("invalid-value", problem);
  const block = [
    `:::box{${tokens.join(" ")}}`,
    ...(body ? [body] : []),
    ":::",
  ].join("\n");
  return appendToRegion(context, region, block);
}

/**
 * Deletes box `boxId` of slide `slideId`: its lines from `:::box` to its closing `:::`. When a
 * blank line stands on both sides, one of them goes with it; every other byte stays.
 */
export function deleteBox(
  text: string,
  slideId: string,
  boxId: string,
  options?: BoxEditOptions,
): SlideEditResult {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const box = boxOf(context, boxId, options);
  if (isRefusal(box)) return box;
  const chrome = chromeClassOf(box);
  if (chrome) return chrome;
  const { lines } = context;
  const first = box.line - 1;
  const last = directiveEnd(lines, box, context.bodyTo);
  const blank = (index: number) =>
    lines[index] !== undefined && !lines[index]!.text.trim();
  const next = lines[last + 1];
  if (!next)
    return applySplices(text, [
      { from: lines[first - 1]!.end, to: lines[last]!.end, insert: "" },
    ]);
  const through =
    blank(first - 1) && blank(last + 1) && lines[last + 2]
      ? lines[last + 2]!.start
      : next.start;
  return applySplices(text, [
    { from: lines[first]!.start, to: through, insert: "" },
  ]);
}

/** Every slot of slide `slideId` an operation may name: `title`, `subtitle`, the `::slot` names. */
export function slotsOf(
  text: string,
  slideId: string,
): { ok: true; regions: string[] } | SlideEditRefusal {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const names = classify(context.lines, context.bodyFrom, context.bodyTo)
    .filter((k) => k.kind === "slot" && k.slot)
    .map((k) => k.slot!);
  return { ok: true, regions: [...new Set(names)] };
}

// --- Locations ---

/** The non-blank line range of `[from, to)`, or the anchor line when it is all blank. */
function spanOf(lines: Line[], from: number, to: number): SourceLocation {
  const first = from;
  let last = to - 1;
  while (last > first && !lines[last]!.text.trim()) last--;
  return {
    line: first + 1,
    endLine: last + 1,
    from: lines[first]!.start,
    to: lines[last]!.end,
  };
}

/** The last line of a directive: itself for a leaf, its closing `:::` for a container. */
function directiveEnd(
  lines: Line[],
  node: DirectiveNode,
  limit: number,
): number {
  if (node.form === "leaf") return node.line - 1;
  let depth = 0;
  let fence: string | null = null;
  for (let index = node.line - 1; index < limit; index++) {
    const text = lines[index]!.text;
    if (fence) {
      if (fenceCloses(fence, text)) fence = null;
      continue;
    }
    const open = indentOf(text) < 4 && FENCE.exec(text);
    if (open) {
      fence = open[1]!.slice(0, 3);
      continue;
    }
    if (/^ {0,3}:::[ \t]*$/.test(text)) {
      depth--;
      if (depth === 0) return index;
    } else if (/^ {0,3}:::[A-Za-z]/.test(text)) depth++;
  }
  return limit - 1;
}

/**
 * The source span of slide `slideId` (its header to its last non-blank line), or of the box,
 * embed or content heading `nodeId` on it. For the editor: select a slide or box, reveal the
 * span in the source view. Unknown ids are refused.
 */
export function locate(
  text: string,
  slideId: string,
  nodeId?: string,
): { ok: true; location: SourceLocation } | SlideEditRefusal {
  const context = contextOf(text, slideId);
  if (isRefusal(context)) return context;
  const { lines, slide } = context;
  const slideFrom = slide.header ? slide.header.line - 1 : slide.line - 1;
  if (nodeId === undefined)
    return { ok: true, location: spanOf(lines, slideFrom, context.bodyTo) };
  for (const node of walkSlide(slide)) {
    if (node.type === "text" || node.id !== nodeId) continue;
    const end =
      node.type === "directive"
        ? directiveEnd(lines, node, context.bodyTo)
        : node.line - 1;
    return { ok: true, location: spanOf(lines, node.line - 1, end + 1) };
  }
  return refuse("unknown-box", `Slide ${slideId} has no element ${nodeId}.`);
}

/**
 * The slide and innermost element with an id at string offset `offset`, for the reverse sync
 * (the source cursor moves, the slides view selects). Null before the first slide (front matter).
 */
export function locateOffset(
  text: string,
  offset: number,
): SourcePosition | null {
  const parsed = parsePresentation(text);
  const lines = linesOf(text);
  let lineIndex = lines.findIndex(
    (l, i) => offset <= l.end || i === lines.length - 1,
  );
  if (lineIndex < 0) lineIndex = 0;
  const lineNumber = lineIndex + 1;
  let found: PresentationSourceSlide | null = null;
  for (const slide of parsed.slides) {
    const first = slide.header?.line ?? slide.line;
    if (first <= lineNumber) found = slide;
  }
  if (!found) return null;
  const next = parsed.slides[found.index + 1];
  const limit = next?.header ? next.header.line - 1 : lines.length;
  let nodeId: string | null = null;
  for (const node of walkSlide(found)) {
    if (node.type === "text" || !node.id) continue;
    const end =
      node.type === "directive"
        ? directiveEnd(lines, node, limit)
        : node.line - 1;
    if (node.line - 1 <= lineIndex && lineIndex <= end) nodeId = node.id;
  }
  return { slideId: found.attributes.id, slideIndex: found.index, nodeId };
}
