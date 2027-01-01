import { createHash } from "node:crypto";
import { conflict, domainError, paginate } from "../routes/domain.mjs";
import { catalogError } from "../routes/catalog.mjs";
import { flattenTools } from "./document-flatten-tool.mjs";
import { CursorError } from "../cursors.mjs";
import { StoreError } from "../store-errors.mjs";
import { safeYaml, yamlWriteProblem } from "../safe-yaml.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../document-references.mjs";
import { documentImageReferences } from "../document-assets.mjs";
import { REFERENCE_MESSAGES } from "../document-pins.mjs";
import { assetKind } from "../asset-kinds.mjs";
import { parsePresentation } from "../story-source.mjs";
import { compileStory, storyLinkTarget } from "../story-envelope.mjs";
import {
  DOCUMENT_KIND,
  IMAGE_KIND,
  PROJECT_KIND,
  PRODUCT_KIND,
  CHART_KIND,
  STORY_KIND,
  refuseWhiteboardKind,
  refuseChartKind,
  refuseFormKind,
  storyAsset,
  withDesign,
} from "./documents.mjs";
import { documentWriteTools } from "./document-write-tools.mjs";
import {
  DocumentReadOnlyError,
  IMAGE_ASSET,
  PROJECT_FILE,
  PRODUCT_FILE,
  ToolArgumentError,
} from "./errors.mjs";
import { uuid } from "./schemas.mjs";
import { facade } from "./facades.mjs";
import { catalogSearch, VENDOR } from "./authoring-tools.mjs";
import { DIAGRAM_KINDS } from "../../catalog-core.mjs";
import { PART_TYPES } from "../search-query.mjs";
import { writeBoardScope } from "../../../src/spec/whiteboard-embed-scope.mjs";
import { loadWhiteboard } from "../../../src/spec/whiteboard-source.mjs";

/**
 * DG-144: the hosted MCP tools for Markdown documents (kind `doc`). Like
 * every hosted tool they act as the API key's person through the route
 * adapters the HTTP routes call (`reads`, `proposals`, `references`,
 * `catalog`), with the actor, and map failures with the routes' own error
 * mappers; nothing here reads a repository, evaluates policy or filters for
 * permission. Markdown, YAML and catalog text are data: only titles, labels
 * and ids leave these tools, bounded and with control characters replaced.
 *
 * `documentTools(context)` returns the tool definitions; createManagedTools
 * (tools.mjs) spreads them only when it holds the `references` adapter. Each
 * step of DG-144 adds its tools as one entry of TOOL_GROUPS.
 */

/** find search page size: default and maximum. */
export const SEARCH_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 50;
/** The most parts one document lists (`truncated` beyond). */
export const PARTS_LIMIT = 500;
/** The longest title or label returned, in code points (the editor's picker). */
export const LABEL_MAX = 120;
/** DG-331: the longest folder path a find item carries, in code points. */
export const PATH_MAX = 512;
/** A search query as GET /api/v1/search takes it (routes/proposals.mjs). */
const QUERY_MAX = 256;
const QUERY_MAX_WORDS = 16;
/**
 * DG-584: a find with kind table and a query also finds rows (the row
 * services' findRows): the text it takes, and the rows a page lists.
 */
export const FIND_ROWS_TEXT = Object.freeze({ min: 2, max: 200 });
export const FIND_ROWS_LIMIT = 10;
export const FIND_ROWS_MAX = 20;
const CATALOG_REF = /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/;
const STEP_ID = /^st-[a-z0-9]{3,8}$/;
const REVISION_HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** DG-546: the design kinds find takes, each its own document kind. */
export const DESIGN_WANTS = Object.freeze([
  "theme",
  "story-template",
  "document-design",
]);

export const WANTS = Object.freeze([
  "any",
  "diagram",
  "story",
  "element",
  "include",
  "section",
  "catalog",
  "image",
  // DG-261: a project file's ::project card (RS-23 contract §10).
  "project",
  // DG-256 (RS-22 contract §7): product files; DG-258: with their
  // ::product card (RS-22 contract §10).
  "product",
  // DG-533: whiteboards, found with a link; DG-540: and their ::whiteboard line.
  "whiteboard",
  // DG-554: charts, found with their link and their ::chart-asset line.
  "chart",
  // DG-584: tables, found with their link (no directive places one yet).
  "table",
  // DG-587: workbooks, found with their link.
  "workbook",
  // DG-546: the designs (read and written with design), found by name; no
  // directive inserts one.
  ...DESIGN_WANTS,
]);

/**
 * The document kinds a directive for `want` may name: the editor's picker
 * (src/managed/authoring/items.ts, documentKindsFor), with `section` (an
 * include of one heading) taking documents like `include`, DG-145's
 * `image` taking Image assets (kind `image`) and DG-261's `project` taking
 * project files (kind `project`) and DG-256's `product` product files
 * (kind `product`, named by DG-258's ::product), all of which `any` includes.
 */
export function documentKindsFor(want) {
  switch (want) {
    case "diagram":
    case "story":
    case "element":
      return ["diagram", "component"];
    case "include":
    case "section":
      return [DOCUMENT_KIND];
    case "catalog":
      return [];
    case "image":
      return [IMAGE_KIND];
    case "project":
      return [PROJECT_KIND];
    case "product":
      return [PRODUCT_KIND];
    case "whiteboard":
      return ["whiteboard"];
    case "chart":
      return ["chart"];
    case "table":
      return ["table"];
    case "workbook":
      return ["workbook"];
    case "theme":
    case "story-template":
    case "document-design":
      return [want];
    default:
      // DG-533: a search without a kind finds boards too (with their link).
      return [
        "diagram",
        "component",
        DOCUMENT_KIND,
        IMAGE_KIND,
        PROJECT_KIND,
        PRODUCT_KIND,
        "whiteboard",
        // DG-554: and charts; DG-584: and tables.
        "chart",
        "table",
        "workbook",
      ];
  }
}

/** DG-515, DG-533: the kinds a reference search (`partTypes`) covers besides stories. */
export function referenceKindsFor(want) {
  // DG-554: a chart is placed by ::chart-asset, so a reference search finds
  // it; DG-540: a whiteboard by ::whiteboard.
  // DG-584, DG-587: no directive places a table or a workbook yet, so no
  // reference finds one.
  return documentKindsFor(want).filter(
    (kind) => kind !== "table" && kind !== "workbook",
  );
}

/** Text safe to return as a title or label: control characters become spaces, bounded (items.ts plainLabel). */
export function plainLabel(text, fallback = "Untitled", max = LABEL_MAX) {
  if (typeof text !== "string") return fallback;
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  const points = [...clean];
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : clean;
}

/** A directive line in DG-137's grammar; every value is quoted. */
export function directiveLine(name, attributes) {
  const body = Object.entries(attributes)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  return `::${name}{${body}}`;
}

/**
 * Whether `line` is exactly one directive that the document grammar reads
 * without a diagnostic, so a client can insert it as returned. A value the
 * grammar refuses (an element id it cannot name, a quote) gets no directive.
 */
export function directiveFits(line) {
  const parsed = parseDocumentBody(`${line}\n`);
  return parsed.diagnostics.length === 0 && parsed.directives.length === 1;
}

const wsDirective = (name, documentId, extra = {}) => {
  const line = directiveLine(name, { ref: `ws/${documentId}`, ...extra });
  return directiveFits(line) ? line : undefined;
};

/**
 * DG-145: the Markdown image that shows Image asset `documentId`, labelled
 * `label` (a plainLabel: one line) with every backslash and square bracket
 * escaped, so the label cannot close the brackets early, and every backtick
 * written as an apostrophe, so it cannot open a code span that hides the
 * image from the renderer and the reference scan alike.
 */
export function imageMarkdown(documentId, label) {
  const text = label.replace(/`/g, "'").replace(/[\\[\]]/g, "\\$&");
  return `![${text}](ws/${documentId})`;
}

/**
 * DG-515 (RS-38 contract 3, section 3): the line that inserts a whole
 * document of `kind`, the bytes the reference picker writes for its first
 * form (`directiveLine(directiveFor(pick, defaultForm(pick)))` in
 * src/managed/reference-picker/model.ts): a diagram's technical figure, a
 * document's include, a story's default route (`::section`), a project's or
 * a product's card; an Image asset its Markdown image. None for any other
 * kind.
 */
export function documentDirective(kind, documentId, title) {
  if (kind === IMAGE_KIND) return imageMarkdown(documentId, plainLabel(title));
  if (kind === PROJECT_KIND) return wsDirective("project", documentId);
  if (kind === PRODUCT_KIND) return wsDirective("product", documentId);
  // DG-554: a chart drawn in place, pinned to its revision.
  if (kind === CHART_KIND) return wsDirective("chart-asset", documentId);
  // DG-540: a whiteboard drawn whole, pinned to its revision.
  if (kind === "whiteboard") return wsDirective("whiteboard", documentId);
  if (kind === DOCUMENT_KIND) return wsDirective("include", documentId);
  if (kind === STORY_KIND) return wsDirective("section", documentId);
  if (kind === "diagram" || kind === "component")
    return wsDirective("diagram", documentId);
  return undefined;
}

/**
 * DG-515: the line that inserts part `{type, id}` of document `documentId`
 * (of `kind`) by a form of its own, the picker's bytes for the same choice:
 * an element `::element` with `node` (an id without a dot: a dot reads as a
 * path into an embedded component, nodeProblem), a story step `::story`
 * with `step`, a document's section `::include` with `section`, a story's
 * section `::section` with `section`, a scene `::scene` with `scene`.
 * `null` for a part type with no form of its own (flow, card, route, slide,
 * lead, root); undefined for a part whose own line cannot be written (no
 * id, or one the grammar refuses).
 */
export function partOwnDirective(type, documentId, id, kind) {
  // DG-540: a board's step is shown by `scope="steps:<id>"`; any other part
  // of a board (an element: a frame, an object or a layout, which the index
  // does not tell apart) inserts the whole board.
  if (kind === "whiteboard") {
    if (type !== "step") return null;
    const scope = writeBoardScope({ type: "steps", ids: [String(id ?? "")] });
    return scope === null
      ? undefined
      : wsDirective("whiteboard", documentId, { scope });
  }
  // DG-554: a chart is placed whole (::chart-asset); no part has a line of its own.
  if (kind === CHART_KIND) return null;
  const part = typeof id === "string" ? id : "";
  switch (type) {
    case "element":
      return part && !part.includes(".")
        ? wsDirective("element", documentId, { node: part })
        : undefined;
    case "step":
      return STEP_ID.test(part)
        ? wsDirective("story", documentId, { step: part })
        : undefined;
    case "section":
      if (!part) return undefined;
      if (kind === STORY_KIND)
        return wsDirective("section", documentId, { section: part });
      return wsDirective("include", documentId, { section: part });
    case "scene":
      return part
        ? wsDirective("scene", documentId, { scene: part })
        : undefined;
    default:
      return null;
  }
}

/**
 * DG-515 (RS-38 contract 3, section 3): the `directive` of a reference
 * item `{id, kind, title, part?}`: a part's own line (`partOwnDirective`),
 * else its document's line (`documentDirective`). The search route and the
 * MCP find both write it.
 */
export function referenceItemDirective({ id, kind, title, part }) {
  const own =
    part && typeof part.type === "string"
      ? partOwnDirective(part.type, id, part.id, kind)
      : null;
  return own === null ? documentDirective(kind, id, title) : own;
}

/** The directive a search or list item inserts for `want` (none for an element: it needs a node). */
function itemDirective(kind, documentId, want, title) {
  if (kind === IMAGE_KIND) return imageMarkdown(documentId, title);
  // DG-261: a project file is shown by its card (`show` defaults to card).
  if (kind === PROJECT_KIND) return wsDirective("project", documentId);
  // DG-258: a product file is shown by its card (`show` defaults to card).
  if (kind === PRODUCT_KIND) return wsDirective("product", documentId);
  if (kind === DOCUMENT_KIND) return wsDirective("include", documentId);
  // DG-554: a chart is placed whole by ::chart-asset.
  if (kind === CHART_KIND) return wsDirective("chart-asset", documentId);
  // DG-540: a whiteboard is shown whole by ::whiteboard (DG-533: and found
  // with its link).
  if (kind === "whiteboard") return wsDirective("whiteboard", documentId);
  // DG-546: nor a design (a document names its design by name); DG-584:
  // nor a table or workbook yet (each is found with its link).
  if (DESIGN_WANTS.includes(kind) || kind === "table" || kind === "workbook")
    return undefined;
  if (want === "element") return undefined;
  if (want === "story") return wsDirective("story", documentId);
  return wsDirective("diagram", documentId);
}

const BOARD_READABLE = new Set(["published", "draft", "withdrawn"]);

/**
 * DG-540: each `::whiteboard` of a document_read's resolved references, in
 * document order (an included document's after its include, with `within`,
 * the directive indexes of the includes it sits in): a board the reader may
 * read `{directive, reference, access: "readable", status, view,
 * resolvedRevisionId, scope}` (`scope` the resolution's `{value, found}`,
 * null for the whole board); a restricted one `{directive, access:
 * "restricted"}` and nothing of the board or its scope; any other status
 * (cycle, over budget) `{directive, access: "unavailable", status}`.
 */
export function boardEmbeds(resolved) {
  const out = [];
  const view = typeof resolved?.view === "string" ? resolved.view : null;
  const walk = (embeds, within) => {
    for (const entry of Array.isArray(embeds) ? embeds : []) {
      if (entry?.name === "whiteboard") {
        const at = {
          directive: entry.directive,
          ...(within.length ? { within } : {}),
        };
        if (BOARD_READABLE.has(entry.status) && entry.target)
          out.push({
            ...at,
            reference: entry.reference,
            access: "readable",
            status: entry.status,
            view,
            resolvedRevisionId: entry.target.revisionId,
            scope: entry.scope
              ? { value: entry.scope.value, found: entry.scope.found }
              : null,
          });
        else if (entry.status === "restricted")
          out.push({ ...at, access: "restricted" });
        else out.push({ ...at, access: "unavailable", status: entry.status });
      }
      if (Array.isArray(entry?.embeds))
        walk(entry.embeds, [...within, entry.directive]);
    }
  };
  walk(resolved?.embeds, []);
  return out;
}

/** The search query as the HTTP route accepts it: trimmed, 1-256 code points, at most 16 words. */
function searchQuery(value) {
  const text = value.trim();
  if (
    [...value].length > QUERY_MAX ||
    !text ||
    text.split(/\s+/).length > QUERY_MAX_WORDS
  )
    throw new ToolArgumentError([
      `query: 1 to ${QUERY_MAX} characters and at most ${QUERY_MAX_WORDS} words.`,
    ]);
  return text;
}

/** A catalog entry the picker offers for `query` (items.ts catalogCandidates). */
function catalogMatches(entry, needle) {
  if (entry?.vendor === "lucide" || typeof entry?.name !== "string")
    return false;
  if (!CATALOG_REF.test(`catalog/${entry.name}`)) return false;
  if (!needle) return true;
  return [
    entry.label,
    entry.name,
    ...(Array.isArray(entry.aliases) ? entry.aliases : []),
    ...(Array.isArray(entry.tags) ? entry.tags : []),
  ].some(
    (text) => typeof text === "string" && text.toLowerCase().includes(needle),
  );
}

/**
 * DG-481: the tier of a catalog entry in a find search, on the documents'
 * scale (contract 2): 0 the query is the name, its last segment or the
 * label; 1 the name, the label or an alias holds it; 2 only a tag holds it.
 * A page puts an entry after every document of its tier or a better one
 * (contract 3 section 5).
 */
export function catalogTier(entry, needle) {
  const lower = (text) => (typeof text === "string" ? text.toLowerCase() : "");
  const name = lower(entry?.name);
  const label = lower(entry?.label);
  if (
    needle === name ||
    needle === name.slice(name.lastIndexOf("/") + 1) ||
    needle === label
  )
    return 0;
  const aliases = Array.isArray(entry?.aliases) ? entry.aliases : [];
  if ([name, label, ...aliases.map(lower)].some((t) => t.includes(needle)))
    return 1;
  return 2;
}

/**
 * DG-481: a find item's `match` (contract 3 section 5) by its tier: 0 and
 * 1 the title, 2 a named part (a heading, a box, a slide title), 3 body
 * text, 4 most of the words (stage `any`), 5 a fragment of a word (stage
 * `infix`).
 */
export const MATCH_OF_TIER = Object.freeze([
  "title",
  "title",
  "named",
  "text",
  "partial",
  "fragment",
]);

/**
 * DG-481: the hints a find search page carries (contract 3 section 5):
 * fixed sentences chosen by the stage that answered, joined; none holds a
 * word the caller did not send except the corrected spelling.
 */
export const FIND_HINTS = Object.freeze({
  none: 'No document matches. Tried a corrected spelling (none found). Use fewer or different words, or `mode: "any"`.',
  noneAny: "No document matches even one of the words. Use different words.",
  any: "No document holds every word; these hold most of them.",
  infix:
    "No document holds every word whole; these hold the words inside longer words.",
  corrected: (spelling) =>
    `No document holds these words; these match the corrected spelling "${spelling}".`,
  empty: "Nothing matches. Use fewer or different words.",
  emptyMore: "Nothing on this page; follow nextCursor for more.",
  emptyRange:
    "Nothing matches inside the date range; widen or drop `from` and `to` (`timeline: true` shows when the matches were written).",
  capped:
    "The result is the best of the newest 1,000 matches; narrow with `kind`, `folder` or a date range (`from`, `to`).",
  partial: "The search ran out of time; these are the matches it found so far.",
});
export function findHint({
  stage,
  corrected,
  capped,
  partial,
  empty,
  more,
  mode,
  ranged = false,
}) {
  const said = [];
  if (stage === "none")
    said.push(mode === "any" ? FIND_HINTS.noneAny : FIND_HINTS.none);
  // DG-514: a range never moves the stage, so a stage with no items inside
  // the range says so rather than describing items it does not hold.
  else if (empty && ranged && !more && stage !== "corrected")
    said.push(FIND_HINTS.emptyRange);
  else if (stage === "any" || stage === "infix") said.push(FIND_HINTS[stage]);
  else if (stage === "corrected")
    said.push(FIND_HINTS.corrected(plainLabel(corrected, "", QUERY_MAX)));
  else if (empty) said.push(more ? FIND_HINTS.emptyMore : FIND_HINTS.empty);
  if (capped) said.push(FIND_HINTS.capped);
  if (partial) said.push(FIND_HINTS.partial);
  return said.length ? said.join(" ") : undefined;
}

/**
 * DG-481: a find item's evidence, at most FIND_PARTS parts. The owner's
 * budget (2026-12-01): the parts add at most FIND_EVIDENCE_CHARS characters
 * of JSON to an item (120 tokens at four characters each), a snippet at
 * most FIND_SNIPPET_MAX. A part takes its type, id and title first, then
 * its snippet cut to the room left, then its directive only where it still
 * fits; a second part that has no room is left out.
 */
export const FIND_PARTS = 2;
export const FIND_SNIPPET_MAX = 160;
export const FIND_EVIDENCE_CHARS = 480;
const PART_TITLE_MAX = 60;
const PART_ID_MAX = 64;
/** The shortest snippet worth its keys. */
const SNIPPET_MIN = 24;
const PARTS_KEY = ',"parts":'.length;
export function evidenceParts(documentId, parts, kind) {
  const out = [];
  let used = PARTS_KEY + 2;
  const size = (value) => JSON.stringify(value).length;
  for (const p of Array.isArray(parts) ? parts : []) {
    if (out.length === FIND_PARTS) break;
    if (!isRecord(p) || typeof p.type !== "string") continue;
    const type = plainLabel(p.type, "", 32);
    if (!type) continue;
    const id =
      typeof p.id === "string" && plainLabel(p.id, "", PART_ID_MAX) === p.id
        ? p.id
        : undefined;
    const title = plainLabel(p.label, "", PART_TITLE_MAX);
    const part = {
      type,
      ...(id ? { id } : {}),
      ...(title ? { title } : {}),
    };
    const comma = out.length ? 1 : 0;
    let room = FIND_EVIDENCE_CHARS - used - comma - size(part);
    if (room < 0) break;
    const text =
      typeof p.snippet?.text === "string" ? p.snippet.text : undefined;
    if (text) {
      // `,"snippet":""` and JSON escapes are paid before the text itself.
      const keys = ',"snippet":""'.length;
      for (
        let max = Math.min(FIND_SNIPPET_MAX, room - keys);
        max >= SNIPPET_MIN;
        max--
      ) {
        const snippet = plainLabel(text, "", max);
        if (snippet && keys + size(snippet) - 2 <= room) {
          part.snippet = snippet;
          break;
        }
      }
      room = FIND_EVIDENCE_CHARS - used - comma - size(part);
    }
    const directive = id
      ? (partOwnDirective(type, documentId, id, kind) ?? undefined)
      : undefined;
    if (directive && ',"directive":'.length + size(directive) <= room)
      part.directive = directive;
    used += comma + size(part);
    out.push(part);
  }
  return out;
}

/**
 * DG-540: the parts of whiteboard `documentId` (its text `text`) a document
 * may show, each with its `::whiteboard` line: the whole board, then each
 * frame (`scope="frame:<id>"`), each named area (`scope="area:<name>"`) and
 * each walkthrough step (`scope="steps:<id>"`), in the board's order. A
 * part whose scope the grammar cannot write (an area name with a quote)
 * comes without a line. `push` returns false once the list is full. A text
 * that does not load as a board lists the whole board only and returns
 * false, so the caller can say so.
 */
export function boardParts(text, documentId, title, push) {
  const whole = wsDirective("whiteboard", documentId);
  if (whole && !push({ type: "whiteboard", title, directive: whole }))
    return true;
  let board = null;
  try {
    board = loadWhiteboard(text).board;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  if (!board) return false;
  const line = (scope) => {
    const value = writeBoardScope(scope);
    return value === null
      ? undefined
      : wsDirective("whiteboard", documentId, { scope: value });
  };
  const part = (type, id, label, scope) => {
    const name = plainLabel(label, "", PART_TITLE_MAX);
    const directive = line(scope);
    return push({
      type,
      ...(id ? { id } : {}),
      ...(name ? { title: name } : {}),
      ...(directive ? { directive } : {}),
    });
  };
  for (const object of board.objects)
    if (
      object.type === "frame" &&
      !part("frame", object.id, object.title, { type: "frame", id: object.id })
    )
      return true;
  for (const area of board.areas)
    if (!part("area", undefined, area.name, { type: "area", name: area.name }))
      return true;
  for (const step of board.steps)
    if (!part("step", step.id, step.title, { type: "steps", ids: [step.id] }))
      return true;
  return true;
}

/**
 * DG-481: the ranked search's arguments verb `search` passes on as given
 * (contract 3 section 5); `partTypes` makes it objective `reference`.
 */
export const RANKED_ARGUMENTS = Object.freeze([
  "mode",
  "partTypes",
  // DG-515: the document the reference is written into (with partTypes).
  "target",
  "dateField",
  // One string: the word from in quotes right before a quote reads as an import to the packaging
  // scanner (scripts/build-managed.mjs importSpecifiers), as in svg-contract.mjs.
  ..."from to".split(" "),
  "area",
  "tags",
]);
/** The arguments that narrow documents only: with any, no catalog entry comes. */
const DOCUMENT_FILTERS = Object.freeze([
  "partTypes",
  "target",
  "dateField",
  ..."from to".split(" "),
  "area",
  "tags",
]);
export function rankedOptions(args) {
  const options = {};
  for (const key of RANKED_ARGUMENTS)
    if (args?.[key] !== undefined) options[key] = args[key];
  if (options.partTypes !== undefined) options.objective = "reference";
  return options;
}
const HIT_STATES = Object.freeze(["published", "draft", "copy"]);
/** DG-481: a ranked hit's state, dates, owner (a display name) and tags. */
function hitFacts(hit) {
  const date = (value) =>
    typeof value === "string" && !Number.isNaN(Date.parse(value))
      ? value
      : undefined;
  const owner = plainLabel(hit?.owner?.displayName, "", 256);
  const tags = Array.isArray(hit?.tags)
    ? hit.tags.map((tag) => plainLabel(tag, "", 40)).filter(Boolean)
    : [];
  const updatedAt = date(hit?.updatedAt);
  const createdAt = date(hit?.createdAt);
  return {
    ...(HIT_STATES.includes(hit?.state) ? { state: hit.state } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(owner ? { owner } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

/**
 * DG-486: a comment hit (the API's CommentSearchHit, already checked) as a
 * find comment: who may read the thread was decided by the server's
 * comment policy; this only bounds the text.
 */
function commentItem(hit) {
  const text = (value, max) => plainLabel(value, "", max);
  const part = isRecord(hit?.part)
    ? {
        type: text(hit.part.type, 16),
        ...(hit.part.id ? { id: text(hit.part.id, 512) } : {}),
        ...(hit.part.label ? { label: text(hit.part.label, 200) } : {}),
      }
    : null;
  const author = text(hit?.author?.displayName, 256);
  return {
    threadId: text(hit?.threadId, 64),
    documentId: text(hit?.documentId, 64),
    documentTitle: text(hit?.documentTitle, 512),
    documentKind: text(hit?.documentKind, 64),
    // As a document item carries it: a readable folder's id, else null.
    folderId:
      typeof hit?.folderId === "string" && UUID.test(hit.folderId)
        ? hit.folderId
        : null,
    ...(part ? { part } : {}),
    status: text(hit?.status, 16),
    ...(author ? { author } : {}),
    snippet: text(hit?.snippet, 200),
    updatedAt: text(hit?.updatedAt, 64),
    link: text(hit?.link, 128),
    stage: text(hit?.stage, 16),
    ...(hit?.corrected ? { corrected: text(hit.corrected, 4096) } : {}),
    ...(Array.isArray(hit?.missing) && hit.missing.length
      ? { missing: hit.missing.map((word) => text(word, 128)) }
      : {}),
  };
}

/** A catalog entry as a find item; from a search, with its `match` (DG-481). */
function catalogItem(entry, tier) {
  const reference = `catalog/${entry.name}`;
  const line = directiveLine("catalog", { ref: reference });
  return {
    source: "catalog",
    id: plainLabel(entry.name, ""),
    kind: "catalog",
    title: plainLabel(entry.label, plainLabel(entry.name)),
    reference,
    ...(directiveFits(line) ? { directive: line } : {}),
    ...(tier !== undefined ? { match: MATCH_OF_TIER[tier] } : {}),
  };
}

/**
 * The composite find search cursor: `<phase>.<binding>.<payload>`.
 * `binding` ties it to the request's `want` and `query`; `payload` is the
 * route's own sealed cursor (empty: that phase's first page) or, for the
 * catalog, `<revision>-<offset>` as catalog_read pages it.
 */
const PHASES = Object.freeze(["search", "mine", "library", "catalog"]);
/** DG-331: a stream of the ranked query cursor that has ended. */
const DONE = "-";
/** DG-331: how many more times an empty document page is followed at once. */
export const FOLLOW_EMPTY = 3;
/**
 * The cursor's binding: the verb's `want`, query and folder and, DG-481,
 * the ranked search's arguments (`rankedOptions`), so a cursor continues
 * only the search it came from.
 */
const bindingOf = (want, query, folderId, options = "") =>
  createHash("sha256")
    .update(
      `${want}\u0000${query ?? ""}\u0000${folderId ?? ""}${
        options ? `\u0000${options}` : ""
      }`,
    )
    .digest("hex")
    .slice(0, 16);
const encodeCursor = (phase, binding, payload = "") =>
  `${phase}.${binding}.${payload}`;
function decodeCursor(cursor, binding, phases) {
  const first = cursor.indexOf("."),
    second = cursor.indexOf(".", first + 1);
  if (first < 0 || second < 0) throw new CursorError();
  const phase = cursor.slice(0, first);
  if (
    !PHASES.includes(phase) ||
    !phases.includes(phase) ||
    cursor.slice(first + 1, second) !== binding
  )
    throw new CursorError();
  return { phase, payload: cursor.slice(second + 1) };
}

/** A failed catalog read keeps the catalog routes' mapping; everything else the read routes'. */
function searchError(error) {
  if (
    error?.name === "CatalogError" ||
    (error?.name === "StoreError" && error.code === "forbidden")
  )
    return catalogError(error);
  return domainError(error);
}

/** Whether a read refused because the person cannot see the item (`not-found`). */
const notFound = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  error.code === "not-found";

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The parts of a parsed diagram: its story steps and its elements (any
 * mapping below the top level, outside `story`, whose `id` is a string, as
 * document-pins.mjs elementIdsOf reads them), in document order.
 */
function diagramParts(value, documentId, want, push) {
  if (want === "any" || want === "story") {
    const steps = isRecord(value.story) ? value.story.steps : undefined;
    if (Array.isArray(steps))
      for (const [index, step] of steps.entries()) {
        if (!isRecord(step)) continue;
        const title = plainLabel(step.title, `Step ${index + 1}`);
        if (typeof step.id !== "string") {
          push({ type: "step", title, note: REFERENCE_MESSAGES.stepIdless });
          continue;
        }
        const directive = STEP_ID.test(step.id)
          ? wsDirective("story", documentId, { step: step.id })
          : undefined;
        push({
          type: "step",
          id: plainLabel(step.id, ""),
          title,
          ...(directive
            ? { directive }
            : {
                note: "This step's id cannot be referenced: a story step id is st- and 3 to 8 lower-case letters or digits.",
              }),
        });
      }
  }
  if (want === "any" || want === "element") {
    const seen = new Set();
    const walk = (item) => {
      if (Array.isArray(item)) {
        for (const child of item) if (!walk(child)) return false;
        return true;
      }
      if (!isRecord(item)) return true;
      if (typeof item.id === "string" && !seen.has(item.id)) {
        seen.add(item.id);
        // A reference names an element by its own id; a dot would read as
        // a qualified path into an embedded component (nodeProblem).
        const directive = item.id.includes(".")
          ? undefined
          : wsDirective("element", documentId, { node: item.id });
        if (directive) {
          const label = item.title ?? item.label ?? item.name;
          if (
            !push({
              type: "element",
              id: item.id,
              title: plainLabel(label, plainLabel(item.id)),
              directive,
            })
          )
            return false;
        }
      }
      for (const child of Object.values(item)) if (!walk(child)) return false;
      return true;
    };
    for (const [key, child] of Object.entries(value))
      if (key !== "story" && !walk(child)) break;
  }
}

/** The parts of a Markdown document: headings with ids, then the images `imagesText` links. */
function markdownParts(text, imagesText, documentId, want, push) {
  if (want === "any" || want === "include" || want === "section") {
    const { headings } = parseDocumentBody(text, documentBodyStart(text));
    let unnamed = 0;
    for (const heading of headings) {
      if (heading.id === null) {
        unnamed++;
        continue;
      }
      const directive = wsDirective("include", documentId, {
        section: heading.id,
      });
      if (
        directive &&
        !push({
          type: "section",
          id: heading.id,
          title: plainLabel(heading.text),
          level: heading.level,
          directive,
        })
      )
        return 0;
    }
    if (want === "section" || want === "include") return unnamed;
    if (typeof imagesText === "string") {
      const ids = new Set();
      for (const { id } of documentImageReferences(imagesText)) {
        if (ids.has(id) || !UUID.test(id)) continue;
        ids.add(id);
        if (
          !push({
            type: "image",
            id,
            directive: `![image](asset:${id})`,
            note: "An attached image can be inserted only into this same document; replace image with a short description.",
          })
        )
          return unnamed;
      }
    }
    return unnamed;
  }
  return 0;
}

export function documentTools(context) {
  return TOOL_GROUPS.flatMap((group) => group(context));
}

/** DG-144 step 1: document_read; DG-331: find. */
function readTools({
  tool,
  reads,
  proposals,
  references,
  catalog,
  addresses,
  readBodyBytes,
  tableRows,
}) {
  /**
   * The text a reference to `documentId` pins for this person (DG-137: the
   * current publication they may read, else the head they may author), read
   * through published_read's and diagram_read's adapters; and for a Markdown
   * document the head's text, whose images belong to it. An unknown and an
   * unreadable document fail both reads alike with `not-found`.
   */
  async function referencedText(actor, documentId) {
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      if (!notFound(error)) throw error;
    }
    const text = published?.snapshot?.root?.yaml;
    let head;
    if (typeof text !== "string" || published?.document?.kind === DOCUMENT_KIND)
      try {
        const { value } = await reads.getDocument({ actor, documentId });
        const revision = await reads.getRevision({
          actor,
          documentId,
          revisionId: value.headRevisionId,
        });
        head = { document: value, revision };
      } catch (error) {
        // Without a readable publication, the head's answer is the tool's.
        if (typeof text !== "string" || !notFound(error)) throw error;
      }
    if (typeof text === "string")
      return {
        source: "publication",
        documentId,
        kind: published.document.kind,
        title: published.document.title,
        revisionId: published.publication?.revisionId ?? null,
        publicationId: published.publication?.id ?? null,
        text,
        headText: head?.revision?.yaml,
      };
    return {
      source: "head",
      documentId,
      kind: head.document.kind,
      title: head.document.title,
      revisionId: head.revision.id,
      publicationId: head.document.publicationId ?? null,
      text: head.revision.yaml,
      headText: head.revision.yaml,
    };
  }

  /**
   * DG-287 (acceptance 9): a story's parts are its asset kind's `fragments`, the slides,
   * scenes, sections (owned sections and shared section instances) and routes of its story
   * structure (story-envelope.mjs), each `{ type, id, title }` with its envelope or slide id
   * and the one note that no Markdown directive embeds them. A part without an id yet (the
   * save gives it one) is counted in a note instead. DG-613: a scene, slide or route another
   * story may link live also carries `link`, `ws/<story>#<id>`, the link the studio's Other
   * story writes; a route that plays no scene of the story is not linkable, as there.
   */
  function storyParts(kind, documentId, text, want, push, notes) {
    if (want !== "any") {
      notes.push(
        'This is a story: its parts (slides, scenes, sections and routes) are listed with kind "any".',
      );
      return;
    }
    let story = null;
    try {
      story = compileStory(text, parsePresentation(text).slides).story;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (!story) {
      notes.push(
        "The story's parts could not be listed: its front matter or story envelope does not read.",
      );
      return;
    }
    const lists = {
      slide: story.scenes.filter((scene) => scene.type === "slide"),
      scene: story.scenes.filter((scene) => scene.type !== "slide"),
      section: story.sections,
      route: story.routes,
    };
    const own = new Set(story.scenes.map((scene) => scene.id));
    const linkable = (id) => {
      const target = storyLinkTarget(story, id);
      return target?.kind === "scene"
        ? true
        : target?.kind === "route" && target.scenes.some((s) => own.has(s));
    };
    let idless = 0;
    let links = 0;
    for (const type of assetKind(kind).fragments)
      for (const item of lists[type] ?? []) {
        if (typeof item.id !== "string" || !item.id) {
          idless++;
          continue;
        }
        const part = { type, id: item.id, title: plainLabel(item.title) };
        if (type !== "section" && linkable(item.id)) {
          part.link = `ws/${documentId}#${item.id}`;
          links++;
        }
        if (!push(part)) break;
      }
    if (idless)
      notes.push(
        `${idless} part(s) have no id yet; the next save of the story gives each one.`,
      );
    notes.push(
      "A story's parts are named by their ids; no Markdown directive embeds them yet.",
    );
    if (links)
      notes.push(
        'A part with a link can be shown live in another story: story verb write, operation insertSectionInstance with that link and source {title: the part\'s title, exits: ["done"]}.',
      );
  }

  // DG-145: an Image asset is refused as one (change it in Atlas); DG-221:
  // so are a story and a story template.
  const wrongKind = (kind) =>
    kind === IMAGE_KIND
      ? new DocumentReadOnlyError(IMAGE_ASSET)
      : kind === PROJECT_KIND
        ? new DocumentReadOnlyError(PROJECT_FILE)
        : kind === PRODUCT_KIND
          ? new DocumentReadOnlyError(PRODUCT_FILE)
          : storyAsset(kind)
            ? new DocumentReadOnlyError(storyAsset(kind))
            : new ToolArgumentError([
                `documentId: this is a ${kind === "component" ? "component" : "diagram"}, not a Markdown document; read it with diagram_read (or published_read).`,
              ]);

  /**
   * document_read of a document whose head the person may not read: its
   * current publication, when they may read that; else `refusal`, the
   * head's own not-found.
   */
  async function publishedDocument(actor, documentId, view, refusal) {
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      throw notFound(error) ? refusal : error;
    }
    const { document, publication, snapshot } = published;
    // An Image asset read only as its publication stays refused (DG-145):
    // its etag goes only to a person who may read its head (imageHead).
    refuseWhiteboardKind(document.kind);
    refuseChartKind(document.kind);
    refuseFormKind(document.kind);
    if (document.kind !== DOCUMENT_KIND) throw wrongKind(document.kind);
    // The publication route names the revision's own pins "approved".
    const resolved = await references.publicationReferences({
      actor,
      publicationId: publication.id,
      view: view === "pinned" ? "approved" : "live",
    });
    return {
      source: "publication",
      // DG-611 (milestone 6): the design is the draft's, which this person may not read.
      document: { ...document, design: null },
      publication,
      revision: { id: publication.revisionId },
      publicationId: publication.id,
      markdown: snapshot.root.yaml,
      references: resolved,
      boards: boardEmbeds(resolved),
      ...addresses(documentId, document.kind),
    };
  }

  /**
   * DG-145: document_read of an Image asset whose head the person may read
   * (`value` and `etag` from that read): the document, its etag and its
   * publication, so diagram_rename, diagram_trash and history_restore can be
   * called on it. Nothing of its text: no descriptor, revision or references
   * (an Image asset pins nothing, so `view` changes nothing and is ignored).
   * A `revisionId` is refused with the Image asset refusal before that
   * revision is read, so the answer says nothing about the revision.
   */
  function imageHead(args, value, etag) {
    if (args.revisionId !== undefined) throw wrongKind(value.kind);
    // The page in the Atlas web app; an Image asset has no drawing to open.
    const { viewUrl } = addresses(value.id, value.kind);
    return {
      source: "head",
      document: { ...value, design: null },
      etag,
      publicationId: value.publicationId ?? null,
      ...(viewUrl === undefined ? {} : { viewUrl }),
    };
  }

  async function partsOf(actor, args, want) {
    const read = await referencedText(actor, args.documentId);
    const parts = [];
    let truncated = false;
    const needle = args.query?.toLowerCase();
    const push = (part) => {
      if (
        needle &&
        ![part.title, part.id].some(
          (value) =>
            typeof value === "string" && value.toLowerCase().includes(needle),
        )
      )
        return true;
      if (parts.length >= PARTS_LIMIT) {
        truncated = true;
        return false;
      }
      parts.push(part);
      return true;
    };
    const notes = [];
    const { documentId, kind } = read;
    const title = plainLabel(read.title);
    if (kind === DOCUMENT_KIND) {
      if (want === "any" || want === "include") {
        const directive = wsDirective("include", documentId);
        if (directive) push({ type: "document", title, directive });
      }
      const unnamed = markdownParts(
        read.text,
        read.headText ?? read.text,
        documentId,
        want,
        push,
      );
      if (unnamed > 0)
        notes.push(
          `${unnamed} heading(s) have no {#id} yet and cannot be included as a section.`,
        );
      if (!["any", "include", "section"].includes(want))
        notes.push(
          'This is a Markdown document: its parts are sections (kind "section") and attached images.',
        );
    } else if (kind === "diagram" || kind === "component") {
      if (want === "any" || want === "diagram") {
        const directive = wsDirective("diagram", documentId);
        if (directive) push({ type: "diagram", title, directive });
      }
      // DG-443: a diagram's YAML holds its write bounds (YAML_WRITE_LIMITS) before any
      // parser reads it; one stored before them may be past one, and the note names it.
      const bound = yamlWriteProblem(read.text);
      let value;
      if (bound === null)
        try {
          const parsed = safeYaml(read.text);
          if (parsed.ok && isRecord(parsed.value)) value = parsed.value;
        } catch (error) {
          if (error?.name !== "StoreError") throw error;
        }
      if (value === undefined)
        notes.push(
          `The diagram's steps and elements could not be listed: its YAML does not read as plain data within the server's bounds.${
            bound === null ? "" : ` ${bound.message}`
          }`,
        );
      else {
        if (
          (want === "any" || want === "story") &&
          isRecord(value.story) &&
          Array.isArray(value.story.steps)
        ) {
          const directive = wsDirective("story", documentId);
          if (directive) push({ type: "story", title, directive });
        }
        diagramParts(value, documentId, want, push);
      }
      if (["include", "section", "catalog"].includes(want))
        notes.push(
          'A diagram has no sections; kind "diagram", "story" or "element" lists its parts.',
        );
    } else if (kind === IMAGE_KIND)
      notes.push(
        'An Image asset has no parts: kind "image" lists it with its Markdown image.',
      );
    else if (kind === PROJECT_KIND) {
      // DG-261: a project file is one part, its own card.
      if (want === "any" || want === "project") {
        const directive = wsDirective("project", documentId);
        if (directive) push({ type: "project", title, directive });
      } else
        notes.push(
          'A project file has no other parts: kind "project" lists it with its ::project directive.',
        );
    } else if (kind === PRODUCT_KIND) {
      // DG-258: a product file is one part, its own card.
      if (want === "any" || want === "product") {
        const directive = wsDirective("product", documentId);
        if (directive) push({ type: "product", title, directive });
      } else
        notes.push(
          'A product file has no other parts: kind "product" lists it with its ::product directive.',
        );
    } else if (kind === "whiteboard") {
      // DG-540: a board, its frames, named areas and steps, each by ::whiteboard.
      if (want === "any" || want === "whiteboard") {
        if (!boardParts(read.text, documentId, title, push))
          notes.push(
            "The board's frames, areas and steps could not be listed: its text does not load as a board.",
          );
      } else
        notes.push(
          'This is a whiteboard: kind "whiteboard" lists it, its frames, named areas and steps, each with its ::whiteboard line.',
        );
    } else if (assetKind(kind)?.format === "story" && assetKind(kind).fragments)
      storyParts(kind, documentId, read.text, want, push, notes);
    else notes.push("This kind of item has no parts a document can reference.");
    return {
      document: {
        id: documentId,
        kind,
        title,
        revisionId: read.revisionId,
        publicationId: read.publicationId,
        source: read.source,
      },
      parts,
      truncated,
      ...(notes.length ? { notes } : {}),
    };
  }

  /** One page of a sealed listing (search, mine, library) as the route pages it. */
  const sealedPage = (actor, purpose, filters, cursor, limit, list) =>
    paginate({
      actor,
      reads: purpose === "documents.list" ? reads : proposals,
      purpose,
      filters,
      query: { cursor, limit },
      list,
    });

  /**
   * DG-481: a find search page for a query (contract 3 section 5). Two
   * streams feed every page: the documents (the ranked search, best first:
   * the kinds `want` takes, the `folderId` tree and the ranked arguments
   * `rankedOptions` selected in the search itself) and the matching catalog
   * entries (in memory, by name; none with a folder or a document-only
   * filter). While both run, the catalog takes up to half of a page (at
   * most as many as match), the documents the rest (DG-331), so page one
   * holds catalog entries whenever any match and `limit` is at least 2;
   * room the documents leave is filled from the catalog. The documents keep
   * the search's order; a catalog entry goes after every document of its
   * tier or a better one (`catalogTier`). The search returns no comment
   * threads (`withoutComments`). A document page that comes back empty
   * while more may follow (its scan stopped at a read budget) is followed
   * at once, at most FOLLOW_EMPTY more times per page.
   *
   * The answer carries the search's `stage` (and `corrected`, `capped`,
   * `partial`), a `hint` (`findHint`), with `timeline` the first page's
   * timeline, and `indexed: false` when the search ran without its index
   * (the old search: no stage, a document's match from its title only).
   *
   * The cursor is `search.<binding>.<limit>~<documents>~<catalog>`:
   * `<documents>` `d` and the search route's sealed cursor, or `-` (done);
   * `<catalog>` `<revision>-<offset>` as catalog_read pages it, or `-`.
   */
  async function rankedPage(
    actor,
    args,
    want,
    query,
    kinds,
    withCatalog,
    folderId,
  ) {
    const options = rankedOptions(args);
    const binding = bindingOf(
      want,
      query,
      folderId,
      Object.keys(options).length ? JSON.stringify(options) : "",
    );
    const reference = options.objective === "reference";
    const snippets = args.snippets !== false;
    let limit = args.limit ?? SEARCH_LIMIT;
    let docState = kinds.length ? "d" : DONE;
    let catState = withCatalog ? "" : DONE;
    if (args.cursor) {
      const { payload } = decodeCursor(args.cursor, binding, ["search"]);
      const parts = payload.split("~");
      if (
        parts.length !== 3 ||
        !/^[1-9][0-9]?$/.test(parts[0]) ||
        Number(parts[0]) > SEARCH_MAX_LIMIT ||
        !(parts[1] === DONE || (kinds.length && /^d./.test(parts[1]))) ||
        !(
          parts[2] === DONE ||
          (withCatalog && /^[a-f0-9]{64}-\d{1,8}$/.test(parts[2]))
        ) ||
        (parts[1] === DONE && parts[2] === DONE)
      )
        throw new CursorError();
      // A continuation keeps the page size its cursor was issued with.
      if (args.limit !== undefined && args.limit !== Number(parts[0]))
        throw new CursorError();
      limit = Number(parts[0]);
      [, docState, catState] = parts;
    }
    // The catalog entries this page may take from, by name.
    let matches = [];
    let revision;
    if (catState !== DONE) {
      let offset = 0;
      if (catState) {
        const dash = catState.indexOf("-");
        offset = Number(catState.slice(dash + 1));
        if (!REVISION_HASH.test(catState.slice(0, dash)))
          throw new CursorError();
      }
      // DG-129: the person's own catalog view, as catalog_read reads it.
      const result = await catalog.readAll({ actor, scope: "mine" });
      const entries = [...(result?.entries ?? [])].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      revision = createHash("sha256")
        .update(JSON.stringify(entries))
        .digest("hex");
      if (catState && catState.slice(0, catState.indexOf("-")) !== revision)
        throw conflict();
      const needle = query.toLowerCase();
      for (let at = offset; at < entries.length; at++)
        if (catalogMatches(entries[at], needle))
          matches.push({
            at,
            entry: entries[at],
            tier: catalogTier(entries[at], needle),
          });
    }
    // The documents of this page, in the search's order, with their tier.
    const documents = [];
    const seen = new Set();
    // What the search said about this page (its last document page).
    const said = {};
    let indexed;
    if (docState !== DONE) {
      if (typeof proposals.searchDocuments !== "function")
        throw new StoreError("unavailable");
      // The documents' share of a page.
      const share = Math.max(
        1,
        limit - Math.min(matches.length, Math.floor(limit / 2)),
      );
      const filters = {
        query,
        ranked: true,
        kinds,
        ...options,
        ...(folderId ? { withinFolderId: folderId } : {}),
        folderPaths: true,
        withoutComments: true,
      };
      let cursor = docState.slice(1) || undefined;
      // DG-486: a first page with `comments: true` also asks for the
      // comment threads (the search route's first page only). The sealed
      // filters stay those without comments, so a cursor is the same.
      let askComments = args.comments === true && !cursor;
      for (let follows = 0; ;) {
        let found = {};
        const page = await sealedPage(
          actor,
          "documents.search",
          filters,
          cursor,
          // A continuation keeps its sealed size; a first page takes the
          // documents' room on this page.
          cursor ? undefined : Math.max(1, share - documents.length),
          async ({ position, limit: n }) => {
            found =
              (await proposals.searchDocuments({
                actor,
                filters: askComments
                  ? { ...filters, withoutComments: false }
                  : filters,
                position,
                limit: n,
              })) ?? {};
            return found;
          },
        );
        if (askComments) {
          said.comments = (
            Array.isArray(found.comments) ? found.comments : []
          ).map(commentItem);
          askComments = false;
        }
        if (found.indexed === false) indexed = false;
        else if (found.indexed === true && indexed === undefined)
          indexed = true;
        if (typeof found.stage === "string") said.stage = found.stage;
        if (typeof found.corrected === "string")
          said.corrected = found.corrected;
        if (found.capped === true) said.capped = true;
        if (found.partial === true) said.partial = true;
        if (args.timeline === true && isRecord(found.timeline))
          said.timeline = found.timeline;
        const paths = isRecord(found.folderPaths) ? found.folderPaths : {};
        for (const hit of page.items ?? []) {
          const item = reference
            ? referenceItem(hit, want, kinds, paths, snippets)
            : foundItem(hit, want, kinds, seen, paths, snippets);
          if (item) documents.push(item);
        }
        cursor = page.nextCursor ?? undefined;
        if (!cursor) {
          docState = DONE;
          break;
        }
        docState = `d${cursor}`;
        if (
          documents.length > 0 ||
          matches.length > 0 ||
          follows >= FOLLOW_EMPTY
        )
          break;
        follows++;
      }
    }
    let taken = [];
    if (catState !== DONE) {
      taken = matches.slice(0, Math.max(0, limit - documents.length));
      const rest = matches.slice(taken.length);
      catState = rest.length ? `${revision}-${rest[0].at}` : DONE;
    }
    // Each catalog entry after every document of its tier or a better one;
    // entries of one tier by name, documents in the search's order.
    const entries = taken
      .map(({ entry, tier }) => ({ item: catalogItem(entry, tier), tier }))
      .sort((a, b) => a.tier - b.tier);
    const items = [];
    let next = 0;
    for (const { item, tier } of documents) {
      while (next < entries.length && entries[next].tier < tier)
        items.push(entries[next++].item);
      items.push(item);
    }
    while (next < entries.length) items.push(entries[next++].item);
    const nextCursor =
      docState === DONE && catState === DONE
        ? null
        : encodeCursor("search", binding, `${limit}~${docState}~${catState}`);
    const legacy = indexed === false;
    const hint = findHint({
      ...(legacy ? {} : said),
      empty: items.length === 0,
      more: nextCursor !== null,
      mode: options.mode,
      ranged: options.from !== undefined || options.to !== undefined,
    });
    return {
      ...(!legacy && said.stage ? { stage: said.stage } : {}),
      ...(!legacy && said.stage === "corrected" && said.corrected
        ? { corrected: plainLabel(said.corrected, "", QUERY_MAX) }
        : {}),
      ...(said.capped ? { capped: true } : {}),
      ...(said.partial ? { partial: true } : {}),
      items,
      ...(said.comments ? { comments: said.comments } : {}),
      ...(hint ? { hint } : {}),
      nextCursor,
      ...(said.timeline ? { timeline: said.timeline } : {}),
      ...(legacy ? { indexed: false } : {}),
    };
  }

  /**
   * DG-481: a ranked search hit as a find item, once per id: the listed
   * item (`documentItem`) with the hit's state, dates, owner (a display
   * name), tags, `match` (by tier; the old search's hit by its title only),
   * the words it lacks (stage `any`) and, unless `snippets` is false, its
   * evidence (`evidenceParts`). `tier` orders the catalog entries in.
   */
  function foundItem(hit, want, kinds, seen, paths, snippets) {
    const listed = documentItem(hit, want, kinds, seen, paths);
    if (!listed) return null;
    const tier =
      Number.isInteger(hit.tier) && MATCH_OF_TIER[hit.tier]
        ? hit.tier
        : hit.titleMatch === true
          ? 1
          : 3;
    const missing = Array.isArray(hit.missing)
      ? hit.missing
          .map((word) => plainLabel(word, "", 64))
          .filter(Boolean)
          .slice(0, QUERY_MAX_WORDS)
      : [];
    const parts = snippets
      ? evidenceParts(listed.id, hit.parts, listed.kind)
      : [];
    return {
      tier,
      item: {
        ...listed,
        ...hitFacts(hit),
        match: MATCH_OF_TIER[tier],
        ...(missing.length ? { missing } : {}),
        ...(parts.length ? { parts } : {}),
      },
    };
  }

  /**
   * DG-481: a hit of objective `reference` (`partTypes`) as a find item:
   * one item per part, so a document may come more than once, each with
   * its part as its one evidence part (and the part's directive where it
   * is short); a whole document has none.
   */
  function referenceItem(hit, want, kinds, paths, snippets) {
    const listed = documentItem(hit, want, kinds, new Set(), paths);
    if (!listed) return null;
    const parts =
      snippets && isRecord(hit.part)
        ? evidenceParts(listed.id, [hit.part], listed.kind)
        : [];
    // DG-515: the item's directive inserts its part, as the route writes it.
    const directive = referenceItemDirective({
      id: listed.id,
      kind: listed.kind,
      title: listed.title,
      part: isRecord(hit.part) ? hit.part : undefined,
    });
    if (directive) listed.directive = directive;
    else delete listed.directive;
    return {
      tier: 0,
      item: {
        ...listed,
        ...hitFacts(hit),
        ...(parts.length ? { parts } : {}),
        ...(Number.isSafeInteger(hit.usedIn) && hit.usedIn >= 0
          ? { usedIn: hit.usedIn }
          : {}),
      },
    };
  }

  /**
   * A listed or found document as a find item, once per id: its id, kind,
   * title, folder (`folderId` and, from a search, its display path) and
   * the reference and directive that insert it.
   */
  function documentItem(hit, want, kinds, seen, paths = {}) {
    const { id, title, kind } = hit ?? {};
    if (typeof id !== "string" || !UUID.test(id) || seen.has(id)) return null;
    if (!kinds.includes(kind)) return null;
    seen.add(id);
    const label = plainLabel(title);
    const directive = itemDirective(kind, id, want, label);
    const folderId =
      typeof hit.folderId === "string" && UUID.test(hit.folderId)
        ? hit.folderId
        : null;
    const folderPath =
      folderId !== null && typeof paths[folderId] === "string"
        ? plainLabel(paths[folderId], "", PATH_MAX)
        : undefined;
    return {
      source: "ws",
      id,
      kind,
      title: label,
      folderId,
      ...(folderPath ? { folderPath } : {}),
      reference: `ws/${id}`,
      ...(directive ? { directive } : {}),
      // DG-533: a board's link is where it opens (DG-540: beside its line).
      ...(["whiteboard", "chart", "table", "workbook"].includes(kind) &&
      addresses?.(id, kind)?.viewUrl
        ? { viewUrl: addresses(id, kind).viewUrl }
        : {}),
    };
  }

  /**
   * DG-584: a found row as a part: its table (documentId, title), a snippet
   * of its cells (user data) and the table's link, as find gives a table's.
   */
  function rowPart(hit) {
    const { rowId, documentId } = hit ?? {};
    if (typeof rowId !== "string" || !UUID.test(rowId)) return null;
    if (typeof documentId !== "string" || !UUID.test(documentId)) return null;
    const link = addresses?.(documentId, "table")?.viewUrl;
    return {
      type: "row",
      id: rowId,
      documentId,
      title: plainLabel(hit.title),
      snippet: plainLabel(hit.snippet, "", 200),
      ...(link ? { link } : {}),
    };
  }

  async function searchPage(actor, args, want) {
    const query =
      args.query === undefined ? undefined : searchQuery(args.query);
    const folderId = args.folder;
    // Catalog entries are not in folders: a folder takes documents only.
    if (folderId !== undefined && (want === "catalog" || query === undefined))
      throw new ToolArgumentError([
        want === "catalog"
          ? "folder: catalog entries are not in folders; leave folder out with kind catalog."
          : "folder: give a query too; document_list lists one folder's documents.",
      ]);
    // DG-481: the ranked search's arguments, `snippets`, `timeline` and
    // `comments` (DG-486) need a query, and concern documents only.
    const given = [
      ...RANKED_ARGUMENTS,
      "snippets",
      "timeline",
      "comments",
    ].filter((key) => args[key] !== undefined);
    if (query === undefined && given.length)
      throw new ToolArgumentError(
        given.map((key) => `${key}: give a query too.`),
      );
    if (want === "catalog" && given.length)
      throw new ToolArgumentError(
        given.map(
          (key) =>
            `${key}: catalog entries are not ranked documents; leave ${key} out with kind catalog.`,
        ),
      );
    // DG-515: `target` names the document a reference goes into; only a
    // reference search (`partTypes`) takes it.
    if (args.target !== undefined && args.partTypes === undefined)
      throw new ToolArgumentError([
        "target: give partTypes too; target is the document the found part goes into.",
      ]);
    // DG-515: a reference search also finds stories, whose scenes and
    // sections a reference may insert (the picker's PICKABLE); DG-554: and
    // charts, DG-540: and whiteboards.
    const kinds =
      args.partTypes !== undefined && want === "any"
        ? [...referenceKindsFor(want), STORY_KIND]
        : documentKindsFor(want);
    const withCatalog =
      (want === "any" || want === "catalog") &&
      folderId === undefined &&
      !DOCUMENT_FILTERS.some((key) => args[key] !== undefined) &&
      catalog;
    if (folderId !== undefined)
      // An unknown folder or one the person may not read: not-found, as
      // folder_get answers it.
      await reads.getFolder({ actor, folderId });
    if (query !== undefined) {
      const page = await rankedPage(
        actor,
        args,
        want,
        query,
        kinds,
        Boolean(withCatalog),
        folderId,
      );
      // DG-584: kind table also finds rows, on the first page only. The
      // length counts code points, as the row search does.
      const text = query.trim();
      const length = Array.from(text).length;
      if (
        want !== "table" ||
        args.cursor !== undefined ||
        typeof tableRows?.findRows !== "function" ||
        length < FIND_ROWS_TEXT.min ||
        length > FIND_ROWS_TEXT.max
      )
        return page;
      let found;
      try {
        found = await tableRows.findRows({
          actor,
          text,
          limit: Math.min(args.limit ?? FIND_ROWS_LIMIT, FIND_ROWS_MAX),
        });
      } catch {
        // The row search is extra: its failure leaves the documents found
        // and marks the rows incomplete, as a timed-out search is `partial`.
        return { ...page, rows: [], rowsTruncated: true };
      }
      const rows = (Array.isArray(found?.rows) ? found.rows : [])
        .map((hit) => rowPart(hit))
        .filter(Boolean);
      return {
        ...page,
        rows,
        ...(found?.truncated === true ? { rowsTruncated: true } : {}),
      };
    }
    // Without a query: the person's documents, the library, the catalog.
    const phases = [
      ...(kinds.length ? ["mine", "library"] : []),
      ...(withCatalog ? ["catalog"] : []),
    ];
    const binding = bindingOf(want, query);
    const limit = args.limit ?? SEARCH_LIMIT;
    let { phase, payload } = args.cursor
      ? decodeCursor(args.cursor, binding, phases)
      : { phase: phases[0], payload: "" };
    const items = [];
    const seen = new Set();
    const add = (listed) => {
      const item = documentItem(listed, want, kinds, seen);
      if (item) items.push(item);
    };
    let nextCursor = null;
    if (phase !== undefined && phase !== "catalog") {
      // A continuation keeps the page size its cursor was issued with.
      let cursor = payload || undefined;
      let size = cursor ? args.limit : limit;
      // DG-331: a page the read budget left empty is followed at once.
      for (let round = 0; ; round++) {
        let page;
        if (phase === "mine") {
          const filters = { view: "mine", folderId: null };
          page = await sealedPage(
            actor,
            "documents.list",
            filters,
            cursor,
            size,
            ({ position, limit: n }) =>
              reads.listDocuments({ actor, ...filters, position, limit: n }),
          );
        } else {
          const filters = {};
          page = await sealedPage(
            actor,
            "library.list",
            filters,
            cursor,
            size,
            ({ position, limit: n }) =>
              proposals.listLibrary({ actor, filters, position, limit: n }),
          );
        }
        for (const item of page.items ?? []) add(item);
        if (items.length === 0 && page.nextCursor && round < FOLLOW_EMPTY) {
          cursor = page.nextCursor;
          size = undefined;
          continue;
        }
        const following = phases[phases.indexOf(phase) + 1];
        if (page.nextCursor)
          nextCursor = encodeCursor(phase, binding, page.nextCursor);
        else if (following === "catalog" && items.length < limit) {
          phase = "catalog";
          payload = "";
        } else if (following) nextCursor = encodeCursor(following, binding);
        break;
      }
      if (phase !== "catalog") return { items, nextCursor };
    }
    if (phase === "catalog") {
      let revision,
        offset = 0;
      if (payload) {
        const dash = payload.indexOf("-");
        revision = payload.slice(0, dash);
        offset = Number(payload.slice(dash + 1));
        if (
          dash < 0 ||
          !REVISION_HASH.test(revision) ||
          !/^\d{1,8}$/.test(payload.slice(dash + 1))
        )
          throw new CursorError();
      }
      // DG-129: the person's own catalog view, as catalog_read reads it.
      const result = await catalog.readAll({ actor, scope: "mine" });
      const entries = [...(result?.entries ?? [])].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      const current = createHash("sha256")
        .update(JSON.stringify(entries))
        .digest("hex");
      if (revision !== undefined && revision !== current) throw conflict();
      const needle = query?.toLowerCase();
      const room = Math.max(1, limit - items.length);
      let at = offset;
      let taken = 0;
      for (; at < entries.length && taken < room; at++)
        if (catalogMatches(entries[at], needle)) {
          items.push(catalogItem(entries[at]));
          taken++;
        }
      // Past the last match the next page would be empty: stop there.
      let more = false;
      for (let next = at; next < entries.length; next++)
        if (catalogMatches(entries[next], needle)) {
          more = true;
          break;
        }
      nextCursor = more
        ? encodeCursor("catalog", binding, `${current}-${at}`)
        : null;
    }
    return { items, nextCursor };
  }

  return [
    tool({
      name: "document_read",
      whenNot: "a diagram; use diagram_read.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result:
        "`{source, document, etag?, revision, publicationId, markdown, references, boards, publication?, viewUrl?}`; an Image asset `{source, document, etag, publicationId, viewUrl?}`",
      operation:
        "`getDocument`, `getRevision`, `revisionReferences`; a person who may read only the current publication: `getPublishedDocument`, `publicationReferences`",
      example: { documentId: "00000000-0000-4000-8000-000000000016" },
      title: "Read document",
      description: `Read a Markdown document (kind "doc"). Returns markdown (the exact stored text, front matter included), the document (title, folder, kind, visibility, headRevisionId), publicationId (its current publication, or null), revision ({id} read), source and references: every ws/ embed directive of that revision, each with its directive index, name, reference as written and status (published, draft, withdrawn, restricted, cycle, too-deep, over-budget); only published, draft and withdrawn parts carry a target (documentId, kind, title, revisionId, publicationId); a restricted part says nothing of the item. boards: per ::whiteboard {directive, access}; access "readable" adds reference, status, view, resolvedRevisionId, scope ({value, found}, null for the whole board). view "live" (default): each part's current publication (or, for a part you may author, its head); "pinned" the revision's own pins. source "head": you may read the document itself; the result has its etag, and revisionId reads that revision instead; with revision.convertedCharts it is not the stored text: never save it, use history_restore. source "publication": you may read only its current publication (as published_read does), which the result reads (with publication; no etag; references view "live" or "approved", the pins sealed at approval, for pinned).${
        addresses("", DOCUMENT_KIND).viewUrl !== undefined
          ? " It also returns viewUrl, the document in the Atlas web app."
          : ""
      } A diagram or component is refused (read it with diagram_read or published_read). An Image asset (kind "image") whose head you may read gives only source, document, etag, publicationId and viewUrl (with the web address), no text (revisionId is refused), for diagram_rename, diagram_trash and history_restore; read only as a publication, it is refused. A project file (kind "project") answers the same way; project_get reads it.`,
      properties: {
        documentId: uuid("Document ID of a Markdown document."),
        revisionId: uuid("A historical revision to read instead of the head."),
        view: {
          type: "string",
          enum: ["live", "pinned"],
          description: 'How parts resolve; default "live".',
        },
      },
      required: ["documentId"],
      cost: 3,
      run: async ({ actor, args }) => {
        const { documentId } = args;
        const view = args.view ?? "live";
        let head;
        try {
          head = await reads.getDocument({ actor, documentId });
        } catch (error) {
          // A person who may read only the current publication (a reader
          // role) reads that, as published_read and the publication's
          // reference route do. Anything else keeps the head's answer, so
          // an unknown and an unreadable document stay one not-found.
          if (args.revisionId !== undefined || !notFound(error)) throw error;
          return publishedDocument(actor, documentId, view, error);
        }
        const { value, etag } = head;
        // DG-260: a project file answers as an Image asset does; DG-256
        // (RS-22 contract §11): so does a product file.
        if (
          value.kind === IMAGE_KIND ||
          value.kind === PROJECT_KIND ||
          value.kind === PRODUCT_KIND
        )
          return imageHead(args, value, etag);
        // DG-533: a board has no tool yet, so the refusal names none.
        refuseWhiteboardKind(value.kind);
        refuseChartKind(value.kind);
        refuseFormKind(value.kind);
        if (value.kind !== DOCUMENT_KIND) throw wrongKind(value.kind);
        const revisionId = args.revisionId ?? value.headRevisionId;
        const { yaml: markdown, ...revision } = await reads.getRevision({
          actor,
          documentId,
          revisionId,
        });
        const resolved = await references.revisionReferences({
          actor,
          documentId,
          revisionId,
          view,
        });
        return {
          source: "head",
          // DG-611 (milestone 6): the head's design; a named revision has none told.
          document:
            args.revisionId === undefined
              ? await withDesign(reads, actor, value)
              : { ...value, design: null },
          etag,
          revision,
          publicationId: value.publicationId ?? null,
          markdown,
          references: resolved,
          boards: boardEmbeds(resolved),
          ...addresses(documentId, value.kind),
        };
      },
    }),
    findFacade({
      catalog,
      maxBodyBytes: readBodyBytes,
      search: (actor, args) => searchPage(actor, args, args.kind ?? "any"),
      parts: (actor, args) => {
        const query =
          args.query === undefined ? undefined : searchQuery(args.query);
        return partsOf(actor, { ...args, query }, args.kind ?? "any");
      },
    }),
  ];
}

/** DG-331: find's items, as its output schema states them. */
const NULLABLE_STRING = { anyOf: [{ type: "string" }, { type: "null" }] };
const FIND_ITEM = {
  type: "object",
  properties: {
    source: { enum: ["ws", "catalog"] },
    id: { type: "string" },
    kind: { type: "string" },
    title: { type: "string" },
    folderId: NULLABLE_STRING,
    folderPath: { type: "string" },
    reference: { type: "string" },
    directive: { type: "string" },
    // DG-481: a ranked hit's facts and evidence (state, match, parts, ...)
    // are described in the summary, not here: the default tools/list is at
    // its 60 KB budget, and an item may carry more than it declares.
  },
  required: ["source", "id", "kind", "title", "reference"],
};
const FIND_PART = {
  type: "object",
  properties: {
    type: { type: "string" },
    id: { type: "string" },
    title: { type: "string" },
    level: { type: "integer" },
    directive: { type: "string" },
    note: { type: "string" },
    link: { type: "string" },
  },
  required: ["type"],
};
const FIND_QUERY = {
  type: "string",
  minLength: 1,
  maxLength: QUERY_MAX,
  pattern: "\\S",
  description: `Words to find (at most ${QUERY_MAX_WORDS}).`,
};
const FIND_KIND = {
  type: "string",
  enum: WANTS,
  description:
    "Directive to write; default any. diagram, story, element: diagrams and components; include, section: Markdown; catalog: catalog only; whiteboard: boards (::whiteboard, with a link); chart: charts (::chart-asset); table: tables and rows (rows), with links; theme, story-template, document-design: designs (no directive).",
};
const FIND_LIMIT = {
  type: "integer",
  minimum: 1,
  maximum: SEARCH_MAX_LIMIT,
  description: `Default ${SEARCH_LIMIT}.`,
};
const SAMPLE_ID = "8f14e45f-ceea-4e7a-9a5e-3b8f1c2d4e5f";

/**
 * DG-331: the `find` facade (docs/managed-mcp.md, Facade convention), the
 * one tool that finds what a person may read and what a document or a
 * diagram can reference. It replaces reference_search (verbs search and
 * parts) and catalog_search (verb catalog), removed with the contract's
 * major bump (owner decision 2026-11-11). Every verb reads and weighs 1.
 * `search` and `parts` run through the routes' read adapters (`search`,
 * `parts`: the closures of readTools), `catalog` through the catalog
 * services in the person's own view; nothing here authorizes.
 */
function findFacade({ catalog, maxBodyBytes, search, parts }) {
  return facade({
    name: "find",
    whenNot: "listing one folder; use document_list.",
    result:
      "`search`: `{verb, stage?, corrected?, capped?, partial?, items, comments?, hint?, nextCursor, timeline?, indexed?, rows?, rowsTruncated?}`; `parts`: `{verb, document, parts, truncated, notes?}`; `catalog`: `{verb, results}`",
    operation:
      "`search`: `searchDocuments`, `listDocuments`, `listLibrary`, `getFolder`, the catalog's `readAll`; `parts`: `getPublishedDocument`, `getDocument`, `getRevision`; `catalog`: the catalog search, over `GET /api/catalog/all?scope=mine`",
    title: "Find documents, parts and catalog entries",
    group: "core",
    summary:
      "Find anything you may read (diagrams, documents, stories, images, project and product files, catalog) by title, heading or body words, best first, each with folder, reference and directive. Start here for a named diagram or document.",
    mapError: searchError,
    maxBodyBytes,
    verbs: {
      search: {
        hint: "read",
        summary: `Items: {source, id, kind, title, folderId, folderPath, reference (ws/<id> or catalog/<name>), directive (alone on a Markdown line; an element needs parts first), match}; a document adds state, updatedAt, createdAt, owner, tags, missing and parts (at most ${FIND_PARTS} {type, id, title, snippet, directive}). hint: what to change. nextCursor: same arguments. No query: yours, then library, then catalog.`,
        properties: {
          query: FIND_QUERY,
          kind: FIND_KIND,
          folder: uuid("Folder id: documents in it or below."),
          limit: FIND_LIMIT,
          cursor: {
            type: "string",
            minLength: 1,
            maxLength: 4400,
            description: "A page's nextCursor.",
          },
          // DG-481: the ranked search's arguments (contract 3 section 5).
          mode: {
            description: "Default all.",
            type: "string",
            enum: ["all", "any"],
          },
          partTypes: {
            description: "Parts as items (usedIn).",
            type: "array",
            minItems: 1,
            maxItems: 8,
            uniqueItems: true,
            items: { type: "string", enum: PART_TYPES },
          },
          target: uuid("Omit this document and its includers."),
          dateField: {
            description: "For from, to.",
            type: "string",
            enum: ["updated", "created"],
          },
          from: {
            description: "A date.",
            type: "string",
            minLength: 1,
            maxLength: 64,
          },
          to: {
            description: "A date.",
            type: "string",
            minLength: 1,
            maxLength: 64,
          },
          area: {
            description: "Documents only.",
            type: "string",
            enum: ["public", "shared", "personal"],
          },
          tags: {
            description: "Documents only.",
            type: "array",
            minItems: 1,
            maxItems: 8,
            items: { type: "string", minLength: 1, maxLength: 40 },
          },
          snippets: {
            description: "false: no parts.",
            type: "boolean",
          },
          timeline: {
            description: "Add a timeline.",
            type: "boolean",
          },
          // DG-486: the comment threads the query finds, under `comments`.
          comments: { description: "Add comments.", type: "boolean" },
        },
        example: { query: "payments flow", kind: "diagram" },
        errors: [
          "invalid-request",
          "invalid-cursor",
          "not-found",
          "conflict",
          "read-budget",
          "limit-reached",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            items: { type: "array", items: FIND_ITEM },
            nextCursor: NULLABLE_STRING,
            indexed: { const: false },
          },
          required: ["items", "nextCursor"],
        },
        run: ({ actor, args }) => search(actor, args),
      },
      parts: {
        hint: "read",
        summary: `The parts of document documentId a reference names, in the version a reference pins (its current publication you may read, else its head): a diagram's or component's story steps and elements, a Markdown document's sections (headings with {#id}) and attached images, a project or product file's card, a story's slides, scenes, sections and routes (kind any; ids only, no directive). kind narrows the parts as in search; query keeps the parts whose title or id contains it. At most ${PARTS_LIMIT}, truncated true beyond.`,
        properties: {
          documentId: uuid("The document whose parts to list."),
          kind: FIND_KIND,
          query: FIND_QUERY,
        },
        required: ["documentId"],
        example: { documentId: SAMPLE_ID, kind: "section" },
        errors: [
          "invalid-request",
          "not-found",
          "read-budget",
          "limit-reached",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            document: {
              type: "object",
              properties: {
                id: { type: "string" },
                kind: { type: "string" },
                title: { type: "string" },
                revisionId: NULLABLE_STRING,
                publicationId: NULLABLE_STRING,
                source: { enum: ["head", "publication"] },
              },
              required: ["id", "kind", "title"],
            },
            parts: { type: "array", items: FIND_PART },
            truncated: { type: "boolean" },
            notes: { type: "array", items: { type: "string" } },
          },
          required: ["document", "parts", "truncated"],
        },
        run: ({ actor, args }) => parts(actor, args),
      },
      catalog: {
        hint: "read",
        summary:
          "Catalog entries for diagram YAML: icons and parts by product name, alias or tag (case-insensitive substring), from your catalog view (Public, shared with you, your Personal files on top). Use a result's name as a node's ref: catalog/<name> (title, icon, type, subtitle and badges come with it); a lucide/* result is a glyph: use it as icon: on a custom node. Without query, every entry. usableIn keeps the entries placeable in that kind or naming no kinds. vendor keeps one vendor. Design pieces (vendor design: streaks, data lines, swooshes) are never nodes: place one in a document with its place directive; usableIn leaves them out. Results are {name, label, description?, kind?, tags?, icon, part?} or a design piece {name, label, description, family, anchor, size, bleed, tone, src, place}.",
        properties: {
          query: FIND_QUERY,
          vendor: VENDOR,
          usableIn: {
            type: "string",
            enum: DIAGRAM_KINDS,
            description: "A diagram kind.",
          },
          limit: FIND_LIMIT,
        },
        example: { query: "lambda", usableIn: "architecture" },
        errors: [
          "invalid-request",
          "forbidden",
          "timed-out",
          "service-unavailable",
        ],
        output: {
          type: "object",
          properties: {
            results: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  label: { type: "string" },
                },
                required: ["name"],
              },
            },
            truncated: {
              type: "boolean",
              description:
                "More match than limit returned: narrow the query or raise limit.",
            },
          },
          required: ["results", "truncated"],
        },
        mapError: catalogError,
        run: ({ actor, args }) => {
          if (!catalog) throw new StoreError("unavailable");
          return catalogSearch({ catalog, actor, args });
        },
      },
    },
  });
}

/** Every DG-144 tool module, in tool-list order; each step adds one entry. */
const TOOL_GROUPS = Object.freeze([
  readTools,
  flattenTools,
  documentWriteTools,
]);
