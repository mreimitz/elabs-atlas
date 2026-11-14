// One module graph for the DG-77 and DG-213 history UI tests.
export {
  AUTOSAVE_SUMMARY,
  SESSION_WINDOW_MS,
  groupByDay,
  groupRevisions,
  localDayKey,
} from "../../../src/managed/history-groups";
export { createPager } from "../../../src/managed/pager";
export { RevisionBody } from "../../../src/managed/revision-body";
export { PREVIEW_LABELS } from "../../../src/managed/revision-preview";
export {
  REVISION_PAGE_LIMIT,
  dayLabel,
  nextNavIndex,
} from "../../../src/managed/history-panel";
// DG-146 step 7: a research bundle compared part by part.
export {
  BundleCompare,
  CompareResult,
  HISTORY_LABELS,
} from "../../../src/managed/history-panel";
export { BundlePartsList } from "../../../src/managed/bundle-parts-list";
export { YamlDiff } from "../../../src/managed/yaml-diff";
export { partDiff, partDiffMarks } from "../../../src/managed/part-diff";
// DG-213: the release timeline.
export {
  HISTORY_PAGE_LIMIT,
  createHistoryClient,
  historyQuery,
  historySearchText,
  parseHistoryEntry,
  parseHistoryPage,
} from "../../../src/history/history-client";
export {
  COMPARE_BAR_LABELS,
  CompareBar,
  comparePairOf,
  tickSelection,
} from "../../../src/history/compare-bar";
export {
  AutosaveSession,
  TIMELINE_LABELS,
  TimelineEntry,
  canOpenChange,
  digestChips,
  entryAuthor,
  entryDot,
} from "../../../src/history/timeline-entry";
export { historyHash, historyUrl } from "../../../src/history/history-link";
export {
  parseRoute,
  setManagedRoutes,
  toHash,
} from "../../../src/routes/use-hash";
export { ManagedApiError } from "../../../src/managed/client";
export { TimelineRoot } from "@elabs-ai/components-ui";
