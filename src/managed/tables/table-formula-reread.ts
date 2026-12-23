/**
 * DG-585 (gap G1): after a write, which rows the grid reads again so their formula cells show the
 * server's new value. A write answers only each row's new version, so a formula reading a written
 * column would show its old value until the page is read again. The rule: a write needs a re-read
 * when a formula column reads a written column, directly or through another formula; then the
 * written rows are read again, once per write batch. A formula that reads a lookup or rollup counts
 * as reading every link column, since the browser does not know which link a lookup goes through.
 * A formula that calls ALLROWS (itself or through another formula) reads every row, so rows that
 * were not written change too: `wholeTable` says so. React free.
 *
 * DG-586: a written link is read again too: the write sent a name, and only the server knows which
 * row has it. The columns shown through that link, and the added-up ones, come with it.
 */
import { parse, tokenize } from "../../spec/formula/index.mjs";
import { formulaReads } from "../../spec/table-formula.mjs";
import type { TableColumn, TableRow } from "./table-client";
import { answersLinks } from "./table-links";

/** One written cell: the row and the column. */
export interface WrittenCell {
  readonly rowId: string;
  readonly key: string;
}

export interface FormulaReread {
  /** The written rows to read again, each once, in the order they were first written. */
  readonly rowIds: readonly string[];
  /** The columns the write changes besides the ones typed into, in the table's column order. */
  readonly formulas: readonly string[];
  /** The written link columns: their cells take the server's answer unless typed over since. */
  readonly links: readonly string[];
  /** A changed formula calls ALLROWS: rows that were not written change too. */
  readonly wholeTable: boolean;
}

const THROUGH_LINK = new Set(["lookup", "rollup"]);

/** A formula's own reads (column keys) and whether it calls ALLROWS itself. */
function ownReads(formula: string): { reads: string[]; allRows: boolean } {
  const { ast } = parse(formula);
  return {
    reads: ast ? formulaReads(ast) : [],
    allRows: tokenize(formula).some(
      (t) => t.type === "function" && t.text.toUpperCase() === "ALLROWS",
    ),
  };
}

/**
 * Per formula column, every column it reads, through other formulas too (the formulas themselves
 * included), and whether it reads every row. A circle stops where it closes.
 */
export function formulaSources(
  columns: readonly TableColumn[],
): Map<string, { reads: Set<string>; allRows: boolean }> {
  const own = new Map<string, { reads: string[]; allRows: boolean }>();
  for (const c of columns)
    if (c.type === "formula" && typeof c.formula === "string")
      own.set(c.key, ownReads(c.formula));
  const out = new Map<string, { reads: Set<string>; allRows: boolean }>();
  for (const key of own.keys()) {
    const reads = new Set<string>();
    let allRows = false;
    const stack = [key];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const at = stack.pop() as string;
      if (seen.has(at)) continue;
      seen.add(at);
      const entry = own.get(at);
      if (!entry) continue;
      if (entry.allRows) allRows = true;
      for (const read of entry.reads) {
        reads.add(read);
        if (own.has(read)) stack.push(read);
      }
    }
    out.set(key, { reads, allRows });
  }
  return out;
}

/**
 * The re-read a write of `written` needs in a table of `columns`, or null when no link was written
 * and no formula reads a written column (then the write's answer is all the grid needs).
 */
export function formulaReread(
  columns: readonly TableColumn[],
  written: readonly WrittenCell[],
): FormulaReread | null {
  if (written.length === 0) return null;
  const typeOf = new Map(columns.map((c) => [c.key, c.type]));
  const sources = formulaSources(columns);
  const keys = new Set(written.map((w) => w.key));
  const links = columns
    .filter((c) => c.type === "link" && keys.has(c.key))
    .map((c) => c.key);
  const writesLink = links.length > 0;
  if (!writesLink && sources.size === 0) return null;
  const formulas: string[] = [];
  let wholeTable = false;
  for (const column of columns) {
    if (
      (column.type === "lookup" && links.includes(column.via ?? "")) ||
      (column.type === "rollup" && writesLink)
    ) {
      formulas.push(column.key);
      continue;
    }
    const source = sources.get(column.key);
    if (!source) continue;
    const reads = [...source.reads];
    const changed =
      reads.some((k) => keys.has(k)) ||
      (writesLink && reads.some((k) => THROUGH_LINK.has(typeOf.get(k) ?? "")));
    if (!changed) continue;
    formulas.push(column.key);
    if (source.allRows) wholeTable = true;
  }
  if (formulas.length === 0 && !writesLink) return null;
  return {
    rowIds: [...new Set(written.map((w) => w.rowId))],
    formulas,
    links,
    wholeTable,
  };
}

/**
 * DG-585 (gap G1): the loaded rows with the formula cells of a re-read laid in. Only the cells of
 * `formulas` are taken: a formula cell is never typed, so an edit still on its way or held offline
 * is never overwritten. A re-read row older than the loaded one (a later write already settled it)
 * is passed over, never older over newer; a row the re-read left out, or one no longer loaded, stays
 * as it is. The loaded rows themselves when nothing changes. A cell of `links` can be typed into:
 * it takes the answer only while it still shows what that answer is about.
 */
export function mergeReread(
  loaded: readonly TableRow[],
  reread: readonly TableRow[],
  formulas: readonly string[],
  links: readonly string[] = [],
): readonly TableRow[] {
  const fresh = new Map(reread.map((r) => [r.id, r]));
  let changed = false;
  const next = loaded.map((row) => {
    const read = fresh.get(row.id);
    if (!read || read.version < row.version) return row;
    const cells: Record<string, unknown> = { ...row.cells };
    let differs = false;
    const answered = links.filter((key) =>
      answersLinks(row.cells[key], read.cells[key]),
    );
    for (const key of [...formulas, ...answered]) {
      const had = Object.hasOwn(row.cells, key);
      const has = Object.hasOwn(read.cells, key);
      if (has) {
        if (
          !had ||
          JSON.stringify(row.cells[key]) !== JSON.stringify(read.cells[key])
        )
          differs = true;
        cells[key] = read.cells[key];
      } else if (had) {
        differs = true;
        delete cells[key];
      }
    }
    if (!differs) return row;
    changed = true;
    return { ...row, cells };
  });
  return changed ? next : loaded;
}
