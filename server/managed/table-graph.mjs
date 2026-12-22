import { StoreError } from "./store-errors.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { TABLE_LIMIT_DEFAULTS, TableRowsError } from "./table-rows.mjs";
import { createTableGraph, opener } from "./table-links.mjs";
import { whiteboardProblem } from "./whiteboard-ids.mjs";

/**
 * DG-586: the check every new version of a table meets, whoever writes it (a
 * save, a restore, an approval, a copy, an import): no column works itself
 * out through other tables, and the links stay within the workspace's limits
 * (`linkColumnsPerTable`, `linkDepth`, `tablesPerChain`). It is a revision
 * hook (revision-hooks.mjs), so a version that fails it is never kept.
 *
 * The other tables are read as they are, whoever may open them: a circle
 * through a table the writer cannot open is a circle too. Its refusal is
 * `invalid-content` naming only the changed table's columns; `circleOf` gives
 * a caller that knows the writer's rights the way round, to name the tables
 * they can open (table-row-services.mjs `nameCircle`).
 *
 * Two saves that together would close a circle never pass each other: the
 * check runs under a transaction advisory lock, so the second one reads the
 * first one's saved version. A table without a link, lookup or rollup takes
 * no lock and reads nothing.
 */
const LINKED_TYPES = Object.freeze(["link", "lookup", "rollup"]);
const LOCK =
  "SELECT pg_advisory_xact_lock(hashtextextended('atlas.table-graph',0))";
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const CIRCLE_PATH = Symbol("atlas.tableCircle");

// The operator's limits (`services.tableLimits`): hooks take no configuration.
let limits = TABLE_LIMIT_DEFAULTS;
export function configureTableGraph(given) {
  limits = given ?? TABLE_LIMIT_DEFAULTS;
}

export const linksTables = (table) =>
  table.columns.some((column) => LINKED_TYPES.includes(column.type));

/** A table save refused with each problem at its column (422, as an invalid definition). */
export const tableProblems = (problems) =>
  Object.assign(new StoreError("invalid-content"), {
    storyProblems: problems.map((problem) => whiteboardProblem(problem)),
  });

/** The way round of a refused circle: `{ index, label, path: [{ documentId, title, label }] }`, or null. */
export const circleOf = (error) => error?.[CIRCLE_PATH] ?? null;

/** The refusal of a circle; `name(step)` words a step in another table. */
export function circleRefusal(circle, name = () => "another table") {
  const { index, label, path, documentId } = circle;
  const way = path
    .map((step) => (step.documentId === documentId ? step.label : name(step)))
    .filter((step, i, all) => step !== all[i - 1]);
  const error = tableProblems([
    {
      code: "circle",
      path: `columns[${index}]`,
      message: `The column ${label} would work itself out: ${way.join(", then ")}.`,
    },
  ]);
  Object.defineProperty(error, CIRCLE_PATH, { value: circle });
  return error;
}

export async function checkTableGraph(tx, event) {
  if (event.kind !== "table") return;
  let table = null;
  try {
    const loaded = loadTable(UTF8.decode(event.sourceBytes));
    if (loaded?.kind === "table") table = loaded.source;
  } catch {
    // Not a table's text: its own check refused it, or an old version is kept as it was.
  }
  if (!table || !linksTables(table)) return;
  const indexOf = (key) => table.columns.findIndex((c) => c.key === key);
  const links = table.columns.filter((column) => column.type === "link");
  if (links.length > limits.linkColumnsPerTable)
    throw tableProblems([
      {
        code: "too-many-links",
        path: `columns[${indexOf(links[limits.linkColumnsPerTable].key)}]`,
        message: `A table has at most ${limits.linkColumnsPerTable} columns that point to another table.`,
      },
    ]);
  await tx.query(LOCK);
  const graph = createTableGraph({
    tx,
    limits,
    today: 0,
    icuReady: async () => false,
    open: opener(
      async (documentId) => {
        const { rows } = await tx.query(
          "SELECT d.title, r.source_bytes FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1::uuid AND d.kind='table'",
          [documentId],
        );
        if (!rows.length) throw new StoreError("not-found");
        let loaded = null;
        try {
          loaded = loadTable(UTF8.decode(rows[0].source_bytes));
        } catch {
          // Read as a table that cannot be opened.
        }
        if (loaded?.kind !== "table" || !loaded.source)
          throw new TableRowsError("table-unreadable");
        return { d: { title: rows[0].title }, table: loaded.source };
      },
      async () => null,
    ),
  });
  const node = graph.top({
    documentId: event.documentId,
    table,
    storeId: null,
    title: event.title,
  });
  for (const [index, column] of table.columns.entries()) {
    const source = await graph.sourceOf(node, column.key);
    const circle = graph.circles.find((steps) =>
      steps.some(
        (step) =>
          step.documentId === event.documentId && step.key === column.key,
      ),
    );
    if (circle) {
      const at = await changedStep(tx, event, table, circle, index);
      throw circleRefusal({
        index: at,
        label: table.columns[at].label,
        documentId: event.documentId,
        // From this column round to it again.
        path: turned(circle, event.documentId, table.columns[at].key),
      });
    }
    if (source.depth > limits.linkDepth)
      throw tableProblems([
        {
          code: "links-too-deep",
          path: `columns[${index}]`,
          message: `The column ${column.label} goes through more than ${limits.linkDepth} links, one after another. Show the value from a nearer table.`,
        },
      ]);
    if (source.reach.size > limits.tablesPerChain)
      throw tableProblems([
        {
          code: "too-many-tables",
          path: `columns[${index}]`,
          message: `The column ${column.label} reads more than ${limits.tablesPerChain} tables.`,
        },
      ]);
  }
}

/**
 * The column a refused circle is named after: the first of its columns in this table that this
 * save added or changed, for that is the one its person just wrote. `first` when none is (the
 * other table closed the circle, or this is the table's first version).
 */
async function changedStep(tx, event, table, circle, first) {
  if (!event.parentRevisionId) return first;
  const { rows } = await tx.query(
    "SELECT source_bytes FROM revisions WHERE id=$1::uuid AND document_id=$2::uuid",
    [event.parentRevisionId, event.documentId],
  );
  let before = [];
  try {
    before = loadTable(UTF8.decode(rows[0].source_bytes)).source.columns;
  } catch {
    return first;
  }
  const same = new Map(before.map((c) => [c.key, JSON.stringify(c)]));
  const at = table.columns.findIndex(
    (column) =>
      same.get(column.key) !== JSON.stringify(column) &&
      circle.some(
        (step) =>
          step.documentId === event.documentId && step.key === column.key,
      ),
  );
  return at < 0 ? first : at;
}

function turned(circle, documentId, key) {
  // The first and the last step are the same column.
  const steps = circle.slice(0, -1);
  const at = steps.findIndex(
    (step) => step.documentId === documentId && step.key === key,
  );
  const round = [...steps.slice(at), ...steps.slice(0, at)];
  return [...round, round[0]];
}

registerRevisionHook({ name: "tables.graph", afterRevision: checkTableGraph });
