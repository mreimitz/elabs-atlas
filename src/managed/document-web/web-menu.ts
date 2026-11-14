/**
 * DG-248 (RS-20 contract §4): the Web presentation's section menu, derived from the document's
 * own headings, so every document with headings has one without anything new being written.
 *
 * The first entry is the document (`menu-title`, else `title`, else the title heading, else the
 * name the page knows) and goes to the top. A heading that is the body's first block and the only
 * heading at the chapter level is the document's title (decision 2026-10-28, contract §3): it is
 * that first entry, and the chapters start one level below it, so the menu reaches every heading
 * the contents panel lists. An included document keeps the literal levels (R10). Then one group per top-level block, in order: a heading at the chapter level
 * (contract §3, `readWebBody`) is a chapter, its sections the headings one level deeper up to
 * the next chapter; a whole-document include is a chapter named by its `title` attribute or the
 * included document's title, whose sections are that document's own chapters (its levels are
 * computed on its own body, R10; `heading=false` keeps the group). An include of a section or
 * part, a restricted or unresolved include, and anything else give no group.
 *
 * `::menu{title}` renames a heading's entry, `::menu{hide=true}` removes it and everything under
 * it (the grammar binds them, `bindMenus`). Never an entry: a heading inside a faq, hero, quote,
 * callout, feature, internal or guidance block, any heading deeper than the section level, and
 * an included document's sections. `hiddenIds` lists the ids of the host's headings left out.
 *
 * An entry points at its source: a heading by where it starts in the text (`offset`, the
 * renderer's node position), an include by its directive's offset (the drawn group's
 * `data-embed-offset`), an included chapter by its words in order inside that group.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { readFrontMatter } from "../document-front-matter";
import { readWebBody } from "./web-blocks";

/** Blocks whose headings are never menu entries (contract §4). */
const NO_ENTRIES = new Set([
  "faq",
  "hero",
  "quote",
  "callout",
  "feature",
  "internal",
  "guidance",
]);

export interface MenuSection {
  title: string;
  /** The heading's own words, without inline Markdown (`title` may be a `::menu` rename). */
  words: string;
  /** The heading's `{#id}`, or null when it has none. */
  id: string | null;
  /** Where the heading starts in the text it was read from. */
  offset: number;
}

export interface MenuGroup {
  title: string;
  /** A chapter heading's `{#id}`; null for an include or a heading without one. */
  id: string | null;
  /** The chapter heading's offset, or the include directive's. */
  offset: number;
  /** Present for a whole-document include: which include (0 for the first) it is. */
  include?: number;
  /** DG-284: a chapter heading's own words (`title` may be a `::menu` rename); absent for an include. */
  words?: string;
  sections: MenuSection[];
}

export interface MenuInclude {
  /** 0 for the first `::include` of the text, counting every include. */
  ordinal: number;
  /** The include directive's offset. */
  offset: number;
  /** The included document's own title (the group may be renamed by the include's `title`). */
  resolvedTitle: string;
  chapterLevel: number | null;
  chapters: MenuSection[];
}

export interface WebMenu {
  root: { title: string };
  chapterLevel: number | null;
  groups: MenuGroup[];
  /** The ids of the text's headings that are no entry, in document order. */
  hiddenIds: string[];
  includes: MenuInclude[];
}

/** An include the resolver could read: the included document's title and its whole text. */
export interface ResolvedInclude {
  title: string;
  text: string;
}

/** Reads an include (null: restricted, unresolved or not read): its ordinal and directive offset. */
export type IncludeResolver = (include: {
  ordinal: number;
  offset: number;
}) => ResolvedInclude | null;

interface Directive {
  name: string;
  container: boolean;
  attributes: Record<string, string>;
  range: [number, number];
  parent?: number;
}

interface Heading {
  level: number;
  text: string;
  id: string | null;
  range: [number, number];
  parent?: number;
  menu?: { title?: string; hide?: boolean };
  inFaq?: true;
}

const words = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/**
 * The chapters and sections of `text`'s own headings (no includes), and the ids left out. With
 * `titled`, a lone opening heading at the chapter level is the title: no entry, and the chapter
 * level one below it.
 */
function ownEntries(
  text: string,
  titled = false,
): {
  chapterLevel: number | null;
  title: Heading | null;
  entries: { heading: Heading; chapter: boolean }[];
  hiddenIds: string[];
  directives: Directive[];
  headings: Heading[];
} {
  const start = documentBodyStart(text);
  const { directives, headings } = parseDocumentBody(text, start) as {
    directives: Directive[];
    headings: Heading[];
  };
  let { chapterLevel } = readWebBody(text);
  const first = headings[0];
  const title =
    titled &&
    first !== undefined &&
    first.parent === undefined &&
    first.level === chapterLevel &&
    text.slice(start, first.range[0]).trim() === "" &&
    headings.filter((h) => h.parent === undefined && h.level === first.level)
      .length === 1
      ? first
      : null;
  if (title) chapterLevel = title.level + 1;
  const excluded = (parent: number | undefined) => {
    for (let at = parent; at !== undefined; at = directives[at]!.parent)
      if (NO_ENTRIES.has(directives[at]!.name)) return true;
    return false;
  };
  const entries: { heading: Heading; chapter: boolean }[] = [];
  const hiddenIds: string[] = [];
  // A hidden heading hides everything under it, down to the next heading of its level or above.
  let hiddenAbove: number | null = null;
  for (const heading of headings) {
    if (heading === title) {
      if (heading.id) hiddenIds.push(heading.id);
      continue;
    }
    if (hiddenAbove !== null && heading.level <= hiddenAbove)
      hiddenAbove = null;
    // DG-284 (owner decision Q12, 2026-10-31): a heading inside a band or columns is listed at its
    // true level, as the level count reads it (`readWebBody`); only the blocks that are never
    // entries keep theirs out.
    const chapter =
      chapterLevel !== null &&
      heading.level === chapterLevel &&
      !excluded(heading.parent);
    const listed =
      chapterLevel !== null &&
      (chapter || heading.level === chapterLevel + 1) &&
      !heading.inFaq &&
      !excluded(heading.parent) &&
      hiddenAbove === null &&
      heading.menu?.hide !== true;
    if (heading.menu?.hide === true && hiddenAbove === null)
      hiddenAbove = heading.level;
    if (listed) entries.push({ heading, chapter });
    else if (heading.id) hiddenIds.push(heading.id);
  }
  return { chapterLevel, title, entries, hiddenIds, directives, headings };
}

/** A heading's words as drawn: links, emphasis and code marks taken out. */
export function plainWords(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const entryOf = (heading: Heading): MenuSection => ({
  title: heading.menu?.title ?? plainWords(heading.text),
  words: plainWords(heading.text),
  id: heading.id,
  offset: heading.range[0],
});

/**
 * The section menu of `text` (a whole document, front matter included). `name` is the
 * document's name, the first entry's words when the front matter names neither `menu-title` nor
 * `title`; `resolve` reads its whole-document includes.
 */
export function deriveWebMenu(
  text: string,
  resolve: IncludeResolver,
  name = "",
): WebMenu {
  const front = readFrontMatter(text).value ?? {};
  const { chapterLevel, title, entries, hiddenIds, directives } = ownEntries(
    text,
    true,
  );
  const root = {
    title:
      words(front["menu-title"]) ??
      words(front.title) ??
      (title ? words(title.menu?.title ?? plainWords(title.text)) : null) ??
      words(name) ??
      "",
  };
  const includes: MenuInclude[] = [];
  // The host's chapters, its sections, and its top-level whole-document includes, in order.
  type Item =
    | { at: number; heading: Heading; chapter: boolean }
    | { at: number; include: Directive; ordinal: number };
  const items: Item[] = entries.map(({ heading, chapter }) => ({
    at: heading.range[0],
    heading,
    chapter,
  }));
  let ordinal = 0;
  for (const d of directives) {
    if (d.name !== "include" || d.container) continue;
    const at = ordinal++;
    if (d.parent !== undefined) continue;
    if (d.attributes.section !== undefined || d.attributes.part !== undefined)
      continue;
    items.push({ at: d.range[0], include: d, ordinal: at });
  }
  items.sort((a, b) => a.at - b.at);

  const groups: MenuGroup[] = [];
  let open: MenuGroup | null = null;
  for (const item of items) {
    if ("include" in item) {
      open = null;
      const read = resolve({ ordinal: item.ordinal, offset: item.at });
      if (!read) continue;
      const own = ownEntries(read.text);
      const chapters = own.entries
        .filter((entry) => entry.chapter)
        .map(({ heading }) => entryOf(heading));
      const title =
        words(item.include.attributes.title) ?? words(read.title) ?? "";
      includes.push({
        ordinal: item.ordinal,
        offset: item.at,
        resolvedTitle: words(read.title) ?? "",
        chapterLevel: own.chapterLevel,
        chapters,
      });
      groups.push({
        title,
        id: null,
        offset: item.at,
        include: item.ordinal,
        sections: chapters,
      });
    } else if (item.chapter) {
      const entry = entryOf(item.heading);
      open = { ...entry, sections: [] };
      groups.push(open);
    } else if (open) open.sections.push(entryOf(item.heading));
  }
  return { root, chapterLevel, groups, hiddenIds, includes };
}

/**
 * How many of the chapters (their widths, in order) the bar shows before "More": as many as fit
 * in `room` with `more` kept for the button when any are left over, and never more than `limit`
 * (concept §4: more than seven chapters go under "More").
 */
export function chaptersThatFit(
  widths: readonly number[],
  room: number,
  more: number,
  limit = 7,
): number {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (widths.length <= limit && total <= room) return widths.length;
  let used = more;
  let shown = 0;
  for (const width of widths) {
    if (shown === limit || used + width > room) break;
    used += width;
    shown++;
  }
  return shown;
}
