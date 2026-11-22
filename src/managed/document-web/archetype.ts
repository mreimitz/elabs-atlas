/**
 * DG-377 (RS-33 contract 4 section 1, decision D7): the archetype the Web view draws a document
 * as, an article, a reference or a hub. Ported from the RS-33 reference rule (`archetypeOf`); its
 * cases are `tests/fixtures/document-reader/archetypes/archetype.cases.json`.
 *
 * 1. The front matter's `reader`, when it is `article`, `reference` or `hub` (`readerOf`; any
 *    other value is ignored, the server's inspection warns about it).
 * 2. Otherwise `hub` when the document holds at least 3 directory blocks (`directory.ts`), its
 *    includes counted.
 * 3. Otherwise by kind (`ARCHETYPE_OF_KIND`).
 * 4. Otherwise `article`.
 *
 * The archetype is presentation only: the Web container carries it as `data-archetype`.
 */
import {
  READER_ARCHETYPES,
  type ReaderArchetype,
} from "../../../server/managed/document-kinds.mjs";
import { readFrontMatter, readerOf } from "../document-front-matter";
import { readWebBody, type WebBlock } from "./web-blocks";

export type Archetype = ReaderArchetype;

/** The archetype a kind is drawn as when neither the front matter nor the content chooses. */
export const ARCHETYPE_OF_KIND: Readonly<Record<string, Archetype>> =
  Object.freeze({
    "product-description": "article",
    "customer-story": "article",
    "solution-design": "reference",
    "reference-architecture": "reference",
    "release-notes": "reference",
    research: "reference",
  });

/** A document with this many directory blocks or more is a hub. */
export const HUB_FROM = 3;

export interface ArchetypeInput {
  kind?: string | null;
  /** The front matter's `reader`, as written. */
  reader?: unknown;
  /** The directory blocks of the body and its includes. */
  directoryBlocks?: number;
}

export interface ArchetypeChoice {
  archetype: Archetype;
  /** Which rule chose it: `front matter`, `directory blocks >= 3`, `kind <id>` or `default`. */
  rule: string;
}

/** The archetype of a document from its kind, its `reader` and its directory block count. */
export function archetypeOf({
  kind = null,
  reader = null,
  directoryBlocks = 0,
}: ArchetypeInput): ArchetypeChoice {
  if ((READER_ARCHETYPES as readonly unknown[]).includes(reader))
    return { archetype: reader as Archetype, rule: "front matter" };
  if (directoryBlocks >= HUB_FROM)
    return { archetype: "hub", rule: `directory blocks >= ${HUB_FROM}` };
  if (kind && Object.hasOwn(ARCHETYPE_OF_KIND, kind))
    return { archetype: ARCHETYPE_OF_KIND[kind]!, rule: `kind ${kind}` };
  return { archetype: "article", rule: "default" };
}

/** The directory blocks of a list of Web blocks, at every depth. */
export function directoryBlocksIn(blocks: readonly WebBlock[]): number {
  let n = 0;
  for (const block of blocks) {
    if (block.marks.includes("directory")) n += 1;
    n += directoryBlocksIn(block.children);
  }
  return n;
}

/** The directory blocks of a whole text (front matter included), as the Web view reads it. */
export function directoryBlocksOf(text: string): number {
  return directoryBlocksIn(readWebBody(text).blocks);
}

/**
 * The archetype of `text` (a whole document, front matter included); `included` are the texts its
 * includes draw (as cut for the include), whose directory blocks count too. An include not read
 * yet counts nothing until it is.
 */
export function documentArchetype(
  text: string,
  included: readonly string[] = [],
): ArchetypeChoice {
  const frontMatter = readFrontMatter(text).value;
  const kind = typeof frontMatter?.kind === "string" ? frontMatter.kind : null;
  const directoryBlocks =
    directoryBlocksOf(text) +
    included.reduce((sum, part) => sum + directoryBlocksOf(part), 0);
  return archetypeOf({ kind, reader: readerOf(frontMatter), directoryBlocks });
}
