/**
 * DG-585 (left open by DG-584): a column key never comes back. A column
 * removed in one save keeps its cells in the row store (contract §4.4), so a
 * column added in a later save under the same key would show them again.
 * Every revision of a table but a restore is refused when it adds a key that
 * an earlier revision of the table, or of the table it was copied from up to
 * that copy, had as a column (repositories/content.mjs `insertRevision`,
 * whichever service writes it: a save, MCP define, diagram_write, an
 * approval). A restore brings the removed column back with its own key, as
 * meant.
 *
 * Pure: the repository reads the texts, this module decides.
 */
import { parseTable } from "../../src/spec/table-source.mjs";

/** The column keys a table text declares, in order (none when it does not parse). */
export function columnKeys(text) {
  const { value } = parseTable(text);
  const columns = Array.isArray(value?.columns) ? value.columns : [];
  return columns
    .map((column) => column?.key)
    .filter((key) => typeof key === "string" && key.length > 0);
}

/** The keys `text` declares that `parentText` did not: the ones a save adds. */
export function addedColumnKeys(parentText, text) {
  const before = new Set(columnKeys(parentText));
  return [...new Set(columnKeys(text))].filter((key) => !before.has(key));
}

/**
 * The problems of `text` when it adds a key one of `earlierTexts` (earlier
 * revisions of the table and its copy source) had as a column: a save's
 * `invalid-content` with the code `key-removed`, one per key, in the shape a
 * whiteboard's reused ID is refused in (`storyProblems`).
 */
export function reusedKeyProblems(text, added, earlierTexts) {
  if (!added.length) return [];
  const wanted = new Set(added);
  const seen = new Set();
  for (const earlier of earlierTexts)
    for (const key of columnKeys(earlier)) if (wanted.has(key)) seen.add(key);
  if (!seen.size) return [];
  const keys = columnKeys(text);
  return [...seen].map((key) => ({
    code: "key-removed",
    message: `columns[${keys.indexOf(key)}].key: the key ${key} belonged to a column removed earlier, whose cells are kept; a key never comes back. Give the new column another key, or restore an earlier revision to bring that column back.`,
    sceneId: null,
    line: null,
  }));
}

/** What readers see of each column, apart from its place and width. */
function columnFaces(text) {
  const { value } = parseTable(text);
  const columns = Array.isArray(value?.columns) ? value.columns : [];
  return columns
    .map((column) => {
      const { width: _, ...face } = column ?? {};
      return JSON.stringify(
        Object.entries(face).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    })
    .sort();
}

/**
 * DG-588: the problem of a save that changes a table's columns while a
 * request to publish it waits: approval publishes exactly what was sent. The
 * order and widths of the columns, the views and the row rights may change.
 */
export const REQUEST_WAITING = Object.freeze({
  code: "request-waiting",
  message:
    "The request that waits for approval shows these columns. Take it back to change them.",
  sceneId: null,
  line: null,
});

/** Whether `text` changes the columns of `parentText` (DG-588, `REQUEST_WAITING`). */
export const columnsChanged = (parentText, text) =>
  JSON.stringify(columnFaces(parentText)) !== JSON.stringify(columnFaces(text));

/** The `{key: type}` of the columns a table text declares (none when it does not parse). */
function columnTypes(text) {
  const { value } = parseTable(text);
  const columns = Array.isArray(value?.columns) ? value.columns : [];
  const out = new Map();
  for (const column of columns)
    if (typeof column?.key === "string" && column.key.length > 0)
      out.set(column.key, column.type);
  return out;
}

/**
 * DG-585 (the follow-up "a column removed or retyped while a proposal waits"): the problems
 * of approving `submittedText` over the table whose head is `headText`, when the proposal was
 * made against the publication `baseText` and the head moved on without a new publication (a
 * table outside Public; one in Public publishes every save, so its proposal is stale and
 * refused already). Approving would publish the old column. Refused, one problem per column:
 * `column-removed-since` (the head removed a column the proposal still carries) and
 * `column-retyped-since` (the head gave a column another type than the base's, and the
 * proposal's type is not the head's) and `column-added-since` (the head added a column that
 * neither the base nor the proposal has: approving would drop it, its cells unshown). Pure: no
 * base (a proposal made without one, or one whose publication is gone) or a text that does not
 * parse refuses nothing.
 */
export function staleColumnProblems(baseText, headText, submittedText) {
  if (typeof baseText !== "string" || baseText === headText) return [];
  const base = columnTypes(baseText),
    head = columnTypes(headText),
    submitted = columnTypes(submittedText);
  const keys = [...submitted.keys()];
  const out = [];
  keys.forEach((key, i) => {
    if (base.has(key) && !head.has(key))
      out.push({
        code: "column-removed-since",
        path: `columns[${i}].key`,
        message: `The column ${key} was removed from the table after this suggestion was made, so approving it would bring the column back. Ask the author to make the suggestion again from the current table.`,
      });
    else if (
      base.has(key) &&
      head.get(key) !== base.get(key) &&
      submitted.get(key) !== head.get(key)
    )
      out.push({
        code: "column-retyped-since",
        path: `columns[${i}].type`,
        message: `The column ${key} changed type from ${base.get(key)} to ${head.get(key)} after this suggestion was made, and the suggestion has ${submitted.get(key)}. Ask the author to make the suggestion again from the current table.`,
      });
  });
  for (const [key, type] of head)
    if (!base.has(key) && !submitted.has(key))
      out.push({
        code: "column-added-since",
        path: "columns",
        message: `The column ${key} (${type}) was added to the table after this suggestion was made, so approving it would remove the column again. Ask the author to make the suggestion again from the current table.`,
      });
  return out;
}
