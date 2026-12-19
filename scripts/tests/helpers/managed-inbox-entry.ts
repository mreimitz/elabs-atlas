// One module graph for the owner inbox tests (DG-143 step 7, DG-210).
export {
  parseDocumentWatch,
  parseInboxPage,
  parseInboxUnread,
  parseNotificationSettings,
  NOTIFICATION_EVENTS,
} from "../../../src/managed/guards";
export {
  INBOX_LABELS,
  inboxBadge,
  inboxGroups,
  inboxHasUnread,
  inboxHref,
  inboxLine,
  inboxRow,
} from "../../../src/managed/inbox";
export {
  createInboxController,
  InboxButton,
  InboxPanel,
  openInbox,
  pollInboxCount,
  registerInboxOpener,
  registerInboxRevealer,
  resetSharedInbox,
} from "../../../src/managed/inbox-button";
export { watchMenuLabels } from "../../../src/managed/document-watch";
export {
  NOTIFICATION_LABELS,
  NotificationEmailChoice,
} from "../../../src/settings/notifications-section";
export { createManagedClient } from "../../../src/managed/client";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export {
  createPollCadence,
  SHARED_POLL_MS,
  STREAM_FALLBACK_POLL_MS,
} from "../../../src/state/poll-cadence";
