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
