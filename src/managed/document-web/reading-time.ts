/**
 * DG-373 (RS-33 contract 3, §3 "Reading time"): how long the Web body takes to read. Minutes are
 * words over 230 per minute, rounded, at least 1; what is left after `progress` (0 to 1) of the
 * scroll is the same share of those minutes, rounded, at least 0. Ported from the RS-33 reference
 * rules (`readingMinutes`, `minutesLeft`); their cases are
 * `tests/fixtures/document-reader/outline/reading-time.cases.json`.
 *
 * The words are the body's own (`bodyWords`): what the Markdown says between the directives, as
 * the Web layout counts words (`wordCount`), without front matter, code blocks, HTML comments,
 * directive syntax and guidance (which a reader of a written section never sees). `readWebBody`
 * keeps no word count of the whole body, so it is counted here from the same grammar
 * (`parseDocumentBody`). An included document's words are not in its includer's text: the
 * strip adds them as the page reads the includes (`useIncludedWords`, `include-words.ts`).
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import {
  documentBodyStart,
  parseDocumentBody,
  wordCount,
} from "../../../server/managed/document-references.mjs";

export const WORDS_PER_MINUTE = 230;

export const readingMinutes = (words: number): number =>
  Math.max(1, Math.round(words / WORDS_PER_MINUTE));

export const minutesLeft = (words: number, progress: number): number =>
  Math.max(
    0,
    Math.round(
      readingMinutes(words) * (1 - Math.min(1, Math.max(0, progress))),
    ),
  );

/** Blocks whose words a reader is not given. */
const HIDDEN = new Set(["guidance"]);
/** Markdown nodes that are not prose. */
const NOT_PROSE = new Set(["code", "html", "yaml", "definition"]);

interface Directive {
  name: string;
  range: [number, number];
  bodyRange?: [number, number];
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

/** The words of the body of `text` (a whole document, front matter included). */
export function bodyWords(text: string): number {
  const start = documentBodyStart(text);
  const { directives } = parseDocumentBody(text, start) as {
    directives: Directive[];
  };
  const chars = text.split("");
  const blank = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(chars.length, to); i += 1)
      if (chars[i] !== "\n") chars[i] = " ";
  };
  blank(0, start);
  for (const d of directives) {
    if (HIDDEN.has(d.name) || !d.bodyRange) {
      blank(d.range[0], d.range[1]);
      continue;
    }
    // A container's own lines (its opening and closing fences) are syntax, not words.
    blank(d.range[0], d.bodyRange[0]);
    blank(d.bodyRange[1], d.range[1]);
  }
  const tree = parseMarkdown(chars.join("")) as unknown as MdNode;
  let words = 0;
  const visit = (node: MdNode) => {
    if (NOT_PROSE.has(node.type)) return;
    if (typeof node.value === "string") words += wordCount(node.value);
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return words;
}
