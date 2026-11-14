/**
 * DG-141 step 3: what an export keeps of a document's text. Pure: no React,
 * no I/O, browser and Node alike.
 *
 * Input is DG-144's flattening plan (`planFlatten`,
 * server/managed/document-flatten.mjs): the root with every include already
 * expanded, one slot per embed directive left to write out, and one source
 * per included stretch. The filter never shifts the resolver's directive
 * numbering, because it works on the plan, never on the stored texts.
 *
 * The expanded text does not parse like the texts it is made of: an embed's
 * replacement mark is paragraph text where its directive line ended a list,
 * and an included stretch that ends in a list can take the root's next lines
 * into it. So the plan is read as the reader reads each text, one unit at a
 * time (`units`): the root, and each included stretch on its own. A unit's
 * probe is its own text with every slot and every included stretch inside it
 * replaced by a directive line of exactly the same length (`::name` and
 * spaces, line breaks included), so a probe offset is a plan offset and the
 * probe has the structure of the text the reader parses (directive lines
 * where the directives were). What the probe reads is then cut:
 *
 * - Both audiences: a `:::guidance` block of a section that has content of its
 *   own, by DG-140's rule as the reading page applies it (`guidanceBlocks`
 *   over the same Markdown parse, per unit; src/managed/document-guidance.ts).
 * - Customer exports also: every included stretch of internal text
 *   (`source.internal`: its include, or an enclosing one, is internal, or it
 *   is a section of internal text); every directive the probe reads as an
 *   internal mark (an `:::internal` container with everything inside it, any
 *   directive written `internal=true`); every slot written `internal=true` or
 *   standing in internal text as the text holding it parses it
 *   (`slot.internal`); and the same marks in each kept slot's caption
 *   (`slot.body`).
 *
 * A customer export then refuses (`CustomerExportError`, nothing returned)
 * when an internal container is never closed, when a unit holds more
 * directives than the parser records, when a cut would split a slot, or when
 * any line of what is left, code samples included, merely looks like an
 * internal mark (`looksInternal`): that check does not parse, so a document
 * that shows the internal syntax in a code sample cannot be exported for
 * customers (fail closed).
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import type {
  Directive,
  ParsedDocumentBody,
} from "../../../server/managed/document-references.mjs";
import {
  FLATTEN_NOTES,
  inlineText,
} from "../../../server/managed/document-flatten.mjs";
import type {
  FlattenPlan,
  FlattenSlot,
} from "../../../server/managed/document-flatten.mjs";
import { guidanceBlocks, type MdNode } from "../document-guidance";
import { markdownBody } from "../markdown-source";

/** Who an export is for: the front matter's `audience`. */
export type ExportAudience = "customer" | "internal";

export type CustomerExportProblem =
  | "unclosed-internal"
  | "unread-internal"
  | "too-many-directives"
  | "not-removable";

const MESSAGES: Readonly<Record<CustomerExportProblem, string>> = {
  "unclosed-internal":
    "This document has an internal block that is never closed, so Atlas cannot tell where the internal text ends. Close the block with a line that is exactly ::: and export again.",
  "unread-internal":
    "This document shows an internal mark that Atlas cannot remove safely: one inside a list, a quote, indented text or a code sample. Move the internal block out of the list or quote, or take the sample out, and export again.",
  "too-many-directives":
    "This document has too many blocks for Atlas to check every internal mark, so no customer export was made.",
  "not-removable":
    "Atlas could not remove every internal part of this document safely, so no customer export was made.",
};

/** A customer export that would not be safe; nothing is produced. */
export class CustomerExportError extends Error {
  readonly code: CustomerExportProblem;
  constructor(code: CustomerExportProblem) {
    super(MESSAGES[code]);
    this.name = "CustomerExportError";
    this.code = code;
  }
}

/**
 * The parser records at most this many directives (document-references.mjs
 * `MAX_DIRECTIVES`); past it a container is not recorded, so a text that
 * reaches it is refused rather than filtered.
 */
const PARSER_DIRECTIVE_CAP = 2000;

type Span = [number, number];

/** Whether a directive is an internal mark in its own right. */
const internalMark = (directive: Directive) =>
  directive.name === "internal" || directive.attributes.internal === "true";

/** A closed container's body ends where its closing line starts, before its range does. */
const unclosed = (directive: Directive) =>
  directive.container &&
  (!directive.bodyRange || directive.bodyRange[1] >= directive.range[1]);

const internalSlot = (slot: FlattenSlot) =>
  slot.internal === true || slot.directive?.attributes?.internal === "true";

/**
 * A range widened to whole lines where only blanks surround it (the line
 * break itself stays, so the lines become one empty line); inside a quote
 * or list item the line's markers stay.
 */
function lineSpan(text: string, [from, to]: Span): Span {
  const lineStart = from === 0 ? 0 : text.lastIndexOf("\n", from - 1) + 1;
  const start = /^[ \t]*$/.test(text.slice(lineStart, from)) ? lineStart : from;
  let lineEnd = text.indexOf("\n", to);
  if (lineEnd < 0) lineEnd = text.length;
  if (lineEnd > to && text[lineEnd - 1] === "\r") lineEnd--;
  const end = /^[ \t]*$/.test(text.slice(to, lineEnd)) ? lineEnd : to;
  return [start, end];
}

/** Sorted, merged ranges. */
function merged(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** `text` without the sorted, merged `removed` ranges. */
function without(text: string, removed: Span[]): string {
  let out = "",
    at = 0;
  for (const [from, to] of removed) {
    out += text.slice(at, from);
    at = to;
  }
  return out + text.slice(at);
}

const isSpan = (span: unknown, length: number): span is Span =>
  Array.isArray(span) &&
  Number.isInteger(span[0]) &&
  Number.isInteger(span[1]) &&
  0 <= span[0] &&
  span[0] <= span[1] &&
  span[1] <= length;

/** Whether the plan's slots and sources are well-formed spans of its text. */
function validPlan(plan: FlattenPlan): boolean {
  if (typeof plan?.text !== "string" || !Array.isArray(plan.slots))
    return false;
  if (!Array.isArray(plan.sources)) return false;
  let at = 0;
  for (const slot of plan.slots) {
    if (!isSpan(slot?.span, plan.text.length) || slot.span[0] < at)
      return false;
    at = slot.span[1];
  }
  return plan.sources.every((source) => isSpan(source?.span, plan.text.length));
}

/**
 * Whether `text` merely looks like it holds an internal mark: an internal
 * container opener (three or more colons, optional blanks, `internal`) or a
 * directive with an `internal` attribute set to true, on any line, at any
 * indentation, inside code or not, whatever the line breaks; letter case and
 * invisible format characters are ignored. Errs towards yes.
 */
const OPENER = /:{3,}[^\S\n]*internal/i;
const ATTRIBUTE =
  /:{2,}[^\n]*?\{[^\n]*?(?<![\w-])internal\s*=\s*(?:(["'])\s*true\s*\1|true)(?![\w-])/i;
/** Format and control characters other than whitespace: dropped before the check. */
const INVISIBLE = /(?![\t\n\v\f\r\u0085])[\p{Cc}\p{Cf}]/gu;
export function looksInternal(text: string): boolean {
  const plain = text.replace(INVISIBLE, "");
  return OPENER.test(plain) || ATTRIBUTE.test(plain);
}

/** Parses `text` from `start`, refusing a text past the parser's bound. */
function parsedFrom(text: string, start: number): ParsedDocumentBody {
  const parsed = parseDocumentBody(text, start);
  if (parsed.directives.length >= PARSER_DIRECTIVE_CAP)
    throw new CustomerExportError("too-many-directives");
  return parsed;
}

/**
 * The ranges of `text` that the internal marks `parsed` reads cover. An
 * unclosed internal container runs to the end: where its internal text ends
 * is unknown, so it is refused. One that sits inside an unclosed container
 * is unclosed too (the stack closes the innermost first).
 */
function internalRanges(parsed: ParsedDocumentBody): Span[] {
  const cut: Span[] = [];
  for (const directive of parsed.directives) {
    if (!internalMark(directive)) continue;
    if (unclosed(directive)) throw new CustomerExportError("unclosed-internal");
    cut.push([directive.range[0], directive.range[1]]);
  }
  return cut;
}

/**
 * DG-140's rule as the reading page applies it to one drawn text: the
 * guidance blocks of sections that have content of their own (the page then
 * shows them nowhere). Offsets into `text`.
 */
function hiddenGuidance(text: string): Span[] {
  const body = markdownBody(text);
  const offset = text.length - body.length;
  let tree: MdNode;
  try {
    tree = parseMarkdown(body) as unknown as MdNode;
  } catch {
    // The page then draws plain paragraphs: no guidance block is hidden.
    return [];
  }
  return guidanceBlocks(tree)
    .filter((block) => block.sectionHasContent && block.end > block.start)
    .map((block) => [offset + block.start, offset + block.end] as Span);
}

/** A caption (a slot's `body`) without its internal marks, refused if one may be left. */
function customerBody(body: string): string {
  const parsed = parsedFrom(body, 0);
  const cut = internalRanges(parsed).map((span) => lineSpan(body, span));
  const out = without(body, merged(cut));
  if (looksInternal(out)) throw new CustomerExportError("unread-internal");
  return out;
}

interface Unit {
  start: number;
  end: number;
  /** The unit holding this one; -1 for the root. */
  parent: number;
  /** An included stretch of internal text (only read for an internal export). */
  internal: boolean;
  headings: { at: number; level: number }[];
}

/** A directive line of exactly `length` characters (never a line break). */
function directiveLine(name: string, length: number): string {
  const head =
    /^[a-z][\w-]*$/.test(name) && name.length + 2 <= length
      ? `::${name}`
      : "::s";
  return head.length <= length
    ? head + " ".repeat(length - head.length)
    : " ".repeat(length);
}

/**
 * The cuts and units of `plan`: each unit (the root, each included stretch
 * not inside a cut one) read through its probe.
 */
function readUnits(plan: FlattenPlan, customer: boolean) {
  const { text } = plan;
  const sources = (plan.sources ?? [])
    .map((source) => ({ span: source.span, internal: source.internal }))
    .sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);
  const units: Unit[] = [
    { start: 0, end: text.length, parent: -1, internal: false, headings: [] },
  ];
  const cut: Span[] = [];
  const unitOf = (at: number, end = at): number => {
    for (let u = units.length - 1; u > 0; u--) {
      const unit = units[u]!;
      if (unit.start <= at && end <= unit.end) return u;
    }
    return 0;
  };
  // Stretches outer first: one inside a cut stretch goes with it.
  const children = new Map<number, Span[]>();
  const inside = (span: Span) =>
    cut.some(([from, to]) => from <= span[0] && span[1] <= to);
  for (const source of sources) {
    const span: Span = [source.span[0], source.span[1]];
    if (inside(span)) continue;
    const parent = unitOf(span[0], span[1]);
    children.set(parent, [...(children.get(parent) ?? []), span]);
    if (customer && source.internal) {
      cut.push(span);
      continue;
    }
    units.push({
      start: span[0],
      end: span[1],
      parent,
      internal: source.internal,
      headings: [],
    });
  }
  const slotUnit = plan.slots.map((slot) =>
    inside(slot.span) ? -1 : unitOf(slot.span[0], slot.span[1]),
  );
  units.forEach((unit, u) => {
    // The unit's probe: its own text, each slot and stretch in it a directive line.
    let probe = "",
      at = unit.start;
    const holes = [
      ...(children.get(u) ?? []).map((span) => ({ span, name: "include" })),
      ...plan.slots
        .filter((_, i) => slotUnit[i] === u)
        .map((slot) => ({ span: slot.span, name: slot.directive.name })),
    ].sort((a, b) => a.span[0] - b.span[0]);
    for (const { span, name } of holes) {
      if (span[0] < at) throw new CustomerExportError("not-removable");
      probe += text.slice(at, span[0]) + directiveLine(name, span[1] - span[0]);
      at = span[1];
    }
    probe += text.slice(at, unit.end);
    const parsed = parsedFrom(probe, documentBodyStart(probe));
    unit.headings = parsed.headings.map((h) => ({
      at: unit.start + h.range[0],
      level: h.level,
    }));
    const shift = ([from, to]: Span): Span => [
      unit.start + from,
      unit.start + to,
    ];
    if (customer) cut.push(...internalRanges(parsed).map(shift));
    // The reader draws an include written `internal=true` without the
    // `:::internal` box its expansion is wrapped in.
    const box = parsed.directives[0];
    const [from, to]: Span =
      unit.internal &&
      box?.name === "internal" &&
      box.container &&
      box.range[0] === 0 &&
      box.bodyRange &&
      box.range[1] >= probe.length - 1
        ? box.bodyRange
        : [0, probe.length];
    cut.push(
      ...hiddenGuidance(probe.slice(from, to)).map(([a, b]) =>
        shift([from + a, from + b]),
      ),
    );
  });
  return { units, slotUnit, cut };
}

/**
 * The plan an export of `audience` writes out. Both audiences lose the
 * guidance the reading page hides; a customer export also loses every
 * internal part (see the module comment) and throws `CustomerExportError`
 * when they cannot be removed safely. A slot whose nearest heading above was
 * removed takes the level of the nearest heading left above it in its own
 * text. `plan` is not changed; an export that removes nothing returns it.
 */
export function exportPlan(
  plan: FlattenPlan,
  audience: ExportAudience,
): FlattenPlan {
  const customer = audience !== "internal";
  if (!validPlan(plan)) throw new CustomerExportError("not-removable");
  const { text } = plan;
  const { units, slotUnit, cut } = readUnits(plan, customer);
  plan.slots.forEach((slot, i) => {
    if (customer && internalSlot(slot) && slotUnit[i] !== -1)
      cut.push(slot.span);
  });
  const removed = merged(cut.map((span) => lineSpan(text, span)));
  const gone = (at: number) =>
    removed.some(([from, to]) => from <= at && at < to);
  if (removed.length === 0 && !customer) return plan;

  // The level a slot at `at` in unit `u` stands under once removed headings are gone.
  const levelAt = (
    u: number,
    at: number,
  ): { level: number; moved: boolean } => {
    const unit = units[u]!;
    const above = unit.headings.filter((h) => h.at < at);
    const nearest = above.at(-1);
    if (nearest && !gone(nearest.at))
      return { level: nearest.level, moved: false };
    const kept = [...above].reverse().find((h) => !gone(h.at));
    if (kept) return { level: kept.level, moved: true };
    if (unit.parent < 0) return { level: 0, moved: nearest !== undefined };
    const outer = levelAt(unit.parent, unit.start);
    return { level: outer.level, moved: outer.moved || nearest !== undefined };
  };

  const out = without(text, removed);
  let shift = 0,
    r = 0;
  const slots: FlattenSlot[] = [];
  plan.slots.forEach((slot, i) => {
    const [start, end] = slot.span;
    for (let next = removed[r]; next && next[1] <= start; next = removed[++r])
      shift += next[1] - next[0];
    const range = removed[r];
    if (range && range[0] < end) {
      // Wholly inside a removed range: gone with it; anything else is unsafe.
      if (range[0] <= start && end <= range[1]) return;
      throw new CustomerExportError("not-removable");
    }
    const placed = levelAt(slotUnit[i]!, start);
    slots.push({
      ...slot,
      span: [start - shift, end - shift],
      under: placed.moved ? placed.level : slot.under,
      directive: {
        ...slot.directive,
        attributes: { ...slot.directive.attributes },
        fragment: { ...slot.directive.fragment },
      },
      ...(slot.target ? { target: { ...slot.target } } : {}),
      ...(customer && typeof slot.body === "string"
        ? { body: customerBody(slot.body) }
        : {}),
    });
  });
  if (customer) {
    if (looksInternal(out)) throw new CustomerExportError("unread-internal");
    if (slots.some(internalSlot))
      throw new CustomerExportError("not-removable");
  }
  // Where an offset of `text` lands in `out` (inside a removed range: its start).
  const placedAt = (at: number) => {
    let before = 0;
    for (const [from, to] of removed) {
      if (to <= at) before += to - from;
      else if (from < at) return from - before;
      else break;
    }
    return at - before;
  };
  return {
    ...plan,
    text: out,
    slots,
    // The stretches left, so the plan an export returns reads the same again.
    sources: (plan.sources ?? [])
      .filter(
        ({ span }) =>
          !removed.some(([from, to]) => from <= span[0] && span[1] <= to),
      )
      .map((source) => ({
        ...source,
        span: [placedAt(source.span[0]), placedAt(source.span[1])],
      })),
  };
}

/** The plan of a customer export (`exportPlan(plan, "customer")`). */
export function customerPlan(plan: FlattenPlan): FlattenPlan {
  return exportPlan(plan, "customer");
}

/** DG-252: an image item's `src` the export can link (anything else is the note). */
const IMAGE_SOURCE = /^(?:asset:|ws\/)[A-Za-z0-9-]+$/;

/** DG-252: one `::image` item of a gallery as a Markdown picture (and its caption). */
function galleryImage(directive: Directive): string {
  const { src, alt, caption } = directive.attributes;
  if (typeof src !== "string" || !IMAGE_SOURCE.test(src))
    return FLATTEN_NOTES.unavailable;
  const picture = `![${inlineText(alt || caption || "Image")}](${src})`;
  return caption ? `${picture}\n\n*${inlineText(caption)}*` : picture;
}

const blankLine = (line: string) => /^[ \t]*\r?$/.test(line);

type Edit = { from: number; to: number; with: string };

/**
 * DG-252 (RS-20 contract §1): the plan with each gallery written as a list of
 * its figures, for the flattened Markdown export. The `:::gallery` fences go,
 * its caption becomes a bold line above the figures, every item stands as its
 * own block (a blank line between items, so a figure's text never runs into
 * the next one), and an `::image` item becomes a Markdown picture (an
 * `asset:` picture is then written as an image file like any other) with its
 * caption in italics. Diagram, story and element items stay slots: the export
 * writes them as it writes any figure. A gallery inside a list item or quote,
 * or one never closed, is left as written. Slots and sources move with the
 * text; `plan` is not changed, and a plan without a gallery is returned as is.
 */
export function galleryFigures(plan: FlattenPlan): FlattenPlan {
  const { text } = plan;
  if (!text.includes("gallery")) return plan;
  // The probe: each slot a directive line of the same length (see `readUnits`).
  let probe = "",
    at = 0;
  for (const slot of plan.slots) {
    probe +=
      text.slice(at, slot.span[0]) +
      directiveLine(slot.directive.name, slot.span[1] - slot.span[0]);
    at = slot.span[1];
  }
  probe += text.slice(at);
  const parsed = parseDocumentBody(probe, documentBodyStart(probe));
  const edits: Edit[] = [];
  for (const gallery of parsed.directives) {
    if (gallery.name !== "gallery" || !gallery.container) continue;
    if (!gallery.bodyRange || unclosed(gallery)) continue;
    const [from, to] = gallery.range;
    const [bodyFrom, bodyTo] = gallery.bodyRange;
    const lineStart = text.lastIndexOf("\n", from - 1) + 1;
    if (!blankLine(text.slice(lineStart, from))) continue;
    // A blank line between the text above and the first figure.
    const above = text.slice(0, lineStart).replace(/\r?\n$/, "");
    const lead =
      above === "" || blankLine(above.slice(above.lastIndexOf("\n") + 1))
        ? ""
        : "\n";
    const caption = gallery.attributes.caption;
    edits.push({
      from,
      to: bodyFrom,
      with: lead + (caption ? `**${inlineText(caption)}**\n\n` : ""),
    });
    const items = parsed.directives.filter(
      (d) => d !== gallery && d.range[0] >= bodyFrom && d.range[1] <= bodyTo,
    );
    items.forEach((item, i) => {
      if (item.name === "image" && !item.container)
        edits.push({
          from: item.range[0],
          to: item.range[1],
          with: galleryImage(item),
        });
      const next = items[i + 1];
      if (!next) return;
      // The line break after this item, when the next item is on the very next line.
      const lineEnd = probe.indexOf("\n", item.range[1]);
      if (lineEnd < 0 || lineEnd >= next.range[0]) return;
      if (!blankLine(probe.slice(item.range[1], lineEnd))) return;
      if (blankLine(probe.slice(lineEnd + 1, next.range[0])))
        edits.push({ from: lineEnd, to: lineEnd + 1, with: "\n\n" });
    });
    edits.push({ from: bodyTo, to, with: "" });
  }
  if (edits.length === 0) return plan;
  edits.sort((a, b) => a.from - b.from);
  // An edit that would touch a slot leaves the whole text as written.
  const touches = (edit: Edit) =>
    plan.slots.some(({ span }) => edit.from < span[1] && span[0] < edit.to);
  if (edits.some(touches)) return plan;
  let out = "";
  at = 0;
  for (const edit of edits) {
    out += text.slice(at, edit.from) + edit.with;
    at = edit.to;
  }
  out += text.slice(at);
  // Where an offset of `text` lands in `out` (inside an edit: its start).
  const placedAt = (offset: number) => {
    let moved = 0;
    for (const edit of edits) {
      if (edit.to <= offset && edit.from < offset)
        moved += edit.with.length - (edit.to - edit.from);
      else if (edit.from < offset) return edit.from + moved;
      else break;
    }
    return offset + moved;
  };
  const place = ([from, to]: Span): Span => [placedAt(from), placedAt(to)];
  return {
    ...plan,
    text: out,
    slots: plan.slots.map((slot) => ({ ...slot, span: place(slot.span) })),
    sources: (plan.sources ?? []).map((source) => ({
      ...source,
      span: place(source.span),
    })),
  };
}
