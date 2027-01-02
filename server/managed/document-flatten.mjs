import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import {
  DOCUMENT_BUDGETS,
  EMBED_DIRECTIVES,
  STORY_PART_DIRECTIVES as STORY_PARTS,
  decodeDirectiveValue,
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";
import { INCLUDE_NOTES, expandIncludes } from "./document-includes.mjs";
import { parsePresentation, walkSlide } from "./story-source.mjs";
import { compileStory } from "./story-envelope.mjs";
import { filledRows } from "../../src/spec/chart-formula.mjs";
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";

/**
 * DG-144 steps 4 and 5: a Markdown document flattened into one Markdown
 * text, as one person may read it. Pure: no I/O, no React, nothing from
 * `src/`, so the hosted MCP tool `document_read_flattened` and DG-141's
 * Markdown export share it.
 *
 * Input: the root text, the resolver's reference table for that text and that
 * person (`DocumentReferences`, document-resolution.mjs), a part reader for
 * the included documents (`readPart`) and the content of the figure parts the
 * table resolved as readable, keyed by `partKey(target)`. The caller reads
 * exactly the ids it is given (by `readPart` and by `readPlan`'s `read`), as
 * the person; nothing here reads, decides access or looks at an id written in
 * the text to find content.
 *
 * Includes (DG-142): `planFlatten` expands every `::include` of a document
 * with DG-142's `expandIncludes` (document-includes.mjs), so the section rule,
 * re-levelling, `:::internal` wrapping, the unbalanced-container check, depth,
 * cycle and output cap are that module's. It reads an included document only
 * where the resolver resolved the include as readable, with exactly the
 * resolver's ids; an include the resolver marked `restricted`, `cycle`,
 * `too-deep` or `over-budget` (its 4,000,000-byte source budget included) is
 * read nothing and becomes its note here, never budgeted again. Directives
 * in included text take the resolver's nested entries and are written out
 * like the root's own.
 *
 * Every embed directive is replaced in place (a container through its
 * closing `:::`); everything else of the root stays byte for byte, front
 * matter, headings, `{#id}` ids, prose and `:::internal` fences included. A
 * readable diagram becomes a heading with its kind, summary, elements and
 * flows; a story or story step its title, text and targets; an element or a
 * catalog card its card's text; a project (DG-261, RS-23 contract §8) the
 * one line `**<name>** (<type>, <stage>) — <summary>` (`projectLine`), for
 * both `show` forms; a product (DG-258, RS-22 contract §10) the one line
 * `**<name>** — <summary>` (`productLine`), for every `show` form; a story
 * part (DG-224, DG-296: `::scene`, `::section`) the scenes the resolver
 * listed for this person (the table entry's `scenes`), each readable one as
 * its title, kind and, for a scene of the story read here, its words (a
 * slide's text, an asset scene's explanation, caption or alt text and
 * fallback; never presenter notes), each one the person may not read as
 * its note (`flattenSceneNote`: restricted `FLATTEN_SCENE_PLACEHOLDER`) with
 * only the story author's fallback, no title (`storyPartBlock`). Text that comes from a figure part is data
 * and is escaped so it can neither pose as Atlas's own structure nor add
 * any: a title, label, type or kind is one line with every ASCII punctuation
 * mark backslash-escaped (`inlineText`), ids are code spans without
 * backticks; longer text is quoted line by line (`quotedText`) with the
 * Markdown and directive characters escaped, so it starts no heading, list,
 * thematic break, fence, HTML block or directive, and no line of it starts
 * `> [`, which every note and every other quoted line Atlas writes does.
 * Included Markdown stays Markdown; only the `[` of a line that opens with
 * quote marks before it is escaped (`neutralizeIncluded`), so no included
 * line reads as a note either.
 *
 * Every part that is not readable becomes one neutral line naming nothing of
 * it (owner decision D9): restricted, unknown, deleted, a read that refused and
 * a directive the table does not resolve all read `FLATTEN_NOTES.unavailable`,
 * byte for byte, for a figure and for an include alike; cycle, too-deep,
 * over-budget, a missing section and an unbalanced include have their own
 * short notes.
 *
 * Budgets: the resolver's embed budget (its `over-budget` status, and the same
 * count for catalog cards, which it does not resolve); the read budget
 * (`readPlan`): at most `FLATTEN_READ_BUDGET_BYTES` of figure sources and
 * catalog text are parsed, in document order, and once the next one would
 * pass it nothing more is read; the included texts, bounded by the resolver's
 * source budget (`DOCUMENT_BUDGETS.sourceBytes`), which `planFlatten` only
 * guards; and the 2,000,000-byte document budget for the result: once the
 * next part would take the result past it, that part and every later one is
 * `FLATTEN_NOTES["over-budget"]`.
 */

export const FLATTEN_BUDGET_BYTES = DOCUMENT_BUDGETS.resolvedBytes;
/**
 * The most bytes of part sources and catalog text (description and
 * documentation) one flattening reads and parses: the same size as the
 * output budget, so a reader never parses much more than it can show.
 */
export const FLATTEN_READ_BUDGET_BYTES = FLATTEN_BUDGET_BYTES;
export const READABLE_STATUSES = Object.freeze([
  "published",
  "draft",
  "withdrawn",
]);
/** The one-line notes; none names anything of the part it stands for. */
export const FLATTEN_NOTES = Object.freeze({
  unavailable: "> [Part not available.]",
  cycle: "> [Part not shown: its include leads back to a document above it.]",
  "too-deep": "> [Part not shown: includes nest too deep here.]",
  "over-budget": "> [Part not shown: the size budget is reached.]",
  "missing-section":
    "> [Part not shown: the section it names is not in its document.]",
  unbalanced: "> [Part not shown: it would close the block it stands in.]",
  include: "> [Part not shown: an include with part= is not written out.]",
  truncated: "> [The rest is not shown: the size budget is reached.]",
});
/**
 * DG-296: a scene of a story part the person may not read because it is
 * restricted for them (the resolver's DG-288 placeholder with status
 * `restricted`): no title, kind or id of it, in the words the document's
 * restricted include and embed use (`INCLUDE_NOTES.restricted`, the
 * preview's `DOCUMENT_EMBED_LABELS.restricted`).
 */
export const FLATTEN_SCENE_PLACEHOLDER = `> [${INCLUDE_NOTES.restricted}]`;
/**
 * DG-296: the note of a story part's scene by its DG-288 placeholder status:
 * restricted `FLATTEN_SCENE_PLACEHOLDER`, over the budget the budget note,
 * any other (withdrawn, missing, cycle, too deep) the neutral
 * `FLATTEN_NOTES.unavailable` (owner decision D9). None names the scene.
 */
export function flattenSceneNote(status) {
  if (status === "restricted") return FLATTEN_SCENE_PLACEHOLDER;
  if (status === "over-budget") return FLATTEN_NOTES["over-budget"];
  return FLATTEN_NOTES.unavailable;
}
/** How much of one part is listed (the rest is counted). */
export const FLATTEN_LIMITS = Object.freeze({
  elements: 200,
  flows: 200,
  steps: 100,
  targets: 100,
  /** A title, label, id or type, in code points. */
  label: 120,
  /** A description, summary, step text or override body, in code points. */
  text: 4000,
  /** A catalog entry's documentation, in code points. */
  documentation: 20000,
  /** DG-554: how many rows and columns of a placed chart's data are listed. */
  chartRows: 50,
  chartColumns: 12,
});

const ENCODER = new TextEncoder();
const utf8Bytes = (text) => ENCODER.encode(text).length;
const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const NOTE_MAX_BYTES = Math.max(...Object.values(FLATTEN_NOTES).map(utf8Bytes));

/** The key of one part's content: the exact publication, else the exact revision. */
export function partKey(target) {
  return target.publicationId
    ? `publication:${target.publicationId}`
    : `revision:${target.documentId}:${target.revisionId}`;
}

function bounded(text, max) {
  const points = [...text];
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : text;
}

/** One bounded line: control and format characters become spaces, runs of white space one. */
function plainLine(text, max) {
  if (typeof text !== "string") return "";
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return bounded(clean, max);
}

/** Every ASCII punctuation mark (CommonMark lets a backslash escape each). */
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/g;

/**
 * One plain line of part text, as a title, label, type or kind: control and
 * format characters become spaces and every ASCII punctuation mark is
 * backslash-escaped, so every unescaped mark of the line around it is
 * Atlas's own (a `.` ending a sentence, the `:` of `- Type:`, the brackets
 * of `(type)`) and the text cannot end or extend that line's structure.
 */
export function inlineText(text, max = FLATTEN_LIMITS.label) {
  return plainLine(text, max).replace(ASCII_PUNCTUATION, "\\$&");
}

/** An id or reference as a code span (backticks cannot occur inside it). */
function code(text) {
  const clean = plainLine(text, FLATTEN_LIMITS.label).replaceAll("`", "'");
  return clean ? `\`${clean}\`` : "";
}

/** Marks that start or shape Markdown wherever they stand (and `&` entities). */
const QUOTED_SPECIAL = /[\\`*_[\]<>{}#|~&]/g;
/** What starts a block only at the start of a line: a list, a break, a setext underline, a directive. */
const QUOTED_LINE_START = /^([ \t]*)(?:([-+=:])|(\d+)([.)]))/;

function quotedLine(line) {
  return line
    .replace(QUOTED_SPECIAL, "\\$&")
    .replace(/:{2,}/g, (run) => run.replaceAll(":", "\\:"))
    .replace(QUOTED_LINE_START, (_, lead, mark, digits, delimiter) =>
      mark ? `${lead}\\${mark}` : `${lead}${digits}\\${delimiter}`,
    );
}

/**
 * Longer text from a part, quoted line by line: control characters other
 * than tab and newline removed, bounded, and every line `> ` and the line
 * escaped: `\ \` * _ [ ] < > { } # | ~ &` everywhere, every run of colons,
 * and a leading `-`, `+`, `=`, `:` or ordered-list `1.`/`1)`. Inside the
 * quote it starts no heading, list, thematic break, setext underline,
 * fence, HTML block, link, table or Atlas directive (`::`, `:::`, `{{`),
 * and since `[` is always escaped no line of it reads `> [`: the form of
 * every note and every other quoted line Atlas writes. Prose punctuation
 * (`.`, `,`, `!`, `?`, quotes, brackets) stays as written.
 */
export function quotedText(text, max = FLATTEN_LIMITS.text) {
  if (typeof text !== "string") return "";
  const clean = bounded(
    text
      .replace(/\r\n?/g, "\n")
      .replace(/[\p{Zl}\p{Zp}]/gu, "\n")
      .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""))
      .trim(),
    max,
  );
  if (!clean) return "";
  return clean
    .split("\n")
    .map((line) => (line.trim() ? `> ${quotedLine(line)}` : ">"))
    .join("\n");
}

/**
 * DG-443: stored YAML `text` as `safeYaml` reads it, or `{ ok: false }` when it is not a string
 * or is past the YAML write bounds a project, product, diagram or component save holds
 * (safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`), never parsed then: a revision
 * stored before DG-64 may be past one. Throws `safeYaml`'s StoreError past its read budget.
 */
const boundedYaml = (text) =>
  typeof text === "string" && yamlWriteProblem(text) === null
    ? safeYaml(text)
    : { ok: false };

/** A project file's `image` key as the key table writes it. */
const PROJECT_IMAGE =
  /^ws\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * DG-261: the digest of a project file (kind `project`, RS-23 contract §1):
 * its name, type, stage and summary, bounded, and its `image` (the logo, a
 * `ws/<id>` reference, which an export may write beside the line; nothing
 * here reads it). `{ ok: false, project: true }` when the text is not a
 * YAML mapping within the server's bounds. `project: true` marks every
 * project digest, so a renderer never takes it for a diagram's.
 */
export function digestProject(text) {
  let parsed;
  try {
    parsed = boundedYaml(text);
  } catch (error) {
    if (error?.name !== "StoreError") throw error;
    return { ok: false, project: true };
  }
  if (!parsed.ok || !isRecord(parsed.value))
    return { ok: false, project: true };
  const value = parsed.value;
  const short = (v) =>
    isText(v) ? bounded(v, FLATTEN_LIMITS.label * 4) : undefined;
  return {
    ok: true,
    project: true,
    name: short(value.name),
    type: short(value.type),
    stage: short(value.stage),
    summary: isText(value.summary)
      ? bounded(value.summary, FLATTEN_LIMITS.text)
      : undefined,
    ...(typeof value.image === "string" && PROJECT_IMAGE.test(value.image)
      ? { image: value.image }
      : {}),
  };
}

/**
 * DG-258: the digest of a product file (kind `product`, RS-22 contract §1):
 * its name and summary, bounded, and its `defaults.icon` when that is a
 * `ws/<id>` reference (which an export may write beside the line; nothing
 * here reads it). A `catalog/<vendor>/<entry>` icon (DG-311) is no Image
 * asset and is not carried. `{ ok: false, product: true }` when the text is not a YAML mapping
 * within the server's bounds. `product: true` marks every product digest.
 */
export function digestProduct(text) {
  let parsed;
  try {
    parsed = boundedYaml(text);
  } catch (error) {
    if (error?.name !== "StoreError") throw error;
    return { ok: false, product: true };
  }
  if (!parsed.ok || !isRecord(parsed.value))
    return { ok: false, product: true };
  const value = parsed.value;
  const icon = isRecord(value.defaults) ? value.defaults.icon : undefined;
  return {
    ok: true,
    product: true,
    name: isText(value.name)
      ? bounded(value.name, FLATTEN_LIMITS.label * 4)
      : undefined,
    summary: isText(value.summary)
      ? bounded(value.summary, FLATTEN_LIMITS.text)
      : undefined,
    ...(typeof icon === "string" && PROJECT_IMAGE.test(icon) ? { icon } : {}),
  };
}

/**
 * DG-593: what stands in place of the data table of a chart that reads its rows from a table:
 * no export holds them yet. Names neither the table nor a column. `ROWS_NOT_EXPORTED`
 * (src/chart/chart-unloaded.ts) is the same sentence; a test holds the two together.
 */
export const CHART_ROWS_NOTE =
  "> [This chart reads its rows from a table. They are not in this export; open the chart in Atlas to see them.]";

/**
 * DG-554: the digest of a chart file (kind `chart`, docs/chart-format.md):
 * its title, form, source note and data table, bounded (`FLATTEN_LIMITS`:
 * at most `chartRows` rows and `chartColumns` columns are kept, the rest
 * counted). Read as plain YAML, not through the chart format's validator:
 * the server checked the chart when it was saved, and a text that does not
 * read as a mapping is `{ ok: false, chart: true }`. `chart: true` marks
 * every chart digest. Computed headline values (`{below.count}`) are not
 * evaluated here, so the headline is left out; the table carries the data,
 * with the cells of its computed columns (DG-559). DG-593: a chart that reads a table is marked
 * `fromTable` and carries no data table, as its rows are not in its text.
 */
export function digestChart(text) {
  let parsed;
  try {
    parsed = boundedYaml(text);
  } catch (error) {
    if (error?.name !== "StoreError") throw error;
    return { ok: false, chart: true };
  }
  if (!parsed.ok || !isRecord(parsed.value)) return { ok: false, chart: true };
  const value = parsed.value;
  const data = isRecord(value.data) ? value.data : {};
  const specs = (Array.isArray(data.columns) ? data.columns : []).filter(
    isRecord,
  );
  const columns = specs.map((c) =>
    isText(c.label) ? c.label : isText(c.key) ? c.key : "",
  );
  const rows = filledRows(
    specs,
    (Array.isArray(data.rows) ? data.rows : []).filter((row) =>
      Array.isArray(row),
    ),
  );
  const source = isRecord(value.text) ? value.text.source : undefined;
  return {
    ok: true,
    chart: true,
    title: isText(value.title)
      ? bounded(value.title, FLATTEN_LIMITS.label * 4)
      : undefined,
    form: isText(value.form) ? value.form : undefined,
    source:
      isRecord(source) && isText(source.text)
        ? bounded(source.text, FLATTEN_LIMITS.text)
        : undefined,
    columns: columns.slice(0, FLATTEN_LIMITS.chartColumns),
    columnCount: columns.length,
    rows: rows
      .slice(0, FLATTEN_LIMITS.chartRows)
      .map((row) =>
        row
          .slice(0, FLATTEN_LIMITS.chartColumns)
          .map((cell) =>
            cell === null || cell === undefined
              ? ""
              : typeof cell === "object"
                ? ""
                : String(cell),
          ),
      ),
    rowCount: rows.length,
    // Loading the whole chart costs more than this digest: only a text that names a table needs it.
    ...(isRecord(data.table) && loadChartDefinition(text).chart?.rowsFrom
      ? { fromTable: true }
      : {}),
  };
}

/** A slide's words as its reader sees them: subtitle, content headings and text; no notes, no directive. */
function slideWords(slide) {
  const blocks = [];
  if (isText(slide.subtitle?.text)) blocks.push(slide.subtitle.text);
  for (const node of walkSlide(slide)) {
    if (node.type === "heading" && isText(node.text)) blocks.push(node.text);
    else if (node.type === "text") {
      const lines = node.lines.map((line) => line.text);
      if (lines.some((line) => line.trim())) blocks.push(lines.join("\n"));
    }
  }
  return blocks.join("\n\n");
}

/**
 * DG-296: the digest of a story text (a `::scene` or `::section` part's
 * story): its title and, per scene of its own (slides and envelope scenes;
 * not those of shared sections, which live in other stories), the words a
 * reader may see: `{ id, type, title, text?, explanation?, fallback?,
 * caption?, alt? }`, `text` a slide's words (`slideWords`). Presenter notes
 * are never read into it. Which of these scenes a person may see is the
 * resolver's answer (the slot's `scenes`); this only supplies their words.
 * `{ ok: false, story: true }` when the text cannot be read as a story.
 */
export function digestStory(text) {
  if (typeof text !== "string") return { ok: false, story: true };
  let parsed, story;
  try {
    parsed = parsePresentation(text);
    story = compileStory(text, parsed.slides).story;
  } catch {
    return { ok: false, story: true };
  }
  if (!story) return { ok: false, story: true };
  const slides = new Map();
  for (const slide of parsed.slides) {
    const id = slide.attributes?.id;
    if (typeof id === "string" && !slides.has(id)) slides.set(id, slide);
  }
  const scenes = [];
  for (const scene of story.scenes) {
    if (typeof scene.id !== "string") continue;
    const slide = scene.type === "slide" ? slides.get(scene.id) : undefined;
    const text = slide ? slideWords(slide) : "";
    const out = { id: scene.id, type: scene.type };
    for (const [key, value] of [
      ["title", scene.title],
      ["text", text],
      ["explanation", scene.explanation],
      ["fallback", scene.fallback],
      ["caption", scene.entry?.caption],
      ["alt", scene.entry?.alt],
    ])
      if (isText(value)) out[key] = value;
    scenes.push(out);
  }
  const title = parsed.frontMatter?.data?.title;
  return {
    ok: true,
    story: true,
    ...(isText(title) ? { title } : {}),
    scenes,
  };
}

/**
 * The digest of a diagram or component text, bounded: its title, kind,
 * summary, elements (any mapping below the top level, outside `story`, whose
 * `id` is a string, as `::element{node}` names them; a mapping with string
 * `from` and `to` is a flow instead), flows and story steps. `{ ok: false }`
 * when the text is not plain YAML within the server's bounds (safe-yaml.mjs).
 */
export function digestDiagram(text) {
  let parsed;
  try {
    parsed = boundedYaml(text);
  } catch (error) {
    if (error?.name !== "StoreError") throw error;
    return { ok: false };
  }
  if (!parsed.ok || !isRecord(parsed.value)) return { ok: false };
  const value = parsed.value;
  const short = (v) =>
    isText(v) ? bounded(v, FLATTEN_LIMITS.label * 4) : undefined;
  const long = (v) =>
    isText(v) ? bounded(v, FLATTEN_LIMITS.documentation) : undefined;
  const elements = [];
  const flows = [];
  const seen = new Set();
  const walk = (item) => {
    if (Array.isArray(item)) {
      for (const child of item) walk(child);
      return;
    }
    if (!isRecord(item)) return;
    if (typeof item.from === "string" && typeof item.to === "string")
      flows.push({
        from: short(item.from) ?? "",
        to: short(item.to) ?? "",
        label: short(item.label) ?? short(item.title),
      });
    else if (typeof item.id === "string" && !seen.has(item.id)) {
      seen.add(item.id);
      elements.push({
        id: short(item.id) ?? "",
        label: short(item.title) ?? short(item.label) ?? short(item.name),
        type:
          short(item.type) ??
          short(item.kind) ??
          short(item.ref) ??
          short(item.component) ??
          short(item.icon),
        subtitle: short(item.subtitle),
        description: long(item.description),
        ref: short(item.ref),
      });
    }
    for (const child of Object.values(item)) walk(child);
  };
  for (const [key, child] of Object.entries(value))
    if (key !== "story") walk(child);
  const steps = [];
  const story = isRecord(value.story) ? value.story.steps : undefined;
  if (Array.isArray(story))
    for (const step of story) {
      if (!isRecord(step)) continue;
      steps.push({
        id: short(step.id),
        title: short(step.title),
        text: long(step.text),
        targets: Array.isArray(step.targets)
          ? step.targets.filter(isText).map(short)
          : [],
      });
    }
  return {
    ok: true,
    title: short(value.title),
    kind: short(value.kind),
    summary: long(value.description) ?? long(value.summary),
    elements,
    flows,
    steps,
  };
}

/**
 * The span a directive's replacement takes: from the start of its line when
 * only blanks precede it, through the end of its last line (a carriage
 * return before the newline stays).
 */
function spanOf(text, [start, end]) {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const from = /^[ \t]*$/.test(text.slice(lineStart, start))
    ? lineStart
    : start;
  let lineEnd = text.indexOf("\n", end);
  if (lineEnd < 0) lineEnd = text.length;
  if (text[lineEnd - 1] === "\r") lineEnd--;
  const to = /^[ \t]*$/.test(text.slice(end, lineEnd)) ? lineEnd : end;
  return [from, to];
}

const validTarget = (target) =>
  isRecord(target) &&
  typeof target.documentId === "string" &&
  typeof target.revisionId === "string" &&
  (target.publicationId === null ||
    target.publicationId === undefined ||
    typeof target.publicationId === "string");

/** A text made well formed: a lone surrogate (never in stored text) becomes U+FFFD. */
const wellFormed = (text) =>
  typeof text.toWellFormed === "function"
    ? text.toWellFormed()
    : text.replace(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
        "�",
      );

/** A space separator or format character: a blank a reader may not see. */
const INVISIBLE = /^[\p{Zs}\p{Cf}]$/u;

/**
 * Included Markdown with the smallest change that keeps every note Atlas's
 * own: a line that opens with quote marks (after any blanks) and then `[`
 * gets that `[` backslash-escaped, which renders the same. Notes and every
 * other quoted line Atlas writes start `> [`, so no included line reads like
 * one; everything else of the text stays as written. A carriage return, a
 * newline, U+2028 and U+2029 start a line; space, tab, vertical tab, form
 * feed and every space separator (`\p{Zs}`, such as U+00A0) or format
 * character (`\p{Cf}`, such as U+200B, U+FEFF and the tag characters
 * U+E0001..E007F) count as blanks, before and between the quote marks, as a
 * reader may not see them. Linear: one pass, each code point looked at once.
 */
export function neutralizeIncluded(text) {
  let out = "",
    from = 0,
    lineStart = true,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
      lineStart = true;
      quoted = false;
      continue;
    }
    if (!lineStart) continue;
    if (c === 62) quoted = true;
    else if (c === 91 && quoted) {
      out += `${text.slice(from, i)}\\`;
      from = i;
      lineStart = false;
    } else if (c === 32 || c === 9 || c === 11 || c === 12) continue;
    else if (c < 0x80) lineStart = false;
    else {
      // A whole code point: a supplementary one is two code units.
      const point = text.codePointAt(i);
      if (!INVISIBLE.test(String.fromCodePoint(point))) lineStart = false;
      else if (point > 0xffff) i++;
    }
  }
  return from === 0 ? text : out + text.slice(from);
}

/** A replaced directive's place in the expanded text: two lone surrogates around its number. */
const MARK_OPEN = "\uDBFF\uDBFE";
const MARK_CLOSE = "\uDBFE\uDBFF";

/** The ids of a readable `doc` include, else null. */
function includeIds(entry) {
  const target = entry?.target;
  if (!validTarget(target)) return null;
  return {
    documentId: target.documentId,
    revisionId: target.revisionId,
    publicationId: target.publicationId ?? null,
  };
}

/** The table's embeds, each tagged with its own directive index (kept through re-indexing). */
function tagged(embeds) {
  return (Array.isArray(embeds) ? embeds : []).map((embed) =>
    isRecord(embed)
      ? {
          ...embed,
          sourceDirective: embed.directive,
          ...(Array.isArray(embed.embeds)
            ? { embeds: tagged(embed.embeds) }
            : {}),
        }
      : embed,
  );
}

/** The table's include entry a placeholder's path leads to (indices into each whole text). */
function entryAt(embeds, path) {
  let entries = embeds,
    entry = null;
  for (const index of path) {
    entry =
      (Array.isArray(entries) ? entries : []).find(
        (e) => e?.sourceDirective === index && e.name === "include",
      ) ?? null;
    if (!entry) return null;
    entries = entry.embeds;
  }
  return entry;
}

/** The embed directives in a container's body (0 without one). */
function embedsIn(body) {
  if (typeof body !== "string" || !body.includes("::")) return 0;
  return parseDocumentBody(body, 0).directives.filter((d) =>
    EMBED_DIRECTIVES.includes(d.name),
  ).length;
}

const PLACEHOLDER_NOTES = Object.freeze({
  cycle: "cycle",
  "too-deep": "too-deep",
  "over-budget": "over-budget",
  "missing-section": "missing-section",
  unbalanced: "unbalanced",
});

const overBudget = (entry) =>
  entry?.status === "over-budget" ||
  (Array.isArray(entry?.embeds) && entry.embeds.some(overBudget));

/**
 * Which directive becomes what, with every include expanded. Async: the
 * included documents are read here, through `readPart`, with exactly the
 * ids the table resolved (never one from the text) and only for an include
 * the table resolved as readable (DG-142's `expandIncludes` decides which);
 * `readPart` returns the text, or anything else when the person cannot read
 * it (a raced deletion, a lost grant); what it throws is a failure, not a
 * refusal: planFlatten rejects with the first error once the expansion
 * returns, and reads nothing after it. Without `readPart` every include is
 * `FLATTEN_NOTES.unavailable`. `documentId` is the root's own id, so an
 * include of it is a cycle.
 *
 * DG-557: `givenChart(reference, source)` returns the target of a chart whose
 * source came with the text holding the directive (`convertedCharts`), else
 * null; `source` is the included document's `{ documentId, revisionId,
 * publicationId }`, null for the root. Such a chart is written out as a
 * published one, whatever the table says: it has no entry there. It counts
 * against no embed budget, as the resolver counts it against none.
 *
 * Returns `{ text, slots, truncated }`: `text` is the root with its includes
 * expanded (included text neutralized, `neutralizeIncluded`), each slot is
 * `{ span, under, directive, body?, state, ... }` in document order, one per
 * embed directive left to write out (`part` with the table's `status`,
 * `target` and content `key`; `catalog` with the entry `name`; `note` with
 * the `FLATTEN_NOTES` key; an include's note keeps of its directive only
 * `internal: "true"`, when it is written so, DG-141), and `truncated` says an
 * include budget of this flattening (not the table's) left a part out.
 */
export async function planFlatten(
  text,
  references,
  { readPart = null, documentId = null, givenChart = null } = {},
) {
  const root = wellFormed(typeof text === "string" ? text : "");
  const embeds = tagged(references?.embeds);
  // Each included text read, by part key: its directive bodies (captions) come from it.
  const contents = new Map();
  const parses = new Map();
  const guarded = new Set();
  let sourceBytes = 0;
  // The first error `readPart` threw: DG-142's expansion takes any throw as
  // "not readable", so it is kept here and rethrown once the expansion
  // returns. A refusal comes back as a non-string; a throw is a failure (a
  // store outage), which fails the call as a figure's read does, and is
  // never shown as the note. After one, nothing else is read.
  let failed = null;
  const reader = async (ids) => {
    if (typeof readPart !== "function" || failed) return null;
    const key = partKey(ids);
    let content;
    try {
      content = await readPart({ ...ids });
    } catch (error) {
      failed ??= { error };
      return null;
    }
    if (typeof content !== "string") return null;
    // The table already kept the included texts within its source budget;
    // this only holds a reader that returns more to the same bound.
    const size = utf8Bytes(content);
    if (sourceBytes + size > DOCUMENT_BUDGETS.sourceBytes) {
      guarded.add(key);
      return null;
    }
    sourceBytes += size;
    const clean = wellFormed(content);
    contents.set(key, clean);
    return neutralizeIncluded(clean);
  };
  const bodyOf = (directive, entry, depth, source) => {
    if (!directive.container) return undefined;
    if (depth === 0)
      return directive.bodyRange
        ? root.slice(...directive.bodyRange)
        : undefined;
    // In an included text the directive's offsets are into its cut-out part:
    // the body comes from the stored text, by the table's own index.
    const key = source ? partKey(source) : null;
    const content = key ? contents.get(key) : undefined;
    if (content === undefined || !Number.isInteger(entry?.sourceDirective))
      return undefined;
    if (!parses.has(key))
      parses.set(key, parseDocumentBody(content, documentBodyStart(content)));
    const own = parses.get(key).directives[entry.sourceDirective];
    return own?.container && own.bodyRange
      ? content.slice(...own.bodyRange)
      : undefined;
  };
  // DG-141: the include a placeholder stands for, as the text holding it
  // parses it (the root, or the included text its path leads through, parsed
  // as bodyOf parses it), so a customer export can drop its note when it is
  // written `internal=true` or stands in internal text.
  let rootParse = null;
  const writtenInclude = (path) => {
    if (!Array.isArray(path) || path.length === 0) return null;
    let parsed;
    if (path.length === 1)
      parsed = rootParse ??= parseDocumentBody(root, documentBodyStart(root));
    else {
      const ids = includeIds(entryAt(embeds, path.slice(0, -1)));
      const key = ids ? partKey(ids) : null;
      const content = key ? contents.get(key) : undefined;
      if (content === undefined) return null;
      if (!parses.has(key))
        parses.set(key, parseDocumentBody(content, documentBodyStart(content)));
      parsed = parses.get(key);
    }
    const own = parsed.directives[path.at(-1)];
    return own?.name === "include" ? own : null;
  };
  const captured = [];
  const expanded = await expandIncludes({
    text: root,
    embeds,
    readPart: reader,
    documentId: typeof documentId === "string" ? documentId : null,
    embed: ({ directive, entry, under, depth, source }) => {
      if (!EMBED_DIRECTIVES.includes(directive.name)) return null;
      const body = bodyOf(directive, entry, depth, source);
      const given =
        directive.name === "chart-asset" && typeof givenChart === "function"
          ? givenChart(directive.attributes.ref ?? "", source ?? null)
          : null;
      captured.push({
        directive,
        entry: given
          ? { name: directive.name, status: "published", target: given }
          : entry,
        given: Boolean(given),
        under,
        body,
        inside: embedsIn(body),
      });
      return `${MARK_OPEN}${captured.length - 1}${MARK_CLOSE}`;
    },
  });
  if (failed) throw failed.error;
  const out = expanded.markdown;
  // Every slot and include in output order: an include before what it brings in.
  const events = [];
  for (let at = out.indexOf(MARK_OPEN); at >= 0;) {
    const close = out.indexOf(MARK_CLOSE, at + MARK_OPEN.length);
    const n = Number(out.slice(at + MARK_OPEN.length, close));
    const end = close + MARK_CLOSE.length;
    events.push({ at, order: 2, captured: captured[n], range: [at, end] });
    at = out.indexOf(MARK_OPEN, end);
  }
  for (const placeholder of expanded.placeholders)
    events.push({ at: placeholder.start, order: 1, placeholder });
  for (const source of expanded.sources)
    events.push({ at: source.start, order: 0, source });
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  const slots = [];
  let count = 0,
    crossed = false,
    truncated = false;
  for (const event of events) {
    // Every embed directive counts, as the resolver counts them (those inside
    // a replaced container too).
    if (!event.captured?.given) count += 1 + (event.captured?.inside ?? 0);
    if (event.source) continue;
    if (event.placeholder) {
      const { status, path, start, end } = event.placeholder;
      const entry = entryAt(embeds, path);
      if (overBudget(entry) || status === "over-budget") crossed = true;
      let note = PLACEHOLDER_NOTES[status] ?? "unavailable";
      if (status === "over-budget" && entry?.status !== "over-budget")
        truncated = true;
      if (status === "unreadable") {
        const ids = includeIds(entry);
        if (ids && guarded.has(partKey(ids))) {
          note = "over-budget";
          truncated = true;
        }
      }
      const written = writtenInclude(path);
      slots.push({
        span: [start, end],
        under: 0,
        directive: {
          name: "include",
          attributes:
            written?.attributes.internal === "true" ? { internal: "true" } : {},
          fragment: {},
        },
        ...(written?.internal === true ? { internal: true } : {}),
        state: "note",
        note,
      });
      continue;
    }
    const { directive, entry, under, body } = event.captured;
    const slot = {
      span: spanOf(out, event.range),
      under,
      directive: {
        name: directive.name,
        attributes: { ...directive.attributes },
        fragment: { ...directive.fragment },
      },
      // DG-141: internal text as the text holding it parses it (inside an
      // `:::internal` block, or written `internal=true`).
      ...(directive.internal === true ? { internal: true } : {}),
      ...(body !== undefined ? { body } : {}),
    };
    const note = (key) => slots.push({ ...slot, state: "note", note: key });
    if (directive.ref?.form === "catalog") {
      if (count > DOCUMENT_BUDGETS.embeds || crossed) note("over-budget");
      else
        slots.push({
          ...slot,
          state: "catalog",
          name: directive.ref.ref.slice("catalog/".length),
        });
      continue;
    }
    if (directive.ref?.form !== "ws" || !entry) {
      note("unavailable");
      continue;
    }
    if (overBudget(entry)) crossed = true;
    if (READABLE_STATUSES.includes(entry.status) && validTarget(entry.target)) {
      if (directive.name === "include") note("include");
      else
        slots.push({
          ...slot,
          state: "part",
          status: entry.status,
          target: { ...entry.target },
          key: partKey(entry.target),
          // DG-540: whether a scoped board embed's part is still on the board.
          ...(directive.name === "whiteboard" &&
          isRecord(entry.scope) &&
          typeof entry.scope.value === "string"
            ? {
                scope: {
                  value: entry.scope.value,
                  found: entry.scope.found === true,
                },
              }
            : {}),
          // DG-296: a story part's scenes as the resolver listed them for this person.
          ...(STORY_PARTS.includes(directive.name) &&
          Array.isArray(entry.scenes)
            ? {
                scenes: entry.scenes
                  .filter(isRecord)
                  .map((scene) => ({ ...scene })),
                ...(Number.isInteger(entry.moreScenes) && entry.moreScenes > 0
                  ? { moreScenes: entry.moreScenes }
                  : {}),
              }
            : {}),
        });
    } else if (["cycle", "too-deep", "over-budget"].includes(entry.status))
      note(entry.status);
    else note("unavailable");
  }
  // DG-141: each included stretch's span in `text`, outer before inner, and
  // whether it is internal text (`expandIncludes`' `sources`).
  const sources = expanded.sources.map((source) => ({
    span: [source.start, source.end],
    internal: source.internal === true,
    depth: source.depth,
  }));
  return { text: out, slots, truncated, sources };
}

/**
 * DG-540: a `::whiteboard` slot is a figure whose board text is never read:
 * no board word enters a flattened text, an export or a search row.
 */
const boardSlot = (slot) =>
  slot.state === "part" && slot.directive.name === "whiteboard";

/**
 * The parts a plan needs, each once, in document order: `{ key, target }`.
 * A `::whiteboard` needs none (`boardSlot`).
 */
export function partsToRead(plan) {
  const out = new Map();
  for (const slot of plan.slots)
    if (slot.state === "part" && !boardSlot(slot) && !out.has(slot.key))
      out.set(slot.key, { key: slot.key, target: { ...slot.target } });
  return [...out.values()];
}

const heading = (under, text) =>
  `${"#".repeat(Math.min(6, Math.max(2, under + 1)))} ${text}`;

function statusLine(slot) {
  if (slot.status === "draft")
    return "Draft: not published yet; shown as its latest version you may edit.";
  if (slot.status === "withdrawn")
    return "Withdrawn: in the trash; shown as it was last published.";
  if (slot.target.changedSinceApproval === true)
    return "Changed since this document was approved.";
  return "";
}

function kindLine(slot, digest) {
  const what = slot.target.kind === "component" ? "Component" : "Diagram";
  const kind = digest.kind ? `, kind ${inlineText(digest.kind)}` : "";
  return `${what}${kind}.`;
}

function more(total, shown) {
  return total > shown ? [`- … and ${total - shown} more.`] : [];
}

function elementLine(element) {
  const label = element.label ? `: ${inlineText(element.label)}` : "";
  const type = element.type ? ` (${inlineText(element.type)})` : "";
  return `- ${code(element.id)}${label}${type}`;
}

function flowLine(flow) {
  const label = flow.label ? `: ${inlineText(flow.label)}` : "";
  return `- ${code(flow.from)} → ${code(flow.to)}${label}`;
}

const paragraphs = (...blocks) =>
  blocks.filter((block) => block && block.length).join("\n\n");

function diagramBlock(slot, digest) {
  const title = heading(slot.under, inlineText(slot.target.title) || "Diagram");
  if (!digest?.ok)
    return paragraphs(
      title,
      kindLine(slot, {}),
      "> [Its contents could not be read as a diagram.]",
    );
  const { elements, flows } = digest;
  const shownElements = elements.slice(0, FLATTEN_LIMITS.elements);
  const shownFlows = flows.slice(0, FLATTEN_LIMITS.flows);
  return paragraphs(
    title,
    [kindLine(slot, digest), statusLine(slot)].filter(Boolean).join(" "),
    quotedText(slot.body ?? digest.summary),
    elements.length
      ? [
          `Elements (${elements.length}):`,
          ...shownElements.map(elementLine),
          ...more(elements.length, shownElements.length),
        ].join("\n")
      : "",
    flows.length
      ? [
          `Flows (${flows.length}):`,
          ...shownFlows.map(flowLine),
          ...more(flows.length, shownFlows.length),
        ].join("\n")
      : "",
  );
}

function targetsLine(step) {
  const shown = step.targets.slice(0, FLATTEN_LIMITS.targets);
  if (!shown.length) return "";
  const rest = step.targets.length - shown.length;
  return `Targets: ${shown.map(code).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}.`;
}

function storyBlock(slot, digest) {
  const title = inlineText(slot.target.title) || "Diagram";
  if (!digest?.ok)
    return paragraphs(
      heading(slot.under, title),
      "> [Its contents could not be read as a diagram.]",
    );
  const stepId = slot.directive.fragment.step;
  if (stepId !== undefined) {
    const step = digest.steps.find((candidate) => candidate.id === stepId);
    if (!step)
      return paragraphs(
        heading(slot.under, title),
        "> [This step is not in the story.]",
      );
    return paragraphs(
      heading(slot.under, inlineText(step.title) || "Story step"),
      [`Story step ${code(stepId)} of ${title}.`, statusLine(slot)]
        .filter(Boolean)
        .join(" "),
      quotedText(slot.body ?? step.text),
      targetsLine(step),
    );
  }
  const shown = digest.steps.slice(0, FLATTEN_LIMITS.steps);
  return paragraphs(
    heading(slot.under, `${title}: story`),
    [
      `The story of this ${slot.target.kind === "component" ? "component" : "diagram"}, ${digest.steps.length} step(s).`,
      statusLine(slot),
    ]
      .filter(Boolean)
      .join(" "),
    quotedText(slot.body),
    ...shown.map((step, number) =>
      paragraphs(
        `${number + 1}. ${inlineText(step.title) || "Untitled step"}${step.id ? ` (${code(step.id)})` : ""}`,
        quotedText(step.text),
        targetsLine(step),
      ),
    ),
    ...more(digest.steps.length, shown.length),
  );
}

function elementBlock(slot, digest) {
  const title = inlineText(slot.target.title) || "Diagram";
  const node = slot.directive.fragment.node;
  if (!digest?.ok)
    return paragraphs(
      heading(slot.under, title),
      "> [Its contents could not be read as a diagram.]",
    );
  const element = digest.elements.find((candidate) => candidate.id === node);
  if (!element) {
    const outer =
      typeof node === "string" && node.includes(".")
        ? digest.elements.find(
            (candidate) => candidate.id === node.slice(0, node.indexOf(".")),
          )
        : undefined;
    return paragraphs(
      heading(slot.under, title),
      outer
        ? `> [Element ${code(node)} is inside ${code(outer.id)}, a diagram it embeds; it is not expanded here.]`
        : "> [This element is not in the diagram.]",
    );
  }
  return paragraphs(
    heading(slot.under, inlineText(element.label) || code(element.id)),
    [`Element ${code(element.id)} of ${title}.`, statusLine(slot)]
      .filter(Boolean)
      .join(" "),
    [
      element.type ? `- Type: ${inlineText(element.type)}` : "",
      element.subtitle ? `- Subtitle: ${inlineText(element.subtitle)}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    quotedText(slot.body ?? element.description),
  );
}

function catalogBlock(slot, entry) {
  if (!entry) return FLATTEN_NOTES.unavailable;
  const name = typeof entry.name === "string" ? entry.name : slot.name;
  return paragraphs(
    heading(slot.under, inlineText(entry.label) || code(name)),
    `Catalog entry ${code(`catalog/${name}`)}.`,
    [
      entry.part === true ? "- Part: yes" : "",
      isText(entry.kind) ? `- Kind: ${inlineText(entry.kind)}` : "",
      isText(entry.capability)
        ? `- Capability: ${inlineText(entry.capability)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    quotedText(slot.body ?? entry.description) || "> [No description yet.]",
    isText(entry.documentation)
      ? quotedText(entry.documentation, FLATTEN_LIMITS.documentation)
      : "",
  );
}

/**
 * DG-261 (RS-23 contract §8): a project as the Markdown export writes it,
 * `**<name>** (<type>, <stage>) — <summary>` (without a summary the dash and
 * summary are left out), every part escaped as one line (`inlineText`), then
 * the status line of a draft, a withdrawn project or one changed since
 * approval. A text that does not read as a project is its title and a note.
 */
export function projectLine(slot, digest) {
  const title = inlineText(slot.target?.title) || "Project";
  if (!digest?.ok || digest.project !== true)
    return paragraphs(
      `**${title}**`,
      "> [Its contents could not be read as a project.]",
    );
  const name = inlineText(digest.name) || title;
  const facts = [digest.type, digest.stage]
    .map((part) => inlineText(part))
    .filter(Boolean);
  const summary = inlineText(digest.summary, 400);
  return paragraphs(
    `**${name}**${facts.length ? ` (${facts.join(", ")})` : ""}${summary ? ` — ${summary}` : ""}`,
    statusLine(slot),
  );
}

/**
 * DG-258 (RS-22 contract §10): a product as the Markdown export writes it,
 * `**<name>** — <summary>` (without a summary the dash and summary are left
 * out), every part escaped as one line (`inlineText`), then the status line
 * of a draft, a withdrawn product or one changed since approval. A text that
 * does not read as a product is its title and a note.
 */
export function productLine(slot, digest) {
  const title = inlineText(slot.target?.title) || "Product";
  if (!digest?.ok || digest.product !== true)
    return paragraphs(
      `**${title}**`,
      "> [Its contents could not be read as a product.]",
    );
  const name = inlineText(digest.name) || title;
  const summary = inlineText(digest.summary, 400);
  return paragraphs(
    `**${name}**${summary ? ` — ${summary}` : ""}`,
    statusLine(slot),
  );
}

/**
 * DG-554: a placed chart (`::chart-asset`) as the Markdown export writes it:
 * a heading with its title (the placement's own, else the chart's, else
 * "Chart"), `<Form> chart.` and the status line, its data
 * as a table (every cell escaped as one line, `inlineText`; rows and columns
 * past `FLATTEN_LIMITS` counted), its source note, and the placement's
 * caption. A text that does not read as a chart is its title and a note.
 */
export function chartBlock(slot, digest) {
  const named = inlineText(
    decodeDirectiveValue(slot.directive.attributes.title ?? ""),
  );
  const fallback = inlineText(slot.target?.title) || "Chart";
  if (!digest?.ok || digest.chart !== true)
    return paragraphs(
      heading(slot.under, named || fallback),
      "> [Its contents could not be read as a chart.]",
    );
  const title = named || inlineText(digest.title) || fallback;
  const form = digest.form
    ? `${inlineText(digest.form[0].toUpperCase() + digest.form.slice(1))} chart.`
    : "Chart.";
  const cell = (text) => inlineText(text, FLATTEN_LIMITS.label) || " ";
  const table = digest.fromTable
    ? CHART_ROWS_NOTE
    : digest.columns.length
      ? [
          `| ${digest.columns.map(cell).join(" | ")} |`,
          `| ${digest.columns.map(() => "---").join(" | ")} |`,
          ...digest.rows.map(
            (row) =>
              `| ${digest.columns.map((_, i) => cell(row[i] ?? "")).join(" | ")} |`,
          ),
        ].join("\n")
      : "";
  const counted = [
    !digest.fromTable && digest.rowCount > digest.rows.length
      ? `${digest.rowCount - digest.rows.length} more row(s) not listed.`
      : "",
    !digest.fromTable && digest.columnCount > digest.columns.length
      ? `${digest.columnCount - digest.columns.length} more column(s) not listed.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return paragraphs(
    heading(slot.under, title),
    [form, statusLine(slot)].filter(Boolean).join(" "),
    table,
    counted,
    digest.source ? `Source: ${inlineText(digest.source, 400)}` : "",
    quotedText(slot.directive.attributes.caption),
  );
}

/** DG-540: a board embed's scope in words, from the grammar's fragment. */
function boardScopeWords(scope) {
  if (!isRecord(scope)) return "";
  if (scope.type === "frame") return `frame ${inlineText(scope.id)}`;
  if (scope.type === "area") return `area ${inlineText(scope.name)}`;
  if (scope.type === "rect" && isRecord(scope.rect)) {
    const { x, y, w, h } = scope.rect;
    return `the region at ${x}, ${y}, ${w} by ${h}`;
  }
  if (scope.type === "steps" && Array.isArray(scope.ids))
    return `${scope.ids.length === 1 ? "step" : "steps"} ${scope.ids
      .slice(0, FLATTEN_LIMITS.steps)
      .map((id) => inlineText(id))
      .join(", ")}`;
  return "";
}

/** DG-540: the note of a scoped board embed whose part is no longer on the board. */
export const FLATTEN_BOARD_SCOPE_GONE =
  "> [This part of the whiteboard is no longer on it.]";

/**
 * DG-540: a whiteboard figure (`::whiteboard`) as the Markdown export writes
 * it: a heading with the board's title, `Whiteboard figure` with its scope
 * in words and the status line, a note when the scoped part is gone, and
 * the embed's caption. No text of the board itself: it is never read here.
 */
export function whiteboardBlock(slot) {
  const where = boardScopeWords(slot.directive.fragment?.scope);
  return paragraphs(
    heading(slot.under, inlineText(slot.target?.title) || "Whiteboard"),
    [
      where ? `Whiteboard figure: ${where}.` : "Whiteboard figure.",
      statusLine(slot),
    ]
      .filter(Boolean)
      .join(" "),
    slot.scope?.found === false ? FLATTEN_BOARD_SCOPE_GONE : "",
    quotedText(slot.directive.attributes.caption),
  );
}

/** DG-296: what a scene of a story part is called (story-part.tsx's labels). */
const SCENE_TYPES = Object.freeze({
  slide: "Slide",
  diagram: "Diagram",
  illustration: "Illustration",
  chart: "Chart",
  whiteboard: "Whiteboard",
  "document-excerpt": "Document excerpt",
  image: "Image",
  demo: "Demo",
  video: "Video",
});

/** The placeholder of a scene the person may not read: its note, no title, only the story author's fallback. */
function scenePlaceholder(scene) {
  return paragraphs(flattenSceneNote(scene.status), quotedText(scene.fallback));
}

/**
 * One readable scene of a story part: its title (the resolver's), its kind,
 * and, when the scene is one of the story read for this slot, its words from
 * `digest` (`digestStory`, the same revision the resolver listed it from).
 * The story's own scenes are keyed by their id; a scene reached through a
 * shared section is keyed `<instance>/<id>` (story-resolution.mjs: ids never
 * hold `/`) and lives in another story, so it has only its title and kind
 * here. An asset scene is the story's own: its `documentId` is the asset's.
 */
function sceneBlock(level, scene, slot, digest) {
  const own =
    digest?.ok === true &&
    typeof scene.id === "string" &&
    !scene.id.includes("/");
  const words = own
    ? digest.scenes.find((candidate) => candidate.id === scene.id)
    : undefined;
  const story = inlineText(slot.target.title) || "Story";
  const kind = SCENE_TYPES[scene.type] ?? "Scene";
  return paragraphs(
    `${"#".repeat(Math.min(6, Math.max(2, level)))} ${inlineText(scene.title) || "Untitled scene"}`,
    [
      words ? `${kind} scene ${code(scene.id)} of ${story}.` : `${kind} scene.`,
      statusLine(slot),
    ]
      .filter(Boolean)
      .join(" "),
    quotedText(words?.text),
    quotedText(words?.explanation),
    isText(words?.caption) ? `Caption: ${inlineText(words.caption, 400)}` : "",
    isText(words?.alt) ? `Alt text: ${inlineText(words.alt, 400)}` : "",
    quotedText(words?.fallback),
  );
}

/**
 * DG-296: a `::scene` or `::section` part, as the resolver listed its scenes
 * for this person (the slot's `scenes`): `::scene` its one scene, `::section`
 * a heading and each scene one level below it. A scene the person may not
 * read is its `flattenSceneNote` (and the story author's fallback),
 * never a title; a part that lists no scene says so.
 */
function storyPartBlock(slot, digest) {
  const scenes = Array.isArray(slot.scenes) ? slot.scenes : [];
  const caption = quotedText(slot.directive.attributes.caption);
  const story = inlineText(slot.target.title) || "Story";
  const level = Math.max(2, slot.under + 1);
  const one = (scene, at) =>
    scene.status === "ok"
      ? sceneBlock(at, scene, slot, digest)
      : scenePlaceholder(scene);
  if (slot.directive.name === "scene") {
    if (!scenes.length)
      return paragraphs(
        heading(slot.under, story),
        statusLine(slot),
        "> [This part shows no scenes.]",
      );
    return paragraphs(one(scenes[0], level), caption);
  }
  const section = slot.directive.fragment.section;
  return paragraphs(
    heading(slot.under, `${story}: scenes`),
    [
      `${scenes.length + (slot.moreScenes ?? 0)} scene(s) of ${section !== undefined ? `section ${code(section)}` : "its default route"}.`,
      statusLine(slot),
    ]
      .filter(Boolean)
      .join(" "),
    caption,
    ...scenes.map((scene) => one(scene, level + 1)),
    ...(slot.moreScenes ? [`- … and ${slot.moreScenes} more.`] : []),
    scenes.length ? "" : "> [This part shows no scenes.]",
  );
}

/** The read-budget key of a catalog card (`readPlan`'s `over`). */
export const catalogKey = (name) => `catalog:${name}`;

function renderSlot(slot, parts, catalog, over) {
  if (slot.state === "note") return FLATTEN_NOTES[slot.note];
  if (slot.state === "catalog") {
    if (over.has(catalogKey(slot.name))) return FLATTEN_NOTES["over-budget"];
    return catalog
      ? catalogBlock(slot, catalog(slot.name))
      : FLATTEN_NOTES.unavailable;
  }
  if (boardSlot(slot)) return whiteboardBlock(slot);
  if (over.has(slot.key)) return FLATTEN_NOTES["over-budget"];
  if (!parts.has(slot.key)) return FLATTEN_NOTES.unavailable;
  const content = parts.get(slot.key);
  if (STORY_PARTS.includes(slot.directive.name))
    return storyPartBlock(
      slot,
      typeof content === "string" ? digestStory(content) : content,
    );
  if (slot.directive.name === "project")
    return projectLine(
      slot,
      typeof content === "string" ? digestProject(content) : content,
    );
  if (slot.directive.name === "product")
    return productLine(
      slot,
      typeof content === "string" ? digestProduct(content) : content,
    );
  if (slot.directive.name === "chart-asset")
    return chartBlock(
      slot,
      typeof content === "string" ? digestChart(content) : content,
    );
  const digest = typeof content === "string" ? digestDiagram(content) : content;
  switch (slot.directive.name) {
    case "diagram":
      return diagramBlock(slot, digest);
    case "story":
      return storyBlock(slot, digest);
    case "element":
      return elementBlock(slot, digest);
    default:
      return FLATTEN_NOTES.unavailable;
  }
}

/**
 * Whether `renderSlot` writes this slot out as content (not as a note): a
 * diagram, story, element, project (DG-261) or product (DG-258) the read gave and the read
 * budget left in, or a catalog card the lookup finds.
 */
function writtenOut(slot, parts, catalog, over) {
  if (slot.state === "catalog")
    return (
      !over.has(catalogKey(slot.name)) &&
      typeof catalog === "function" &&
      Boolean(catalog(slot.name))
    );
  // DG-540: a board figure is written out without a read.
  if (boardSlot(slot)) return true;
  return (
    slot.state === "part" &&
    [
      "diagram",
      "story",
      "element",
      "project",
      "product",
      "chart-asset",
    ].includes(slot.directive.name) &&
    !over.has(slot.key) &&
    parts.has(slot.key)
  );
}

/**
 * One slot's block. DG-141: a caller's `custom(slot, fallback)` may replace
 * the text of a slot this module would write out as content (`writtenOut`);
 * `fallback()` is that text. A string it returns stands in its place; any
 * other value keeps the fallback. A note (restricted, unknown, cycle, over
 * budget, ...) is never offered, so the hook can neither show a part the
 * person may not read nor drop a note.
 */
async function writeSlot(slot, parts, catalog, over, custom) {
  const fallback = () => renderSlot(slot, parts, catalog, over);
  if (!writtenOut(slot, parts, catalog, over)) return fallback();
  const value = await custom(slot, fallback);
  return typeof value === "string" ? value : fallback();
}

/** A catalog lookup by entry name (or a legacy vendor/slug alias) over `entries`. */
export function catalogLookup(entries) {
  const byName = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    if (entry.vendor === "lucide") continue;
    if (!byName.has(entry.name)) byName.set(entry.name, entry);
  }
  for (const entry of byName.values())
    if (typeof entry.vendor === "string" && typeof entry.slug === "string") {
      const alias = `${entry.vendor}/${entry.slug}`;
      if (!byName.has(alias)) byName.set(alias, entry);
    }
  return (name) => byName.get(name);
}

/** The bytes a catalog card's own text adds to the read budget. */
function cardBytes(entry) {
  if (!isRecord(entry)) return 0;
  return ["label", "kind", "capability", "description", "documentation"]
    .map((key) => (typeof entry[key] === "string" ? utf8Bytes(entry[key]) : 0))
    .reduce((sum, size) => sum + size, 0);
}

/**
 * Reads what a plan's slots need, in document order, within the read
 * budget: each part the table resolved as readable once (`read(target)`:
 * its source text, or undefined when the person cannot read it), and the
 * catalog once, at its first card (`readCatalog()`: a `catalogLookup`, or
 * null). Only what the person may read counts: a refused read, a card the
 * person cannot see and every part the table did not resolve add nothing,
 * so whether a part is read never depends on anything hidden from them.
 * A source or card that would take the total past `budget` is not parsed:
 * it and every later part and card become `over` (rendered
 * `FLATTEN_NOTES["over-budget"]`) and nothing more is read. Included
 * documents are not read here: `planFlatten` read them. Returns `{ parts, catalog, over, spent }` for
 * `flattenDocument`; `spent` is the bytes parsed.
 */
export async function readPlan(
  plan,
  {
    read,
    readCatalog = async () => null,
    budget = FLATTEN_READ_BUDGET_BYTES,
    digest = digestDiagram,
  },
) {
  const parts = new Map();
  const over = new Set();
  const seen = new Set();
  let catalog,
    spent = 0,
    closed = false;
  const take = (key, size) => {
    if (!closed && spent + size <= budget) {
      spent += size;
      return true;
    }
    closed = true;
    over.add(key);
    return false;
  };
  for (const slot of plan.slots) {
    if (boardSlot(slot)) continue;
    if (slot.state === "part") {
      if (seen.has(slot.key)) continue;
      seen.add(slot.key);
      if (closed) {
        over.add(slot.key);
        continue;
      }
      const content = await read({ ...slot.target });
      if (typeof content !== "string") continue;
      // DG-261: a project file is digested as a project, whatever `digest`
      // the caller gives for figures (only ::project accepts one); DG-258: a
      // product file as a product (only ::product accepts one).
      if (take(slot.key, utf8Bytes(content)))
        parts.set(
          slot.key,
          slot.directive.name === "project"
            ? digestProject(content)
            : slot.directive.name === "product"
              ? digestProduct(content)
              : slot.directive.name === "chart-asset"
                ? digestChart(content)
                : STORY_PARTS.includes(slot.directive.name)
                  ? digestStory(content)
                  : digest(content),
        );
    } else if (slot.state === "catalog") {
      const key = catalogKey(slot.name);
      if (seen.has(key)) continue;
      seen.add(key);
      if (closed) {
        over.add(key);
        continue;
      }
      if (catalog === undefined) catalog = (await readCatalog()) ?? null;
      take(key, catalog ? cardBytes(catalog(slot.name)) : 0);
    }
  }
  return { parts, catalog: catalog ?? null, over, spent };
}

/**
 * The flattened Markdown. `parts`: a Map from `partKey` to the part's text
 * (or a `digestDiagram` result); a missing key is a part that could not be
 * read. `catalog`: a lookup from entry name to entry (`catalogLookup`), or
 * null when no catalog can be read. `over`: the part keys and catalog keys
 * the read budget left unread (`readPlan`). Without `plan` it is planned
 * here from `text`, `references` and `readPart` (`planFlatten`).
 * `renderSlot` (DG-141, optional): `(slot, fallback) => string | null`, or a
 * promise of one, for the diagram, story, element and catalog slots written
 * out as content (`writeSlot`); its text counts toward `budget` like the
 * default. Without it the output is unchanged. Returns
 * `{ markdown, truncated }`; `truncated` is true when a budget of this
 * flattening replaced or cut anything.
 */
export async function flattenDocument({
  text,
  references,
  readPart = null,
  documentId = null,
  plan,
  parts = new Map(),
  catalog = null,
  over = new Set(),
  budget = FLATTEN_BUDGET_BYTES,
  renderSlot: custom = null,
}) {
  plan ??= await planFlatten(text, references, { readPart, documentId });
  const source = plan.text;
  const { slots } = plan;
  // The root's own text between the slots, and what stays after each.
  const segments = [];
  let at = 0;
  for (const slot of slots) {
    segments.push(source.slice(at, slot.span[0]));
    at = slot.span[1];
  }
  segments.push(source.slice(at));
  const sizes = segments.map(utf8Bytes);
  const after = new Array(segments.length).fill(0);
  for (let i = segments.length - 2; i >= 0; i--)
    after[i] = after[i + 1] + sizes[i + 1];
  let out = "",
    used = 0,
    exhausted = false;
  for (const [i, slot] of slots.entries()) {
    out += segments[i];
    used += sizes[i];
    let block = exhausted
      ? FLATTEN_NOTES["over-budget"]
      : typeof custom === "function"
        ? await writeSlot(slot, parts, catalog, over, custom)
        : renderSlot(slot, parts, catalog, over);
    let size = utf8Bytes(block);
    // Room for this block, the rest of the root and a note for every later slot.
    const reserve = after[i] + (slots.length - i - 1) * NOTE_MAX_BYTES;
    if (!exhausted && used + size + reserve > budget) {
      exhausted = true;
      block = FLATTEN_NOTES["over-budget"];
      size = utf8Bytes(block);
    }
    out += block;
    used += size;
  }
  out += segments[segments.length - 1];
  used += sizes[sizes.length - 1];
  const unread = slots.some(
    (slot) =>
      (slot.state === "part" && over.has(slot.key)) ||
      (slot.state === "catalog" && over.has(catalogKey(slot.name))),
  );
  const truncated = exhausted || unread || plan.truncated === true;
  if (used <= budget) return { markdown: out, truncated };
  // Only a root whose own text and notes exceed the budget gets here: cut it
  // at a line end within the budget.
  const suffix = `\n${FLATTEN_NOTES.truncated}\n`;
  const room = budget - utf8Bytes(suffix);
  let cut = new TextDecoder().decode(
    ENCODER.encode(out).subarray(0, Math.max(0, room)),
  );
  if (cut.endsWith("\uFFFD")) cut = cut.slice(0, -1);
  const line = cut.lastIndexOf("\n");
  cut = line >= 0 ? cut.slice(0, line) : "";
  return { markdown: `${cut}${suffix}`, truncated: true };
}
