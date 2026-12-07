/**
 * DG-554: the words of the chart's create step and read view, in one place so a test and the
 * browser walk read the same sentences the screen shows.
 */
export const CHART_LABELS = Object.freeze({
  /** The Create dialog's kind segment. */
  kind: "Chart",
  /** What the Create dialog says it makes. */
  description:
    "Start from the reader's question: choose a form and how it starts, and paste your own data if you have it.",
  /** The Create dialog's primary button. */
  submit: "Create chart and open",
  /** What a screen reader hears when the kind is picked. */
  announce:
    "Chart selected. Start from the reader's question: choose a form and how it starts, and paste your own data if you have it.",
  /** The line under Folder, after "Saved as a chart in this folder." */
  folderRefused:
    "Charts are saved with diagrams, never under Components or Catalog.",
  /** The bold prefix and sentence of a failed create. */
  createFailed: "The chart was not created. Try again.",
  /** A chart that could not be read. */
  loadFailed: "This chart could not be loaded.",
  /** A stored chart the format refuses (only one written before a rule existed). */
  invalid: "This chart cannot be drawn.",
  retry: "Try again",
  /** An export that waited in vain for the chart to be drawn. */
  drawTimeout: "The chart took too long to draw. Try again.",
});
