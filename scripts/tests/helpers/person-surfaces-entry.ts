// One module graph for the avatar sweep's tests: the editing banner, the compare header, the
// admin user list's name cell and a comment card's author face, with the inks they share.
export { EditingBanner } from "../../../src/presence/editing-banner";
export { presenceStore } from "../../../src/presence/presence-store";
export { CompareHeader } from "../../../src/history/compare/compare-header";
export { PersonName } from "../../../src/managed/admin/common";
export { AuthorAvatar } from "../../../src/comments/thread-card";
export {
  RESOLVED_INK,
  personInk,
  threadInk,
} from "../../../src/comments/marks/ink";
// Issue #26: the avatar that opens a person's card (the Shared tree's owner avatar).
export { PersonCardAvatar } from "../../../src/managed/person-card";
