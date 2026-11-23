/**
 * DG-365 (RS-32 plan section 3.1, operations contract section 3 "Type into an empty region's
 * placeholder"): the two region operations the slide editor needs that the slide table does not
 * have. `setSlot` refuses a named region the slide does not open yet (`unknown-slot`), so a
 * person typing into the placeholder of an empty `cta` region, or taking the text a layout change
 * left without a place into a region of the new layout, had no operation to say it.
 *
 * - `addRegion { slideId, region, body }` opens `::slot{name=region}` on the slide, after its last
 *   line of content and before its speaker notes, with `body` under it.
 * - `moveRegion { slideId, from, to }` moves a region's content into another region of the same
 *   slide (the remedy a layout change offers): the source region's lines go, its body is appended
 *   to the target region (opened with `addRegion` when the slide has none).
 *
 * Same contract as the other tables: text in, text out, a splice scoped to the lines it names,
 * every other byte kept (comments, line endings, the trailing newline), a typed refusal and no
 * partial change otherwise. The body is written by the source-edit engine (`setSlotText`,
 * `appendSlotText`), so its rules for block values hold here too. Pure TypeScript, React free.
 *
 * Not registered in the dispatch here: the lead registers it in the dispatch, `story` (verb write), the
 * guide, the docs and the skill (DG-365 report).
 */
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import type { PresentationSourceSlide } from "../../../server/managed/story-source.mjs";
import {
  appendSlotText,
  readSlotText,
  setSlotText,
  type SlideEditResult,
} from "../../story/slide-source-edit";
import type { SlideOpRefusal, SlideOpResult } from "./slide-ops";

export interface AddRegionArgs {
  slideId: string;
  /** A layout region name (`::slot{name=…}`), not `title` or `subtitle`. */
  region: string;
  /** Markdown blocks, as `setSlot` takes them for a region. */
  body: string;
}

export interface MoveRegionArgs {
  slideId: string;
  /** The region whose content moves: a `::slot` name, or null for the default region. */
  from: string | null;
  /** The region it moves into: a `::slot` name, or null for the default region. */
  to: string | null;
}

export type RegionOperation =
  | ({ op: "addRegion" } & AddRegionArgs)
  | ({ op: "moveRegion" } & MoveRegionArgs);

const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const HEADINGS = new Set(["title", "subtitle"]);

function refuse(
  reason: SlideOpRefusal["reason"],
  message: string,
  line?: number,
): SlideOpRefusal {
  return line === undefined
    ? { ok: false, reason, message }
    : { ok: false, reason, message, line };
}

function eolOf(text: string): string {
  const lf = text.indexOf("\n");
  return lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
}

/** The span of `after` that differs from `before`, or null when they are equal. */
function changedSpan(before: string, after: string) {
  if (before === after) return null;
  let from = 0;
  while (
    from < before.length &&
    from < after.length &&
    before[from] === after[from]
  )
    from++;
  let tail = 0;
  while (
    tail < before.length - from &&
    tail < after.length - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  return { from, to: after.length - tail };
}

function slideOf(
  text: string,
  slideId: unknown,
):
  | { slide: PresentationSourceSlide; next: PresentationSourceSlide | null }
  | SlideOpRefusal {
  if (typeof text !== "string")
    return refuse("invalid-value", "A story source must be a string.");
  const slides = parsePresentation(text).slides;
  const found = slides.filter(
    (s) => typeof slideId === "string" && s.attributes.id === slideId,
  );
  if (found.length > 1)
    return refuse(
      "duplicate-id",
      `${found.length} slides have the id ${String(slideId)}; fix the duplicate first.`,
      found[1]!.line,
    );
  if (!found.length)
    return refuse("unknown-id", `The story has no slide ${String(slideId)}.`);
  const slide = found[0]!;
  return { slide, next: slides[slides.indexOf(slide) + 1] ?? null };
}

function fromEdit(
  result: Exclude<SlideEditResult, { ok: true }>,
): SlideOpRefusal {
  const { reason, message, line } = result;
  const mapped: SlideOpRefusal["reason"] =
    reason === "unknown-slide" || reason === "unknown-slot"
      ? "unknown-id"
      : reason === "ambiguous-slot" || reason === "duplicate-slide"
        ? "duplicate-id"
        : reason === "fixed-chrome"
          ? "fixed-chrome"
          : "invalid-value";
  return refuse(mapped, message, line);
}

interface Line {
  start: number;
  end: number;
  text: string;
}

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (;;) {
    const lf = text.indexOf("\n", start);
    const stop = lf === -1 ? text.length : lf;
    const end = stop > start && text[stop - 1] === "\r" ? stop - 1 : stop;
    lines.push({ start, end, text: text.slice(start, end) });
    if (lf === -1) return lines;
    start = lf + 1;
  }
}

/** The 0-based line after which a new region opens: the last content line before the notes. */
function insertAfter(
  lines: Line[],
  slide: PresentationSourceSlide,
  next: PresentationSourceSlide | null,
): number {
  const header = slide.line - 1;
  const stop = slide.notes
    ? slide.notes.line - 1
    : next
      ? next.line - 1
      : lines.length;
  let last = header;
  for (let index = header + 1; index < stop; index++)
    if (lines[index]!.text.trim()) last = index;
  return last;
}

function namesOf(slide: PresentationSourceSlide): string[] {
  return slide.regions.flatMap((r) => (r.explicit && r.name ? [r.name] : []));
}

/** Opens `::slot{name=region}` on slide `slideId` with `body` under it. */
export function addRegion(text: string, args: AddRegionArgs): SlideOpResult {
  const found = slideOf(text, args?.slideId);
  if ("ok" in found) return found;
  const { slide, next } = found;
  if (typeof args.region !== "string" || !NAME.test(args.region))
    return refuse(
      "invalid-value",
      `"${String(args.region)}" is not a region name.`,
    );
  if (HEADINGS.has(args.region))
    return refuse(
      "invalid-value",
      `The ${args.region} is a heading; set it with setSlot.`,
    );
  if (typeof args.body !== "string" || !args.body.trim())
    return refuse("invalid-value", "body is the region's text, not empty.");
  if (namesOf(slide).includes(args.region))
    return refuse(
      "duplicate-id",
      `Slide ${args.slideId} already has region ${args.region}; set it with setSlot.`,
    );
  const eol = eolOf(text);
  const lines = linesOf(text);
  const after = insertAfter(lines, slide, next);
  const at = lines[after]!.end;
  const marker = `::slot{name=${args.region}}`;
  // A blank line, the marker; the body is written by the engine, which checks it.
  // Under the header directly; after content, one blank line between.
  const gap = after === slide.line - 1 ? eol : `${eol}${eol}`;
  const opened = `${text.slice(0, at)}${gap}${marker}${text.slice(at)}`;
  const written = setSlotText(
    opened,
    args.slideId,
    { region: args.region },
    args.body,
  );
  if (!written.ok) return fromEdit(written);
  return {
    ok: true,
    text: written.text,
    changed: changedSpan(text, written.text),
    preview: `Slide ${args.slideId}: region ${args.region} added.`,
  };
}

const regionWord = (region: string | null) =>
  region === null ? "the default region" : `region ${region}`;

/** Moves the content of region `from` into region `to` of slide `slideId`. */
export function moveRegion(text: string, args: MoveRegionArgs): SlideOpResult {
  const found = slideOf(text, args?.slideId);
  if ("ok" in found) return found;
  const { slide } = found;
  for (const key of ["from", "to"] as const) {
    const value = args[key];
    if (
      value !== null &&
      (typeof value !== "string" || !NAME.test(value) || HEADINGS.has(value))
    )
      return refuse(
        "invalid-value",
        `${key} is a region name, or null for the default region.`,
      );
  }
  if (args.from === args.to)
    return refuse("invalid-value", "from and to name the same region.");
  const read = readSlotText(text, args.slideId, { region: args.from });
  if (!read.ok) return fromEdit(read);
  if (!read.value.trim())
    return refuse(
      "invalid-value",
      `${regionWord(args.from)} of slide ${args.slideId} holds nothing to move.`,
    );
  // 1. Cut the source region's lines: a named one from its `::slot` line, the default one from
  // its first line of content, to its last line of content.
  const lines = linesOf(text);
  const header = slide.line - 1;
  const stop = found.next ? found.next.line - 1 : lines.length;
  let first: number;
  if (args.from !== null)
    first =
      slide.regions.find((r) => r.explicit && r.name === args.from)!.line - 1;
  else {
    first =
      Math.max(
        header,
        (slide.title?.line ?? 0) - 1,
        (slide.subtitle?.line ?? 0) - 1,
      ) + 1;
    while (first < stop && !lines[first]!.text.trim()) first++;
  }
  let last = first;
  for (let index = first; index < stop; index++) {
    if (index > first && /^::(slot\{|notes\s*$)/.test(lines[index]!.text))
      break;
    if (lines[index]!.text.trim()) last = index;
  }
  // The blank lines after the cut go when content follows in the slide (its line break stays
  // the separator before it); otherwise the blank lines before the cut go.
  let after = last + 1;
  while (after < stop && !lines[after]!.text.trim()) after++;
  let current: string;
  if (after < stop)
    current =
      text.slice(0, lines[first]!.start) + text.slice(lines[after]!.start);
  else {
    let previous = first - 1;
    while (previous > header && !lines[previous]!.text.trim()) previous--;
    current =
      text.slice(0, lines[previous]!.end) + text.slice(lines[last]!.end);
  }
  // 2. Append to the target region, opening it when the slide has none.
  const target = parsePresentation(current).slides.find(
    (s) => s.attributes.id === args.slideId,
  )!;
  const exists = args.to === null || namesOf(target).includes(args.to);
  const moved = exists
    ? appendSlotText(current, args.slideId, args.to, read.value)
    : null;
  if (moved && !moved.ok) return fromEdit(moved);
  let result: string;
  if (moved) result = moved.text;
  else {
    const added = addRegion(current, {
      slideId: args.slideId,
      region: args.to!,
      body: read.value,
    });
    if (!added.ok) return added;
    result = added.text;
  }
  return {
    ok: true,
    text: result,
    changed: changedSpan(text, result),
    preview: `Slide ${args.slideId}: ${regionWord(args.from)} moved into ${regionWord(args.to)}.`,
  };
}

/** The table the lead registers in the dispatch (DG-365). */
export const REGION_OPERATIONS: Readonly<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table dispatches validated objects, as the other tables do
  Record<string, (text: string, args: any) => SlideOpResult>
> = Object.freeze({ addRegion, moveRegion });

/** The names `REGION_OPERATIONS` holds. */
export const REGION_OPERATION_NAMES = Object.freeze(
  Object.keys(REGION_OPERATIONS),
);
