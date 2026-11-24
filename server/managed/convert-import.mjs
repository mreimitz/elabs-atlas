import { addMissingHeadingIds, headingIdsOf } from "./document-heading-ids.mjs";
import { markdownTitle } from "./markdown-import-plan.mjs";

/**
 * DG-388 milestone 3: what Atlas does with a convert service's answer, whatever engine wrote it.
 * Pure: no I/O, no database, no policy. The import feature (a later milestone) uploads the
 * pictures, creates the Personal draft from `text` and shows `report` once on it.
 *
 * `importedDocument(answer, { fileName, assetIds, randomId })`:
 * - `answer` is `checkedConvertAnswer(...)`'s result (convert-service-client.mjs): its Markdown
 *   names each picture as `![alt](picture:<id>)`, and every picture is referenced.
 * - `assetIds` maps each picture id to the asset id (a lower-case canonical UUID) the picture is
 *   stored under; one is required for every picture, none may be shared.
 * - `randomId` is `addMissingHeadingIds`' (tests pass a fixed one).
 *
 * In order:
 * 1. Code. Fenced code (3 or more backticks or tildes indented at most 3 spaces, closed by a line
 *    of at least as many of the same character) is never changed by steps 2 and 3.
 * 2. Page furniture. A paragraph of one line outside code is furniture when it is a page number
 *    (`7`, `Page 7`, `Page 7 of 20`, `7 / 20`, `- 7 -`) in a file of 2 pages or more, or when the
 *    same line (spaces collapsed, case ignored, every run of digits read as one number) stands
 *    alone on at least 3 lines and on at least half as many lines as the file has pages, in a file
 *    of 3 pages or more: a running header or footer. A heading, table row, list item, quote,
 *    picture or directive line is never furniture. Each furniture line is removed with the blank
 *    line after it, so no run of blank lines grows.
 * 3. Directive lines. A line the document grammar would read as a directive (`::name`,
 *    `:::name`, or `:::` alone, after up to 3 spaces) gets a backslash before its first colon: it
 *    is the file's text, drawn as written, never an Atlas directive.
 * 4. Heading levels. When every heading outside code (`#` to `######` after up to 3 spaces) has
 *    the same level L, as an engine that writes every heading at `##` leaves them, and at least
 *    two of them start with a section number (`3`, `3.1`, `3.1.2`, at most 3 digits per part and
 *    6 parts, a trailing dot allowed, then a space and text), each numbered heading takes level
 *    L + parts - 1 (at most 6): `## 3 Scope` stays, `## 3.1 Goals` becomes `### 3.1 Goals`. An
 *    unnumbered heading keeps L. Otherwise no level changes: an engine that writes levels keeps
 *    them.
 * 5. Pictures. Each `](picture:<id>)` becomes `](asset:<asset id>)`: the picture is one of the
 *    draft's media, drawn through the document's content route.
 * 6. Front matter. One line `imported-from: { file, sha256, engine, version }` (JSON strings,
 *    which YAML reads as written) in a front matter of its own, above the engine's text.
 * 7. Heading ids. Every heading gets the id a save would give it (`addMissingHeadingIds` with no
 *    head: ` {#s-…}` after its text), so the draft's sections can be linked and commented on from
 *    its first revision; the save leaves them as they are.
 *
 * Returns `{ title, text, pictures, report }`:
 * - `title`: the first `# ` heading, else the file name without its extension
 *   (`markdownTitle`), else "Imported document";
 * - `pictures`: `[{ pictureId, assetId, mediaType, bytes, width, height }]` in answer order;
 * - `report`: the engine's `{ pages, tables, figures, uncertainPages }` with `engine`
 *   `{ name, version }`, `sourceSha256`, `headings` (how many the text has) and `furniture`
 *   `{ removed, lines }`: how many lines step 2 removed and the distinct lines themselves (at
 *   most 20, each cut to 120 characters), so the report can say what went, and
 *   `headingLevelsRebuilt`: how many headings step 4 moved to the level of their number.
 *
 * Throws a TypeError for an answer without Markdown, a missing, malformed or shared asset id, or
 * a file name that is not text. Linear in the text.
 */

/** The longest furniture line, in characters; a longer line is content. */
const FURNITURE_LINE_MAX = 120;
/** How many distinct removed lines the report lists. */
const REPORT_FURNITURE_LINES = 20;
const ASSET_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const PAGE_NUMBER =
  /^(?:(?:page|p\.)\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$|^[-–—]\s*\d{1,4}\s*[-–—]$/i;
/** A line that is not prose: heading, table row, list item, quote, picture, directive, rule. */
const STRUCTURE =
  /^(?:#{1,6}(?:\s|$)|\||[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)|>|!\[|:|\\:|<|[-*_](?:\s*[-*_]){2,}\s*$|={3,}\s*$)/;
const DIRECTIVE_LINE = /^( {0,3})(::)/;
const PICTURE_REFERENCE = /\]\(picture:([a-z0-9][a-z0-9-]{0,63})\)/g;
/** An ATX heading: indent, marks, the space after them, text. */
const HEADING = /^( {0,3})(#{1,6})([ \t]+)(.*)$/;
/** A section number at the start of a heading's text: `3`, `3.1`, `3.1.2.` then a space and text. */
const SECTION_NUMBER = /^(\d{1,3}(?:\.\d{1,3}){0,5})\.?[ \t]+\S/;

/** Lines of `text` as `{ line, end }`, `end` the line ending (`\n`, `\r\n` or ""). */
function splitLines(text) {
  const out = [];
  let at = 0;
  while (at <= text.length) {
    const nl = text.indexOf("\n", at);
    if (nl === -1) {
      if (at < text.length) out.push({ line: text.slice(at), end: "" });
      break;
    }
    const raw = text.slice(at, nl);
    out.push(
      raw.endsWith("\r")
        ? { line: raw.slice(0, -1), end: "\r\n" }
        : { line: raw, end: "\n" },
    );
    at = nl + 1;
  }
  return out;
}

/** Marks each line `code: true` when it is fenced code (the fence lines included). */
function markCode(lines) {
  let fence = null;
  for (const l of lines) {
    if (fence) {
      l.code = true;
      const close = FENCE.exec(l.line);
      if (
        close &&
        close[2][0] === fence.char &&
        close[2].length >= fence.length &&
        close[3].trim() === ""
      )
        fence = null;
      continue;
    }
    const open = FENCE.exec(l.line);
    if (open && !(open[2][0] === "`" && open[3].includes("`"))) {
      fence = { char: open[2][0], length: open[2].length };
      l.code = true;
    } else l.code = false;
  }
}

const blank = (l) => l === undefined || l.line.trim() === "";
/** The comparison key of a furniture candidate: spaces collapsed, case folded, numbers alike. */
const furnitureKey = (line) =>
  line.trim().replace(/\s+/g, " ").replace(/\d+/g, "#").toLowerCase();

/** Indexes of the one-line prose paragraphs outside code, the furniture candidates. */
function candidates(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.code || blank(l)) continue;
    const trimmed = l.line.trim();
    if (
      trimmed.length > FURNITURE_LINE_MAX ||
      l.line.length - l.line.trimStart().length > 3 ||
      STRUCTURE.test(trimmed) ||
      !blank(lines[i - 1]) ||
      !blank(lines[i + 1])
    )
      continue;
    out.push(i);
  }
  return out;
}

function furniture(lines, pages) {
  const found = candidates(lines);
  const removed = new Set();
  if (pages >= 2)
    for (const i of found)
      if (PAGE_NUMBER.test(lines[i].line.trim())) removed.add(i);
  if (pages >= 3) {
    const groups = new Map();
    for (const i of found) {
      if (removed.has(i)) continue;
      const key = furnitureKey(lines[i].line);
      const group = groups.get(key);
      if (group) group.push(i);
      else groups.set(key, [i]);
    }
    const least = Math.max(3, Math.ceil(pages / 2));
    for (const group of groups.values())
      if (group.length >= least) for (const i of group) removed.add(i);
  }
  return removed;
}

/**
 * Step 4: the levels of a flat heading list rebuilt from section numbers, in place. Returns how
 * many headings changed level.
 */
function rebuildLevels(lines) {
  const headings = [];
  for (const l of lines) {
    if (l.code) continue;
    const match = HEADING.exec(l.line);
    if (match) headings.push({ l, match });
  }
  if (headings.length < 2) return 0;
  const level = headings[0].match[2].length;
  if (headings.some((h) => h.match[2].length !== level)) return 0;
  const numbered = [];
  for (const h of headings) {
    const number = SECTION_NUMBER.exec(h.match[4]);
    if (number) numbered.push({ ...h, parts: number[1].split(".").length });
  }
  if (numbered.length < 2) return 0;
  let changed = 0;
  for (const { l, match, parts } of numbered) {
    const to = Math.min(6, level + parts - 1);
    if (to === level) continue;
    l.line = `${match[1]}${"#".repeat(to)}${match[3]}${match[4]}`;
    changed++;
  }
  return changed;
}

function checkedAssetIds(pictures, assetIds) {
  if (!(assetIds instanceof Map))
    throw new TypeError("assetIds must be a Map of picture id to asset id.");
  const used = new Set();
  const out = new Map();
  for (const picture of pictures) {
    const assetId = assetIds.get(picture.id);
    if (typeof assetId !== "string" || !ASSET_ID.test(assetId))
      throw new TypeError(`Picture ${picture.id} has no valid asset id.`);
    if (used.has(assetId))
      throw new TypeError("Two pictures may not share an asset id.");
    used.add(assetId);
    out.set(picture.id, assetId);
  }
  return out;
}

/** The file name without its last extension, for the title. */
function stem(fileName) {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export function importedDocument(
  answer,
  { fileName, assetIds, randomId } = {},
) {
  if (typeof answer?.markdown !== "string" || !Array.isArray(answer.pictures))
    throw new TypeError("A checked convert answer is required.");
  if (typeof fileName !== "string" || !fileName.length)
    throw new TypeError("fileName must be the imported file's name.");
  const ids = checkedAssetIds(answer.pictures, assetIds);

  const lines = splitLines(answer.markdown.replace(/^\uFEFF/, ""));
  markCode(lines);
  const removed = furniture(lines, answer.report.pages);
  const removedLines = [];
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (removed.has(i)) {
      const shown = l.line.trim().slice(0, FURNITURE_LINE_MAX);
      if (
        removedLines.length < REPORT_FURNITURE_LINES &&
        !removedLines.includes(shown)
      )
        removedLines.push(shown);
      // The blank line after it goes too, so a removal never widens a gap.
      if (blank(lines[i + 1])) i++;
      continue;
    }
    const line = l.code ? l.line : l.line.replace(DIRECTIVE_LINE, "$1\\$2");
    kept.push({ line, end: l.end, code: l.code });
  }
  const headingLevelsRebuilt = rebuildLevels(kept);
  const body = kept
    .map((l) => l.line + l.end)
    .join("")
    .replace(PICTURE_REFERENCE, (_, id) => `](asset:${ids.get(id)})`);

  const imported = [
    `file: ${JSON.stringify(fileName)}`,
    `sha256: ${JSON.stringify(answer.sourceSha256)}`,
    `engine: ${JSON.stringify(answer.engine.name)}`,
    `version: ${JSON.stringify(answer.engine.version)}`,
  ].join(", ");
  const sent = `---\nimported-from: { ${imported} }\n---\n\n${body}`;
  const { text } = addMissingHeadingIds(
    sent,
    undefined,
    randomId ? { randomId } : {},
  );
  const headings = headingIdsOf(text).length;

  return Object.freeze({
    title: markdownTitle(text, stem(fileName)),
    text,
    pictures: Object.freeze(
      answer.pictures.map((picture) =>
        Object.freeze({
          pictureId: picture.id,
          assetId: ids.get(picture.id),
          mediaType: picture.mediaType,
          bytes: picture.bytes,
          width: picture.width,
          height: picture.height,
        }),
      ),
    ),
    report: Object.freeze({
      engine: answer.engine,
      sourceSha256: answer.sourceSha256,
      pages: answer.report.pages,
      tables: answer.report.tables,
      figures: answer.report.figures,
      uncertainPages: answer.report.uncertainPages,
      headings,
      furniture: Object.freeze({
        removed: removed.size,
        lines: Object.freeze(removedLines),
      }),
      headingLevelsRebuilt,
    }),
  });
}
