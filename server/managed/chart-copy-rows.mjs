/**
 * DG-593: the rows of a chart that reads a table, from the fixed copy a publication or a waiting
 * request holds (`fixedCopyOf` and `waitingCopyOf` in table-published.mjs). The live table is never
 * read here. Who may read the copy is decided before (table-row-services.mjs `chartRows`).
 *
 * A copy holds plain values only (`plainCells` in table-publishing.mjs): text, number, date, check,
 * choice, and a person as an id. A link, several values of a lookup, and a formula that shows people
 * were written as text when the copy was taken; a value that is an error, closed or does not fit its
 * column was left empty.
 */
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import { PERSON_ID } from "./table-publishing.mjs";

/**
 * One answered cell as a chart reads it, undefined when it is empty. A chart
 * uses a whole cell or nothing of it, and no text over `CHART_LIMITS.cell`
 * characters, so a cell it cannot use is answered by its reason alone. A
 * value worked out from a person's id is never answered, and a link only by
 * its text, without the id of its row.
 */
export function chartCell(cell, origin) {
  const entries = (Array.isArray(cell) ? cell : [cell]).filter(
    (entry) => entry !== undefined && entry !== null && entry !== "",
  );
  if (!entries.length) return undefined;
  if (entries.some((entry) => entry?.error === "hidden-source"))
    return { error: "hidden-source" };
  if (origin === "derived") return { error: "derived" };
  if (!Array.isArray(cell) && typeof cell === "object")
    return { error: cell.error ?? "not-usable" };
  const texts = entries.map((entry) =>
    typeof entry === "object" ? entry.text : entry,
  );
  if (texts.some((text) => text === undefined || text === null))
    return { error: "not-usable" };
  const length = texts.reduce(
    (sum, text) =>
      typeof text !== "string" || (origin === "person" && PERSON_ID.test(text))
        ? sum
        : sum + text.length,
    0,
  );
  if (length > CHART_LIMITS.cell) return { error: "too-long" };
  if (!Array.isArray(cell)) return cell;
  return entries.map((entry) =>
    typeof entry === "object" ? { text: entry.text } : entry,
  );
}

/** The people's ids a cell of `chartCell` holds. */
export const idsIn = (cell) =>
  (Array.isArray(cell) ? cell : [cell])
    .map((entry) => entry?.text ?? entry)
    .filter((entry) => typeof entry === "string" && PERSON_ID.test(entry));

/**
 * The rows of the fixed copy `storeId` in its own order, `[{ cells }]`, at most `max` of them (null:
 * all), or null when this tenant has no such copy (any more): the id of a table's own store, or of what
 * a table itself shows of another one, answers null too (only a fixed copy names the table it is of). A private answer is never among them. One statement, so that a copy without rows and one
 * that is gone are told apart for the same moment. Who may read it is decided by the caller.
 */
export async function readCopyRows(tx, { storeId, tenantId, max = null }) {
  const { rows } = await tx.query(
    `SELECT r.id, r.cells
       FROM table_stores s LEFT JOIN table_rows r ON r.store_id=s.id AND NOT r.private_answer
      WHERE s.id=$1::uuid AND s.tenant_id=$2::uuid AND s.source_document_id IS NOT NULL
      ORDER BY r.position, r.id LIMIT $3::int`,
    [storeId, tenantId, max],
  );
  if (!rows.length) return null;
  return rows.filter(({ id }) => id !== null).map(({ cells }) => ({ cells }));
}

/**
 * What a chart is drawn from: the rows of `copy` in the form of the live answer, so that
 * `resolveChart` takes both, with the day its values are from instead of the table's change number.
 * `keys` are the columns the chart uses; nothing is answered of another one. `peopleOf(ids)` gives
 * the names the live answer gives.
 */
export async function copyAnswer({ copy, rows, keys, peopleOf }) {
  const used = copy.table.columns.filter(({ key }) => keys.has(key));
  const people = new Set();
  const answered = rows.map(({ cells }) => ({
    cells: Object.fromEntries(
      used.flatMap(({ key, type }) => {
        const person = type === "person";
        const cell = chartCell(cells[key], person ? "person" : "none");
        if (cell === undefined) return [];
        if (person) for (const id of idsIn(cell)) people.add(id.toLowerCase());
        return [[key, cell]];
      }),
    ),
  }));
  return {
    status: "rows",
    table: {
      columns: used.map(({ key, label, type }) => ({
        key,
        label: label ?? key,
        type,
      })),
      // The copy keeps no name of its view: the id says which one it is.
      views: copy.table.views.map(({ id }) => ({ id, name: id })),
    },
    rows: answered,
    people: await peopleOf([...people]),
    linkedColumns: {},
    personOrigins: Object.fromEntries(
      used.map(({ key, type }) => [key, type === "person" ? "person" : "none"]),
    ),
    hiddenColumns: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    asOf: copy.asOf,
  };
}

/**
 * What the approval would refuse the chart in `text` for on exactly these rows, as sentences, or
 * null. The copy is handed to the publishing check as the approval hands it in, without the word
 * that this person may open the table: so no sentence names a column, a value or the table. For a
 * reviewer alone; a published version is never checked when it is read. `checks` is
 * `blockingChartChecks` (chart-publish-checks.mjs), handed in by the route: the operator programs
 * import the row services, and the chart checks are not part of their image.
 */
export function cannotPublish(checks, text, { copy, rows, people }) {
  const failed = checks(text, {
    table: copy.table,
    rows,
    people,
    personOrigins: {},
    hidden: [],
    closedLinks: [],
    leftOut: [],
    leavesForReaders: [],
    internal: [],
  });
  return failed.length
    ? [...new Set(failed.map(({ message }) => message))]
    : null;
}
