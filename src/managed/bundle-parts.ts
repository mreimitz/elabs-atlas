/**
 * DG-146 step 6: the parts list of a research bundle and the page address that names a part or
 * a chapter (owner decision of 2026-10-16, "How parts are shown"). Pure: no React, no DOM.
 *
 * A bundle is a research document (front matter `kind: research`, `isResearchDocument`) whose text
 * has at least one part (`::part{path=…}` lines, `server/managed/document-references.mjs`); in any
 * other document the parser finds no part. A bundle's entries are the topic and each part in reading
 * order (`bundlePartsInReadingOrder`, the one order DG-141 uses too); each entry carries its title
 * (the front matter's `title` when it is readable text, else the part's last path segment), the
 * range the preview shows (the topic from the start of the text, a part from after its front
 * matter: never its marker or front matter) and its chapters (the headings inside that range
 * only, nested by level). `bundleTree` groups entries like folders: the topic first, then each
 * path segment a folder, a folder without a part of its own just a folder.
 *
 * The address grammar is the document link's (`parseDocumentLink` / `formatDocumentLink` of
 * `server/managed/research-bundle.mjs`): `&part=<path>`, `&part=<path>/section:<id>` and
 * `&section=<id>` are its `#part:` and `#section:` fragments with `=` after the name. A malformed
 * value names nothing.
 */
import {
  documentBodyStart,
  isResearchDocument,
  parseDocumentBody,
  type Heading,
  type ParsedDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  bundlePartsInReadingOrder,
  formatDocumentLink,
  parseDocumentLink,
} from "../../server/managed/research-bundle.mjs";
import { readFrontMatter, readYamlValue } from "./document-front-matter";

/** How the compare view marks a part (DG-146 step 7). */
export type BundlePartMark = "added" | "removed" | "changed";

/** One chapter: a heading inside one entry's shown range. */
export interface BundleChapter {
  /** The heading's start in the text: its identity in the list. */
  offset: number;
  /** The heading's 1-based line in the text: where the preview finds it. */
  line: number;
  level: number;
  /** The heading's words, on one line. */
  text: string;
  /** Its `{#id}`, or null: a chapter without an id is listed and scrolls but has no address. */
  id: string | null;
  /**
   * Its place in its entry's heading tree (`0`, `0.1`, …): its identity in the list, which
   * typing above it does not change (its offset and line do).
   */
  key: string;
  children: BundleChapter[];
}

/** The topic (`path` null) or one part. */
export interface BundleEntry {
  path: string | null;
  /** The front matter's `title` when it is readable text; else the part's last path segment. */
  title: string | null;
  /** What the preview shows: the topic from 0, a part from after its front matter. */
  start: number;
  end: number;
  chapters: BundleChapter[];
}

/** What a page shows: a part (or the topic), and a chapter in it. */
export interface BundlePlace {
  part?: string;
  section?: string;
}

/** What a pick in the list names: an entry, and a chapter of it. */
export interface BundlePick {
  part: string | null;
  chapter?: { offset: number; line: number; id: string | null; key: string };
}

/**
 * Whether `text` may hold a part at all (a fast test before a parse): a research document that
 * holds `::part`, by the parser's own rule.
 */
export function mayHoldParts(text: string): boolean {
  return text.includes("::part") && isResearchDocument(text);
}

/** The text parsed once, for the entries and the preview. */
export function parseBundleText(text: string): ParsedDocumentBody {
  return parseDocumentBody(text, documentBodyStart(text));
}

const lineStarts = (text: string): number[] => {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  return starts;
};

/** The 1-based line of `offset` (binary search over the line starts). */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** A heading the page draws as a heading of the document (not inside an embed's body). */
function drawnHeading(heading: Heading, parsed: ParsedDocumentBody): boolean {
  let parent = heading.parent;
  while (parent !== undefined) {
    const directive = parsed.directives[parent];
    if (!directive || directive.name !== "internal") return false;
    parent = directive.parent;
  }
  return true;
}

/** Headings, in text order, nested by level; each keyed by its place in the tree. */
function nest(chapters: readonly Omit<BundleChapter, "children" | "key">[]) {
  const roots: BundleChapter[] = [];
  const stack: BundleChapter[] = [];
  for (const flat of chapters) {
    while (stack.length && stack[stack.length - 1]!.level >= flat.level)
      stack.pop();
    const parent = stack[stack.length - 1];
    const siblings = parent?.children ?? roots;
    const key = `${parent ? `${parent.key}.` : ""}${siblings.length}`;
    const chapter: BundleChapter = { ...flat, key, children: [] };
    siblings.push(chapter);
    stack.push(chapter);
  }
  return roots;
}

/** The chapter of `entry` at `key` (its place in the heading tree), or null. */
export function chapterAt(
  entry: Pick<BundleEntry, "chapters">,
  key: string,
): BundleChapter | null {
  for (const chapter of allChapters(entry.chapters))
    if (chapter.key === key) return chapter;
  return null;
}

/**
 * Part titles by front-matter YAML text, so typing in a large bundle reads no YAML for a part
 * whose front matter did not change. The cache holds only the entries of the text
 * `bundleEntries` read last: each call starts a new map, carries over the earlier entries that
 * text still uses (keyed by its own slices) and drops the rest. A key is a slice that may keep
 * its whole text alive, so no key ever outlives the next call, and the map never holds more
 * entries than that text has parts.
 */
let titles = new Map<string, string | null>();

/** `title` of a YAML mapping when it is readable, non-blank text. */
function readTitle(yaml: string): string | null {
  const read = readYamlValue(yaml);
  const value = read.ok ? read.value : null;
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>).title
      : undefined;
  return typeof raw === "string" && raw.trim()
    ? raw.trim().replace(/\s+/g, " ")
    : null;
}

/** `readTitle` through the cache: this call's map first, then the previous call's. */
function titleOf(
  yaml: string,
  previous: ReadonlyMap<string, string | null>,
): string | null {
  let title = titles.get(yaml);
  if (title === undefined) title = previous.get(yaml);
  if (title === undefined) title = readTitle(yaml);
  titles.set(yaml, title);
  return title;
}

/** For tests only: the YAML texts the title cache holds now. */
export function titleCacheKeysForTests(): string[] {
  return [...titles.keys()];
}

/**
 * The bundle's entries in reading order (the topic first), or null when `text` has no part with
 * a valid path (then it is not a bundle and its page is unchanged).
 */
export function bundleEntries(
  text: string,
  parsed: ParsedDocumentBody = parseBundleText(text),
): BundleEntry[] | null {
  // The title cache keeps only this text's entries (see `titles`).
  const previous = titles;
  titles = new Map();
  if (!parsed.parts.length) return null;
  const [topic, ...parts] = bundlePartsInReadingOrder(text, parsed);
  if (!parts.length) return null;
  const starts = lineStarts(text);
  const headings = parsed.headings.filter((h) => drawnHeading(h, parsed));
  const chaptersIn = (from: number, to: number) =>
    nest(
      headings
        .filter((h) => h.range[0] >= from && h.range[0] < to)
        .map((h) => ({
          offset: h.range[0],
          line: lineOf(starts, h.range[0]),
          level: h.level,
          text: h.text.replace(/\s+/g, " ").trim(),
          id: h.id,
        })),
    );
  const front = readFrontMatter(text);
  const topicTitle =
    front.ok && front.value && typeof front.value === "object"
      ? (front.value as Record<string, unknown>).title
      : undefined;
  return [
    {
      path: null,
      title:
        typeof topicTitle === "string" && topicTitle.trim()
          ? topicTitle.trim().replace(/\s+/g, " ")
          : null,
      start: 0,
      end: topic.end,
      chapters: chaptersIn(topic.bodyStart, topic.end),
    },
    ...parts.map((part) => {
      const fm = part.frontMatter;
      const title =
        fm?.closed === true
          ? titleOf(text.slice(...fm.yamlRange), previous)
          : null;
      return {
        path: part.path,
        title: title ?? part.path.slice(part.path.lastIndexOf("/") + 1),
        start: part.bodyStart,
        end: part.end,
        chapters: chaptersIn(part.bodyStart, part.end),
      };
    }),
  ];
}

/** Each chapter of `chapters`, depth first. */
export function* allChapters(
  chapters: readonly BundleChapter[],
): Generator<BundleChapter> {
  for (const chapter of chapters) {
    yield chapter;
    yield* allChapters(chapter.children);
  }
}

/**
 * Where `place` points in `entries`: its entry (the topic when the part is missing or not in the
 * bundle) and the chapter whose id is `section` (null when there is none). A `section` with no
 * part is looked for in the topic, then in every part (heading ids are unique in a bundle).
 */
export function resolvePlace(
  entries: readonly BundleEntry[],
  place: BundlePlace,
): { entry: BundleEntry; chapter: BundleChapter | null } {
  const topic = entries[0]!;
  const named =
    place.part === undefined
      ? null
      : (entries.find((entry) => entry.path === place.part) ?? null);
  const find = (entry: BundleEntry) => {
    if (place.section === undefined) return null;
    for (const chapter of allChapters(entry.chapters))
      if (chapter.id === place.section) return chapter;
    return null;
  };
  if (named) return { entry: named, chapter: find(named) };
  if (place.part !== undefined) return { entry: topic, chapter: null };
  for (const entry of entries) {
    const chapter = find(entry);
    if (chapter) return { entry, chapter };
  }
  return { entry: topic, chapter: null };
}

/** The address a pick writes: the part, and the chapter's id when it has one. */
export function placeOfPick(pick: BundlePick): BundlePlace {
  const section = pick.chapter?.id ?? undefined;
  return {
    ...(pick.part !== null ? { part: pick.part } : {}),
    ...(section !== undefined ? { section } : {}),
  };
}

// ── The page address ──────────────────────────────────────────────────────────────────────

const PART_PARAM = "part=";
const SECTION_PARAM = "section=";

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The part and chapter a managed document's address names, from its `&`-separated params:
 * `part=<path>[/section:<id>]`, else `section=<id>`. Read with the document link's grammar; a
 * malformed value names nothing (`{}`).
 */
export function readBundleAddress(
  documentId: string,
  params: readonly string[],
): BundlePlace {
  const part = params.find((param) => param.startsWith(PART_PARAM));
  const section = params.find((param) => param.startsWith(SECTION_PARAM));
  const link =
    part !== undefined
      ? parseDocumentLink(
          `ws/${documentId}#part:${decoded(part.slice(PART_PARAM.length))}`,
        )
      : section !== undefined
        ? parseDocumentLink(
            `ws/${documentId}#section:${decoded(section.slice(SECTION_PARAM.length))}`,
          )
        : null;
  if (!link) return {};
  return {
    ...(link.part !== undefined ? { part: link.part } : {}),
    ...(link.section !== undefined ? { section: link.section } : {}),
  };
}

/**
 * The address param naming `place` (`part=…` or `section=…`), or null when it names nothing or
 * holds a value the document link grammar refuses.
 */
export function writeBundleAddress(
  documentId: string,
  place: BundlePlace,
): string | null {
  if (place.part === undefined && place.section === undefined) return null;
  let link: string;
  try {
    link = formatDocumentLink({
      documentId,
      part: place.part,
      section: place.section,
    });
  } catch {
    return null;
  }
  const fragment = link.slice(link.indexOf("#") + 1);
  return fragment.replace(/^(part|section):/, "$1=");
}

// ── The list's folders ────────────────────────────────────────────────────────────────────

/** A node of the list: a folder (a path segment without a part of its own) or an entry. */
export type BundleTreeNode<E extends { path: string | null } = BundleEntry> =
  | {
      kind: "folder";
      path: string;
      name: string;
      children: BundleTreeNode<E>[];
    }
  | {
      kind: "entry";
      path: string | null;
      entry: E;
      children: BundleTreeNode<E>[];
    };

/**
 * `entries` grouped like folders: the topic first, then each part under its path's folders. A
 * level keeps the order its nodes first appear in `entries` (reading order for `bundleEntries`).
 * A later entry with a path already placed is left out.
 */
export function bundleTree<E extends { path: string | null }>(
  entries: readonly E[],
): BundleTreeNode<E>[] {
  const roots: BundleTreeNode<E>[] = [];
  const byPath = new Map<string, BundleTreeNode<E>>();
  let topic = false;
  for (const entry of entries) {
    if (entry.path === null) {
      if (topic) continue;
      topic = true;
      roots.unshift({ kind: "entry", path: null, entry, children: [] });
      continue;
    }
    const segments = entry.path.split("/");
    let level = roots;
    for (let i = 0; i < segments.length; i += 1) {
      const path = segments.slice(0, i + 1).join("/");
      const last = i === segments.length - 1;
      let node = byPath.get(path);
      if (node && last) {
        if (node.kind === "entry") break;
        // A folder made by a deeper part becomes this part's entry, keeping its place.
        const own: BundleTreeNode<E> = {
          kind: "entry",
          path,
          entry,
          children: node.children,
        };
        level[level.indexOf(node)] = own;
        byPath.set(path, own);
        break;
      }
      if (!node) {
        node = last
          ? { kind: "entry", path, entry, children: [] }
          : { kind: "folder", path, name: segments[i]!, children: [] };
        level.push(node);
        byPath.set(path, node);
      }
      level = node.children;
    }
  }
  return roots;
}
