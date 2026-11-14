/**
 * DG-207 — the comment host's view of the marks seam that `./marks/` owns (types, context and
 * the six inks, the age label), so the panel and the canvas marks share one definition.
 */
export type { CommentMarksValue, MarkAnchor, MarkThread } from "./marks/types";
export { CommentMarksContext, useCommentMarks } from "./marks/context";
export { INK_COUNT, RESOLVED_INK } from "./marks/ink";
export { ageLabel } from "./marks/comment-chip";
