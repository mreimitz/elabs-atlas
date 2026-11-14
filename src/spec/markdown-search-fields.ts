/**
 * DG-331 (RS-29 §4, cause 1): the searchable fields of a Markdown document (stored kind `doc`).
 * Before this module the search fields read every document as YAML, so a Markdown document was
 * found by its title only. Pure and React-free, tolerant by design: any text yields fields, a
 * mistake in the Markdown only changes which words a field holds.
 *
 * Each field is its own entry, in document order:
 *
 * - every ATX heading (`#` to `######`) is a box with its text as `title` and, when it ends with
 *   one, its `{#id}` (the heading id a save writes, DG-137) as `id`;
 * - every paragraph, list item run, block quote, table and fenced code block is a box with its
 *   plain text as `description`;
 * - a directive line (`::name[label]{…}`, `:::name{…}`) contributes its label and the values of
 *   the attributes a reader sees as text (`title`, `label`, `caption`, `alt`, `by`, `role`), each
 *   as a `description`; its machine attributes (`ref`, `icon`, …) are left out.
 *
 * The front matter (a leading `---` block) is left out: the title is indexed on its own and the
 * rest is configuration. Inline markup is reduced to its words: a link or picture keeps its text,
 * emphasis, code and HTML marks are dropped, and runs of whitespace become one space. A field is
 * one line of the search index, so no query word (which never holds whitespace) can match across
 * two fields.
 */
import type { IndexedBox } from "./search-fields";

/** The stored kind of a Markdown document (server/managed/asset-kinds.mjs `doc`). */
export const MARKDOWN_KIND = "doc";

/** Directive attributes whose values a reader sees as text. */
const TEXT_ATTRIBUTES = new Set([
  "title",
  "label",
  "caption",
  "alt",
  "by",
  "role",
]);

const FRONT_MATTER =
  /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HEADING_ID_AT_END = /[ \t]*\{#([^{}\r\n]*)\}[ \t]*$/;
const ID_TOKEN = /\{#[^{}\r\n]*\}/g;
const DIRECTIVE =
  /^ {0,3}:{2,}(?:[A-Za-z][\w-]*)?(?:\[([^\]\r\n]*)\])?(?:\{([^}\r\n]*)\})?[ \t]*$/;
const ATTRIBUTE = /([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'}]+))/g;
const THEMATIC_BREAK = /^ {0,3}(?:[-*_=][ \t]*){3,}$/;
const TABLE_DIVIDER =
  /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** Inline Markdown reduced to its words, whitespace collapsed. */
export function markdownInlineText(line: string): string {
  return (
    line
      // A picture keeps its alternative text, a link its text.
      .replace(/!\[([^\]\r\n]*)\]\([^)\r\n]*\)/g, " $1 ")
      .replace(/\[([^\]\r\n]*)\](?:\([^)\r\n]*\)|\[[^\]\r\n]*\])/g, " $1 ")
      // An autolink keeps its address; any other HTML tag goes.
      .replace(/<((?:https?|mailto):[^>\s]*)>/gi, " $1 ")
      .replace(/<\/?[A-Za-z][^>\r\n]*>/g, " ")
      .replace(ID_TOKEN, " ")
      // A backslash escape keeps the character it escapes.
      .replace(/\\([!-/:-@[-`{-~])/g, "$1")
      // Emphasis, strike and code marks; an underscore inside a word stays.
      .replace(/[*`]+|~~+/g, "")
      .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** A line's block markers (quote, list item, table cell bars) removed. */
function blockText(line: string): string {
  return line
    .replace(/^ {0,3}(?:>[ \t]?)+/, "")
    .replace(/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, "")
    .replace(/\|/g, " ");
}

/** Every heading and text block of `text`, as boxes (see the module comment). */
export function markdownSearchFields(text: string): IndexedBox[] {
  const boxes: IndexedBox[] = [];
  const body = text.replace(FRONT_MATTER, "");
  let paragraph: string[] = [];
  const flush = () => {
    const words = paragraph.join(" ").replace(/\s+/g, " ").trim();
    if (words) boxes.push({ description: words });
    paragraph = [];
  };
  let fence: { marker: string; size: number } | null = null;
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (fence) {
      const close = FENCE.exec(line);
      if (
        close &&
        close[1]![0] === fence.marker &&
        close[1]!.length >= fence.size &&
        line.trim() === close[1]
      ) {
        flush();
        fence = null;
      } else paragraph.push(line);
      continue;
    }
    const open = FENCE.exec(line);
    if (open) {
      flush();
      fence = { marker: open[1]![0]!, size: open[1]!.length };
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = ATX.exec(line);
    if (heading) {
      flush();
      let content = (heading[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "");
      if (/^#+$/.test(content)) content = "";
      const id = HEADING_ID_AT_END.exec(content);
      if (id) content = content.slice(0, id.index);
      const box: IndexedBox = {};
      const title = markdownInlineText(content);
      if (title) box.title = title;
      if (id && id[1]!.trim()) box.id = id[1]!.trim();
      if (box.title !== undefined || box.id !== undefined) boxes.push(box);
      continue;
    }
    const directive = DIRECTIVE.exec(line);
    if (directive) {
      flush();
      const label = markdownInlineText(directive[1] ?? "");
      if (label) boxes.push({ description: label });
      for (const [, key, double, single, bare] of (directive[2] ?? "").matchAll(
        ATTRIBUTE,
      )) {
        if (!TEXT_ATTRIBUTES.has(key!)) continue;
        const value = markdownInlineText(double ?? single ?? bare ?? "");
        if (value) boxes.push({ description: value });
      }
      continue;
    }
    if (THEMATIC_BREAK.test(line) || TABLE_DIVIDER.test(line)) {
      flush();
      continue;
    }
    const words = markdownInlineText(blockText(line));
    if (words) paragraph.push(words);
  }
  flush();
  return boxes;
}
