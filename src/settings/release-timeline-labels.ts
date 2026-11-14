/**
 * The changelog block's words (`release-timeline.tsx`), React-free so the release notes
 * document (`release-notes-document.ts`, DG-263) writes DG-309's "Fixed from your feedback"
 * exactly as the About tab shows it.
 */
export const RELEASE_TIMELINE_LABELS = {
  important: "Important",
  fixedFromFeedback: "Fixed from your feedback",
  types: { new: "New", improved: "Improved", fixed: "Fixed" },
} as const;
