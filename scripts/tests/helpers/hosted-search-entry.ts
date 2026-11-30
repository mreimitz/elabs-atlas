// One module graph for the hosted full-text search browser tests (DG-111 step 6).
export {
  matchDocumentText,
  snippetOf,
  SNIPPET_MAX,
  MAX_FIELD_RANGES,
  queryWords,
  searchDisplayText,
  searchIndexText,
  normalizeText,
} from "../../../src/spec/search-fields";
export {
  searchHosted,
  searchText,
  shareSearch,
  resetHostedSearch,
  SEARCH_MAX_PAGES,
} from "../../../src/managed/full-text-search";
export { searchManaged } from "../../../src/managed/library-collections";
export { paletteDocuments } from "../../../src/managed/document-index";
export {
  commentEntry,
  documentEntry,
} from "../../../src/shell/command-palette";
export { paletteGroups } from "../../../src/shell/palette-model";
export {
  parseSearchPage,
  parseSearchResponse,
} from "../../../src/managed/guards";
export {
  searchBrowseItems,
  withServerHits,
} from "../../../src/home/browser-model";
export { managedPath } from "../../../src/state/managed-path";
export { MatchLine, HighlightedText } from "../../../src/shell/search-evidence";
