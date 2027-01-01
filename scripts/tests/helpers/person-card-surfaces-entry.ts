// One module graph for the DG-665 tests of the surfaces whose faces open into a person's card.
export { CommentsPanelBody } from "../../../src/comments/comments-panel";
export { CommentComposer } from "../../../src/comments/comment-composer";
export { comments } from "../../../src/comments/store";
export {
  AutosaveSession,
  TimelineEntry,
  formatTime,
} from "../../../src/history/timeline-entry";
export { CompareHeader } from "../../../src/history/compare/compare-header";
export {
  PublicationsList,
  SubmitProposalDialog,
} from "../../../src/managed/proposals";
export {
  InboxButton,
  InboxPanel,
  resetSharedInbox,
} from "../../../src/managed/inbox-button";
export { ReviewEntry } from "../../../src/reviews/proposal-entry";
export { ProposalRow } from "../../../src/reviews/proposal-list";
export { RESOLVED_INK, personInk } from "../../../src/comments/marks/ink";
export { ThreadCard } from "../../../src/comments/thread-card";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
export { createManagedClient } from "../../../src/managed/client";
export { formatWhen } from "../../../src/managed/session";
export { AdminFeedbackTab } from "../../../src/feedback/feedback-lists";
export { FeedbackOverlay } from "../../../src/feedback/feedback-overlay";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { TimelineRoot } from "@elabs-ai/components-ui";
