/** Types of document-references.mjs: the Markdown body grammar of a document (DG-137). */

import type { BoardScope } from "../../src/spec/whiteboard-embed-scope.mjs";

export type Range = [start: number, end: number];

export interface DocumentBudgets {
  readonly includeDepth: 3;
  readonly embeds: 60;
  readonly resolvedBytes: 2_000_000;
  /**
   * DG-142: the most UTF-8 bytes of distinct included revision text (the full text, not just an
   * included section) one resolution may parse; the root's own text does not count.
   */
  readonly sourceBytes: 4_000_000;
}
export const DOCUMENT_BUDGETS: DocumentBudgets;

/**
 * DG-261: at run time `EMBED_DIRECTIVES` also holds `project` (a project
 * file's card or name, RS-23 contract §8). The type gains it together with
 * the browser's ::project rendering (src/managed/figures/embed-placeholder.tsx
 * labels every name of this type), which the DG-261 client half adds.
 * DG-258: it also holds `product` (a product's card, icon or name, RS-22
 * contract §10), likewise outside the type, and (DG-554) `chart-asset` (a
 * saved chart drawn in place) and (DG-540) `whiteboard` (a board or one part
 * of it, `scope`, drawn as a figure).
 */
export type EmbedDirectiveName =
  "diagram" | "story" | "element" | "catalog" | "include";
export const EMBED_DIRECTIVES: readonly EmbedDirectiveName[];
/**
 * DG-224 (S23): the story part directives, also in `EMBED_DIRECTIVES` at run time (outside the
 * declared name type, like project and product): `scene` one scene of a story, `section` the
 * scenes of one of its sections or of its default route.
 */
export const STORY_PART_DIRECTIVES: readonly ("scene" | "section")[];
export const HEADING_ID_PATTERN: RegExp;
/** DG-252: the figure leaves a gallery holds. */
export const GALLERY_ITEMS: readonly (
  "image" | "diagram" | "story" | "element"
)[];
/** DG-161 `src` of `::image` (and DG-249 a hero's, band's or dark quote's `image`). */
export const IMAGE_SRC: RegExp;

/** DG-146: the first segment of every part path (the OKF folders of a research bundle). */
export type BundlePartFolder = "notes" | "outputs" | "sources";
export const BUNDLE_PART_FOLDERS: readonly BundlePartFolder[];
/**
 * Whether `value` is a part path: 1-8 segments `[A-Za-z0-9][A-Za-z0-9._-]*` (no `.` or `..`),
 * at most 512 characters, the first segment `notes`, `outputs` or `sources`.
 */
export function isBundlePartPath(value: unknown): boolean;
/** DG-167: whether `value` is an absolute http(s) URL of at most 2048 characters (a cta's href). */
export function isHttpUrl(value: unknown): boolean;
/** DG-253: an aside longer than this many words gets the long-aside warning. */
export const ASIDE_WORDS: number;
/** DG-253: the words of a text as the Web layout counts them (runs with a letter or a digit). */
export function wordCount(text: string): number;
/** DG-167: what a known directive takes (copies), for an editor's form; null for an unknown name. */
export interface DirectiveSpec {
  keys: string[];
  required: string[];
  /** Each enumerated key's values, in the order a form offers them. */
  enums: Record<string, string[]>;
  /** True: block form only; false: one-line form only; null: both. */
  container: boolean | null;
}
export function directiveSpecOf(name: unknown): DirectiveSpec | null;
/** Owner request 2026-10-21: whether an `::include` with these attributes starts on a new page. */
export function includeStartsPage(
  attributes: Readonly<Record<string, string | undefined>> | undefined,
): boolean;

/** DG-168: where a `::decoration` stands on its page. */
export type DecorationAnchor =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "left-middle"
  | "right-middle"
  | "top"
  | "bottom"
  | "behind-next";
export const DECORATION_ANCHORS: readonly DecorationAnchor[];
/** DG-168: `design/<slug>`; group 1 is the slug. */
export const DESIGN_REF: RegExp;
/** A decoration `size` value as a number when written right and within 0.05-1, else null. */
export function decorationSize(value: unknown): number | null;
export function decorationPosition(value: unknown): number | null;

export type DocumentReference =
  | { form: "ws"; documentId: string }
  | { form: "catalog"; ref: string }
  /** DG-165: a block of the document's own Blocks folder. */
  | { form: "blk"; blockId: string };

export interface DirectiveFragment {
  step?: string;
  node?: string;
  section?: string;
  part?: string;
  /** DG-224: `::scene{scene=…}`, a scene id of the story. */
  scene?: string;
  /** DG-540: `::whiteboard{scope=…}`, the part of the board it shows (absent: the whole board). */
  scope?: BoardScope;
}

export interface Directive {
  /** As written; unknown names are kept (with a warning). */
  name: string;
  /** `:::name` (closed by `:::`) rather than `::name`. */
  container: boolean;
  /** Raw values as written (quotes removed, no unescaping). */
  attributes: Record<string, string>;
  /** Each attribute's key range and value range (inside any quotes). */
  attributeRanges: Record<string, { key: Range; value: Range }>;
  /** The whole directive; a container's runs through its closing `:::`. */
  range: Range;
  /** The opening line, from its first colon to its last non-blank character. */
  headRange: Range;
  nameRange: Range;
  /** A container's content: from the line after the opening line to the closing line. */
  bodyRange?: Range;
  /** Present when the line parsed and `ref` is valid for this directive. */
  ref?: DocumentReference;
  /** The valid fragment attributes (`step`, `node`, `section`, `part`, `scene`). */
  fragment?: DirectiveFragment;
  /** `internal=true`, or inside an internal scope (or `:::internal` itself). */
  internal: boolean;
  /** Index of the innermost enclosing container directive. */
  parent?: number;
  /**
   * DG-249, a `:::hero` only: "document" for the main hero, the index of the heading it is the
   * sub hero of, or null for a standalone hero.
   */
  heroOf?: "document" | number | null;
  /** DG-252, a `:::gallery` only: the figure leaves it holds. */
  items?: number;
  /** DG-252: a `::story` without `step` inside a gallery, drawn as one item per step. */
  expands?: "steps";
}

export interface Heading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  /** The heading text without its `{#id}`; setext lines joined by "\n". */
  text: string;
  /** A valid `{#id}`, or null (none, or malformed: then `idRange` is set). */
  id: string | null;
  /** The heading line (setext: its text lines and underline). */
  range: Range;
  /** The text without the id; its end is where a generated id is inserted. */
  textRange: Range;
  /** The `{#…}` block, valid or not. */
  idRange?: Range;
  setext: boolean;
  internal: boolean;
  /** DG-250: a question of a `:::faq` (it never opens a menu entry). */
  inFaq?: boolean;
  /** DG-253: the heading sits inside a band; it keeps its id and menu entry. */
  inBand?: boolean;
  parent?: number;
  /** DG-249: the index in `directives` of the heading's sub hero. */
  hero?: number;
}

export interface BodyDiagnostic {
  stage: "dialect";
  code:
    | "unknown-type"
    | "wrong-type"
    | "yaml-duplicate-key"
    | "unknown-prop"
    | "missing-prop"
    | "missing-field"
    | "yaml-syntax"
    | "not-in-enum"
    | "out-of-range"
    | "bad-ref"
    | "bad-id"
    | "duplicate-id"
    | "bad-value"
    | "second-hero";
  severity: "warning" | "error";
  path: "";
  message: string;
  /** String offsets (UTF-16 code units) into the whole text. */
  range: Range;
}

/** DG-146: a part's own front matter, read as data (never parsed as Markdown). */
export interface DocumentPartFrontMatter {
  /** The opening `---` line (the line right after the marker). */
  start: number;
  /** After the closing `---` or `...` line and its line ending; the text length when unclosed. */
  end: number;
  /** The YAML between the fences (to the end of the text when unclosed). */
  yamlRange: Range;
  closed: boolean;
}

/**
 * DG-146: one part boundary, a top-level `::part` leaf line. The topic is the body before the
 * first boundary; a part runs from `start` to `end`, the next boundary's `start` (or the text
 * length), so the parts and the topic cover the text without gaps. At most 2000 parts are
 * recorded: a boundary past that bound has no entry (an `out-of-range` error), and the last
 * recorded part's `end` runs over it to the text length.
 */
export interface DocumentPart {
  /**
   * The valid part path, or null when `path` is missing or invalid (or the marker is past the
   * directive bound). A later part may repeat an earlier path (an error); lookups take the first.
   */
  path: string | null;
  /** The start of the marker line (where the part begins). */
  start: number;
  /** The marker, from its first colon to its last non-blank character (the directive's head). */
  markerRange: Range;
  /** Index of the marker in `directives`; absent past the directive bound. */
  directive?: number;
  /** Null when the line after the marker is not `---` (an error). */
  frontMatter: DocumentPartFrontMatter | null;
  /** Where the part's body starts: after its front matter (or after the marker line without one). */
  bodyStart: number;
  /** The next recorded boundary's `start`, or the text length. */
  end: number;
}

export interface ParsedDocumentBody {
  directives: Directive[];
  headings: Heading[];
  diagnostics: BodyDiagnostic[];
  /** DG-146: the part boundaries in text order (at most 2000); empty for a text without one and outside a research document. */
  parts: DocumentPart[];
  /** DG-249: true when the body writes no main hero, so the Web view builds one from front matter. */
  heroSynthesised: boolean;
}

export function documentReferenceOf(value: unknown): DocumentReference | null;
/** A directive value with its character references (`&quot;`, `&#…;`, …) decoded. */
export function decodeDirectiveValue(value: string): string;
export function documentBodyStart(text: string): number;
/** DG-146: whether the front matter has a `kind: research` line; only then does a text have parts. */
export function isResearchDocument(text: string): boolean;
export function parseDocumentBody(
  text: string,
  bodyStart?: number,
): ParsedDocumentBody;
export function addHeadingIds(
  text: string,
  options?: {
    randomId?: (length: number) => string;
    reuseId?: (heading: Heading, index: number) => string | undefined;
    /** Ids a new random id must never be (the replaced text's); `reuseId` may still give one. */
    reserved?: Iterable<string>;
  },
): { text: string; added: number };
/** DG-268: a new chart id (`chart-` and 4-8 base36 characters) not in `taken`. */
export function freshChartId(
  taken: ReadonlySet<string>,
  options?: { randomId?: (length: number) => string },
): string;
export function referencedTargets(
  parsed: Pick<ParsedDocumentBody, "directives">,
): {
  documents: { documentId: string; directives: number[] }[];
  catalog: { ref: string; directives: number[] }[];
};
/** DG-165: the distinct `blk/` references of a parsed body, the blocks a save pins. */
export function referencedBlocks(
  parsed: Pick<ParsedDocumentBody, "directives">,
): { blockId: string; directives: number[] }[];

/** DG-162: the chart types of `:::chart{type}`; DG-176 adds brand-ui's ChartSpec types. */
export type BlockChartType =
  | "bar"
  | "line"
  | "area"
  | "pie"
  | "donut"
  | "scatter"
  | "kpi"
  | "radar"
  | "funnel"
  | "candlestick"
  | "heatmap"
  | "calendar"
  | "waterfall"
  | "dumbbell"
  | "unit"
  | "treemap"
  | "histogram"
  | "box"
  | "strip"
  | "bump"
  | "stream"
  | "diverging-bar"
  | "dual-axis"
  | "choropleth"
  | "scale";
export const BLOCK_CHART_TYPES: readonly BlockChartType[];
/** DG-176: the line that ends a chart's YAML head. */
export const CHART_HEAD_SEPARATOR: "---";
/** DG-176: a chart body split into its YAML head (null without a `---` line) and its CSV. */
export function splitChartBody(body: string): {
  head: string | null;
  headRange: Range | null;
  csv: string;
  csvOffset: number;
};
/** DG-162: the number a CSV field writes (`42`, `-3.5`, `1e3`), or null. */
export function csvNumber(field: unknown): number | null;
export interface BlockBodyProblem {
  kind: string;
  /** Offsets in the body given. */
  range: Range;
}
/** DG-162: the CSV body of a `:::chart` or `:::datatable` block. */
export function parseBlockCsv(body: string): {
  header: string[];
  rows: string[][];
  records: { fields: string[] | null; range: Range }[];
  problems: BlockBodyProblem[];
};
/** DG-249: the hero variants (`plain` is a sub hero's only). */
export const HERO_VARIANTS: readonly (
  "editorial" | "split" | "cover" | "plain"
)[];
/** DG-162: the body of a `:::hero` block. */
export function parseHeroBody(body: string): {
  picture: { alt: string; src: string | null; range: Range } | null;
  lead: string[];
  links: { label: string; url: string; safe: boolean; range: Range }[];
  problems: BlockBodyProblem[];
};
