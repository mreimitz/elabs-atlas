/**
 * DG-141 step 10: what the Markdown zip and the PDF export of a research bundle (DG-146) start
 * from. Pure: no React, no I/O, browser and Node alike.
 *
 * `exportSource({ text, references })` gives the `{ text, references }` both exports consume (the
 * Markdown zip through `planFlatten`, the print view through the document page's renderer). A
 * text that is not a research document (`isResearchDocument`), or one without a part boundary, is
 * returned as it is, the same object. A research bundle becomes one plain document:
 *
 * - the document's own front matter and the topic body, byte for byte up to the first part
 *   boundary (the cover reads its title, customer, author, version and date from that front
 *   matter);
 * - then every part in reading order (`bundlePartsInReadingOrder`, server/managed/research-bundle.mjs:
 *   a part with a null path and every later repeat of a path are left out), each as a heading of
 *   its title followed by its body. The title is the one the reading page lists (`bundleEntries`,
 *   src/managed/bundle-parts.ts: the part's front-matter `title` when it is readable text, else its
 *   last path segment), on one line, with the marks that would make Markdown of it escaped. A
 *   part's marker line and its own front matter are never written.
 * - Each body is the cut a `::include{part=…}` of that part shows (`includedPart`,
 *   server/managed/document-includes.mjs): re-levelled, and sealed on its own, so a block or code
 *   sample its part leaves open at the end of the text cannot take in the parts placed after it.
 *   A part whose cut cannot be sealed refuses the export (`BundleExportError`).
 *
 * Audience. `exportSource(source, { audience })`: for any audience other than exactly
 * `"internal"` (none given included) the source is a customer export's, and a part a customer
 * export would show nothing of is left out whole, its title too, so neither the text nor the PDF
 * contents name what the author hid. Nothing shown is decided by the customer filter itself
 * (`exportPlan(…, "customer")`, ./customer-plan.ts) over the part's title heading and cut: when
 * only blanks are left after the title (the body held only `:::internal` blocks, directives
 * written `internal=true` and blank lines), the part is left out like a repeated path, with its
 * embeds. The filter's own refusal (`CustomerExportError`) is passed on: the customer export of
 * that text would refuse it too. An internal export keeps every part.
 *
 * Heading levels. A part's title is a heading of level 1 plus the number of its ancestors in the
 * part tree that have a part of their own written out, at most 6: `notes/a` is 1, `notes/a/b`
 * under it 2, `notes/a/b/c` 3. A folder without a part of its own (`notes`, or `sources/web` when
 * only `sources/web/x` exists), and a part a customer export leaves out, writes no heading and
 * adds no level, so a contents page never shows a part two levels under its nearest titled
 * ancestor. A part's own headings are shifted down by its
 * title's level (its `#` becomes title level + 1, clamped to 6), so none outranks its title. The
 * topic's own headings stay as written.
 *
 * Pairing. The resolver's `references.embeds` are paired with the text's directives by index:
 * `planFlatten` (through DG-142's `expandIncludes`) and the document page's model
 * (`documentBodyModel`, src/managed/document-embeds.ts) both take the embed whose `directive` is
 * the directive's index in `parseDocumentBody(text, documentBodyStart(text)).directives` (part
 * markers and `:::internal` blocks included) and whose `name` and `reference` match its own;
 * nested embeds index each included document's own text. Dropping the markers and reordering the
 * parts moves those indices, so the root's embeds are renumbered to the new text (nested ones
 * stay as they are), the embeds of left-out parts are dropped, and `changedSinceApproval`, when
 * it is a count, loses the flagged parts dropped with them. The new numbering is checked, not
 * assumed: every piece's directives are matched one for one, in order, with the original
 * directives of that stretch (name, form, attributes as written and internal flag), and the whole
 * new text is parsed once more and must give exactly those directives, with the same containers
 * around them, no part boundary and each title as a plain heading at its level. Any difference
 * refuses the export (`BundleExportError`): no export ever pairs a directive with another's embed.
 */
import {
  documentBodyStart,
  isResearchDocument,
  parseDocumentBody,
  type ParsedDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { includedPart } from "../../../server/managed/document-includes.mjs";
import { bundlePartsInReadingOrder } from "../../../server/managed/research-bundle.mjs";
import { bundleEntries } from "../bundle-parts";
import type { DocumentReferences, ResolvedEmbed } from "../document-embeds";
import { exportPlan, type ExportAudience } from "./customer-plan";

type Directive = ParsedDocumentBody["directives"][number];

/** What both exports read: the text and the resolver's references of exactly that text. */
export interface ExportSource {
  text: string;
  references: DocumentReferences | null;
}

export interface ExportSourceOptions {
  /** Who the export is for; anything other than exactly `"internal"` is a customer export. */
  audience?: ExportAudience;
}

export type BundleExportProblem = "unclosed-part" | "not-kept";

const MESSAGES: Readonly<Record<BundleExportProblem, string>> = {
  "unclosed-part":
    "This research bundle has a part that leaves a block or code sample open, so Atlas cannot place the parts after it safely. Close the block in that part and export again.",
  "not-kept":
    "Atlas could not put the parts of this research bundle in reading order and keep every figure and include in its own part, so no export was made.",
};

/** A research bundle that cannot be exported safely; nothing is produced. */
export class BundleExportError extends Error {
  readonly code: BundleExportProblem;
  constructor(code: BundleExportProblem) {
    super(MESSAGES[code]);
    this.name = "BundleExportError";
    this.code = code;
  }
}

const MAX_LEVEL = 6;

/** The title level of `path`: 1 plus its ancestors written out with a title, at most 6. */
function titleLevel(path: string, written: ReadonlySet<string>): number {
  let ancestors = 0;
  for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1))
    if (written.has(path.slice(0, at))) ancestors += 1;
  return Math.min(MAX_LEVEL, 1 + ancestors);
}

/** Blanks, line breaks and invisible characters only. */
const BLANK = /^[\s\p{Cc}\p{Cf}]*$/u;

/**
 * Whether a customer export shows nothing of a part but its title: the customer filter
 * (`exportPlan`) over a title heading at `level` and the part's cut leaves only blanks after
 * the heading. Throws the filter's `CustomerExportError` when it refuses the text.
 */
function nothingForCustomers(level: number, markdown: string): boolean {
  const heading = `${"#".repeat(level)} Part\n\n`;
  const { text } = exportPlan(
    { text: heading + markdown, slots: [], sources: [] },
    "customer",
  );
  // The filter never removes a heading line; if it did, nothing here can be trusted.
  if (!text.startsWith(heading)) throw new BundleExportError("not-kept");
  return BLANK.test(text.slice(heading.length));
}

/**
 * What would make Markdown, an Atlas heading id or a closing `#` run of a heading's text: escaped
 * with a backslash, which every CommonMark reader shows as the mark itself. `:` only before a
 * letter (a text directive), `&` only before a letter or `#` (an entity).
 */
const HEADING_MARKS = /[\\`*_[\]<~{}#]|:(?=[A-Za-z])|&(?=[#A-Za-z])/g;

/** A title as one line of heading text; a blank one is the path's last segment. */
function headingText(title: string | null, path: string): string {
  const plain = (value: string) =>
    value
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  const line =
    plain(title ?? "") || plain(path.slice(path.lastIndexOf("/") + 1));
  return line.replace(HEADING_MARKS, "\\$&");
}

const directivesOf = (text: string): Directive[] =>
  parseDocumentBody(text, documentBodyStart(text)).directives;

/** What must stay equal for a directive to be the same one in the new text. */
const signature = (directive: Directive): string =>
  JSON.stringify([
    directive.name,
    directive.container === true,
    directive.attributes,
    directive.internal === true,
  ]);

/** Parts flagged `changedSinceApproval` in an embed and its nested embeds. */
function flagged(embed: ResolvedEmbed | null | undefined): number {
  if (!embed || typeof embed !== "object") return 0;
  const own = embed.target?.changedSinceApproval === true ? 1 : 0;
  const nested = Array.isArray(embed.embeds) ? embed.embeds : [];
  return nested.reduce((sum, inner) => sum + flagged(inner), own);
}

/** `references` renumbered by `moved` (original directive index to new index). */
function renumbered(
  references: DocumentReferences,
  moved: ReadonlyMap<number, number>,
): DocumentReferences {
  const kept: ResolvedEmbed[] = [];
  let dropped = 0;
  for (const embed of Array.isArray(references.embeds)
    ? references.embeds
    : []) {
    const index =
      embed && Number.isInteger(embed.directive)
        ? moved.get(embed.directive)
        : undefined;
    if (index === undefined) dropped += flagged(embed);
    else kept.push({ ...embed, directive: index });
  }
  // Document order of the new text (stable: repeated indices keep their order).
  kept.sort((a, b) => a.directive - b.directive);
  const changed = references.changedSinceApproval;
  return {
    ...references,
    embeds: kept,
    ...(typeof changed === "number"
      ? { changedSinceApproval: Math.max(0, changed - dropped) }
      : {}),
  };
}

/**
 * The export source of `source` for `options.audience` (a customer export unless exactly
 * `"internal"`): unchanged (the same object) for a text that is not a research bundle, else the
 * bundle as one document with its references renumbered to it (see the module comment). Throws
 * `BundleExportError` when the parts cannot be placed with every directive kept, and, for a
 * customer export, the customer filter's `CustomerExportError` when it refuses a part.
 */
export function exportSource<S extends ExportSource>(
  source: S,
  options: ExportSourceOptions = {},
): S {
  const customer = options?.audience !== "internal";
  const { text } = source;
  if (typeof text !== "string" || !isResearchDocument(text)) return source;
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  if (!parsed.parts.length) return source;
  const [topic, ...parts] = bundlePartsInReadingOrder(text, parsed);
  const entries = parts.length ? bundleEntries(text, parsed) : null;
  if (
    parts.length &&
    (!entries ||
      entries.length !== parts.length + 1 ||
      parts.some((part, i) => entries[i + 1]!.path !== part.path))
  )
    throw new BundleExportError("not-kept");
  // The parts written out so far. A part's ancestors come before it in reading order.
  const written = new Set<string>();
  const original = parsed.directives;
  const moved = new Map<number, number>();
  let count = 0;

  /** Pairs the directives of `piece` with the original ones of [from, to), one for one. */
  const place = (piece: string, from: number, to: number) => {
    const own = directivesOf(piece);
    const theirs: number[] = [];
    original.forEach((directive, index) => {
      if (directive.range[0] >= from && directive.range[0] < to)
        theirs.push(index);
    });
    if (own.length !== theirs.length) throw new BundleExportError("not-kept");
    theirs.forEach((index, k) => {
      if (signature(original[index]!) !== signature(own[k]!))
        throw new BundleExportError("not-kept");
      moved.set(index, count + k);
    });
    count += own.length;
  };

  let out = text.slice(0, topic.end);
  place(out, 0, topic.end);
  const titles: { at: number; level: number }[] = [];
  parts.forEach((part, i) => {
    const path = part.path as string;
    const level = titleLevel(path, written);
    const cut = includedPart(text, { part: path, under: level, parsed });
    if (!cut) throw new BundleExportError("unclosed-part");
    // Nothing of it reaches a customer: not even its title is written.
    if (customer && nothingForCustomers(level, cut.markdown)) return;
    written.add(path);
    out = out.replace(/(?:\r?\n)+$/, "");
    if (out) out += "\n\n";
    titles.push({ at: out.length, level });
    out += `${"#".repeat(level)} ${headingText(entries![i + 1]!.title, path)}\n\n`;
    place(cut.markdown, part.bodyStart, part.end);
    out += cut.markdown;
  });
  // One line ending at the end, as at every join.
  out = out.replace(/(?:\r?\n)+$/, "");
  if (out) out += "\n";

  // The whole new text, parsed once more: the same directives, nothing else.
  const check = parseDocumentBody(out, documentBodyStart(out));
  if (
    check.parts.length ||
    check.directives.length !== count ||
    moved.size !== count
  )
    throw new BundleExportError("not-kept");
  for (const [index, at] of moved) {
    const before = original[index]!;
    const after = check.directives[at]!;
    if (signature(before) !== signature(after))
      throw new BundleExportError("not-kept");
    const parent =
      before.parent === undefined ? undefined : moved.get(before.parent);
    if (before.parent !== undefined && parent === undefined)
      throw new BundleExportError("not-kept");
    if (after.parent !== parent) throw new BundleExportError("not-kept");
  }
  const headings = new Map(check.headings.map((h) => [h.range[0], h]));
  for (const { at, level } of titles) {
    const heading = headings.get(at);
    if (
      !heading ||
      heading.level !== level ||
      heading.setext ||
      heading.id !== null ||
      heading.idRange !== undefined ||
      heading.internal ||
      heading.parent !== undefined
    )
      throw new BundleExportError("not-kept");
  }
  return {
    ...source,
    text: out,
    references: source.references
      ? renumbered(source.references, moved)
      : source.references,
  };
}
