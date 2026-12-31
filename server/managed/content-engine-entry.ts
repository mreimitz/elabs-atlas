/** Private Node build surface. No browser, local filesystem resolver, or authored data. */
import { checkText } from "../../src/spec/check-text";
import { loadComponentFiles } from "../../src/spec/compose/resolver";
import {
  catalogLookupOf,
  type CatalogRefEntry,
} from "../../src/spec/dialect/catalog-refs";

export { checkText } from "../../src/spec/check-text";
export { parseArchYaml } from "../../src/spec/dialect/parse";
export {
  upgradeText,
  flowFromDirectionText, // DG-122 A: nested direction → flow (DG-122 B wires it on save)
} from "../../src/spec/dialect/upgrade";
export { catalogLookupOf } from "../../src/spec/dialect/catalog-refs";
export {
  catalogRefsOf,
  diagramRefsOf,
  refFileOf,
  refForm,
} from "../../src/spec/dialect/ids";
// DG-181: a folder published to Public names its own documents' Public copies.
export { rewriteWsRefs, wsRefIdsOf } from "../../src/spec/dialect/ws-refs";
// DG-103: the platform reads what local authoring reads (dialect 2 included); it still writes 1.
export {
  DIALECT_VERSION,
  AUTHORING_READ_VERSIONS as READ_VERSIONS,
} from "../../src/spec/dialect/types";
// DG-103: the release catalog, the built-in base of the managed catalog adapter.
export { RELEASE_CATALOG } from "../../src/catalog/release-catalog";
// DG-347: the organization pack's curated collection (conventions and baseline), or null.
export { curation as RELEASE_CURATION } from "virtual:atlas-pack/curation";
// DG-347: the release vendor entry older hosted catalogs receive once (`catalog.entryUpgrade`), or null.
export { entryUpgrade as RELEASE_ENTRY_UPGRADE } from "virtual:atlas-pack/curation";
// DG-168: the Design family (catalog/design.yaml), read by the catalog services and MCP tools.
export { DESIGN_CATALOG_TEXT } from "../../src/catalog/design-catalog";
// DG-348: the active organization pack's design pieces and logo, for plain-Node readers
// (server/managed/release-design-files.mjs); the atlasPack() plugin generates this module.
export {
  PACK_DESIGN_FILES,
  PACK_DESIGN_LOGO,
  PACK_DESIGN_PACK_ID,
} from "./release-design-files.mjs";
export { ICON_NAMES } from "../../src/icons/icon-names";
export { loadComponentFiles } from "../../src/spec/compose/resolver";

export {
  mergeCatalog,
  parseCatalogSource,
} from "../../src/catalog/catalog-merge";
export {
  validateHierarchy,
  applyHierarchy,
  EMPTY_HIERARCHY,
} from "../catalog-hierarchy.mjs";
export { suppliedBy } from "../../src/spec/dialect/catalog-refs";
export { default as ICON_INDEX } from "../../src/icons/icon-index";
// DG-117: the layout report and the per-kind layout guide, computed without a browser.
export {
  layoutReport,
  LAYOUT_REPORT_KINDS,
} from "../../src/layout/layout-report";
// The hosted `diagram_render` sketch: a plain SVG of the same computed layout.
export { layoutSketch } from "../../src/layout/layout-sketch";
export { layoutGuide } from "../../src/spec/dialect/layout-guide";

// DG-112: the hosted compose_* tools apply the shared text write-back
// (`server/compose-edits.mjs` over `src/server-surface.ts`), so untouched lines, comments
// included, stay byte-identical. DIAGRAM_KINDS and entrySnippet serve the catalog tools.
export {
  appendEntries,
  setEntryKeys,
  setFlowKeys,
} from "../../src/spec/dialect/write-back";
export { flowItem, nodeItem } from "../../src/spec/dialect/entry-text";
export { DIAGRAM_KINDS, diagramKind } from "../../src/spec/dialect/types";
export { refHints } from "../../src/spec/dialect/catalog-refs";
export { entrySnippet } from "../../src/catalog/entry-snippet";
// DG-110: the catalog occurrences a published component may replace.
export { componentOccurrences } from "../../src/spec/compose/component-occurrences";
// component_list: the hosts a component may be referenced from, by the component's kind.
export { componentUses } from "../../src/spec/compose/component-uses";

// DG-112: the hosted `spec_schema` and `diagram_kinds` read the app's own tables and the
// release starters (`src/server-surface.ts`).
export {
  buildArchSchema,
  buildArchSchemaV2,
} from "../../src/spec/dialect/schema";
export { IMPLEMENTED_KINDS } from "../../src/spec/dialect/types";
export { KIND_BEST_FOR, KIND_LABELS } from "../../src/chrome/kind-chrome";
export { starterBody, starterMeta } from "../../src/workspace/starters-core";
export { STARTER_FILES } from "./engine-starters";
// DG-137: stable story step ids for document references (written on save, checked on reference).
export {
  addStoryStepIds,
  storyStepIdsOf,
} from "../../src/spec/dialect/story-step-ids";
// DG-227: verb write's operations run through the studio's one operation entry point
// (structure, scene, section and route operations), so a replayed studio session saves the
// same text the studio saved.
export { dispatchStoryOperations } from "../../src/spec/story-ops/dispatch";
// DG-309: the release notes, whose running entry names the feedback this release fixed.
export {
  RELEASE_NOTES,
  currentNoteIndex,
} from "../../src/settings/release-notes";
// DG-312: a note's text paragraphs, for the release section of an announcement email.
export { releaseNoteParagraphs } from "../../src/settings/release-notes-document";
// DG-138: the source text a local override replaces (hashed into revision_override_bases).
export {
  overrideSourceText,
  readOverrideSource,
} from "../../src/spec/override-source";

/** One issue as `spec_compile` reports it (the shape the retired local spec bridge's `validate` had). */
export interface CompiledIssue {
  severity: string;
  code: string;
  path?: string;
  message: string;
  line?: number;
  col?: number;
  suggestion?: string;
}

/**
 * DG-112: local `spec_compile` for the hosted endpoint. The same two-pass check as local
 * mode's `checkDiagramResolved` (`src/server-surface.ts`): check with the catalog, load the
 * referenced diagrams, check again with them. `loadFile` answers a `ws/` reference's file;
 * the hosted caller has none (`null`, a missing file). Returns
 * local's shape exactly: `{ ok, issues, diagram }`, `diagram` being the resolved AST (null
 * when the text is not a diagram).
 */
export async function compileText(
  text: string,
  iconNames: ReadonlySet<string>,
  catalog: readonly CatalogRefEntry[],
  loadFile: Parameters<typeof loadComponentFiles>[1] = async () => null,
) {
  const lookup = catalogLookupOf(catalog);
  const initial = checkText(text, iconNames, { catalog: lookup });
  const files = initial.ast
    ? await loadComponentFiles(initial.ast, loadFile)
    : new Map();
  const checked = checkText(text, iconNames, { files, catalog: lookup });
  const issues: CompiledIssue[] = checked.issues.map((i) => ({
    severity: i.severity,
    code: i.code,
    path: i.path,
    message: i.message,
    ...(i.range ? { line: i.range.start.line, col: i.range.start.col } : {}),
    ...(i.suggestion ? { suggestion: i.suggestion } : {}),
  }));
  return { ok: checked.ok, issues, diagram: checked.ast };
}
// DG-111 step 6: hosted full-text search matches the fields local sidebar search matches.
// DG-245: the search index stores the same folded fields (searchIndexText) and folds titles
// and query words with the matcher's own normalizeText and queryWords.
export {
  matchDocumentText,
  normalizeText,
  queryWords,
  SEARCH_INDEX_SEPARATOR,
  SEARCH_MAX_WORDS,
  searchDisplayText,
  searchIndexText,
  // DG-480: the ranked search marks words in titles, labels and snippets with these.
  searchRangesOf,
  snippetOf,
} from "../../src/spec/search-fields";
// DG-479: the part index and the document vectors store the parts of each revision;
// `searchIndexOfText` answers a revision's body text and part rows from one parse.
export {
  searchIndexOfText,
  searchPartRowsOfText,
  searchPartsOfText,
} from "../../src/spec/search-parts";
// DG-144: the hosted document MCP tools fill placeholders and start documents exactly as the
// editor does (src/managed/document-placeholders.ts, document-kinds.ts).
export {
  findPlaceholders,
  fillPlaceholder,
} from "../../src/managed/document-placeholders";
export {
  outlineFor,
  DOCUMENT_KINDS,
  DOCUMENT_KIND_IDS,
  documentKind,
} from "../../src/managed/document-kinds";
export { newDocumentSource } from "../../src/managed/markdown-source";
// DG-557: a document made from a template by its ID is named, and a story given its design, as
// the Create window writes them.
export { setDesignName } from "../../src/story-player/compare/template-pin";
export { namedWhiteboardText } from "../../src/whiteboard/starters";
// The organization pack (docs/organization-pack.md): its names, wording and email images, read
// by server/managed/organization.mjs. The server ships no pack files of its own.
export {
  pack as organizationPack,
  emailImages as organizationEmailImages,
} from "virtual:atlas-pack/server";
