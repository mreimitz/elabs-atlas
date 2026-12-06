/**
 * DG-555: the chart editor's undo history. Whole chart values, bounded, immutable: every
 * function returns a new history and never changes the one given. React free.
 *
 * Consecutive edits to the same field coalesce: `recordChart(history, chart, { key })` with the
 * key of the entry before it replaces that entry's result instead of adding a step, so typing a
 * headline (or dragging a line) is one undo step. An edit with another key, or without one, an
 * undo, a redo or `sealHistory` (the field lost focus, the drag ended) starts a new step.
 *
 * Exports: `createHistory`, `recordChart`, `undoChart`, `redoChart`, `sealHistory`, `canUndo`,
 * `canRedo`, `HISTORY_LIMIT`.
 */

/** The undo steps kept; the oldest is dropped beyond it. */
export const HISTORY_LIMIT = 100;

/** A history that holds `chart` and nothing to undo. */
export function createHistory(chart, options = {}) {
  return {
    past: [],
    present: chart,
    future: [],
    key: null,
    limit: Math.max(1, options.limit ?? HISTORY_LIMIT),
  };
}

/**
 * The history after an edit that left `chart`. With a `key` equal to the last edit's, the two
 * are one step. The same chart again changes nothing.
 */
export function recordChart(history, chart, options = {}) {
  if (chart === history.present) return history;
  const key = options.key ?? null;
  if (key !== null && key === history.key)
    return { ...history, present: chart, future: [] };
  const past = [...history.past, history.present];
  return {
    ...history,
    past: past.slice(Math.max(0, past.length - history.limit)),
    present: chart,
    future: [],
    key,
  };
}

/** The next edit starts a new step, whatever its key. */
export function sealHistory(history) {
  return history.key === null ? history : { ...history, key: null };
}

export const canUndo = (history) => history.past.length > 0;
export const canRedo = (history) => history.future.length > 0;

/** One step back; the same history when there is none. */
export function undoChart(history) {
  if (!canUndo(history)) return history;
  return {
    ...history,
    past: history.past.slice(0, -1),
    present: history.past.at(-1),
    future: [history.present, ...history.future],
    key: null,
  };
}

/** One step forward again; the same history when there is none. */
export function redoChart(history) {
  if (!canRedo(history)) return history;
  return {
    ...history,
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
    key: null,
  };
}
