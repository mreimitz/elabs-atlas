/**
 * DG-377 (RS-33 contract 4 section 4): the include heading rules of the Web view. Fixture:
 * `tests/fixtures/document-reader/archetypes/include-headings.md` and
 * `include-headings.expected.json`.
 *
 * - M1, every archetype: a whole-document include that stands directly under a heading (no block
 *   between) does not draw the included document's title: the host heading names it. This is
 *   `heading=false` applied automatically (`m1DropsTitle`); an author's explicit `heading=true`
 *   wins, and a written `heading=false` is the author's own, not M1's.
 * - M2, hub only: a heading whose words are one of the design's directory labels
 *   (`DIRECTORY_LABELS`) and whose section is exactly one directory block is not drawn
 *   (`m2Dropped`).
 * - A dropped heading keeps its id as an anchor on the block that follows it, and leaves the
 *   outline.
 *
 * Levels follow the include expansion (`server/managed/document-includes.mjs`): a whole
 * document's title at `under + 1`, its chapters one level further; without a title its chapters at
 * `under + 1`. The Web presentation draws level n as h(n + 1) (`headingBase` 2).
 */
import { includeTitle } from "../../../server/managed/document-includes.mjs";
import type { Archetype } from "./archetype";
import { headingWords } from "./hub-model";
import { readWebBody, type WebBlock } from "./web-blocks";

/** The design's directory labels: a heading with these words over one directory is a label. */
export const DIRECTORY_LABELS: readonly string[] = Object.freeze([
  "Files",
  "Documents",
  "Contents",
  "Index",
]);

const LABELS = new Set(DIRECTORY_LABELS.map((label) => label.toLowerCase()));

/** A heading that M2 drops: where it starts in its text, its id and words. */
export interface DroppedHeading {
  offset: number;
  id: string | null;
  text: string;
  rule: "M1" | "M2";
}

const idOf = (block: WebBlock) =>
  block.id.startsWith("heading ") ? block.id.slice("heading ".length) : null;

const isWhole = (attributes: Record<string, string>) =>
  attributes.section === undefined && attributes.part === undefined;

/**
 * Directives that draw nothing on the page, so they are no block between a heading and an
 * include: `::menu` renames or hides the heading above it in the menu only.
 */
const DRAWS_NOTHING = new Set(["menu"]);

/**
 * The heading `list[at]` stands right after, passing over blocks that draw nothing, or null when
 * a drawn block (or nothing) stands before it.
 */
function headingBefore(list: readonly WebBlock[], at: number): WebBlock | null {
  for (let i = at - 1; i >= 0; i--) {
    const block = list[i]!;
    if (block.role === "heading") return block;
    if (!DRAWS_NOTHING.has(block.role)) return null;
  }
  return null;
}

/**
 * M1: whether the include `block` (a child of `siblings`) loses its title: a whole-document
 * include right after a heading (only blocks that draw nothing, a `::menu`, between), without an
 * explicit `heading=true`.
 */
export function m1DropsTitle(
  block: WebBlock,
  siblings: readonly WebBlock[],
): boolean {
  if (block.role !== "include" || !isWhole(block.attributes)) return false;
  if (block.attributes.heading !== undefined) return false;
  return headingBefore(siblings, siblings.indexOf(block)) !== null;
}

/**
 * M1 for the include whose directive starts at `offset` in `text`: the attributes it is drawn
 * with in the Web view (`heading: "false"` added when M1 applies), or its own when it does not.
 */
export function webIncludeAttributes(
  text: string,
  offset: number,
  attributes: Record<string, string>,
): Record<string, string> {
  return underHeading(text).m1.has(offset)
    ? { ...attributes, heading: "false" }
    : attributes;
}

/**
 * Where the heading starts that the whole-document include at `offset` in `text` stands right
 * after (no block between), whatever its `heading` attribute says, or null when it stands after
 * none.
 */
export function hostHeadingOffset(text: string, offset: number): number | null {
  return underHeading(text).hosts.get(offset) ?? null;
}

/**
 * The whole-document includes of `text` that stand right after a heading, by where each starts:
 * where that heading starts (`hosts`), and those M1 applies to (`m1`). The last text's answer is
 * kept: every include of a page asks for the same text, once per change of it.
 */
interface UnderHeading {
  hosts: ReadonlyMap<number, number>;
  m1: ReadonlySet<number>;
}
let lastUnder: { text: string; found: UnderHeading } | null = null;
function underHeading(text: string): UnderHeading {
  if (lastUnder?.text === text) return lastUnder.found;
  const hosts = new Map<number, number>();
  const m1 = new Set<number>();
  const visit = (list: readonly WebBlock[]) => {
    list.forEach((block, at) => {
      const host =
        block.role === "include" && isWhole(block.attributes)
          ? headingBefore(list, at)
          : null;
      if (host) hosts.set(block.offset, host.offset);
      if (m1DropsTitle(block, list)) m1.add(block.offset);
      visit(block.children);
    });
  };
  visit(readWebBody(text).blocks);
  const found = { hosts, m1 };
  lastUnder = { text, found };
  return found;
}

/**
 * M2: the headings of `text` (a whole document or an included one, as drawn) that are a
 * directory label over exactly one directory block. Only a hub drops them.
 */
export function m2Dropped(
  text: string,
  archetype: Archetype,
): DroppedHeading[] {
  if (archetype !== "hub") return [];
  const out: DroppedHeading[] = [];
  const visit = (list: readonly WebBlock[]) => {
    list.forEach((block, i) => {
      if (block.role === "heading") {
        const words = headingWords(text, block.offset);
        if (LABELS.has(words.toLowerCase())) {
          const level = block.facts.level ?? 1;
          const section: WebBlock[] = [];
          for (const next of list.slice(i + 1)) {
            if (next.role === "heading" && (next.facts.level ?? 1) <= level)
              break;
            section.push(next);
          }
          if (section.length === 1 && section[0]!.marks.includes("directory"))
            out.push({
              offset: block.offset,
              id: idOf(block),
              text: words,
              rule: "M2",
            });
        }
      }
      visit(block.children);
    });
  };
  visit(readWebBody(text).blocks);
  return out;
}

/** One included document as the include rules read it. */
export interface IncludedText {
  /** The included document's title. */
  title: string;
  /** Its text, as cut for the include. */
  text: string;
}

/** A heading of the drawn page, in order, with the rule that drops it, if any. */
export interface PageHeading {
  text: string;
  /** Its level on the page (the host's `#` is 1). */
  level: number;
  /** The element the Web presentation draws it as. */
  element: string;
  id: string | null;
  /** Null when it is drawn. */
  dropped: "M1" | "M2" | null;
  /** Where it comes from: the host text, or the reference of the include it stands in. */
  source: string | null;
  /** `title`: an include's title heading; `heading`: a heading of a text. */
  of: "title" | "heading";
}

const element = (level: number) => `h${Math.min(6, level + 1)}`;

/**
 * The headings of `text` with its includes expanded, in order (the page "today" is every one of
 * them), each with the rule that drops it. `includes` maps an include's `ref` to the document it
 * reads; an include it does not hold draws nothing here.
 */
export function pageHeadings(
  text: string,
  includes: Readonly<Record<string, IncludedText>>,
  archetype: Archetype,
): PageHeading[] {
  const out: PageHeading[] = [];
  const hostDropped = new Map(
    m2Dropped(text, archetype).map((d) => [d.offset, d]),
  );
  const visit = (list: readonly WebBlock[], under: { level: number }) => {
    for (const block of list) {
      if (block.role === "heading") {
        const level = block.facts.level ?? 1;
        under.level = level;
        out.push({
          text: headingWords(text, block.offset),
          level,
          element: element(level),
          id: idOf(block),
          dropped: hostDropped.has(block.offset) ? "M2" : null,
          source: null,
          of: "heading",
        });
        continue;
      }
      if (block.role === "include") {
        const ref = block.attributes.ref;
        const included = ref ? includes[ref] : undefined;
        if (included) included_(block, list, included, ref!, under.level);
        continue;
      }
      visit(block.children, { ...under });
    }
  };
  const included_ = (
    block: WebBlock,
    siblings: readonly WebBlock[],
    included: IncludedText,
    ref: string,
    under: number,
  ) => {
    const whole = isWhole(block.attributes);
    const title = whole ? includeTitle(block.attributes, included.title) : null;
    const m1 = m1DropsTitle(block, siblings);
    if (title !== null)
      out.push({
        text: title,
        level: under + 1,
        element: element(under + 1),
        id: null,
        dropped: m1 ? "M1" : null,
        source: ref,
        of: "title",
      });
    const drawnTitle = title !== null && !m1;
    const body = readWebBody(included.text);
    const top = body.chapterLevel ?? 1;
    const shift = (drawnTitle ? under + 2 : under + 1) - top;
    const dropped = new Map(
      m2Dropped(included.text, archetype).map((d) => [d.offset, d]),
    );
    const walk = (list: readonly WebBlock[]) => {
      for (const inner of list) {
        if (inner.role === "heading") {
          const level = (inner.facts.level ?? 1) + shift;
          out.push({
            text: headingWords(included.text, inner.offset),
            level,
            element: element(level),
            id: idOf(inner),
            dropped: dropped.has(inner.offset) ? "M2" : null,
            source: ref,
            of: "heading",
          });
        }
        walk(inner.children);
      }
    };
    walk(body.blocks);
  };
  visit(readWebBody(text).blocks, { level: 0 });
  return out;
}

/**
 * The host headings of `text` the Web view does not draw (M2), by where each starts in the text:
 * the outline leaves these out, and the block that follows each carries its anchor.
 */
export function droppedHeadingOffsets(
  text: string,
  archetype: Archetype,
): ReadonlySet<number> {
  return new Set(m2Dropped(text, archetype).map((d) => d.offset));
}
