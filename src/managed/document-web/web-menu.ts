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
 * DG-377 (RS-33 contract 4 section 4): given the page's archetype, a heading the Web view does not
 * draw (M2 in a hub: a directory label over exactly one directory block, `droppedHeadingOffsets`)
 * is no entry either, the host's or an included document's; its id stays in the page as the
 * anchor of the block after it, and is listed in `hiddenIds` like any heading left out. Without an
 * archetype (the Pages view's contents panel) nothing is dropped.
 *
 * The Web outline lists only what the page draws. An include whose title the Web view does not
 * draw (M1 right under a heading, an explicit `heading=true` winning, or a written
 * `heading=false`, `webIncludeAttributes`) lists no title of its own:
 * - right under a chapter heading (`hostHeadingOffset`), the include stays one chapter
 *   (contract 3: an included document is a chapter), named by that heading's entry (`host`: its
 *   words, id and offset), which is no separate entry; its sections are the included document's
 *   (without an opening heading that is its title, which is not drawn there: `droppedOpener`);
 * - else its chapters are drawn one level under the nearest heading above it (the include
 *   expansion's `under`) and are listed by the menu's depth rule: at the chapter level each is a
 *   chapter (`inner`), one deeper each is a section of the chapter heading above it (`within`)
 *   while that chapter is the last listed (an earlier include's chapter after it: none is), deeper
 *   or under a hidden heading none is. The host's sections after such an include are drawn under
 *   its last chapter and are listed there (`own`).
 * Without an archetype every include keeps its title chapter, as before.
 *
 * An entry points at its source: a heading by where it starts in the text (`offset`, the
 * renderer's node position), an include by its directive's offset (the drawn group's
 * `data-embed-offset`), an included chapter by its words in order inside that group.
 */
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { droppedOpener } from "../../../server/managed/document-includes.mjs";
import { readFrontMatter } from "../document-front-matter";
import type { Archetype } from "./archetype";
import {
  droppedHeadingOffsets,
  hostHeadingOffset,
  webIncludeAttributes,
} from "./include-headings";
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
  /**
   * DG-377: an included document's heading listed under a host chapter (its include draws no
   * title): the offset of that include's directive, whose drawn group holds the heading.
   */
  within?: number;
  /**
   * DG-377: a heading of the shown text itself listed under an included chapter (`inner`): it
   * follows the untitled include whose last chapter it is drawn under, and is found by `offset`.
   */
  own?: true;
}

export interface MenuGroup {
  title: string;
  /** A chapter heading's `{#id}`; null for an include or a heading without one. */
  id: string | null;
  /** The chapter heading's offset, or the include directive's. */
  offset: number;
  /** Present for a whole-document include: which include (0 for the first) it is. */
  include?: number;
  /**
   * DG-284: a chapter heading's own words (`title` may be a `::menu` rename); absent for an
   * include, except one named by its host heading (`host`), which carries that heading's.
   */
  words?: string;
  /**
   * DG-377 (M1): for an include right under a heading, given an archetype: that host heading's
   * entry, which names the chapter (its `title`, `words` and `id` are the heading's) and is where
   * the chapter's stop goes. The chapter's own `offset` stays the include directive's.
   */
  host?: MenuSection;
  /**
   * DG-377: the chapter is a chapter of the included document (its include draws no title and
   * stands at the chapter level): its `title`, `words` and `id` are that heading's.
   */
  inner?: true;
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
  archetype: Archetype | null = null,
): {
  chapterLevel: number | null;
  title: Heading | null;
  entries: { heading: Heading; chapter: boolean }[];
  hiddenIds: string[];
  directives: Directive[];
  headings: Heading[];
  /** The headings a `::menu{hide=true}` hides (itself and every one under it), by offset. */
  hiddenScope: Set<number>;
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
  const hiddenScope = new Set<number>();
  // A hidden heading hides everything under it, down to the next heading of its level or above.
  let hiddenAbove: number | null = null;
  const dropped = archetype
    ? droppedHeadingOffsets(text, archetype)
    : new Set<number>();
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
    // DG-377: a heading the Web view drops (M2) takes part in the `::menu{hide=true}` scopes as in
    // every other view (it ends one of its level, is in the one above it, hides with its own);
    // it is only no entry.
    const listed =
      !dropped.has(heading.range[0]) &&
      chapterLevel !== null &&
      (chapter || heading.level === chapterLevel + 1) &&
      !heading.inFaq &&
      !excluded(heading.parent) &&
      hiddenAbove === null &&
      heading.menu?.hide !== true;
    if (heading.menu?.hide === true && hiddenAbove === null)
      hiddenAbove = heading.level;
    if (hiddenAbove !== null) hiddenScope.add(heading.range[0]);
    if (listed) entries.push({ heading, chapter });
    else if (heading.id) hiddenIds.push(heading.id);
  }
  return {
    chapterLevel,
    title,
    entries,
    hiddenIds,
    directives,
    headings,
    hiddenScope,
  };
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
 * The entry of the chapter heading that names the untitled include starting at `at` in `text`,
 * taken out of `groups` (it is no separate entry): the last chapter, while it has no section yet,
 * when the include stands right after it. Null otherwise (a section, the title, a hidden or too
 * deep heading names it, or none does): the menu's depth rule then places its chapters.
 */
function hostEntry(
  groups: MenuGroup[],
  text: string,
  at: number,
): MenuSection | null {
  const offset = hostHeadingOffset(text, at);
  const last = groups.at(-1);
  if (offset === null || !last || last.include !== undefined) return null;
  if (last.offset === offset && last.sections.length === 0) {
    groups.pop();
    return {
      title: last.title,
      words: last.words ?? last.title,
      id: last.id,
      offset: last.offset,
    };
  }
  return null;
}

/**
 * The section menu of `text` (a whole document, front matter included). `name` is the
 * document's name, the first entry's words when the front matter names neither `menu-title` nor
 * `title`; `resolve` reads its whole-document includes. `archetype`: the Web view's (DG-377), whose
 * dropped headings are no entries; absent, none is dropped.
 */
export function deriveWebMenu(
  text: string,
  resolve: IncludeResolver,
  name = "",
  archetype: Archetype | null = null,
): WebMenu {
  const front = readFrontMatter(text).value ?? {};
  const {
    chapterLevel,
    title,
    entries,
    hiddenIds,
    directives,
    headings,
    hiddenScope,
  } = ownEntries(text, true, archetype);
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
  /**
   * An untitled include not named by a chapter heading: its chapters at the level the include
   * expansion draws them (one under the nearest heading above the directive), by the depth rule.
   */
  const placeUntitled = (
    at: number,
    ordinal: number,
    inner: { heading: Heading; chapter: boolean }[],
  ) => {
    const above = headings.filter((h) => h.range[0] < at).at(-1);
    if (above && hiddenScope.has(above.range[0])) return;
    const level = (above?.level ?? 0) + 1;
    if (chapterLevel === null || level <= chapterLevel) {
      let current: MenuGroup | null = null;
      for (const { heading, chapter } of inner) {
        const entry = entryOf(heading);
        if (chapter) {
          current = {
            title: entry.title,
            id: entry.id,
            offset: at,
            include: ordinal,
            words: entry.words,
            inner: true,
            sections: [],
          };
          groups.push(current);
        } else current?.sections.push(entry);
      }
      // The host's sections after the include are drawn under its last chapter.
      open = current;
    } else if (level === chapterLevel + 1) {
      // Sections of the chapter heading above, only while its group is the last listed (an
      // earlier include's chapter in between is not theirs; listing them before it would leave
      // reading order).
      const last = groups.at(-1);
      const named =
        last?.include === undefined ? last?.offset : last.host?.offset;
      if (!last || above === undefined || named !== above.range[0]) return;
      for (const { heading, chapter } of inner)
        if (chapter) last.sections.push({ ...entryOf(heading), within: at });
    }
  };
  for (const item of items) {
    if ("include" in item) {
      const read = resolve({ ordinal: item.ordinal, offset: item.at });
      if (!read) {
        open = null;
        continue;
      }
      const title =
        words(item.include.attributes.title) ?? words(read.title) ?? "";
      // DG-377: the Web view draws this include's title or not.
      const untitled =
        archetype !== null &&
        webIncludeAttributes(text, item.at, item.include.attributes).heading ===
          "false";
      // DG-377 M1: right under a heading, an untitled include draws no opening heading that is
      // its title either (`droppedOpener`, as `cutIncluded` cuts it), so it lists none.
      const opener =
        untitled && hostHeadingOffset(text, item.at) !== null
          ? droppedOpener(read.text, [
              item.include.attributes.title,
              read.title,
            ])
          : null;
      const own = ownEntries(
        opener
          ? read.text.slice(0, opener.range[0]) +
              read.text.slice(opener.range[1])
          : read.text,
        false,
        archetype,
      );
      const chapters = own.entries
        .filter((entry) => entry.chapter)
        .map(({ heading }) => entryOf(heading));
      const host = untitled ? hostEntry(groups, text, item.at) : null;
      includes.push({
        ordinal: item.ordinal,
        offset: item.at,
        resolvedTitle: words(read.title) ?? "",
        chapterLevel: own.chapterLevel,
        chapters,
      });
      if (untitled && !host) {
        placeUntitled(item.at, item.ordinal, own.entries);
        continue;
      }
      open = null;
      groups.push(
        host
          ? {
              title: host.title,
              id: host.id,
              offset: item.at,
              include: item.ordinal,
              words: host.words,
              host,
              sections: chapters,
            }
          : {
              title,
              id: null,
              offset: item.at,
              include: item.ordinal,
              sections: chapters,
            },
      );
    } else if (item.chapter) {
      const entry = entryOf(item.heading);
      open = { ...entry, sections: [] };
      groups.push(open);
    } else if (open)
      open.sections.push(
        open.inner
          ? { ...entryOf(item.heading), own: true }
          : entryOf(item.heading),
      );
  }
  return { root, chapterLevel, groups, hiddenIds, includes };
}
