// One module graph for the avatar sweep's tests: the editing banner, the compare header, the
// admin user list's name cell, a comment card's author face, participants, card, chip and
// cluster, with the inks they share.
export { EditingBanner } from "../../../src/presence/editing-banner";
export { presenceStore } from "../../../src/presence/presence-store";
export { CompareHeader } from "../../../src/history/compare/compare-header";
export { PersonName } from "../../../src/managed/admin/common";
export {
  AuthorAvatar,
  CARD_LABELS,
  ParticipantStack,
  ThreadCard,
} from "../../../src/comments/thread-card";
export {
  CommentChip,
  CommentCluster,
} from "../../../src/comments/marks/comment-chip";
export { comments } from "../../../src/comments/store";
export {
  RESOLVED_INK,
  personInk,
  threadInk,
} from "../../../src/comments/marks/ink";
// Issue #26: the avatar that opens a person's card (the Shared tree's owner avatar).
export { PersonCardAvatar } from "../../../src/managed/person-card";
