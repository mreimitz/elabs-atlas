// One module graph for the DG-217 statistics client tests.
export * from "../../../src/stats/stats-model";
export {
  createStatsClient,
  STATS_PATHS,
} from "../../../src/stats/stats-client";
export {
  createViewCountLoader,
  documentIdOf,
  VIEW_COUNT_COLLECT_MS,
  viewCountBatches,
} from "../../../src/stats/view-count";
export {
  ACTIVITY_LABELS,
  activityTotals,
  ActivityView,
} from "../../../src/stats/activity-tab";
export {
  personalTotals,
  PersonalActivityTab,
} from "../../../src/stats/personal-activity";
export { SESSION_UNAVAILABLE_LABELS } from "../../../src/shell/session-unavailable";
export { platformTotals } from "../../../src/stats/statistics-page";
export {
  ADMIN_TABS,
  GENERAL_TABS,
  visibleTabs,
} from "../../../src/settings/settings-tabs";
