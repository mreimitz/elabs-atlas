/**
 * DG-593: what an approver is told when a chart goes to Public only with a fixed copy of the rows it
 * reads, and that copy no longer fits. An approver may not be able to open the table, so the two
 * sentences name no table, column, chart or reason. An error carries the mark (`refusal`) inside the
 * server only; no answer over HTTP or MCP holds it. This module imports nothing, as the routes read it.
 */

/** The request holds no copy of exactly this version of the chart. */
export const CHART_COPY_CHANGED = "chart-copy-changed";
/** A table the copy was made from changed in a way that matters (`recheckCopies`). */
export const TABLE_COPY_CHANGED = "table-copy-changed";

const SENTENCES = new Map([
  [
    CHART_COPY_CHANGED,
    "The chart has changed since this was sent. Send it again.",
  ],
  [
    TABLE_COPY_CHANGED,
    "A table behind this request has changed since it was sent. Send it again.",
  ],
]);

/** The sentence of a `conflict` with such a mark; null for any other mark, or none. */
export const copyRefusalMessage = (mark) => SENTENCES.get(mark) ?? null;
