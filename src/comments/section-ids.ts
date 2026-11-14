/**
 * Owner report 2026-10-27 (document comments do nothing on the starter documents): a document
 * comment sits on a heading's `{#id}` section (`document-sections.mjs`), and a text written
 * without ids (the starter content seeded before the server gave every write its ids, an older
 * import) has no section under any heading, so no passage there could take a comment.
 *
 * For a person who may edit the draft, the page gives this module its text and the way a save
 * writes ids into it (`provideSectionIds`). Every entry point then finds its anchor in the text
 * as its next save sends it (`withSectionIds`: every heading with its id, by the save's own rule,
 * `prepareMarkdownForSave`), and the composer opens only once those ids are in the draft
 * (`writeSectionIds`), so the save before the post (`comments.beforePost`) stores them as an
 * ordinary revision, checked against the head like any save, before the comment is created.
 * Only the added ` {#id}`s differ from the text the person had. Without a source (a reader, a
 * publication) the text is used as it is and an id-less section takes no comment, as before.
 *
 * React-free; the page's text store and save path are passed in.
 */
import { documentAnchorsOf } from "../../server/managed/document-sections.mjs";

export interface SectionIdSource {
  /** The draft's text now (every editor's pending change taken in first). */
  text(): string;
  /** `text` as its save sends it: every heading with its id. */
  prepare(text: string): string;
  /** Puts `next` in the draft the way a save writes its ids back. */
  write(next: string): void;
}

let source: SectionIdSource | null = null;
/** The last text given ids: the same text keeps the same ids (they are random). */
let cache: { text: string; next: string } | null = null;

/** The page's draft, while the person may edit it. Returns the release. */
export function provideSectionIds(given: SectionIdSource): () => void {
  source = given;
  cache = null;
  return () => {
    if (source !== given) return;
    source = null;
    cache = null;
  };
}

/** Whether a draft is given (the person may edit it). */
export function hasSectionIds(): boolean {
  return source !== null;
}

/**
 * `text` with every heading's id, as its next save sends it, the same for the same text; `text`
 * itself without a draft or when `text` is not the draft's.
 */
export function withSectionIds(text: string): string {
  const given = source;
  if (!given) return text;
  if (cache?.text === text) return cache.next;
  let current: string;
  try {
    current = given.text();
  } catch {
    return text;
  }
  if (current !== text) return text;
  cache = { text, next: given.prepare(text) };
  return cache.next;
}

/** The draft's text now and that text with every heading's id; null without a draft. */
export function draftSectionIds(): { text: string; next: string } | null {
  const given = source;
  if (!given) return null;
  let text: string;
  try {
    text = given.text();
  } catch {
    return null;
  }
  return { text, next: withSectionIds(text) };
}

/**
 * DG-254: puts `withSectionIds(text)` (every heading with its id) in the draft, the way a save
 * writes its ids back, when the draft is still `text`. True when the draft now holds them.
 */
export function writeAllSectionIds(text: string): boolean {
  const given = source;
  const next = cache?.text === text ? cache.next : null;
  if (!given || next === null) return false;
  try {
    if (given.text() !== text) return false;
    if (next !== text) given.write(next);
  } catch {
    return false;
  }
  return true;
}

/**
 * Before a composer opens on section `blockId` of `withSectionIds(text)`: true when `text` has
 * that section already, or once the ids that give it one are in the draft; false when they
 * cannot be (no draft, or the draft is no longer `text`).
 */
export function writeSectionIds(text: string, blockId: string): boolean {
  if (documentAnchorsOf(text).has(blockId)) return true;
  const given = source;
  const next = cache?.text === text ? cache.next : null;
  if (!given || next === null || !documentAnchorsOf(next).has(blockId))
    return false;
  try {
    if (given.text() !== text) return false;
    given.write(next);
  } catch {
    return false;
  }
  return true;
}
