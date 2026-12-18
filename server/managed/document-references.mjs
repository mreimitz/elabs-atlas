/**
 * The Markdown body grammar of a document (DG-137 step 1; RS-10 §2-§4.4):
 * reference directives, their attributes and fragments, and heading ids.
 * Pure: no Node APIs or I/O. The build-provided pack data
 * (`packText`, src/themes/base-theme-data.mjs: data only in the app, the
 * content engine and the staged runtime), so the hosted editor can run it in
 * the browser exactly as the server does. Offsets are JavaScript string
 * indices (UTF-16 code units), as in document-inspection.mjs.
 *
 * Exports
 * - `DOCUMENT_BUDGETS` `{ includeDepth: 3, embeds: 60, resolvedBytes: 2_000_000,
 *   sourceBytes: 4_000_000 }`. Only `embeds` is enforced here (an error at the
 *   61st embed directive); depth, resolved bytes and source bytes (the
 *   distinct included revision text one resolution may parse, DG-142) belong
 *   to the resolver.
 * - `EMBED_DIRECTIVES` the embed directive names, `HEADING_ID_PATTERN`.
 * - `BUNDLE_PART_FOLDERS` the first segments of a part path (DG-146) and
 *   `isBundlePartPath(value)` whether a value is a valid part path.
 * - `documentBodyStart(text)` where the body starts: after the front matter
 *   (the same fences as document-inspection.mjs `frontMatterOf`; an unclosed
 *   front matter leaves no body) or after a leading BOM.
 * - `documentReferenceOf(value)` `{ form: "ws", documentId }`,
 *   `{ form: "catalog", ref }`, `{ form: "blk", blockId }` (DG-165) or null.
 * - `isResearchDocument(text)` whether `text` is a research document
 *   (DG-146): its front matter has a line `kind: research` (below).
 * - `parseDocumentBody(text, bodyStart = 0)` `{ directives, headings,
 *   diagnostics, parts, heroSynthesised }`; `parts` lists the part
 *   boundaries (below), empty for a text without one and for any text that
 *   is not a research document; `heroSynthesised` (DG-249) is true when no
 *   main hero is written (hero rules below).
 *   A heading a `::menu` names carries `menu: { title?, hide? }`, one inside a
 *   faq block `inFaq: true` (DG-248, `bindMenus`), one inside a band
 *   `inBand: true` (DG-253).
 * - `addHeadingIds(text, { randomId, reuseId, reserved })` `{ text, added }`.
 * - `freshChartId(taken, { randomId })` a new chart id not in `taken` (DG-268).
 * - `referencedTargets(parsed)` `{ documents: [{ documentId, directives }],
 *   catalog: [{ ref, directives }] }`, `directives` being indexes into
 *   `parsed.directives`, in order of first use; `referencedBlocks(parsed)`
 *   `[{ blockId, directives }]` the same for `blk/` references (DG-165).
 * - `parseBlockCsv(body)` `{ header, rows, records, problems }`: the CSV body
 *   of a `:::chart` or `:::datatable` block (DG-162, below); `csvNumber(field)`
 *   the number a field writes, or null; `parseHeroBody(body)` `{ picture,
 *   lead, links, problems }`: the body of a `:::hero` block.
 * - `includeStartsPage(attributes)` whether an include starts on a new page.
 * - `BLOCK_CHART_TYPES` the chart types `:::chart{type}` takes (DG-162).
 *
 * Lines. The text is read line by line; a line ends at LF, and a CR right
 * before the LF is part of the line ending (a lone CR is ordinary text).
 * Indentation counts columns (a tab advances to the next multiple of 4).
 * Nothing indented by 4 or more columns is a directive, fence or heading.
 *
 * Code. A fence is 3 or more backticks or tildes indented at most 3 columns
 * (a backtick fence's info string holds no backtick); it closes at a line of
 * at least as many of the same character and nothing else, or at the end of
 * the text. Fenced and indented code hold no directives and no headings. As
 * in remark-directive, a fence opened inside a container directive ends at
 * that container's closing line.
 *
 * Lists and blockquotes. A line that starts a list item (`-`, `+`, `*` or
 * 1-9 digits and `.` or `)`, then a space, a tab or the end of the line) or
 * a blockquote (`>`), and every line that continues it (indented to the
 * item's content, blank lines inside a list, lazy paragraph continuation),
 * holds no directive and no heading Atlas reads. This is a line-level
 * approximation of CommonMark's container rules.
 *
 * Directives. A leaf is `::name` or `::name{attributes}` alone on its line;
 * a container opens with `:::name` or `:::name{attributes}` and closes at the
 * next line that is exactly `:::`. Up to 3 leading spaces and any trailing
 * spaces or tabs are allowed. Containers nest; a closing line closes the
 * innermost open one. A name starts with a letter and continues with
 * letters, digits, `_` or `-`. Attributes follow the name without a space:
 * `{` then whitespace-separated `key=value` or `key="value"` then `}` and
 * nothing else on the line. A key matches `[A-Za-z][A-Za-z0-9_-]*`, with no
 * spaces around `=`. An unquoted value is one or more characters other than
 * whitespace, `"`, `'`, `<`, `=`, `>`, a backtick, `{` and `}`. A quoted
 * value is anything up to the next `"` on the line: there are no backslash
 * escapes (as in remark-directive; write `&quot;` for a quote). Values are
 * returned exactly as written. A `[label]`, a shorthand `#id` or `.class`,
 * single quotes and an attribute list spanning lines are malformed.
 *
 * Known directives (anything else is a warning):
 *   diagram  ref (ws/), lens technical|visual, caption, height 1-10000, internal
 *   story    ref (ws/), step st-[a-z0-9]{3,8}, internal
 *   element  ref (ws/), node (an authored id, dot-qualified), internal
 *   catalog  ref (catalog/), internal
 *   include  ref (ws/), section [a-z][a-z0-9-]{0,63} | part, internal;
 *            for a whole document also title (1-200 characters, the heading
 *            it is placed under instead of its own title) and heading
 *            (true|false, false places it without that heading) (DG-185);
 *            newpage (true|false, whether it starts on a new page; a whole
 *            document does by default, a section or part does not)
 *   project  ref (ws/, a project file), show card|name, internal (DG-261,
 *            RS-23 contract §8): the project's board card linking to its
 *            page (card, the default) or its name as that link (name)
 *   product  ref (ws/, a product file), show card|icon|name, internal
 *            (DG-258, RS-22 contract §10): the product's card (icon, name,
 *            summary; the default), its icon at text height (icon) or its
 *            name (name), each linking to its Product page
 *   scene    ref (ws/, a story), scene (a scene id of it, [a-z][a-z0-9-]
 *            {0,63}), internal, title, description, caption, width, align,
 *            frame (DG-224, S23): one scene of a story as a figure
 *   section  ref (ws/, a story), section (a section id of it, optional),
 *            internal, title, description, caption (DG-224, S23): the
 *            thumbnails of that section's scenes or, without section, of
 *            the scenes on the story's default route
 *   block    ref (blk/, a block of this document's Blocks folder), internal
 *            (DG-165): a leaf; the block's YAML definition lives in its own
 *            revision log, and each document revision pins the block
 *            revision it shows
 *   internal, guidance   containers that take no attributes
 *   part     path (a part path); a part boundary, never an embed
 *   pagebreak            a leaf with no attributes: the page breaks here (DG-159)
 *   space    a leaf with no attributes: one line of space (owner request
 *            2026-10-21; the visual editor writes an empty line as it)
 *   image    src (asset:<uuid> | ws/<uuid>), alt, caption, width, align,
 *            crop, internal; a framed picture (DG-161). Also label (1-80
 *            characters), icon (<illustration set>/...), accent (green|teal|navy)
 *            and highlight (a part id): slots of a contract SVG (DG-170).
 *            Also aspect (16:9|4:3|3:2|1:1|3:4|9:16), the shape of its frame
 *            (absent: the picture's own), and fit (cover|contain), how the
 *            picture fills that shape (absent: cover, the edges cut off;
 *            contain shows it whole); a crop's own shape wins over both
 *            (owner request 2026-10-19)
 *   diagram also takes width (`60%` or `480px`), align (left|center|
 *            right|full) and crop (`x,y,w,h` fractions 0-1) (DG-161)
 *   columns  ratio (2-4 whole numbers 1-12 joined by `:`); a container of
 *            `column` containers, a grid (DG-159). Also divider (true|false,
 *            off when absent): a line between the columns (owner 2026-10-19)
 *   column   a container with no attributes, one column of a `columns` grid
 *   diagram and image also take frame (card): the figure on a white card
 *            (DG-167). DG-467: diagram also takes frame none (no frame at
 *            all) and plain (a hairline border, no fill); without it the
 *            document design's figures.diagram-frame applies, else card.
 *            image, story and scene stay card only.
 * DG-177: diagram, image, story and element also take title and description
 *            (text above the drawing; caption is the footer below it); diagram also
 *            takes background (color|none), dots, titlecard and legend (true|false),
 *            each off when absent; story also takes caption, background, dots,
 *            width, align and frame; element also takes caption; catalog takes
 *            title, caption, width and align (it is drawn as its icon)
 *   diagram, story and catalog also take details (true|false): false hides
 *            the hover card with its name and link (absent: shown; owner
 *            request 2026-10-19)
 * Whitepaper blocks (DG-167), containers of text:
 *   callout  icon (required), tone teal|green|navy, size, placement
 *            inline|margin (DG-253: margin draws it as a note in the text
 *            column; there is no margin track, owner decision 2026-10-29)
 *   aside    size, internal, tone light|dark; a side note drawn in the text column (DG-253):
 *            Markdown with at most one ::image; past 90 words, long-aside
 *   quote    by, role, tone light|dark, size
 *   features columns 1|2, layout grid|list, size; holds `feature` blocks
 *   feature  title (required), icon; directly inside a `features` only
 *   steps    columns 1|2, size; its ordered list is drawn as numbered steps
 *   band     tone dark|teal|light, page true|false, size
 *   contents title, depth 1..6; native Pages/PDF contents at this position
 *   lead     size; the large intro paragraph
 *   columns  ratio, divider, size
 *   cta      title, href, label (all required)
 * `size` is small|normal|large (DG-179): the block's text one step smaller or
 * larger than the design's body text, for a dense page such as a whitepaper's
 * numbered anatomy or a roomy opener.
 * An icon is the illustration set's prefix and 1-64 characters `[a-z0-9][a-z0-9-]*`; a
 * callout's or feature's icon under a pack without that set is `lucide/` and the same
 * characters, a base line icon (DG-356); an
 * href is an absolute http(s) URL of at most 2048 characters. A band, and a
 * quote with tone dark, stand at the top level: only internal and guidance
 * blocks may enclose them.
 *   hero     title, subtitle; a container whose body is its picture, lead
 *            text and links (DG-162). DG-249 (RS-20 contract §1-2): variant
 *            editorial|split|cover|plain, image (an image src: the picture
 *            when the body writes none), tone light|dark|teal, align
 *            left|right. A hero first in the body (only blank lines and
 *            decorations before it) is the document's main hero, `heroOf`
 *            "document"; one right under a heading (only blank lines and
 *            `::menu` lines between) is that heading's sub hero, `heroOf` the
 *            heading's index, and the heading's `hero` is the hero's index;
 *            any other hero is standalone (`heroOf` null) and needs a title.
 *            A main hero takes cover, editorial or split, a sub hero split or
 *            plain. `heroSynthesised` is true when no main hero is written.
 *   band and dark quote: image, the background picture (DG-249); `::image`
 *            background true|false, valid only directly inside a band or hero
 *   chart    type (BLOCK_CHART_TYPES: the DG-162 seven and brand-ui's
 *            ChartSpec types, DG-176), title, caption, (owner request
 *            2026-10-21) width, align and height, read as a figure's, and
 *            (DG-268) id, the chart's hidden name, unique among the
 *            document's charts, that a comment on the chart keeps; a
 *            container whose body is CSV data, optionally under a YAML
 *            design head that ends at a line `---` (DG-176, chart-head.mjs)
 *   datatable  caption, rows 1-100, sortable true|false; a container whose
 *            body is CSV data (DG-162)
 * Data blocks (DG-162). The body of `hero`, `chart` and `datatable` is data,
 * read as raw lines: nothing in it is a heading, a directive or a fence, and
 * it closes at the first line that is exactly `:::`. A line in it that opens
 * a directive or a code fence is an `error` `wrong-type` (the line), as the
 * Markdown library would read it as structure. A CSV body (`parseBlockCsv`)
 * is one record per non-blank line, fields separated by commas, a field in
 * double quotes holding commas and `""` for a quote; the first record is the
 * header (every name non-empty) and at least one data record follows. An
 * empty body, a header without data, an unterminated quote, an empty header
 * name or a record with another field count than the header is an `error`
 * `wrong-type` (the record). In a chart every field but the first (the
 * category) is a number (`-3.5`, `1e3`; also the first in a scatter, its x),
 * a pie or donut value is zero or more (`out-of-range`), a chart takes 1-12
 * series and 1-1000 records and a datatable 1-50 columns and 1-10000 records
 * (`out-of-range`, the record or header). A hero body line that is exactly
 * `![alt](destination)` is its picture (`asset:<id>` or `ws/<id>`, else
 * `bad-ref`), a line that is exactly `[label](url)` (optionally after `- `)
 * is a link (`https://`, `http://`, `mailto:` or `#anchor`, else a `wrong-type`
 * warning: it is shown as text), every other line is lead text. Each block
 * reports the first problem of each kind only.
 *   decoration  ref (design/<slug>), at (DECORATION_ANCHORS), x, y (DG-178: the
 *              centre as shares of the page, -0.5 to 1.5, both or neither), size (a share
 *            of the page width, 0.05-1), bleed (true|false); a leaf that
 *            places a catalog design piece on its page, never an embed
 *            (DG-168). Whether the slug names a piece is the catalog's
 *            question (design-catalog.mjs `decorationDiagnostics`).
 * `ref` is required everywhere except on part, `node` on element, `path` on
 * part; `internal` is true|false.
 * The container form of diagram, story, element and catalog is a local
 * override whose body replaces the source's text; include and part have no
 * container form; internal and guidance have no leaf form. `part` is
 * `documentation` or a relative path of 1-8 segments
 * `[A-Za-z0-9][A-Za-z0-9._-]*` (no `.` or `..`) of at most 512 characters.
 * A part path (`path`) is such a relative path whose first segment is
 * `notes`, `outputs` or `sources`; `documentation` is not one. A `ws/`
 * reference is exactly `ws/` and a lower-case canonical UUID (as the
 * server writes document ids); anything after the UUID is
 * refused, because fragments are attributes. A `blk/` reference (DG-165) is
 * exactly `blk/` and a lower-case canonical UUID, a block id; only `::block`
 * takes it, and `::block` takes nothing else. A `catalog/` reference is
 * `catalog/<pack>/<entry>` with 2-9 segments `[a-z0-9][a-z0-9-]*` (the
 * dialect's CATALOG_REF_SOURCE, src/spec/dialect/ids.ts), never `lucide`.
 * A directive is internal when its own `internal` attribute is `true`, or it
 * is (or sits inside) an `:::internal` container or a container whose
 * `internal` is `true`.
 *
 * Headings. ATX headings (1-6 `#` then a space, a tab or the end of the
 * line; an optional closing `#` sequence after a space) and setext headings
 * (a paragraph underlined by `=` or `-`; a GFM table is not a paragraph).
 * An id is a trailing `{#id}` at the end of the heading text, before any
 * closing `#` sequence; on a setext heading it ends the last text line. A
 * hand-written id matches `[a-z][a-z0-9-]{0,63}`; generated ids are
 * `s-[a-z0-9]{3,8}`. Ids are unique per document.
 *
 * Research documents (DG-146). Parts exist only in a research document: one
 * whose front matter (the text before `bodyStart`, opened by a line that is
 * exactly `---`) has a line that starts `kind:`, then blanks, then
 * `research`, plain or in single or double quotes, then optionally blanks
 * and a `#` comment. This line rule is the one test the server and the
 * browser share; a key written in another YAML form (quoted, `? kind`, a
 * flow mapping) does not make a research document. With `bodyStart` 0 there
 * is no front matter, so no research document. In any other document a
 * `::part` line is an ordinary directive that is no boundary: in any form
 * and anywhere (top level, container, list item, quote; not in code) it
 * gets one `wrong-type` warning and no other check, and the text after it,
 * `---` lines included, is read as body text.
 *
 * Parts (DG-146, research bundles). In a research document every `::part`
 * leaf line at the top level (outside any container, list or quote, not in
 * code) is a part boundary, whatever its attributes say (a missing or
 * invalid path is recorded as null). The text before the first boundary is the
 * topic; a part runs from its marker line to the next boundary or the end
 * of the text. The line right after the marker must be exactly `---`: it
 * opens the part's own front matter, which closes at the next line that is
 * exactly `---` or `...` (the fences of `frontMatterOf`). That front matter
 * is data: no heading, id, directive, list, quote, fence or paragraph is
 * read from it, so `addHeadingIds` never writes into it or into a marker.
 * An unclosed one takes the rest of the text. A `::part` line inside a
 * container, list item or quote is an error and no boundary; in code it is
 * nothing. A part path appears once; lookups by path take the first. At
 * most 2000 parts are recorded: a marker past that bound is still a boundary
 * whose front matter is skipped as data, but it gets no entry and no check;
 * the last recorded part ends at the first such marker, and the text from
 * there on belongs to no part (DG-146: no cut or bundle ever shows it).
 *
 * Diagnostics (stage `dialect`, path "", the contract's Diagnostic codes):
 *   code                 severity  problem (range)
 *   unknown-type         warning   unknown directive name (the name)
 *   wrong-type           warning   a `::part` or `:::part` line outside a
 *                                  research document (from its first colon
 *                                  to the end of the line)
 *   wrong-type           error     malformed directive line: unterminated `{`
 *                                  or quote, a label, text after `}`, a token
 *                                  that is not key=value, forbidden character
 *                                  in an unquoted value (that token or the
 *                                  rest of the line); 4 or more colons, as an
 *                                  opener or a closer (the line); include or
 *                                  part as a container, internal or
 *                                  guidance as a leaf (the opening line); a
 *                                  container never closed (its opening line);
 *                                  a closing `:::` with nothing open (the
 *                                  colons); height that is not a whole number
 *                                  (the value); in a research document, a
 *                                  `::part` line inside a container, list
 *                                  item or quote (from its first colon to
 *                                  the end of the line); a feature not
 *                                  directly inside features, a band or dark
 *                                  quote inside a block other than internal
 *                                  or guidance (the opening line); a second
 *                                  ::image inside an aside (its line)
 *   long-aside           warning   an aside of more than 90 words (its
 *                                  opening line); it is still drawn
 *   yaml-duplicate-key   error     an attribute repeated (the second key)
 *   unknown-prop         error     an attribute the directive does not take,
 *                                  or both section and part, or an
 *                                  include's title or heading with section
 *                                  or part (the key)
 *   missing-prop         error     a required attribute is missing, or a
 *                                  standalone hero has no title, or a menu
 *                                  has neither title nor hide (the
 *                                  opening line)
 *   bad-value            warning   a hero variant its position does not take
 *                                  (the value); it is drawn as the
 *                                  position's default (DG-249)
 *   second-hero          warning   a main-hero variant on a hero right after
 *                                  the main hero (its opening line); it is
 *                                  drawn standalone (DG-249)
 *   missing-field        error     a part boundary whose next line is not
 *                                  `---` (the marker line)
 *   yaml-syntax          error     a part's front matter never closed (its
 *                                  opening `---` line)
 *   not-in-enum          error     lens, internal, align, frame, tone, placement,
 *                                  columns, layout, page, divider, aspect,
 *                                  fit, details, heading or newpage outside its
 *                                  values, a part path whose first segment
 *                                  is not notes, outputs or sources (the
 *                                  value)
 *   out-of-range         error     height outside 1-10000 (the value); the
 *                                  61st embed directive (its opening line);
 *                                  a 33rd attribute on one directive (its key);
 *                                  more than 2000 directives, 2000 parts or
 *                                  10000 headings (the first one past the
 *                                  bound, which is neither recorded nor
 *                                  checked, nor is any later one of its kind;
 *                                  a marker past both the directive and the
 *                                  part bound gets the directive one only)
 *   bad-ref              error     ref not a ws/ or catalog/ reference, a ws/
 *                                  reference with anything after the UUID, or
 *                                  the wrong form for the directive, an image
 *                                  src, icon or href of the wrong form (the
 *                                  value); on decoration, a ref that is not
 *                                  design/<slug> (the value). Decoration's
 *                                  at and bleed outside their values are
 *                                  not-in-enum, a size written wrong is
 *                                  wrong-type, outside 0.05-1 out-of-range.
 *   bad-value            error     a menu title empty or longer than 60
 *                                  characters (the value)
 *   stray-menu           warning   a ::menu not directly under a heading in
 *                                  the same block, only blank lines between
 *                                  (its opening line); it is ignored
 *   bad-id               error     step, node, section, scene, part or a part path
 *                                  malformed (the value); a malformed `{#…}`
 *                                  heading id (the braces); a malformed
 *                                  chart id (the value)
 *   duplicate-id         error     a heading id used before (the second `{#…}`);
 *                                  a part path or chart id used before (the
 *                                  later value)
 * A malformed directive line gets one diagnostic and no further checks. The
 * first 200 diagnostics found are kept, sorted by position (the contract
 * allows 1000 per inspection); when that drops an error and keeps none, the
 * last kept one is replaced by the first dropped error, so validity never
 * changes. Messages are fixed plain text and name at most a short directive
 * name or attribute key; they never quote attribute values.
 */
import { packText } from "../../src/themes/base-theme-data.mjs";
import { BASE_LINE_ICON_SET } from "../catalog-hierarchy.mjs";
import { safeYaml } from "./safe-yaml.mjs";
import {
  FIGURE_HEROES,
  FIGURE_STYLES,
} from "../../src/illustration/figure/display.mjs";
import { readBoardScopeAttribute } from "../../src/spec/whiteboard-embed-scope.mjs";

export const DOCUMENT_BUDGETS = Object.freeze({
  includeDepth: 3,
  embeds: 60,
  resolvedBytes: 2_000_000,
  sourceBytes: 4_000_000,
});
export const EMBED_DIRECTIVES = Object.freeze([
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
  // DG-261 (RS-23 contract §8): a project's card or name.
  "project",
  // DG-258 (RS-22 contract §10): a product's card, icon or name.
  "product",
  // DG-224 (amendment 2026-10-31, S23): story parts. `::story` keeps its meaning (a diagram
  // walkthrough); `::scene` is one scene of a story, `::section` the scenes of one of its
  // sections or, without `section`, of its default route.
  "scene",
  "section",
  // DG-554: a saved chart (kind `chart`) drawn as the chart page draws it, pinned to a
  // revision. Not `::chart`: that name is the `:::chart{type}` block of inline CSV (DG-162),
  // which has no one-line form; one name for two things would read two ways.
  "chart-asset",
  // DG-540: a whiteboard drawn as a figure, the whole board or the part its `scope` names
  // (src/spec/whiteboard-embed-scope.mjs), pinned to a revision.
  "whiteboard",
]);
/** DG-224: the embed directives whose target is a story (a story part). */
export const STORY_PART_DIRECTIVES = Object.freeze(["scene", "section"]);
export const HEADING_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
/** The first segment of every part path: the OKF folders of a research bundle. */
export const BUNDLE_PART_FOLDERS = Object.freeze([
  "notes",
  "outputs",
  "sources",
]);

const MAX_DIAGNOSTICS = 200;
// Memory bounds for hostile input; far above any real document.
const MAX_DIRECTIVES = 2000;
const MAX_HEADINGS = 10000;
// Part entries; a bundle past it keeps its boundaries but records no more.
const MAX_PARTS = MAX_DIRECTIVES;
// Attributes read on one directive line (duplicates count); a directive takes
// at most nine.
const MAX_ATTRIBUTES = 32;
// Open containers past MAX_DIRECTIVES: shared entries, nothing recorded.
const OVERFLOW = Object.freeze({ index: -1, internal: false });
const OVERFLOW_INTERNAL = Object.freeze({ index: -1, internal: true });
const MAX_HEIGHT = 10000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CATALOG_REF = /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/;
const STEP_ID = /^st-[a-z0-9]{3,8}$/;
const AUTHORED_ID = /^[A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?$/;
const PART_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;
const DIRECTIVE_NAME_CHAR = /[A-Za-z0-9_-]/;
const TABLE_CELL = /^:?-+:?$/;
const EMBEDS = new Set(EMBED_DIRECTIVES);

/** DG-177: the text a reference shows above its drawing (the footer is `caption`). */
const REFERENCE_TEXT = ["title", "description"];
/** DG-177: the look of a drawn diagram; absent, each is off (a transparent ground). */
const TEXT_MAX = { title: 200, description: 1000 };
const LOOK_KEYS = ["background", "dots", "titlecard", "legend"];
/** Owner request 2026-10-19: `details=false` hides a reference's hover card (absent: shown). */
const DETAILS_ENUM = ["true", "false"];
/** Owner request 2026-10-19: the shapes an image's frame takes, and how the picture fills one. */
const IMAGE_ASPECTS = ["16:9", "4:3", "3:2", "1:1", "3:4", "9:16"];
const IMAGE_FITS = ["cover", "contain"];
const LOOK_ENUMS = {
  background: ["color", "none"],
  dots: ["true", "false"],
  titlecard: ["true", "false"],
  legend: ["true", "false"],
};

/**
 * DG-476: a host override of a figure model's display (`figurestyle`, `figurehero`), laid over
 * the file's own `display`; a diagram that is not a figure model draws as it always did.
 */
const FIGURE_DISPLAY_KEYS = ["figurestyle", "figurehero"];
const FIGURE_DISPLAY_ENUMS = {
  figurestyle: [...FIGURE_STYLES],
  figurehero: [...FIGURE_HEROES],
};

/** DG-179: a text block's size, one step smaller or larger than the design's body text. */
const SIZES = ["small", "normal", "large"];
/** DG-253 (RS-20 contract §1): an aside longer than this many words gets long-aside. */
export const ASIDE_WORDS = 90;
/** The words of a text as the Web layout counts them: runs with a letter or a digit. */
export const wordCount = (text) =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
/** DG-249: how a hero is drawn (RS-20 contract §1); `plain` is a sub hero's only. */
export const HERO_VARIANTS = Object.freeze([
  "editorial",
  "split",
  "cover",
  "plain",
]);
const MAIN_HERO_VARIANTS = new Set(["editorial", "split", "cover"]);
const SUB_HERO_VARIANTS = new Set(["split", "plain"]);
const SPECS = {
  diagram: {
    ref: "ws",
    keys: [
      "ref",
      "lens",
      "caption",
      "height",
      "internal",
      // DG-161: the figure's framing, applied when it is drawn.
      "width",
      "align",
      "crop",
      // DG-167: `frame="card"` draws the figure on a white card; DG-467: `none` and `plain`.
      "frame",
      // DG-177: the reference's own text and the look of its drawing.
      ...REFERENCE_TEXT,
      ...LOOK_KEYS,
      "details",
      // DG-476: a figure model's style and hero drawing, over the file's own display.
      ...FIGURE_DISPLAY_KEYS,
    ],
    required: ["ref"],
    enums: {
      frame: ["none", "plain", "card"],
      ...LOOK_ENUMS,
      details: DETAILS_ENUM,
      ...FIGURE_DISPLAY_ENUMS,
    },
  },
  story: {
    ref: "ws",
    keys: [
      "ref",
      "step",
      "internal",
      // DG-177: text, the look of the step's drawing, and its width and alignment.
      ...REFERENCE_TEXT,
      "caption",
      "background",
      "dots",
      "width",
      "align",
      "frame",
      "details",
    ],
    required: ["ref"],
    enums: {
      frame: ["card"],
      background: LOOK_ENUMS.background,
      dots: LOOK_ENUMS.dots,
      details: DETAILS_ENUM,
    },
  },
  element: {
    ref: "ws",
    // DG-177: the card's own title, description and footer.
    keys: ["ref", "node", "internal", ...REFERENCE_TEXT, "caption"],
    required: ["ref", "node"],
  },
  // DG-177: a catalog entry is drawn as its icon, with an optional title and caption.
  catalog: {
    ref: "catalog",
    keys: ["ref", "internal", "title", "caption", "width", "align", "details"],
    required: ["ref"],
    enums: { details: DETAILS_ENUM },
  },
  include: {
    ref: "ws",
    // DG-185: a whole document's title heading, renamed (`title`) or left out (`heading=false`).
    // Owner request 2026-10-21: `newpage` says whether it starts on a new page.
    keys: ["ref", "section", "part", "internal", "title", "heading", "newpage"],
    required: ["ref"],
    leafOnly: true,
    enums: { heading: DETAILS_ENUM, newpage: DETAILS_ENUM },
  },
  // DG-261 (RS-23 contract §8): a project file, drawn as its board card
  // (`show="card"`, the default) or as its name linking to its page. Like
  // ::include it has no text a block could override, so no block form.
  project: {
    ref: "ws",
    keys: ["ref", "show", "internal"],
    required: ["ref"],
    leafOnly: true,
    enums: { show: ["card", "name"] },
  },
  // DG-258 (RS-22 contract §10): a product file, drawn as its card
  // (`show="card"`, the default: icon, name, summary), its icon at text
  // height (`icon`) or its name (`name`), each linking to its Product page.
  product: {
    ref: "ws",
    keys: ["ref", "show", "internal"],
    required: ["ref"],
    leafOnly: true,
    enums: { show: ["card", "icon", "name"] },
  },
  // DG-224 (S23): one scene of a story (`scene`, the scene's id in that story), drawn as a
  // figure: its thumbnail with the reference's own title and caption. A part has no text a
  // block could override, so no block form.
  scene: {
    ref: "ws",
    keys: [
      "ref",
      "scene",
      "internal",
      ...REFERENCE_TEXT,
      "caption",
      "width",
      "align",
      "frame",
    ],
    required: ["ref", "scene"],
    leafOnly: true,
    enums: { frame: ["card"] },
  },
  // DG-224 (S23): the thumbnails of a story's scenes: those of one section (`section`, a
  // section id of that story) or, without it, those on the story's default route.
  section: {
    ref: "ws",
    keys: ["ref", "section", "internal", ...REFERENCE_TEXT, "caption"],
    required: ["ref"],
    leafOnly: true,
  },
  // DG-554: a saved chart, drawn as its own page draws it (`src/chart/chart-sheet.tsx`), with
  // the reference's own title, description and caption and a figure's width and alignment.
  // A chart has no text a block could override, so no block form. DG-562: `heading=false`
  // places it without the chart's headline and subheader, for this place only.
  "chart-asset": {
    ref: "ws",
    keys: [
      "ref",
      "internal",
      ...REFERENCE_TEXT,
      "caption",
      "width",
      "align",
      "heading",
    ],
    required: ["ref"],
    leafOnly: true,
    enums: { heading: DETAILS_ENUM },
  },
  // DG-540: a whiteboard, the whole board or one part of it (`scope`), drawn as a figure with
  // the reference's own title, description and caption and a figure's width and alignment.
  whiteboard: {
    ref: "ws",
    keys: [
      "ref",
      "scope",
      "internal",
      ...REFERENCE_TEXT,
      "caption",
      "width",
      "align",
    ],
    required: ["ref"],
    leafOnly: true,
  },
  internal: { keys: [], required: [], containerOnly: true },
  guidance: { keys: [], required: [], containerOnly: true },
  part: { keys: ["path"], required: ["path"], leafOnly: true },
  // DG-165: a block of the document's own Blocks folder (block-services.mjs), by its id. Not
  // an embed: the save pins the block revision it shows (block-pins.mjs), never a ws/ target.
  block: {
    ref: "blk",
    keys: ["ref", "internal"],
    required: ["ref"],
    leafOnly: true,
  },
  // DG-159: structure directives; none is an embed.
  pagebreak: { keys: [], required: [], leafOnly: true },
  // Owner request 2026-10-21: one line of space, an empty line of the visual editor.
  space: { keys: [], required: [], leafOnly: true },
  // A native contents block at an authored position. Only following document headings count.
  contents: {
    keys: ["title", "depth"],
    required: [],
    leafOnly: true,
    topLevel: true,
    enums: { depth: ["1", "2", "3", "4", "5", "6"] },
  },
  // DG-161: a framed picture (an attached `asset:` picture or a `ws/` Image asset).
  image: {
    keys: [
      "src",
      "alt",
      "caption",
      "width",
      "align",
      "crop",
      "internal",
      "frame",
      // DG-177: the picture's own title and description, above it.
      ...REFERENCE_TEXT,
      // DG-170: slots of a contract SVG source (a plain picture ignores them).
      "label",
      "icon",
      "accent",
      "highlight",
      // Owner request 2026-10-19: the shape of the frame and how the picture fills it.
      "aspect",
      "fit",
      // DG-249: the picture is its band's or hero's fill, not a figure.
      "background",
    ],
    required: ["src"],
    leafOnly: true,
    enums: {
      background: ["true", "false"],
      frame: ["card"],
      accent: ["green", "teal", "navy"],
      aspect: IMAGE_ASPECTS,
      fit: IMAGE_FITS,
    },
  },
  // Owner request 2026-10-19: `divider` draws a line between the columns.
  columns: {
    keys: ["ratio", "divider", "size"],
    required: [],
    containerOnly: true,
    enums: { divider: ["true", "false"], size: SIZES },
  },
  column: { keys: [], required: [], containerOnly: true },
  // DG-167: whitepaper blocks, plain containers that hold only text. `enums`
  // lists each enumerated key's values; `parents` the containers a block may
  // sit directly in; `topLevel` that only internal or guidance blocks may
  // enclose it (`true`, or the attribute values that make it so).
  // DG-253 (RS-20 contract §1): `placement=margin` marks a side note; it is
  // drawn in the text column, as there is no margin track (owner 2026-10-29).
  callout: {
    keys: ["icon", "tone", "size", "placement"],
    required: ["icon"],
    containerOnly: true,
    enums: {
      tone: ["teal", "green", "navy"],
      size: SIZES,
      placement: ["inline", "margin"],
    },
  },
  // DG-253 (RS-20 contract §1): a side note, drawn as a note in the text
  // column. Its body is Markdown with at most one ::image; past ASIDE_WORDS
  // words it gets the long-aside warning.
  aside: {
    keys: ["size", "internal", "tone"],
    required: [],
    containerOnly: true,
    enums: { size: SIZES, tone: ["light", "dark"] },
  },
  // DG-249 (RS-20 contract §1): a dark quote's background picture.
  quote: {
    keys: ["by", "role", "tone", "size", "image"],
    required: [],
    containerOnly: true,
    enums: { tone: ["light", "dark"], size: SIZES },
    topLevel: { tone: "dark" },
  },
  features: {
    keys: ["columns", "layout", "size"],
    required: [],
    containerOnly: true,
    enums: { columns: ["1", "2"], layout: ["grid", "list"], size: SIZES },
  },
  feature: {
    keys: ["icon", "title"],
    required: ["title"],
    containerOnly: true,
    parents: ["features"],
  },
  steps: {
    keys: ["columns", "size"],
    required: [],
    containerOnly: true,
    enums: { columns: ["1", "2"], size: SIZES },
  },
  // DG-249: `image` is the band's background picture; `tone` is then its overlay.
  band: {
    keys: ["tone", "page", "size", "image"],
    required: [],
    containerOnly: true,
    enums: {
      tone: ["dark", "teal", "light"],
      page: ["true", "false"],
      size: SIZES,
    },
    topLevel: true,
  },
  lead: {
    keys: ["size"],
    required: [],
    containerOnly: true,
    enums: { size: SIZES },
  },
  cta: {
    keys: ["title", "href", "label"],
    required: ["title", "href", "label"],
    containerOnly: true,
  },
  // DG-250: questions and answers; every heading inside opens one (RS-20 contract §1).
  faq: {
    keys: ["style", "columns", "internal"],
    required: [],
    containerOnly: true,
    enums: { style: ["accordion", "list"], columns: ["1", "2"] },
  },
  // DG-162: brand blocks whose body is data (`raw`): read as lines, never as Markdown.
  // DG-249 (RS-20 contract §1-2): the variant, picture, tone and side of a hero. A hero under a
  // heading or first in the body takes its title from there, so `title` is required only of a
  // standalone hero (`heroRules`).
  hero: {
    keys: ["title", "subtitle", "variant", "image", "tone", "align"],
    required: [],
    containerOnly: true,
    raw: true,
    enums: {
      variant: HERO_VARIANTS,
      tone: ["light", "dark", "teal"],
      align: ["left", "right"],
    },
  },
  chart: {
    // Owner request 2026-10-21: a chart's width and alignment (as a figure's) and its height.
    // DG-268: id, the chart's hidden name a comment on it keeps.
    keys: ["type", "title", "caption", "width", "align", "height", "id"],
    required: ["type"],
    containerOnly: true,
    raw: true,
  },
  datatable: {
    keys: ["caption", "rows", "sortable"],
    required: [],
    containerOnly: true,
    raw: true,
  },
  // DG-248: a heading's entry in the section menu (renamed or hidden); it stands directly under it.
  menu: {
    keys: ["title", "hide"],
    required: [],
    leafOnly: true,
    enums: { hide: ["true", "false"] },
  },
  // DG-252 (RS-20 contract §1): figures shown together. Its body holds only figure leaves
  // (`galleryRules`); a story without `step` gives one item per step when it is drawn.
  gallery: {
    keys: ["style", "columns", "caption", "pages", "internal"],
    required: [],
    containerOnly: true,
    enums: {
      style: ["grid", "feature", "strip"],
      columns: ["2", "3", "4"],
      pages: ["sheet", "sequence", "feature"],
    },
  },
  // DG-250: a row of stat tiles, one per CSV record `value,label,note`.
  metrics: {
    keys: ["columns", "tone", "internal"],
    required: [],
    containerOnly: true,
    raw: true,
    enums: { columns: ["2", "3", "4"], tone: ["card", "rule"] },
  },
  // DG-168: brand artwork placed on the page; its ref is checked by `check`.
  decoration: {
    keys: ["ref", "at", "size", "bleed", "x", "y"],
    required: ["ref"],
    leafOnly: true,
    check: decorationCheck,
  },
};
/** DG-248: the longest title a `::menu` entry (as the front matter's `menu-title`) gives. */
const MENU_TITLE_MAX = 60;

/** DG-252: the figure leaves a gallery holds (RS-20 contract §1). */
export const GALLERY_ITEMS = ["image", "diagram", "story", "element"];

/**
 * DG-252 (RS-20 contract §1, P7): a gallery's body holds only figure leaves and blank lines;
 * any other line (a paragraph, a heading, a block) is `wrong-type` on that line, and a nested
 * block is reported once, on its first line. Each gallery records `items`, the leaves it
 * holds; a story leaf without `step` records `expands: "steps"` (one item per step when drawn).
 */
function galleryRules(text, directives, report) {
  directives.forEach((gallery, index) => {
    if (gallery.name !== "gallery" || !gallery.container || !gallery.bodyRange)
      return;
    const children = directives.filter((d) => d.parent === index);
    const items = children.filter(
      (d) => !d.container && GALLERY_ITEMS.includes(d.name),
    );
    gallery.items = items.length;
    for (const d of items)
      if (d.name === "story" && d.attributes.step === undefined)
        d.expands = "steps";
    const [from, to] = gallery.bodyRange;
    let at = from;
    while (at < to) {
      let end = text.indexOf("\n", at);
      if (end < 0 || end > to) end = to;
      const next = end + 1;
      let start = at;
      let stop = end;
      while (start < stop && isSpace(text.charCodeAt(start))) start++;
      while (stop > start && isSpace(text.charCodeAt(stop - 1))) stop--;
      at = next;
      if (start === stop) continue;
      const child = children.find(
        (d) => d.headRange[0] <= start && start < d.headRange[1],
      );
      if (child && items.includes(child)) continue;
      // A nested block: its head line is reported, its body is skipped.
      const nested = child?.container ? child : null;
      report(
        "wrong-type",
        "error",
        "A gallery holds only ::image, ::diagram, ::story and ::element lines; move this out of the gallery.",
        [start, stop],
      );
      if (nested) at = Math.max(at, nested.range[1]);
    }
  });
}

/**
 * DG-253 (RS-20 contract §1): an aside holds at most one picture (a second
 * `::image` is a `wrong-type` error on its line) and is a short note: past
 * ASIDE_WORDS words it gets the `long-aside` warning on its opening line.
 */
function asideRules(text, directives, report) {
  directives.forEach((d, index) => {
    if (d.name !== "aside" || !d.container || !d.bodyRange) return;
    if (wordCount(text.slice(d.bodyRange[0], d.bodyRange[1])) > ASIDE_WORDS)
      report(
        "long-aside",
        "warning",
        `An aside of more than ${ASIDE_WORDS} words is long for a side note; shorten it or move it into the text.`,
        d.headRange,
      );
    const pictures = directives.filter(
      (c) => c.parent === index && c.name === "image",
    );
    for (const extra of pictures.slice(1))
      report(
        "wrong-type",
        "error",
        "An aside holds at most one ::image; move the others out of it.",
        extra.headRange,
      );
  });
}

/**
 * DG-248 (RS-20 contract §2 P5, P6): each `::menu` binds to the heading right above it (only
 * blank lines between, in the same block) and records `menu: { title?, hide? }` on it; one
 * anywhere else is `stray-menu` and ignored. A heading inside a faq block is `inFaq`: it keeps
 * its id, but the menu never lists it. A heading inside a band is `inBand` (RS-20 fixture 01):
 * it keeps its id and its menu entry.
 */
function bindMenus(text, directives, headings, report) {
  const inside = (name, parent) => {
    for (let at = parent; at !== undefined; at = directives[at].parent)
      if (directives[at].name === name) return true;
    return false;
  };
  for (const heading of headings) {
    if (inside("faq", heading.parent)) heading.inFaq = true;
    if (inside("band", heading.parent)) heading.inBand = true;
  }
  let next = 0;
  for (const d of directives) {
    if (d.name !== "menu" || d.container) continue;
    while (next < headings.length && headings[next].range[1] <= d.range[0])
      next++;
    const heading = headings[next - 1];
    const bound =
      heading !== undefined &&
      heading.parent === d.parent &&
      text.slice(heading.range[1], d.range[0]).trim() === "";
    if (!bound) {
      report(
        "stray-menu",
        "warning",
        "A menu entry stands directly under the heading it renames or hides; this one is ignored.",
        d.headRange,
      );
      continue;
    }
    const menu = {};
    const title = d.attributes.title;
    if (
      typeof title === "string" &&
      title.trim() !== "" &&
      title.length <= MENU_TITLE_MAX
    )
      menu.title = title.trim();
    if (d.attributes.hide === "true") menu.hide = true;
    else if (d.attributes.hide === "false") menu.hide = false;
    // A `::menu{}` (missing-prop) changes nothing.
    if (Object.keys(menu).length) heading.menu = menu;
  }
}

/**
 * DG-167: what a known directive takes, for an editor's form: its keys in order, the required
 * ones and each enumerated key's values (copies; null for an unknown name).
 */
export function directiveSpecOf(name) {
  if (typeof name !== "string" || !Object.hasOwn(SPECS, name)) return null;
  const spec = SPECS[name];
  return {
    keys: [...spec.keys],
    required: [...spec.required],
    enums: Object.fromEntries(
      Object.entries(spec.enums ?? {}).map(([key, values]) => [
        key,
        [...values],
      ]),
    ),
    container: spec.leafOnly ? false : spec.containerOnly ? true : null,
  };
}
/**
 * Owner request 2026-10-21: whether an `::include` with these attributes starts on a new page.
 * `newpage` decides when written; otherwise a whole document (no section, no part) does.
 */
export function includeStartsPage(attributes) {
  if (attributes?.newpage === "true") return true;
  if (attributes?.newpage === "false") return false;
  return attributes?.section === undefined && attributes?.part === undefined;
}
/** DG-167: the containers that may enclose a top-level block (a band, a dark quote). */
const TRANSPARENT = new Set(["internal", "guidance"]);
/** DG-170: the longest label a contract drawing's label slot takes. */
const LABEL_MAX = 80;
/** DG-170: a part id, as `data-part` is written in a contract SVG. */
const PART_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/**
 * DG-167 `icon`: an icon of the illustration icon set, `<set>/<slug>`. The set is the active
 * organization pack's (DG-352: `packText`, the build-provided module); without one no icon is
 * accepted.
 */
const ICON_SET = packText.illustrationIconSet;
const ICON = ICON_SET
  ? new RegExp(
      `^${ICON_SET.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\/[a-z0-9][a-z0-9-]{0,63}$`,
    )
  : null;
/** The refusal of an `icon` that is not one: the pack's wording (`documents.iconRule`). */
const ICON_RULE = ICON_SET
  ? (
      packText.wording["documents.iconRule"] ??
      "icon is an icon of the {set} set such as {set}/cloud: {set}/ followed by lower-case letters, digits or hyphens."
    ).replaceAll("{set}", ICON_SET)
  : "icon is not available: the organization pack has no illustration icon set.";
/**
 * DG-356 (owner decision 2026-11-14): the `icon` of a callout or a feature. It stays required on
 * a callout; it is an icon of the illustration icon set as above, or, under a pack without one,
 * a base line icon `lucide/<slug>` (the freely licensed Lucide glyphs every pack ships). The
 * image's `icon` slot keeps the illustration set only: it draws that set's artwork.
 */
const BLOCK_ICON_SET = ICON_SET ?? BASE_LINE_ICON_SET;
const BLOCK_ICON = ICON_SET
  ? ICON
  : new RegExp(`^${BASE_LINE_ICON_SET}/[a-z0-9][a-z0-9-]{0,63}$`);
const BLOCK_ICON_RULE = ICON_SET
  ? ICON_RULE
  : `icon is a base line icon such as ${BLOCK_ICON_SET}/sparkles: ${BLOCK_ICON_SET}/ followed by lower-case letters, digits or hyphens.`;
/** The blocks whose `icon` is a block icon (`BLOCK_ICON`) rather than the image's slot. */
const BLOCK_ICON_DIRECTIVES = new Set(["callout", "feature"]);
/** DG-167 `href` of a cta: an absolute http(s) URL of at most 2048 characters. */
export const isHttpUrl = (value) => {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !/^https?:\/\/[^\s"<>`]+$/i.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && url.host !== ""
    );
  } catch {
    return false;
  }
};
/** `a, b or c` */
const choices = (values) =>
  values.length > 1
    ? `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`
    : values[0];
/** `ratio` of a columns grid: 2-4 whole numbers 1-12 joined by `:`. */
const RATIO = /^(?:[1-9]|1[0-2])(?::(?:[1-9]|1[0-2])){1,3}$/;
/** DG-161 `width`: a percentage 5-100 of the text width (`60%`) or 16-4000 pixels (`480px`). */
const WIDTH =
  /^(?:(?:[5-9]|[1-9][0-9]|100)%|(?:1[6-9]|[2-9][0-9]|[1-9][0-9]{2,3})px)$/;
/** DG-161 `crop`: `x,y,w,h` as fractions of the drawn picture, w and h above 0, inside 0-1. */
const CROP =
  /^(?:0|0?\.[0-9]{1,4}|1(?:\.0{1,4})?)(?:,(?:0|0?\.[0-9]{1,4}|1(?:\.0{1,4})?)){3}$/;
const ALIGNS = new Set(["left", "center", "right", "full"]);
/** DG-161 `src` of `::image`: an attached picture or an Image asset. */
export const IMAGE_SRC =
  /^(?:asset:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ws\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * DG-162: the chart types of `:::chart{type}`; DG-176 adds brand-ui's `ChartSpec` types, so
 * a block names what AutoChart draws (`donut` and `kpi` stay as written before DG-176: a
 * donut is a pie with `donut: true` in its head, a kpi keeps the deterministic drawing).
 * `scale` (DG-176) is Atlas's annotated scale: segments (`Segment,From,To,Tone` rows) on one
 * axis with markers, a bracket, a stop and an axis break in the head, drawn on the bar engine.
 */
export const BLOCK_CHART_TYPES = Object.freeze([
  "bar",
  "line",
  "area",
  "pie",
  "donut",
  "scatter",
  "kpi",
  "radar",
  "funnel",
  "candlestick",
  "heatmap",
  "calendar",
  "waterfall",
  "dumbbell",
  "unit",
  "treemap",
  "histogram",
  "box",
  "strip",
  "bump",
  "stream",
  "diverging-bar",
  "dual-axis",
  "choropleth",
  "scale",
]);
/** DG-176: the types whose data columns after the first are all numbers (the CSV rule). */
const NUMERIC_CHART_TYPES = new Set([
  "bar",
  "line",
  "area",
  "pie",
  "donut",
  "scatter",
  "kpi",
  "radar",
  "funnel",
  "waterfall",
  "dumbbell",
  "unit",
  "histogram",
  "box",
  "strip",
  "stream",
  "diverging-bar",
  "dual-axis",
]);
/** DG-176: the line that ends a chart's YAML head; the CSV follows it. */
export const CHART_HEAD_SEPARATOR = "---";

/**
 * DG-176: splits a chart body into its head and its CSV. The head is everything before the
 * first line that is exactly `---` (surrounding spaces allowed); without one the whole body
 * is CSV, as every block written before DG-176. Ranges are offsets in `body`; `csvOffset` is
 * where the CSV starts.
 */
export function splitChartBody(body) {
  let at = 0;
  for (;;) {
    const nl = body.indexOf("\n", at);
    let end = nl === -1 ? body.length : nl;
    if (end > at && body.charCodeAt(end - 1) === 13) end--;
    // Exactly `---` (a trailing CR allowed): an indented `  ---` inside a YAML block scalar
    // is part of that value, not the separator.
    if (body.slice(at, end) === CHART_HEAD_SEPARATOR) {
      const csvOffset = nl === -1 ? body.length : nl + 1;
      // The head ends with its last line, not with the line end before `---`.
      let headEnd = at;
      while (
        headEnd > 0 &&
        (body.charCodeAt(headEnd - 1) === 10 ||
          body.charCodeAt(headEnd - 1) === 13)
      )
        headEnd--;
      return {
        head: body.slice(0, headEnd),
        headRange: [0, headEnd],
        csv: body.slice(csvOffset),
        csvOffset,
      };
    }
    if (nl === -1) break;
    at = nl + 1;
  }
  return { head: null, headRange: null, csv: body, csvOffset: 0 };
}
const BLOCK_LIMITS = Object.freeze({
  chartSeries: 12,
  chartRecords: 1000,
  tableColumns: 50,
  tableRecords: 10000,
  metricsRecords: 8,
});
/** A number as a CSV field writes it: `42`, `-3.5`, `.5`, `1e3` (no separators or units). */
const CSV_NUMBER =
  /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const HERO_IMAGE = /^!\[([^\]\n]*)\]\(([^()\s]*)\)$/;
const HERO_LEAF = /^::image(?![a-z0-9-])/;
const HERO_LINK = /^(?:[-*+][ \t]+)?\[([^\]\n]+)\]\(([^()\s]*)\)$/;
const SAFE_LINK = /^(?:https?:\/\/|mailto:|#)/i;

/** DG-168: where a `::decoration` stands on its page (the marker's `data-at`). */
export const DECORATION_ANCHORS = Object.freeze([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-middle",
  "right-middle",
  "top",
  "bottom",
  "behind-next",
]);
const DECORATION_ANCHOR_SET = new Set(DECORATION_ANCHORS);
/** DG-168: a `design/<slug>` reference (the slug as a catalog slug, at most 64 characters). */
export const DESIGN_REF = /^design\/([a-z0-9][a-z0-9-]{0,63})$/;
/** DG-168 `size`: a share of the page width written 0.05 to 1 (`.4`, `0.4`, `1`, `1.0`). */
const DECORATION_SIZE = /^(?:0?\.[0-9]{1,4}|[01](?:\.[0-9]{1,4})?)$/;
/** DG-178 `x`/`y`: the art's centre as a share of the page box, -0.5 to 1.5 (`0.5`, `-.1`, `1.25`). */
const DECORATION_POSITION = /^-?(?:[0-9]{1,2}(?:\.[0-9]{1,4})?|\.[0-9]{1,4})$/;
/** An `x`/`y` value as a number when it is written right and lies in -0.5 to 1.5, else null. */
export function decorationPosition(value) {
  if (typeof value !== "string" || !DECORATION_POSITION.test(value))
    return null;
  const position = Number(value);
  return position >= -0.5 && position <= 1.5 ? position : null;
}
/** A `size` value as a number when it is written right and lies in 0.05-1, else null. */
export function decorationSize(value) {
  if (typeof value !== "string" || !DECORATION_SIZE.test(value)) return null;
  const size = Number(value);
  return size >= 0.05 && size <= 1 ? size : null;
}
/** DG-168: the attribute checks of `::decoration` (the generic ws/catalog ref check is skipped). */
function decorationCheck(value, at, report) {
  const ref = value("ref");
  if (ref !== undefined && !DESIGN_REF.test(ref))
    report(
      "bad-ref",
      "error",
      "decoration takes a reference design/<piece>, such as design/streak-light.",
      at("ref"),
    );
  const anchor = value("at");
  if (anchor !== undefined && !DECORATION_ANCHOR_SET.has(anchor))
    report(
      "not-in-enum",
      "error",
      `at is one of ${DECORATION_ANCHORS.join(", ")}.`,
      at("at"),
    );
  const size = value("size");
  if (size !== undefined && decorationSize(size) === null)
    report(
      DECORATION_SIZE.test(size) ? "out-of-range" : "wrong-type",
      "error",
      "size is a share of the page width from 0.05 to 1, such as 0.4.",
      at("size"),
    );
  const bleed = value("bleed");
  if (bleed !== undefined && bleed !== "true" && bleed !== "false")
    report("not-in-enum", "error", "bleed is true or false.", at("bleed"));
  // DG-178: a hand-placed centre takes both shares; one alone is reported and the anchor holds.
  for (const key of ["x", "y"]) {
    const position = value(key);
    if (position !== undefined && decorationPosition(position) === null)
      report(
        DECORATION_POSITION.test(position) ? "out-of-range" : "wrong-type",
        "error",
        `${key} is the picture's centre as a share of the page, from -0.5 to 1.5, such as 0.5.`,
        at(key),
      );
  }
  if ((value("x") === undefined) !== (value("y") === undefined))
    report(
      "wrong-type",
      "error",
      "x and y place the picture together: write both or neither.",
      at(value("x") === undefined ? "y" : "x"),
    );
}

const diagnostic = (code, severity, message, range) => ({
  stage: "dialect",
  code,
  severity,
  path: "",
  message,
  range,
});
const short = (value) => (value.length > 40 ? `${value.slice(0, 40)}…` : value);
const isSpace = (c) => c === 32 || c === 9;
/** The first `char` in [from, end), or -1: never scans past the line. */
const find = (text, char, from, end) => {
  for (let i = from; i < end; i++) if (text[i] === char) return i;
  return -1;
};
/** A GFM table delimiter row such as `| --- | :-: |` (it holds a pipe). */
const tableDelimiter = (line) => {
  if (!line.includes("|")) return false;
  let cells = line.trim();
  if (cells.startsWith("|")) cells = cells.slice(1);
  if (cells.endsWith("|")) cells = cells.slice(0, -1);
  return cells.split("|").every((cell) => TABLE_CELL.test(cell.trim()));
};

const VALUE_REFERENCES = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'" };

/**
 * A directive value with the character references it may use for characters
 * it cannot hold (`&quot;`, `&amp;`, `&lt;`, `&gt;`, `&apos;`, `&#…;`,
 * `&#x…;`) decoded; any other `&` stays as written.
 */
export function decodeDirectiveValue(value) {
  return value.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-z]+));/g,
    (whole, dec, hex, name) => {
      if (name !== undefined) return VALUE_REFERENCES[name] ?? whole;
      const code = dec !== undefined ? Number(dec) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}

/**
 * The sentence naming the reference form a directive's `ref` takes, ending in
 * a full stop (the ws/ and catalog/ wording predates DG-165 and is unchanged).
 */
function referenceRule(name, spec) {
  if (spec.ref === "ws") return `${name} takes a reference ws/<document id>.`;
  if (spec.ref === "blk") return `${name} takes a reference blk/<block id>.`;
  return "catalog takes a reference catalog/<pack>/<entry>.";
}

/** The reference a `ref` value names, or null when it is no known form. */
export function documentReferenceOf(value) {
  if (typeof value !== "string") return null;
  if (value.startsWith("ws/")) {
    const id = value.slice(3);
    return UUID.test(id) ? { form: "ws", documentId: id } : null;
  }
  // DG-165: a block of the document's own Blocks folder.
  if (value.startsWith("blk/")) {
    const id = value.slice(4);
    return UUID.test(id) ? { form: "blk", blockId: id } : null;
  }
  if (
    value.length <= 512 &&
    CATALOG_REF.test(value) &&
    !value.startsWith("catalog/lucide/")
  )
    return { form: "catalog", ref: value };
  return null;
}

/** Where the Markdown body starts: after the front matter or a leading BOM. */
export function documentBodyStart(text) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const line = (at) => {
    const nl = text.indexOf("\n", at);
    const end = nl === -1 ? text.length : nl;
    const content = end > at && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    return { value: text.slice(at, content), next: nl === -1 ? -1 : nl + 1 };
  };
  const open = line(start);
  if (open.value !== "---" || open.next === -1) return start;
  for (let at = open.next; at !== -1;) {
    const current = line(at);
    if (current.value === "---" || current.value === "...")
      return current.next === -1 ? text.length : current.next;
    at = current.next;
  }
  return text.length;
}

/** 1-8 segments `[A-Za-z0-9][A-Za-z0-9._-]*`, no `.` or `..`, at most 512 characters. */
function relativePath(value) {
  if (value.length > 512) return false;
  const segments = value.split("/");
  return (
    segments.length <= 8 &&
    segments.every((s) => s !== "." && s !== ".." && PART_SEGMENT.test(s))
  );
}

function validPart(value) {
  return value === "documentation" || relativePath(value);
}

/** Why `value` is no part path: "bad-id" (malformed), "not-in-enum" (folder) or null. */
function bundlePathProblem(value) {
  if (!relativePath(value)) return "bad-id";
  const folder = value.slice(0, (value + "/").indexOf("/"));
  return BUNDLE_PART_FOLDERS.includes(folder) ? null : "not-in-enum";
}

/** Whether `value` is a part path: a relative path under notes, outputs or sources. */
export function isBundlePartPath(value) {
  return typeof value === "string" && bundlePathProblem(value) === null;
}

// A front-matter line naming the research kind (DG-146): `kind:` at the
// start of the line, blanks, `research` plain or quoted, then optionally
// blanks and a comment. Read only on lines that start with `kind:`.
const RESEARCH_KIND_LINE =
  /^kind:[ \t]+(?:research|"research"|'research')(?:[ \t]+#.*)?[ \t]*$/;
const PARTS_OUTSIDE_RESEARCH =
  "Parts belong to research documents, whose front matter says `kind: research`.";

/**
 * Whether the front matter that ends at `bodyStart` names the research kind:
 * the text from its start (after one optional BOM) opens with a line that is
 * exactly `---`, and a later line before `bodyStart` matches
 * RESEARCH_KIND_LINE. Linear; reads no YAML.
 */
function namesResearch(text, bodyStart) {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let at = start;
  for (let first = true; at < bodyStart; first = false) {
    const nl = text.indexOf("\n", at);
    const lineEnd = nl === -1 ? text.length : nl;
    const end =
      lineEnd > at && text.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd;
    if (first) {
      if (end - at !== 3 || !text.startsWith("---", at)) return false;
    } else if (
      text.startsWith("kind:", at) &&
      RESEARCH_KIND_LINE.test(text.slice(at, end))
    )
      return true;
    if (nl === -1) break;
    at = nl + 1;
  }
  return false;
}

/**
 * Whether `text` is a research document (DG-146): its front matter (the
 * fences of `documentBodyStart`) has a line `kind: research`. The one rule
 * by which `parseDocumentBody` applies part structure, here for a caller
 * that wants to know before parsing.
 */
export function isResearchDocument(text) {
  return namesResearch(text, documentBodyStart(text));
}

/** Whether a line's text at `from` is a `::part` leaf marker (not `:::part`). */
const partMarkerAt = (text, from) =>
  text.charCodeAt(from) === 58 &&
  text.charCodeAt(from + 1) === 58 &&
  text.startsWith("part", from + 2) &&
  !DIRECTIVE_NAME_CHAR.test(text[from + 6] ?? "");

/**
 * Reads `{…}` starting at `open` (the `{`) up to `end`. Returns the
 * attributes, their ranges and the offset after `}`, or a syntax problem.
 */
function readAttributes(text, open, end) {
  const attributes = {};
  const ranges = {};
  const duplicates = [];
  let i = open + 1;
  for (let count = 0; ; count++) {
    while (i < end && isSpace(text.charCodeAt(i))) i++;
    if (i >= end)
      return {
        problem: [
          "This directive's attribute list is not closed with }.",
          [open, end],
        ],
      };
    if (text.charCodeAt(i) === 125)
      return { attributes, ranges, duplicates, after: i + 1 };
    const tokenStart = i;
    while (
      i < end &&
      !isSpace(text.charCodeAt(i)) &&
      text[i] !== "=" &&
      text[i] !== "}"
    )
      i++;
    if (count === MAX_ATTRIBUTES)
      return {
        problem: [
          `A directive has at most ${MAX_ATTRIBUTES} attributes.`,
          [tokenStart, Math.max(i, tokenStart + 1)],
          "out-of-range",
        ],
      };
    const key = text.slice(tokenStart, i);
    if (text[i] !== "=" || !KEY.test(key)) {
      let stop = i;
      while (
        stop < end &&
        !isSpace(text.charCodeAt(stop)) &&
        text[stop] !== "}"
      )
        stop++;
      return {
        problem: [
          'Write each attribute as key=value or key="value", separated by spaces.',
          [tokenStart, Math.max(stop, tokenStart + 1)],
        ],
      };
    }
    const keyRange = [tokenStart, i];
    i++;
    let value, valueRange;
    if (text[i] === '"') {
      const close = find(text, '"', i + 1, end);
      if (close === -1)
        return {
          problem: [
            "This attribute's quoted value has no closing quote on its line.",
            [i, end],
          ],
        };
      value = text.slice(i + 1, close);
      valueRange = close === i + 1 ? [i, close + 1] : [i + 1, close];
      i = close + 1;
    } else {
      const valueStart = i;
      while (i < end && !isSpace(text.charCodeAt(i)) && text[i] !== "}") i++;
      value = text.slice(valueStart, i);
      valueRange = [valueStart, i];
      if (value === "")
        return {
          problem: [
            "This attribute has no value; write key=value.",
            [tokenStart, i],
          ],
        };
      if (/["'<=>`{]/.test(value))
        return {
          problem: [
            "Put a value with spaces, quotes or the characters < = > ` { in double quotes.",
            valueRange,
          ],
        };
    }
    if (i < end && !isSpace(text.charCodeAt(i)) && text[i] !== "}")
      return {
        problem: ["Separate attributes with a space.", [i, end]],
      };
    if (Object.hasOwn(attributes, key)) duplicates.push([key, keyRange]);
    else {
      attributes[key] = value;
      ranges[key] = { key: keyRange, value: valueRange };
    }
  }
}

/** The ATX heading on a line, or null. `first` is its first non-space index. */
function atxHeading(text, first, end, trimmedEnd) {
  let n = 0;
  while (first + n < end && text.charCodeAt(first + n) === 35) n++;
  if (n === 0 || n > 6) return null;
  const after = first + n;
  if (after < end && !isSpace(text.charCodeAt(after))) return null;
  let contentStart = after;
  while (contentStart < trimmedEnd && isSpace(text.charCodeAt(contentStart)))
    contentStart++;
  let contentEnd = Math.max(trimmedEnd, contentStart);
  let h = contentEnd;
  while (h > contentStart && text.charCodeAt(h - 1) === 35) h--;
  if (h === contentStart) contentEnd = contentStart;
  else if (h < contentEnd && isSpace(text.charCodeAt(h - 1))) {
    contentEnd = h;
    while (
      contentEnd > contentStart &&
      isSpace(text.charCodeAt(contentEnd - 1))
    )
      contentEnd--;
  }
  // An empty heading's text sits right after its marker, where an id goes.
  if (contentEnd === contentStart) contentStart = contentEnd = after;
  return { level: n, contentStart, contentEnd };
}

/** A trailing `{#…}` in [start, end): its range and inner text, or null. */
function idBlock(text, start, end) {
  if (end - start < 3 || text.charCodeAt(end - 1) !== 125) return null;
  for (let k = end - 2; k >= start; k--) {
    const c = text.charCodeAt(k);
    if (c === 125) return null;
    if (c === 123)
      return text.charCodeAt(k + 1) === 35
        ? { range: [k, end], inner: text.slice(k + 2, end - 1) }
        : null;
  }
  return null;
}

/** The list item a line starts, or null: `{ empty, ordered, number, contentIndent }`. */
function listItem(text, first, end, col) {
  let i = first;
  const c = text.charCodeAt(i);
  let ordered = false;
  let number = 0;
  if (c === 45 || c === 43 || c === 42) i++;
  else {
    while (
      i < end &&
      i - first < 9 &&
      text.charCodeAt(i) >= 48 &&
      text.charCodeAt(i) <= 57
    )
      i++;
    if (i === first || (text[i] !== "." && text[i] !== ")")) return null;
    number = Number(text.slice(first, i));
    ordered = true;
    i++;
  }
  const markerWidth = i - first;
  if (i < end && !isSpace(text.charCodeAt(i))) return null;
  let spaces = 0;
  let j = i;
  while (j < end && isSpace(text.charCodeAt(j))) {
    spaces++;
    j++;
  }
  const empty = j >= end;
  const pad = empty || spaces > 4 ? 1 : spaces;
  return { empty, ordered, number, contentIndent: col + markerWidth + pad };
}

const thematicBreak = (text, first, trimmedEnd) => {
  const c = text.charCodeAt(first);
  if (c !== 45 && c !== 42 && c !== 95) return false;
  let count = 0;
  for (let i = first; i < trimmedEnd; i++) {
    const d = text.charCodeAt(i);
    if (d === c) count++;
    else if (!isSpace(d)) return false;
  }
  return count >= 3;
};

/** A fence opener on a line: `{ char, length }` or null. */
function fenceOpen(text, first, end) {
  const c = text.charCodeAt(first);
  if (c !== 96 && c !== 126) return null;
  let n = 0;
  while (first + n < end && text.charCodeAt(first + n) === c) n++;
  if (n < 3) return null;
  if (c === 96 && find(text, "`", first + n, end) !== -1) return null;
  return { char: c, length: n };
}

const fenceCloses = (text, first, trimmedEnd, fence) => {
  let n = 0;
  while (first + n < trimmedEnd && text.charCodeAt(first + n) === fence.char)
    n++;
  return n >= fence.length && first + n === trimmedEnd;
};

/**
 * Parses the Markdown body of `text` from `bodyStart` (the end of the front
 * matter; front matter is never read here).
 */
export function parseDocumentBody(text, bodyStart = 0) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  if (!Number.isInteger(bodyStart) || bodyStart < 0 || bodyStart > text.length)
    throw new RangeError("bodyStart must be an offset into the text.");
  // DG-146: part structure applies only in a research document.
  const research = namesResearch(text, bodyStart);
  const directives = [];
  const headings = [];
  const kept = [];
  let droppedError = null;
  // Builds a diagnostic only when it is kept (or is the first dropped error).
  const report = (code, severity, message, range) => {
    if (kept.length < MAX_DIAGNOSTICS)
      kept.push(diagnostic(code, severity, message, range));
    else if (!droppedError && severity === "error")
      droppedError = diagnostic(code, severity, message, range);
  };
  const ids = new Map();
  const stack = []; // open containers: { index (-1 past the cap), internal, headRange }
  let directiveOverflow = false;
  // Where the directive bound's error was reported (-1 before), so a marker
  // past both bounds gets one out-of-range error.
  let directiveOverflowAt = -1;
  let headingOverflow = false;
  let fence = null; // { char, length, depth }
  let block = null; // list or quote: { kind, contentIndent, lazy, fence }
  let paragraph = null; // { start, lastStart, lastEnd, table, lines }
  let embeds = 0;
  const parts = [];
  const partPaths = new Set();
  const chartIds = new Set();
  let partOverflow = false;
  // A fence opened in a list item's or quote's content. It only keeps a
  // `::part` line in such code from being reported; nothing else reads it.
  let nestedFence = null;

  const scopeInternal = () => (stack.length ? stack.at(-1).internal : false);
  const parentIndex = () =>
    stack.length && stack.at(-1).index >= 0 ? stack.at(-1).index : undefined;

  const addHeading = (
    level,
    setext,
    range,
    textStart,
    textEnd,
    idStart,
    textValue,
  ) => {
    if (headings.length >= MAX_HEADINGS) {
      if (!headingOverflow)
        report(
          "out-of-range",
          "error",
          `A document holds at most ${MAX_HEADINGS} headings.`,
          range,
        );
      headingOverflow = true;
      return;
    }
    const block = idBlock(text, idStart, textEnd);
    const heading = {
      level,
      text: "",
      id: null,
      range,
      textRange: [textStart, textEnd],
      setext,
      internal: scopeInternal(),
    };
    if (parentIndex() !== undefined) heading.parent = parentIndex();
    let end = textEnd;
    if (block) {
      heading.idRange = block.range;
      end = block.range[0];
      while (end > textStart && isSpace(text.charCodeAt(end - 1))) end--;
      heading.textRange = [textStart, end];
      if (HEADING_ID_PATTERN.test(block.inner)) {
        heading.id = block.inner;
        if (ids.has(block.inner))
          report(
            "duplicate-id",
            "error",
            "Another heading in this document already uses this id; give each heading its own id.",
            block.range,
          );
        else ids.set(block.inner, headings.length);
      } else
        report(
          "bad-id",
          "error",
          "A heading id is {#id} where id starts with a lower-case letter followed by up to 63 lower-case letters, digits or hyphens.",
          block.range,
        );
    }
    heading.text = textValue(heading.textRange[1]);
    headings.push(heading);
  };

  const closeContainer = (end, bodyEnd) => {
    const open = stack.pop();
    if (open.index < 0) return;
    const d = directives[open.index];
    d.range = [d.range[0], end];
    d.bodyRange = [d.bodyRange[0], bodyEnd];
  };

  const handleDirective = (first, bodyStart, trimmedEnd, colons) => {
    const nameStart = first + colons;
    let nameEnd = nameStart;
    while (nameEnd < trimmedEnd && DIRECTIVE_NAME_CHAR.test(text[nameEnd]))
      nameEnd++;
    const name = text.slice(nameStart, nameEnd);
    const headRange = [first, trimmedEnd];
    if (colons > 3) {
      report(
        "wrong-type",
        "error",
        "Start a directive with :: (one line) or ::: (a block closed by :::).",
        headRange,
      );
      return;
    }
    const container = colons === 3;
    if (directives.length >= MAX_DIRECTIVES) {
      if (!directiveOverflow) {
        report(
          "out-of-range",
          "error",
          `A document holds at most ${MAX_DIRECTIVES} directives.`,
          headRange,
        );
        directiveOverflowAt = first;
      }
      directiveOverflow = true;
      if (container)
        stack.push(
          scopeInternal() || name === "internal" ? OVERFLOW_INTERNAL : OVERFLOW,
        );
      return;
    }
    let attributes = {};
    let ranges = {};
    let duplicates = [];
    let problem = null;
    let after = nameEnd;
    if (text[nameEnd] === "[")
      problem = [
        "Directives in Atlas documents take no [label]; use attributes such as caption.",
        [nameEnd, trimmedEnd],
      ];
    else if (text[nameEnd] === "{") {
      const read = readAttributes(text, nameEnd, trimmedEnd);
      if (read.problem) problem = read.problem;
      else ({ attributes, ranges, duplicates, after } = read);
    }
    if (!problem && after < trimmedEnd) {
      let extra = after;
      while (isSpace(text.charCodeAt(extra))) extra++;
      problem = [
        "A directive stands alone on its line: write ::name{key=value} with nothing after the closing }.",
        [extra, trimmedEnd],
      ];
    }
    const spec = Object.hasOwn(SPECS, name) ? SPECS[name] : null;
    const ownInternal = attributes.internal === "true";
    const directive = {
      name,
      container,
      attributes,
      attributeRanges: ranges,
      range: headRange.slice(),
      headRange,
      nameRange: [nameStart, nameEnd],
      internal: scopeInternal() || ownInternal || name === "internal",
    };
    if (parentIndex() !== undefined) directive.parent = parentIndex();
    // DG-167: the containers open around this directive (it pushes itself below).
    const outerDepth = stack.length;
    const index = directives.length;
    directives.push(directive);
    if (EMBEDS.has(name) && ++embeds === DOCUMENT_BUDGETS.embeds + 1)
      report(
        "out-of-range",
        "error",
        `A document holds at most ${DOCUMENT_BUDGETS.embeds} embedded diagrams, stories, elements, catalog entries, includes, projects and products.`,
        headRange,
      );
    if (container) {
      directive.bodyRange = [bodyStart, bodyStart];
      stack.push({ index, internal: directive.internal, headRange });
    }
    if (problem) {
      report(problem[2] ?? "wrong-type", "error", problem[0], problem[1]);
      return;
    }
    // Outside a research document `part` is no boundary and its attributes
    // are not checked: one warning, in any form and anywhere.
    if (name === "part" && !research) {
      report("wrong-type", "warning", PARTS_OUTSIDE_RESEARCH, headRange);
      return;
    }
    if (!spec) {
      report(
        "unknown-type",
        "warning",
        `Atlas does not know the directive "${short(name)}"; it is shown as written.`,
        directive.nameRange,
      );
      return;
    }
    if (name === "part" && !container && stack.length) {
      report(
        "wrong-type",
        "error",
        "A ::part line starts a part only at the top level of the text, not inside a block, a list or a quote.",
        headRange,
      );
      return;
    }
    if (container && spec.leafOnly)
      report(
        "wrong-type",
        "error",
        `${name} has no block form; write ::${name}{…} on one line.`,
        headRange,
      );
    if (!container && spec.containerOnly)
      report(
        "wrong-type",
        "error",
        `${name} is a block: open it with :::${name} and close it with a line :::.`,
        headRange,
      );
    for (const [key, range] of duplicates)
      report(
        "yaml-duplicate-key",
        "error",
        `The attribute ${short(key)} is given twice; keep one.`,
        range,
      );
    const keys = Object.keys(attributes);
    for (const key of keys)
      if (!spec.keys.includes(key))
        report(
          "unknown-prop",
          "error",
          spec.keys.length
            ? `${name} does not take the attribute ${short(key)}; it takes ${spec.keys.join(", ")}.`
            : `${name} takes no attributes.`,
          ranges[key].key,
        );
    for (const key of spec.required)
      if (!Object.hasOwn(attributes, key))
        report(
          "missing-prop",
          "error",
          `${name} needs the attribute ${key}.`,
          headRange,
        );
    if (
      Object.hasOwn(attributes, "section") &&
      Object.hasOwn(attributes, "part") &&
      spec.keys.includes("part")
    ) {
      const later =
        ranges.section.key[0] > ranges.part.key[0] ? "section" : "part";
      report(
        "unknown-prop",
        "error",
        "include takes either section or part, not both.",
        ranges[later].key,
      );
    }
    // DG-185: only a whole document is placed under its own title heading.
    if (
      name === "include" &&
      (Object.hasOwn(attributes, "section") ||
        Object.hasOwn(attributes, "part"))
    )
      for (const key of ["title", "heading"])
        if (Object.hasOwn(attributes, key))
          report(
            "unknown-prop",
            "error",
            `include takes ${key} only for a whole document, without section or part.`,
            ranges[key].key,
          );
    const value = (key) =>
      spec.keys.includes(key) && Object.hasOwn(attributes, key)
        ? attributes[key]
        : undefined;
    const at = (key) => ranges[key].value;
    const ref = value("ref");
    // A directive with its own `check` (DG-168 decoration) checks its ref itself.
    if (spec.check) spec.check(value, at, report);
    else if (ref !== undefined) {
      const parsed = documentReferenceOf(ref);
      if (!parsed)
        report(
          "bad-ref",
          "error",
          ref.startsWith("ws/")
            ? "A ws/ reference is ws/ followed by one document id and nothing else; put a step, node, section or part in its own attribute."
            : ref.startsWith("blk/")
              ? "A blk/ reference is blk/ followed by one block id and nothing else."
              : referenceRule(name, spec),
          at("ref"),
        );
      else if (parsed.form !== spec.ref)
        report(
          "bad-ref",
          "error",
          `${referenceRule(name, spec).slice(0, -1)}, not a ${parsed.form}/ reference.`,
          at("ref"),
        );
      else directive.ref = parsed;
    }
    const fragment = {};
    const lens = value("lens");
    if (lens !== undefined && lens !== "technical" && lens !== "visual")
      report(
        "not-in-enum",
        "error",
        "lens is technical or visual.",
        at("lens"),
      );
    const internal = value("internal");
    if (internal !== undefined && internal !== "true" && internal !== "false")
      report(
        "not-in-enum",
        "error",
        "internal is true or false.",
        at("internal"),
      );
    const height = value("height");
    if (height !== undefined) {
      if (!/^[0-9]{1,9}$/.test(height))
        report(
          "wrong-type",
          "error",
          "height is a whole number of pixels.",
          at("height"),
        );
      else if (Number(height) < 1 || Number(height) > MAX_HEIGHT)
        report(
          "out-of-range",
          "error",
          `height is between 1 and ${MAX_HEIGHT} pixels.`,
          at("height"),
        );
    }
    const width = value("width");
    if (width !== undefined && !WIDTH.test(width))
      report(
        "wrong-type",
        "error",
        "width is a percentage of the text width from 5% to 100%, or 16px to 4000px.",
        at("width"),
      );
    const chartId = name === "chart" ? value("id") : undefined;
    if (chartId !== undefined) {
      if (!HEADING_ID_PATTERN.test(chartId))
        report(
          "bad-id",
          "error",
          "A chart id starts with a lower-case letter followed by up to 63 lower-case letters, digits or hyphens.",
          at("id"),
        );
      else if (chartIds.has(chartId))
        report(
          "duplicate-id",
          "error",
          "Another chart in this document already uses this id; give each chart its own id.",
          at("id"),
        );
      else chartIds.add(chartId);
    }
    const align = value("align");
    if (align !== undefined && name !== "hero" && !ALIGNS.has(align))
      report(
        "not-in-enum",
        "error",
        "align is left, center, right or full.",
        at("align"),
      );
    const crop = value("crop");
    if (crop !== undefined) {
      const parts = CROP.test(crop) ? crop.split(",").map(Number) : null;
      if (
        !parts ||
        parts[2] <= 0 ||
        parts[3] <= 0 ||
        parts[0] + parts[2] > 1.0001 ||
        parts[1] + parts[3] > 1.0001
      )
        report(
          "wrong-type",
          "error",
          "crop is x,y,w,h as fractions of the picture from 0 to 1 (such as 0.1,0,0.5,0.6) that stay inside it.",
          at("crop"),
        );
    }
    const src = value("src");
    if (src !== undefined && !IMAGE_SRC.test(src))
      report(
        "bad-ref",
        "error",
        "src is asset:<picture id> (an attached picture) or ws/<document id> (an Image asset).",
        at("src"),
      );
    // DG-249: a hero's, band's or dark quote's background picture.
    const image = value("image");
    if (image !== undefined && name === "quote" && value("tone") !== "dark")
      report(
        "unknown-prop",
        "error",
        'quote takes image only with tone="dark".',
        ranges.image.key,
      );
    else if (image !== undefined && !IMAGE_SRC.test(image))
      report(
        "bad-ref",
        "error",
        "image is asset:<picture id> (an attached picture) or ws/<document id> (an Image asset).",
        at("image"),
      );
    if (name === "image" && value("background") !== undefined) {
      const outer = outerDepth ? stack[outerDepth - 1] : null;
      const outerName =
        outer && outer.index >= 0 ? directives[outer.index].name : null;
      if (outerName !== "band" && outerName !== "hero")
        report(
          "unknown-prop",
          "error",
          "image takes background only directly inside a :::band or :::hero.",
          ranges.background.key,
        );
    }
    const ratio = value("ratio");
    if (ratio !== undefined && !RATIO.test(ratio))
      report(
        "wrong-type",
        "error",
        "ratio is 2 to 4 whole numbers from 1 to 12 joined by colons, such as 1:2.",
        at("ratio"),
      );
    // DG-167: enumerated attributes, icons, links and where a block may sit.
    for (const [key, values] of Object.entries(spec.enums ?? {})) {
      const given = value(key);
      if (given !== undefined && !values.includes(given))
        report(
          "not-in-enum",
          "error",
          `${key} of ${name} is ${choices(values)}.`,
          at(key),
        );
    }
    // DG-177: a reference's own text is words, never empty.
    for (const [key, max] of [
      ["title", TEXT_MAX.title],
      ["description", TEXT_MAX.description],
    ]) {
      const given =
        (EMBEDS.has(name) || name === "image") && spec.keys.includes(key)
          ? value(key)
          : undefined;
      if (given !== undefined && (given.trim() === "" || given.length > max))
        report(
          "wrong-type",
          "error",
          `${key} of ${name} is 1 to ${max} characters.`,
          at(key),
        );
    }
    // DG-248: a menu entry renames or hides its heading, so it says which.
    if (name === "menu") {
      const title = value("title");
      if (title === undefined && value("hide") === undefined)
        report(
          "missing-prop",
          "error",
          "menu needs the attribute title or hide.",
          headRange,
        );
      if (
        title !== undefined &&
        (title.trim() === "" || title.length > MENU_TITLE_MAX)
      )
        report(
          "bad-value",
          "error",
          `title of menu is 1 to ${MENU_TITLE_MAX} characters.`,
          at("title"),
        );
    }
    const icon = value("icon");
    if (BLOCK_ICON_DIRECTIVES.has(name)) {
      if (icon !== undefined && !BLOCK_ICON.test(icon))
        report("bad-ref", "error", BLOCK_ICON_RULE, at("icon"));
    } else if (icon !== undefined && !ICON?.test(icon))
      report("bad-ref", "error", ICON_RULE, at("icon"));
    // DG-170: the words a contract drawing's label slot shows, and the part it lights.
    if (name === "image") {
      const label = value("label");
      if (
        label !== undefined &&
        (label.trim() === "" || label.length > LABEL_MAX)
      )
        report(
          "wrong-type",
          "error",
          `label is the words shown in the picture's label slot: 1 to ${LABEL_MAX} characters.`,
          at("label"),
        );
      const highlight = value("highlight");
      if (highlight !== undefined && !PART_ID.test(highlight))
        report(
          "wrong-type",
          "error",
          "highlight is the name of a part of the picture: a letter, then letters, digits, - or _ (up to 64 characters).",
          at("highlight"),
        );
    }
    const href = value("href");
    if (href !== undefined && !isHttpUrl(href))
      report(
        "bad-ref",
        "error",
        "href is a web address that starts with https:// or http://.",
        at("href"),
      );
    if (spec.parents) {
      const outer = outerDepth ? stack[outerDepth - 1] : null;
      const outerName =
        outer && outer.index >= 0 ? directives[outer.index].name : null;
      if (!spec.parents.includes(outerName))
        report(
          "wrong-type",
          "error",
          `${name} belongs directly inside ${spec.parents.map((p) => `:::${p}`).join(" or ")}.`,
          headRange,
        );
    }
    const topLevel =
      spec.topLevel === true ||
      (spec.topLevel &&
        Object.entries(spec.topLevel).every(
          ([key, wanted]) => value(key) === wanted,
        ));
    if (topLevel)
      for (let i = 0; i < outerDepth; i++) {
        const outer = stack[i];
        if (outer.index >= 0 && TRANSPARENT.has(directives[outer.index].name))
          continue;
        report(
          "wrong-type",
          "error",
          name === "band"
            ? "A band runs across the whole page, so it stands at the top level of the text, not inside another block."
            : name === "quote"
              ? 'A quote with tone="dark" prints as a band across the whole page, so it stands at the top level of the text, not inside another block.'
              : `This ${name} runs across the whole page, so it stands at the top level of the text, not inside another block.`,
          headRange,
        );
        break;
      }
    // DG-162: a chart's type and a data table's paging and sorting.
    const chartType = value("type");
    if (chartType !== undefined && !BLOCK_CHART_TYPES.includes(chartType))
      report(
        "not-in-enum",
        "error",
        "type is bar, line, area, pie, donut, scatter or kpi.",
        at("type"),
      );
    const rows = value("rows");
    if (rows !== undefined) {
      if (!/^[0-9]{1,9}$/.test(rows))
        report(
          "wrong-type",
          "error",
          "rows is a whole number of rows per page.",
          at("rows"),
        );
      else if (Number(rows) < 1 || Number(rows) > 100)
        report(
          "out-of-range",
          "error",
          "rows is between 1 and 100 rows per page.",
          at("rows"),
        );
    }
    const sortable = value("sortable");
    if (sortable !== undefined && sortable !== "true" && sortable !== "false")
      report(
        "not-in-enum",
        "error",
        "sortable is true or false.",
        at("sortable"),
      );
    const step = value("step");
    if (step !== undefined) {
      if (STEP_ID.test(step)) fragment.step = step;
      else
        report(
          "bad-id",
          "error",
          "step is a story step id such as st-2m1: st- followed by 3 to 8 lower-case letters or digits.",
          at("step"),
        );
    }
    const node = value("node");
    if (node !== undefined) {
      if (
        node.length <= 512 &&
        node.split(".").every((p) => AUTHORED_ID.test(p))
      )
        fragment.node = node;
      else
        report(
          "bad-id",
          "error",
          "node is an element id from the diagram, such as tenant or tenant.qca.",
          at("node"),
        );
    }
    const section = value("section");
    if (section !== undefined) {
      // DG-224: a story's section id follows the story compiler's id rule, the same pattern.
      if (HEADING_ID_PATTERN.test(section)) fragment.section = section;
      else
        report(
          "bad-id",
          "error",
          name === "section"
            ? "section is a section id of the story, such as platform-tour."
            : "section is a heading id such as s-7c3.",
          at("section"),
        );
    }
    // DG-224: `::scene{scene=…}` names a scene of the story by its id (the compiler's rule).
    const scene = value("scene");
    if (scene !== undefined) {
      if (HEADING_ID_PATTERN.test(scene)) fragment.scene = scene;
      else
        report(
          "bad-id",
          "error",
          "scene is a scene id of the story, such as s-intro.",
          at("scene"),
        );
    }
    const part = value("part");
    if (part !== undefined) {
      if (validPart(part)) fragment.part = part;
      else
        report(
          "bad-id",
          "error",
          "part is documentation or a relative path such as notes/interviews.",
          at("part"),
        );
    }
    // DG-540: the part of a board a `::whiteboard` shows.
    const boardScope = name === "whiteboard" ? value("scope") : undefined;
    if (boardScope !== undefined) {
      const read = readBoardScopeAttribute(boardScope);
      if ("problem" in read)
        report("wrong-type", "error", read.problem, at("scope"));
      else fragment.scope = read;
    }
    if (Object.keys(fragment).length) directive.fragment = fragment;
    const path = value("path");
    // Past the part bound a marker's path is neither recorded nor checked.
    if (path === undefined || container || parts.length >= MAX_PARTS)
      return null;
    const pathProblem = bundlePathProblem(path);
    if (pathProblem === "bad-id")
      report(
        "bad-id",
        "error",
        "path is a relative path of 1 to 8 segments such as notes/interviews; each segment starts with a letter or digit and holds letters, digits, dots, hyphens or underscores.",
        at("path"),
      );
    else if (pathProblem)
      report(
        "not-in-enum",
        "error",
        "A part's path starts with notes, outputs or sources.",
        at("path"),
      );
    else if (partPaths.has(path))
      report(
        "duplicate-id",
        "error",
        "Another part of this document already uses this path; give each part its own path.",
        at("path"),
      );
    else partPaths.add(path);
    return pathProblem ? null : path;
  };

  /**
   * A line that a list item or quote holds (`from` its first non-space
   * character, at column `col`): past its quote and list markers, a `::part`
   * marker outside code is reported, as it is no boundary there. Content
   * five or more columns past a marker (one column belongs to the marker) is
   * indented code, and nothing in it is reported.
   */
  const nestedLine = (from, end, trimmedEnd, col) => {
    let c = from;
    for (;;) {
      let k = c;
      const m = text.charCodeAt(c);
      if (m === 62 || m === 45 || m === 43 || m === 42) k++;
      else {
        while (k < trimmedEnd && k - c < 9 && /[0-9]/.test(text[k])) k++;
        if (k === c || (text[k] !== "." && text[k] !== ")")) break;
        k++;
      }
      if (m !== 62 && k < trimmedEnd && !isSpace(text.charCodeAt(k))) break;
      const markerEnd = col + (k - c);
      let w = markerEnd;
      while (k < trimmedEnd && isSpace(text.charCodeAt(k))) {
        w += text.charCodeAt(k) === 9 ? 4 - (w % 4) : 1;
        k++;
      }
      if (k >= trimmedEnd || w - markerEnd >= 5) return;
      c = k;
      col = w;
    }
    if (nestedFence) {
      if (fenceCloses(text, c, trimmedEnd, nestedFence)) nestedFence = null;
      return;
    }
    const opened = fenceOpen(text, c, end);
    if (opened) nestedFence = opened;
    else if (partMarkerAt(text, c))
      report(
        "wrong-type",
        research ? "error" : "warning",
        research
          ? "A ::part line starts a part only at the top level of the text, not inside a block, a list or a quote."
          : PARTS_OUTSIDE_RESEARCH,
        [c, trimmedEnd],
      );
  };

  /** One line from `from`: where its text ends (before CR LF) and the next starts. */
  const lineFrom = (from) => {
    const nl = text.indexOf("\n", from);
    const lineEnd = nl === -1 ? text.length : nl;
    return {
      end:
        lineEnd > from && text.charCodeAt(lineEnd - 1) === 13
          ? lineEnd - 1
          : lineEnd,
      next: nl === -1 ? text.length : nl + 1,
    };
  };
  const isFenceLine = (from, end, fence) =>
    end - from === 3 && text.startsWith(fence, from);

  /**
   * Records the part whose marker line starts at `lineStart` and skips its
   * front matter as data. Returns where the part's body starts. Past
   * MAX_PARTS the marker is still a boundary and its front matter is still
   * skipped, but nothing is recorded or checked: the last recorded part
   * ends at the first such marker, and only that marker is reported.
   */
  const readPart = (lineStart, markerRange, next, index, path) => {
    let part = null;
    if (parts.length < MAX_PARTS) {
      part = {
        path,
        start: lineStart,
        markerRange,
        frontMatter: null,
        bodyStart: next,
        end: text.length,
      };
      if (index >= 0) part.directive = index;
      if (parts.length) parts.at(-1).end = lineStart;
      parts.push(part);
    } else if (!partOverflow) {
      partOverflow = true;
      // The overflow text belongs to no part, like any part left out.
      parts.at(-1).end = lineStart;
      if (directiveOverflowAt !== markerRange[0])
        report(
          "out-of-range",
          "error",
          `A document holds at most ${MAX_PARTS} parts.`,
          markerRange,
        );
    }
    block = null;
    nestedFence = null;
    paragraph = null;
    const open = lineFrom(next);
    if (next >= text.length || !isFenceLine(next, open.end, "---")) {
      if (part)
        report(
          "missing-field",
          "error",
          "A part needs its own front matter: put a line --- right after its ::part line and close the front matter with another line ---.",
          markerRange,
        );
      return next;
    }
    for (let p = open.next; p < text.length;) {
      const line = lineFrom(p);
      if (isFenceLine(p, line.end, "---") || isFenceLine(p, line.end, "...")) {
        if (part) {
          part.frontMatter = {
            start: next,
            end: line.next,
            yamlRange: [open.next, p],
            closed: true,
          };
          part.bodyStart = line.next;
        }
        return line.next;
      }
      p = line.next;
    }
    if (!part) return text.length;
    report(
      "yaml-syntax",
      "error",
      "This part's front matter is not closed: end it with a line that is exactly --- or ...",
      [next, open.end],
    );
    part.frontMatter = {
      start: next,
      end: text.length,
      yamlRange: [open.next, text.length],
      closed: false,
    };
    part.bodyStart = text.length;
    return text.length;
  };

  let at = bodyStart === 0 && text.charCodeAt(0) === 0xfeff ? 1 : bodyStart;
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const lineEnd = nl === -1 ? text.length : nl;
    const end =
      lineEnd > at && text.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd;
    const next = nl === -1 ? text.length : nl + 1;
    const lineStart = at;
    at = next;
    let first = lineStart;
    let col = 0;
    while (first < end) {
      const c = text.charCodeAt(first);
      if (c === 32) col++;
      else if (c === 9) col += 4 - (col % 4);
      else break;
      first++;
    }
    let trimmedEnd = end;
    while (trimmedEnd > first && isSpace(text.charCodeAt(trimmedEnd - 1)))
      trimmedEnd--;
    const blank = first === end;
    const shallow = col <= 3 && !blank;
    let colons = 0;
    if (shallow)
      while (
        first + colons < trimmedEnd &&
        text.charCodeAt(first + colons) === 58
      )
        colons++;
    const closer = colons === 3 && first + 3 === trimmedEnd;
    const afterColons = text.charCodeAt(first + colons);
    const directiveLine =
      colons >= 2 &&
      (first + colons === trimmedEnd ||
        (afterColons >= 65 && afterColons <= 90) ||
        (afterColons >= 97 && afterColons <= 122));

    if (fence) {
      if (fence.depth > 0 && closer && stack.length) {
        fence = null;
        closeContainer(trimmedEnd, lineStart);
        paragraph = null;
        continue;
      }
      // DG-249: a hero's body may hold `::image` leaves (its picture or its fill).
      if (
        fence.raw &&
        fence.name === "hero" &&
        shallow &&
        colons === 2 &&
        directiveLine &&
        fence.depth === stack.length &&
        text.startsWith("image", first + 2) &&
        !/[a-z0-9-]/.test(text[first + 7] ?? "")
      ) {
        handleDirective(first, next, trimmedEnd, colons);
        continue;
      }
      // DG-162: a data block's body is raw lines; one the Markdown library reads as structure
      // (a directive or a code fence) is reported once per block.
      if (fence.raw && !fence.reported && shallow) {
        if (directiveLine || fenceOpen(text, first, end)) {
          fence.reported = true;
          report(
            "wrong-type",
            "error",
            "This block's body is data: no line in it may start a directive or a code fence.",
            [first, trimmedEnd],
          );
        }
      }
      if (shallow && fenceCloses(text, first, trimmedEnd, fence)) fence = null;
      continue;
    }

    if (block && closer && stack.length) block = null;
    if (block) {
      if (block.kind === "list") {
        if (blank) {
          block.lazy = false;
          continue;
        }
        if (col >= block.contentIndent) {
          const inner = text.charCodeAt(first);
          if (block.fence) {
            if (fenceCloses(text, first, trimmedEnd, block.fence))
              block.fence = null;
          } else {
            const opened =
              col - block.contentIndent <= 3
                ? fenceOpen(text, first, end)
                : null;
            if (opened) block.fence = opened;
            block.lazy = !opened && inner !== 35;
          }
          if (col - block.contentIndent <= 3)
            nestedLine(first, end, trimmedEnd, col);
          continue;
        }
        block.fence = null;
      } else if (blank) {
        block = null;
        nestedFence = null;
        paragraph = null;
        continue;
      }
      if (shallow && text.charCodeAt(first) === 62) {
        if (block.kind === "list") nestedFence = null;
        block = { kind: "quote", lazy: first + 1 < trimmedEnd };
        nestedLine(first, end, trimmedEnd, col);
        continue;
      }
      if (shallow) {
        const item = thematicBreak(text, first, trimmedEnd)
          ? null
          : listItem(text, first, end, col);
        if (item && block.kind === "list") {
          block = {
            kind: "list",
            contentIndent: item.contentIndent,
            lazy: !item.empty,
          };
          nestedFence = null;
          nestedLine(first, end, trimmedEnd, col);
          continue;
        }
      }
      const startsBlock = !shallow
        ? false
        : directiveLine ||
          text.charCodeAt(first) === 35 ||
          text.charCodeAt(first) === 62 ||
          fenceOpen(text, first, end) !== null ||
          thematicBreak(text, first, trimmedEnd) ||
          listItem(text, first, end, col) !== null;
      if (block.lazy && !startsBlock) continue;
      block = null;
      paragraph = null;
    }
    nestedFence = null;

    if (blank) {
      paragraph = null;
      continue;
    }
    if (col >= 4) {
      if (paragraph) {
        paragraph.lastStart = first;
        paragraph.lastEnd = trimmedEnd;
      }
      continue;
    }
    const opened = fenceOpen(text, first, end);
    if (opened) {
      fence = { ...opened, depth: stack.length };
      paragraph = null;
      continue;
    }
    const atx = atxHeading(text, first, end, trimmedEnd);
    if (atx) {
      addHeading(
        atx.level,
        false,
        [first, trimmedEnd],
        atx.contentStart,
        atx.contentEnd,
        atx.contentStart,
        (stop) => text.slice(atx.contentStart, stop),
      );
      paragraph = null;
      continue;
    }
    if (closer) {
      if (stack.length) closeContainer(trimmedEnd, lineStart);
      else
        report(
          "wrong-type",
          "error",
          "This closing ::: has no open block directive to close.",
          [first, trimmedEnd],
        );
      paragraph = null;
      continue;
    }
    if (directiveLine) {
      if (first + colons < trimmedEnd) {
        const boundary =
          research &&
          colons === 2 &&
          !stack.length &&
          partMarkerAt(text, first);
        const before = directives.length;
        const path = handleDirective(first, next, trimmedEnd, colons);
        paragraph = null;
        // DG-162: a data block's body is read as raw lines up to its closing line.
        const rawBlock = directives.length > before ? directives.at(-1) : null;
        if (
          rawBlock?.container &&
          Object.hasOwn(SPECS, rawBlock.name) &&
          SPECS[rawBlock.name].raw &&
          stack.length
        )
          fence = {
            char: -1,
            length: Infinity,
            depth: stack.length,
            raw: true,
            name: rawBlock.name,
          };
        if (boundary)
          at = readPart(
            lineStart,
            [first, trimmedEnd],
            next,
            directives.length > before ? before : -1,
            path ?? null,
          );
        continue;
      }
      if (colons > 3) {
        report(
          "wrong-type",
          "error",
          "Close a block directive with a line that is exactly :::.",
          [first, trimmedEnd],
        );
        paragraph = null;
        continue;
      }
    }
    const lead = text.charCodeAt(first);
    if (paragraph && !paragraph.table && (lead === 61 || lead === 45)) {
      let k = first;
      while (k < trimmedEnd && text.charCodeAt(k) === lead) k++;
      if (k === trimmedEnd) {
        const p = paragraph;
        addHeading(
          lead === 61 ? 1 : 2,
          true,
          [p.start, trimmedEnd],
          p.start,
          p.lastEnd,
          p.lastStart,
          (stop) =>
            text
              .slice(p.start, stop)
              .split("\n")
              .map((l) => l.trim())
              .join("\n"),
        );
        paragraph = null;
        continue;
      }
    }
    if (thematicBreak(text, first, trimmedEnd)) {
      paragraph = null;
      continue;
    }
    if (lead === 62) {
      block = { kind: "quote", lazy: first + 1 < trimmedEnd };
      paragraph = null;
      nestedLine(first, end, trimmedEnd, col);
      continue;
    }
    const item = listItem(text, first, end, col);
    if (
      item &&
      !(paragraph && (item.empty || (item.ordered && item.number !== 1)))
    ) {
      block = {
        kind: "list",
        contentIndent: item.contentIndent,
        lazy: !item.empty,
      };
      paragraph = null;
      nestedLine(first, end, trimmedEnd, col);
      continue;
    }
    if (paragraph) {
      if (
        !paragraph.table &&
        trimmedEnd - first <= 10000 &&
        find(text, "|", first, trimmedEnd) !== -1 &&
        tableDelimiter(text.slice(first, trimmedEnd))
      )
        paragraph.table = true;
      paragraph.lastStart = first;
      paragraph.lastEnd = trimmedEnd;
    } else
      paragraph = {
        start: first,
        lastStart: first,
        lastEnd: trimmedEnd,
        table: false,
      };
  }

  while (stack.length) {
    const open = stack.at(-1);
    if (open.index >= 0)
      report(
        "wrong-type",
        "error",
        "This block directive is not closed: end it with a line that is exactly :::.",
        open.headRange,
      );
    closeContainer(text.length, text.length);
  }
  // DG-250: a faq without a heading has no question; it is drawn as plain Markdown.
  directives.forEach((d, index) => {
    if (d.name !== "faq" || !d.container) return;
    const inside = (h) => {
      for (let at = h.parent; at !== undefined; at = directives[at].parent)
        if (at === index) return true;
      return false;
    };
    if (!headings.some(inside))
      report(
        "wrong-type",
        "warning",
        "A faq opens a question at each heading; with no heading it is shown as plain text.",
        d.headRange,
      );
  });
  galleryRules(text, directives, report);
  // DG-162: each data block's body against its kind.
  for (const d of directives)
    if (d.container && d.bodyRange && Object.hasOwn(SPECS, d.name))
      if (SPECS[d.name].raw) checkBlockBody(text, d, report);
  const heroSynthesised = heroRules(
    text,
    bodyStart,
    directives,
    headings,
    report,
  );
  bindMenus(text, directives, headings, report);
  asideRules(text, directives, report);
  if (droppedError && !kept.some((d) => d.severity === "error"))
    kept[kept.length - 1] = droppedError;
  kept.sort((a, b) => a.range[0] - b.range[0]);
  return { directives, headings, diagnostics: kept, parts, heroSynthesised };
}

/** DG-162: the number a CSV field writes (`42`, `-3.5`, `1e3`), or null. */
/**
 * Whether `text` between `from` and `to` holds only blank space and the leaf directives named in
 * `allowed` (their lines, as `directives` records them).
 */
function onlyBetween(text, from, to, directives, allowed) {
  let at = from;
  for (const d of directives) {
    if (d.range[1] <= from) continue;
    if (d.range[0] >= to) break;
    if (d.container || !allowed.has(d.name)) return false;
    if (text.slice(at, d.range[0]).trim()) return false;
    at = d.range[1];
  }
  return !text.slice(at, to).trim();
}

const BEFORE_MAIN_HERO = new Set(["decoration"]);
const BETWEEN_HEADING_AND_HERO = new Set(["menu"]);

/**
 * DG-249 (RS-20 contract §2 P1): the main, sub and standalone heroes, their variants against their
 * position, and a second main hero. Sets each hero's `heroOf` and each sub hero's heading's `hero`;
 * returns whether the main hero is synthesised (none is written).
 */
function heroRules(text, bodyStart, directives, headings, report) {
  let main = null;
  let previousEnd = -1; // the end of the hero before (main or second), for second-hero
  for (let index = 0; index < directives.length; index++) {
    const d = directives[index];
    if (d.name !== "hero" || !d.container) continue;
    const variant = d.attributes.variant;
    const known = HERO_VARIANTS.includes(variant);
    const topLevel = d.parent === undefined;
    if (
      !main &&
      topLevel &&
      onlyBetween(text, bodyStart, d.range[0], directives, BEFORE_MAIN_HERO)
    ) {
      d.heroOf = "document";
      main = d;
      previousEnd = d.range[1];
      if (variant === "plain")
        report(
          "bad-value",
          "warning",
          "The document's main hero is drawn editorial, split or cover; plain is for a hero under a heading.",
          d.attributeRanges.variant.value,
        );
      continue;
    }
    const heading = headings.findLastIndex(
      (h) => h.range[1] <= d.range[0] && h.parent === d.parent,
    );
    const under =
      heading >= 0 &&
      headings[heading].hero === undefined &&
      onlyBetween(
        text,
        headings[heading].range[1],
        d.range[0],
        directives,
        BETWEEN_HEADING_AND_HERO,
      );
    if (under) {
      d.heroOf = heading;
      headings[heading].hero = index;
      if (known && !SUB_HERO_VARIANTS.has(variant))
        report(
          "bad-value",
          "warning",
          "A hero under a heading is drawn split or plain.",
          d.attributeRanges.variant.value,
        );
      continue;
    }
    d.heroOf = null;
    if (
      main &&
      topLevel &&
      MAIN_HERO_VARIANTS.has(variant) &&
      onlyBetween(text, previousEnd, d.range[0], directives, BEFORE_MAIN_HERO)
    ) {
      previousEnd = d.range[1];
      report(
        "second-hero",
        "warning",
        "A document has one main hero; this one is drawn as a standalone hero.",
        d.headRange,
      );
    } else if (d.attributes.title === undefined)
      report(
        "missing-prop",
        "error",
        "A hero that is neither first in the body nor right under a heading needs a title.",
        d.headRange,
      );
  }
  return main === null;
}

export function csvNumber(field) {
  if (typeof field !== "string" || !CSV_NUMBER.test(field)) return null;
  const n = Number(field);
  return Number.isFinite(n) ? n : null;
}

/** Each line of `body` that is not blank: `{ start, end }` of its trimmed text in `body`. */
function blockLines(body) {
  const lines = [];
  let at = 0;
  while (at < body.length) {
    const nl = body.indexOf("\n", at);
    let end = nl === -1 ? body.length : nl;
    const next = nl === -1 ? body.length : nl + 1;
    if (end > at && body.charCodeAt(end - 1) === 13) end--;
    let first = at;
    while (first < end && isSpace(body.charCodeAt(first))) first++;
    let last = end;
    while (last > first && isSpace(body.charCodeAt(last - 1))) last--;
    if (last > first) lines.push({ start: first, end: last });
    at = next;
  }
  return lines;
}

/**
 * DG-162: the CSV body of a data block. One record per line that is not blank; fields are
 * separated by commas and trimmed; a field in double quotes may hold commas, and `""` in it is
 * a quote. `records` lists every line as `{ fields, range }` (`fields` null when a quote is not
 * closed or text follows its closing quote); `header` is the first record's fields, `rows` the
 * fields of every later record that has them. `problems` are `{ kind, range }` with kind
 * `empty`, `no-data`, `quote`, `empty-name` or `ragged`; ranges are offsets in `body`.
 */
export function parseBlockCsv(body) {
  const records = [];
  const problems = [];
  for (const line of blockLines(body)) {
    const fields = [];
    let i = line.start;
    let broken = false;
    for (;;) {
      while (i < line.end && isSpace(body.charCodeAt(i))) i++;
      if (i < line.end && body[i] === '"') {
        let value = "";
        let from = i + 1;
        let closed = false;
        for (;;) {
          const quote = find(body, '"', from, line.end);
          if (quote === -1) break;
          value += body.slice(from, quote);
          if (quote + 1 < line.end && body[quote + 1] === '"') {
            value += '"';
            from = quote + 2;
            continue;
          }
          i = quote + 1;
          closed = true;
          break;
        }
        while (closed && i < line.end && isSpace(body.charCodeAt(i))) i++;
        if (!closed || (i < line.end && body[i] !== ",")) {
          broken = true;
          break;
        }
        fields.push(value);
      } else {
        const comma = find(body, ",", i, line.end);
        const stop = comma === -1 ? line.end : comma;
        let last = stop;
        while (last > i && isSpace(body.charCodeAt(last - 1))) last--;
        fields.push(body.slice(i, last));
        i = stop;
      }
      if (i < line.end && body[i] === ",") i++;
      else break;
    }
    const range = [line.start, line.end];
    if (broken) problems.push({ kind: "quote", range });
    records.push({ fields: broken ? null : fields, range });
  }
  const head = records[0];
  const header = head?.fields ?? [];
  if (!head) problems.push({ kind: "empty", range: [0, 0] });
  else if (records.length === 1)
    problems.push({ kind: "no-data", range: head.range });
  if (head?.fields?.some((name) => name === ""))
    problems.push({ kind: "empty-name", range: head.range });
  const rows = [];
  for (const record of records.slice(1)) {
    if (!record.fields) continue;
    if (head.fields && record.fields.length !== header.length)
      problems.push({ kind: "ragged", range: record.range });
    rows.push(record.fields);
  }
  problems.sort((a, b) => a.range[0] - b.range[0]);
  return { header, rows, records, problems };
}

/**
 * DG-162: the body of a `:::hero` block. The first line that is exactly `![alt](destination)`
 * is the picture `{ alt, src, range }` (`src` null unless `asset:<id>` or `ws/<id>`); a line
 * that is exactly `[label](url)`, optionally after `- `, is a link `{ label, url, safe, range }`
 * (`safe` for http(s), mailto and `#anchor` addresses); every other line is lead text, a blank
 * line separating its paragraphs. `problems` as in `parseBlockCsv`, with kind `picture` (a
 * destination that is no picture), `second-picture` or `link` (an address that is not safe).
 */
export function parseHeroBody(body) {
  let picture = null;
  const paragraphs = [];
  const links = [];
  const problems = [];
  let paragraph = null;
  let previousEnd = -1;
  for (const line of blockLines(body)) {
    const value = body.slice(line.start, line.end);
    const range = [line.start, line.end];
    const gap =
      previousEnd >= 0 &&
      /\n[ \t]*\r?\n/.test(body.slice(previousEnd, line.start));
    previousEnd = line.end;
    // DG-249: an `::image` leaf is a directive of its own, not the hero's text.
    if (HERO_LEAF.test(value)) continue;
    const image = HERO_IMAGE.exec(value);
    if (image && !picture) {
      paragraph = null;
      const src = IMAGE_SRC.test(image[2]) ? image[2] : null;
      if (!src) problems.push({ kind: "picture", range });
      picture = { alt: image[1], src, range };
      continue;
    }
    if (image) problems.push({ kind: "second-picture", range });
    const link = image ? null : HERO_LINK.exec(value);
    if (link) {
      paragraph = null;
      const safe = SAFE_LINK.test(link[2]);
      if (!safe) problems.push({ kind: "link", range });
      links.push({ label: link[1], url: link[2], safe, range });
      continue;
    }
    if (paragraph && !gap) paragraph.push(value);
    else {
      paragraph = [value];
      paragraphs.push(paragraph);
    }
  }
  return {
    picture,
    lead: paragraphs.map((lines) => lines.join(" ")),
    links,
    problems,
  };
}

const CSV_MESSAGES = {
  empty: (name) =>
    `A ${name} needs CSV data in its body: a header line, then one line per record.`,
  "no-data": () => "Add at least one data line under the header line.",
  quote: () =>
    'A quoted field on this line is not closed, or text follows its closing quote; close it with ".',
  "empty-name": () => "Every column in the header line needs a name.",
  ragged: () =>
    "This line has a different number of fields than the header line.",
};

/** DG-162: the diagnostics of one data block's body (`d` a container with a `bodyRange`). */
function checkBlockBody(text, d, report) {
  const from = d.bodyRange[0];
  const body = text.slice(from, d.bodyRange[1]);
  const shiftBody = (range) => [from + range[0], from + range[1]];
  let shiftRanges = shiftBody;
  const shift = (range) => shiftRanges(range);
  const seen = new Set();
  const once = (kind, code, severity, message, range) => {
    if (seen.has(kind)) return;
    seen.add(kind);
    report(code, severity, message, range);
  };
  if (d.name === "hero") {
    for (const problem of parseHeroBody(body).problems)
      if (problem.kind === "picture")
        once(
          "picture",
          "bad-ref",
          "error",
          "A hero picture is ![text](asset:<picture id>) or ![text](ws/<document id>).",
          shift(problem.range),
        );
      else if (problem.kind === "second-picture")
        once(
          "second-picture",
          "wrong-type",
          "warning",
          "A hero shows one picture; this line is shown as text.",
          shift(problem.range),
        );
      else
        once(
          "link",
          "wrong-type",
          "warning",
          "A hero link goes to an https://, http://, mailto: or #section address; this one is shown as plain text.",
          shift(problem.range),
        );
    return;
  }
  // DG-176: a chart's CSV follows its design head; the head's own rules are chart-head.mjs's.
  const split = d.name === "chart" ? splitChartBody(body) : null;
  const csvText = split ? split.csv : body;
  const csvShift = split ? split.csvOffset : 0;
  const csv = parseBlockCsv(csvText);
  // DG-250: metrics name the CSV problem in its code (fixture 02); data tables and charts keep
  // wrong-type.
  const metrics = d.name === "metrics";
  for (const problem of csv.problems)
    once(
      problem.kind,
      metrics && problem.kind !== "quote" ? problem.kind : "wrong-type",
      "error",
      CSV_MESSAGES[problem.kind](
        d.name === "chart" ? "chart" : metrics ? "metrics block" : "data table",
      ),
      problem.kind === "empty"
        ? d.headRange.slice()
        : shift([problem.range[0] + csvShift, problem.range[1] + csvShift]),
    );
  if (split) {
    // The CSV's ranges are shifted by the head for every report below.
    shiftRanges = (range) =>
      shiftBody([range[0] + csvShift, range[1] + csvShift]);
  }
  const head = csv.records[0];
  if (!head?.fields) return;
  const data = csv.records.slice(1);
  if (metrics) {
    if (data.length > BLOCK_LIMITS.metricsRecords)
      once(
        "ragged",
        "ragged",
        "error",
        `A metrics block shows at most ${BLOCK_LIMITS.metricsRecords} tiles.`,
        shift(data[BLOCK_LIMITS.metricsRecords].range),
      );
    return;
  }
  if (d.name === "datatable") {
    if (head.fields.length > BLOCK_LIMITS.tableColumns)
      once(
        "columns",
        "out-of-range",
        "error",
        `A data table has at most ${BLOCK_LIMITS.tableColumns} columns.`,
        shift(head.range),
      );
    if (data.length > BLOCK_LIMITS.tableRecords)
      once(
        "records",
        "out-of-range",
        "error",
        `A data table holds at most ${BLOCK_LIMITS.tableRecords} records.`,
        shift(data[BLOCK_LIMITS.tableRecords].range),
      );
    return;
  }
  const type = d.attributes.type;
  const scatter = type === "scatter";
  const pie = type === "pie" || type === "donut";
  const numeric = type === undefined || NUMERIC_CHART_TYPES.has(type);
  const series = head.fields.length - 1;
  if (series < 1)
    once(
      "series",
      "wrong-type",
      "error",
      scatter
        ? "A scatter chart needs an x column and at least one y column."
        : "A chart needs a label column and at least one number column.",
      shift(head.range),
    );
  else if (series > BLOCK_LIMITS.chartSeries)
    once(
      "series",
      "out-of-range",
      "error",
      `A chart shows at most ${BLOCK_LIMITS.chartSeries} number columns.`,
      shift(head.range),
    );
  if (data.length > BLOCK_LIMITS.chartRecords)
    once(
      "records",
      "out-of-range",
      "error",
      `A chart holds at most ${BLOCK_LIMITS.chartRecords} records.`,
      shift(data[BLOCK_LIMITS.chartRecords].range),
    );
  if (!numeric) return;
  let allowsBlank;
  for (const record of data) {
    if (!record.fields || record.fields.length !== head.fields.length) continue;
    for (let k = scatter ? 0 : 1; k < record.fields.length; k++) {
      const field = record.fields[k];
      if (field === "" && type === "area" && split?.head) {
        if (allowsBlank === undefined) {
          try {
            const design = safeYaml(split.head);
            allowsBlank =
              design.ok && design.value?.direction?.stacking === "percent";
          } catch (error) {
            if (error?.code !== "read-budget-exceeded") throw error;
            allowsBlank = false;
          }
        }
        if (allowsBlank) continue;
      }
      const n = csvNumber(field);
      if (n === null)
        once(
          "number",
          "wrong-type",
          "error",
          scatter
            ? "Every value in a scatter chart is a number such as 42 or -3.5, without units or separators."
            : "Every value after the first column is a number such as 42 or -3.5, without units or separators.",
          shift(record.range),
        );
      else if (pie && n < 0)
        once(
          "negative",
          "out-of-range",
          "error",
          "A pie or donut value is zero or more.",
          shift(record.range),
        );
    }
  }
}

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
/** `length` uniformly random base36 characters from the platform's CSPRNG. */
let pool = new Uint8Array(0);
let poolAt = 0;
function cryptoRandomId(length) {
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues)
    throw new Error("No secure random source is available for heading ids.");
  let out = "";
  while (out.length < length) {
    if (poolAt >= pool.length) {
      pool = crypto.getRandomValues(new Uint8Array(4096));
      poolAt = 0;
    }
    const byte = pool[poolAt++];
    if (byte < 252) out += BASE36[byte % 36]; // 252 = 7 * 36: no bias
  }
  return out;
}

/**
 * DG-268 (owner decision 2026-11-02): a new chart id, `chart-` and 4 base36
 * characters (growing to at most 8 when a candidate is taken), not in `taken`
 * (the document's chart ids). `randomId` is `addHeadingIds`'s.
 */
export function freshChartId(taken, { randomId = cryptoRandomId } = {}) {
  for (let length = 4; length <= 8; length++)
    for (let attempt = 0; attempt < 8; attempt++) {
      const value = randomId(length);
      if (
        typeof value !== "string" ||
        value.length !== length ||
        !/^[a-z0-9]+$/.test(value)
      )
        throw new TypeError(
          "randomId(length) must return that many lower-case letters or digits.",
        );
      const id = `chart-${value}`;
      if (!taken.has(id)) return id;
    }
  throw new Error("No free chart id was found.");
}

/**
 * Gives every heading of the body that has no `{#id}` a generated one:
 * ` {#s-xxx}` right after its text (before any closing `#` sequence; on a
 * setext heading at the end of its last text line). A heading whose `{#…}`
 * is malformed is left for its author. Generated ids are `s-` and 3 base36
 * characters, growing to at most 8 when a candidate is taken, and never
 * equal an id already in the document or one of `reserved` (the ids of the
 * text this one replaces, so a heading that lost its id never hands it to
 * another). `reuseId(heading, index)` may name the id to give a heading
 * instead (used when valid and not in the document; a reserved id may come
 * back this way). Every other character stays as it was.
 * `randomId(length)` returns `length` characters [a-z0-9]; it defaults
 * to the platform CSPRNG and is injectable for tests.
 */
export function addHeadingIds(
  text,
  { randomId = cryptoRandomId, reuseId, reserved = [] } = {},
) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  const { headings } = parseDocumentBody(text, documentBodyStart(text));
  const taken = new Set(headings.filter((h) => h.id).map((h) => h.id));
  // A random id avoids the reserved ids too; a reused one only the document's.
  const avoided = new Set([...taken, ...reserved]);
  const fresh = () => {
    for (let length = 3; length <= 8; length++)
      for (let attempt = 0; attempt < 8; attempt++) {
        const value = randomId(length);
        if (
          typeof value !== "string" ||
          value.length !== length ||
          !/^[a-z0-9]+$/.test(value)
        )
          throw new TypeError(
            "randomId(length) must return that many lower-case letters or digits.",
          );
        const id = `s-${value}`;
        if (!avoided.has(id)) return id;
      }
    throw new Error("No free heading id was found.");
  };
  const parts = [];
  let from = 0;
  let added = 0;
  headings.forEach((heading, index) => {
    if (heading.idRange) return;
    const wanted = reuseId?.(heading, index);
    const id =
      typeof wanted === "string" &&
      HEADING_ID_PATTERN.test(wanted) &&
      !taken.has(wanted)
        ? wanted
        : fresh();
    taken.add(id);
    avoided.add(id);
    const at = heading.textRange[1];
    parts.push(text.slice(from, at), ` {#${id}}`);
    from = at;
    added++;
  });
  if (!added) return { text, added: 0 };
  parts.push(text.slice(from));
  return { text: parts.join(""), added };
}

/**
 * The distinct targets a parsed body references, in order of first use:
 * `documents` (`ws/` references, for the pins a save records) and `catalog`
 * references, each with the indexes of the directives that name it.
 */
export function referencedTargets(parsed) {
  const documents = new Map();
  const catalog = new Map();
  parsed.directives.forEach((directive, index) => {
    const ref = directive.ref;
    // DG-165: a blk/ reference is no ws/ or catalog/ target (`referencedBlocks`).
    if (!ref || ref.form === "blk") return;
    const [map, key] =
      ref.form === "ws" ? [documents, ref.documentId] : [catalog, ref.ref];
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(index);
  });
  return {
    documents: [...documents].map(([documentId, directives]) => ({
      documentId,
      directives,
    })),
    catalog: [...catalog].map(([ref, directives]) => ({ ref, directives })),
  };
}

/**
 * DG-165: the distinct blocks a parsed body references (`::block{ref="blk/<id>"}`), in order of
 * first use, each with the indexes of the directives that name it: the blocks a save pins.
 */
export function referencedBlocks(parsed) {
  const blocks = new Map();
  parsed.directives.forEach((directive, index) => {
    if (directive.ref?.form !== "blk") return;
    const key = directive.ref.blockId;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(index);
  });
  return [...blocks].map(([blockId, directives]) => ({ blockId, directives }));
}
