// One module graph for the DG-312 announcement tests (the client, its draft storage, the
// labels and Settings → Administration → Announcements).
export * from "../../../src/settings/announcements-client";
export * from "../../../src/settings/announcements-labels";
export {
  AdminAnnouncementsTab,
  AnnouncementRow,
  announcementErrorMessage,
  announcementStatus,
  mailRefusal,
  mayRetry,
  sendConfirmation,
} from "../../../src/settings/announcements-tab";
export {
  ADMIN_TABS,
  SETTINGS_TAB_LABELS,
  visibleTabs,
} from "../../../src/settings/settings-tabs";
export { ManagedApiError } from "../../../src/managed/client";
