/**
 * DG-194 (owner decision 2026-10-26): the highlight, written `:mark[text]`. One brand colour,
 * the `--highlight` token pair (AA-legible ink in light and dark). The editor's `<mark>` and
 * the one the preview, the reading page, the paged view and the PDF draw carry these same
 * classes, so the highlight looks alike wherever the text is shown.
 */
export const HIGHLIGHT_NAME = "mark";

export const HIGHLIGHT_CLASS =
  "atlas-highlight rounded-sm bg-highlight px-0.5 text-highlight-foreground";
