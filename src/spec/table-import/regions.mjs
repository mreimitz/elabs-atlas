/**
 * DG-592: the regions of one sheet. Rows are fed in order, in any batches; the blocks between
 * empty rows and empty columns grow as they come and close at the first empty row. A block keeps
 * its first rows (to find the header), its last row (which may be a totals row) and the counts of
 * its columns, never its cells. An Excel table is trusted for its range. Pure.
 */
import { TABLE_LIMITS } from "../table-schema.mjs";
import { cellName, columnLetters } from "../xlsx/ranges.mjs";
import {
  addCell,
  cellText,
  isBlank,
  isFormulaColumn,
  newColumn,
  plainText,
} from "./columns.mjs";

export const REGION_THRESHOLDS = Object.freeze({
  /** Rows of a block looked at for its header. */
  headRows: 20,
  /** A header fills at least this share of the block's widest row, and two cells. */
  headerShare: 0.5,
  /** Text in one column, up to this many rows, with a line of three words, is prose. */
  proseRows: 10,
  proseWords: 3,
  /** Blocks and Excel tables read on one sheet. */
  blocksPerSheet: 200,
  tablesPerSheet: 100,
});
const T = REGION_THRESHOLDS;

const TOTAL_WORD = /^(grand )?(totals?|sum|subtotal)( total)?:?$/i;
/** `SUM(F2:F9)`, `SUBTOTAL(109,F2:F9)`, `AVERAGE($F$2:$F$9)`: a total of its own column. */
const COLUMN_TOTAL =
  /^(SUM|AVERAGE|SUBTOTAL)\((?:(\d{1,3}),)?\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})\)$/i;
const SUBTOTALS = new Map([
  ["9", "sum"],
  ["109", "sum"],
  ["1", "average"],
  ["101", "average"],
]);

/** The total a totals formula makes of the rows `first`..`last` of its column, or null. */
function totalOf(cell, first, last) {
  const found = COLUMN_TOTAL.exec(cell.formula?.text ?? "");
  if (!found) return null;
  const [, name, number, from, top, to, bottom] = found;
  const own = columnLetters(cell.column);
  if (from.toUpperCase() !== own || to.toUpperCase() !== own) return null;
  if (Number(top) - 1 > first || Number(bottom) - 1 < last) return null;
  if (name.toUpperCase() === "SUBTOTAL") return SUBTOTALS.get(number) ?? null;
  return name.toUpperCase() === "SUM" ? "sum" : "average";
}

const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

/** The totals of an inferred block's last row, or null when it is a row like the others. */
function totalsRow(block, row) {
  if (block.bodyFirst === null) return null;
  const columns = [];
  const words = [];
  const typed = [];
  for (const cell of row.cells) {
    const kind = totalOf(cell, block.bodyFirst, block.bodyLast);
    if (kind && block.columns.has(cell.column))
      columns.push({
        column: cell.column,
        kind,
        formula: cell.formula.text,
        saved: typeof cell.value === "number" ? cell.value : null,
      });
    else if (isBlank(cell)) continue;
    else if (cell.type === "text") words.push(cell);
    else typed.push(cell);
  }
  // Every cell of a totals row is a total or its one label; anything else is data.
  if (words.length > 1) return null;
  const word = words[0]?.value.trim();
  if (typed.length) {
    // A word alone is not enough: the numbers must be the sums of the rows above.
    if (!word || !TOTAL_WORD.test(word)) return null;
    for (const cell of typed) {
      const column = block.columns.get(cell.column);
      if (cell.type !== "number" || !column?.numbers) return null;
      if (!near(cell.value, column.sum)) return null;
      columns.push({
        column: cell.column,
        kind: "sum",
        formula: cell.formula?.text ?? null,
        saved: cell.value,
      });
    }
  }
  if (!columns.length) return null;
  columns.sort((a, b) => a.column - b.column);
  return {
    row: row.row,
    label: word ? plainText(word) : null,
    cut: word && tooLong(word, TABLE_LIMITS.label) ? 1 : 0,
    columns,
  };
}

const newBlock = (left, right, top) => ({
  declared: null,
  prose: null,
  left,
  right,
  top,
  bottom: top,
  head: [],
  decided: false,
  header: null,
  /** Text lines above the header: titles and notes. */
  lines: [],
  columns: new Map(),
  dropped: new Set(),
  pending: null,
  bodyFirst: null,
  bodyLast: null,
  bodyRows: 0,
  totals: null,
  hiddenRows: 0,
  /** Past the sheet's block limit: only its place is followed. */
  skip: false,
  /** Headings and total labels shortened. */
  cut: 0,
  extras: { count: 0, refs: [] },
});

function columnOf(context, block, column) {
  let found = block.columns.get(column);
  if (!found) {
    if (block.columns.size >= TABLE_LIMITS.columns) {
      block.dropped.add(column);
      return null;
    }
    block.columns.set(
      column,
      (found = newColumn(column, context.listsAt(column))),
    );
  }
  return found;
}

/** A row of the table's body, into the column counts. */
function addBody(context, block, row) {
  block.bodyFirst =
    block.bodyFirst === null ? row.row : Math.min(block.bodyFirst, row.row);
  block.bodyLast = Math.max(block.bodyLast ?? row.row, row.row);
  block.bodyRows += 1;
  if (context.hidden.has(row.row)) block.hiddenRows += 1;
  for (const cell of row.cells) {
    const column = columnOf(context, block, cell.column);
    if (column) addCell(column, cell, context.budget);
  }
  settle(context, row.cells);
}

/** The newest body row waits, because the last one may be the totals. */
function wait(context, block, row) {
  if (block.pending?.row === row.row) {
    for (const cell of row.cells) block.pending.cells.push(cell);
    return;
  }
  if (block.pending) addBody(context, block, block.pending);
  block.pending = { row: row.row, cells: [...row.cells] };
}

const isLabel = (cell) =>
  !cell.formula &&
  (cell.type === "text" ||
    (cell.type === "number" &&
      Number.isInteger(cell.value) &&
      cell.value >= 1900 &&
      cell.value <= 2100));

const filledCells = (row) => row.cells.filter((cell) => !isBlank(cell));

/** Prose: one column of words, such as a title and a note under it. */
function isProse(rows) {
  if (!rows.length || rows.length > T.proseRows) return false;
  const column = filledCells(rows[0])[0]?.column;
  let wordy = false;
  for (const row of rows) {
    const cells = filledCells(row);
    if (cells.length !== 1 || cells[0].column !== column) return false;
    if (cells[0].type !== "text" || cells[0].formula) return false;
    wordy ||= cells[0].value.trim().split(/\s+/, 4).length >= T.proseWords;
  }
  return wordy;
}

const tooLong = (text, max) =>
  text.length > max && text.replace(/[\p{Cc}\s]+/gu, " ").trim().length > max;

/** These cells have their place in the plan, or in the count of an entry that says why not. */
function settle(context, cells) {
  for (const cell of cells) context.unplaced.delete(cell);
}

const lineOf = (row) => {
  const cells = filledCells(row);
  const isWord = (cell) => cell.type === "text" && !cell.formula;
  const text = cells
    .filter(isWord)
    .map((cell) => cell.value)
    .join(" ");
  const rest = cells.filter((cell) => !isWord(cell));
  const shown = rest.slice(0, 20);
  return {
    row: row.row,
    left: cells[0]?.column ?? 0,
    right: cells.at(-1)?.column ?? 0,
    text: plainText(text, 600),
    /** Numbers and formulas beside the words. */
    others: shown.map((cell) => ({
      ref: cellName(cell.row, cell.column),
      value: plainText(cellText(cell), 200),
      formula: cell.formula?.text ?? null,
    })),
    /** Cells beyond those, and texts shortened. */
    more: rest.length - shown.length,
    cut:
      (tooLong(text, 600) ? 1 : 0) +
      shown.filter((cell) => tooLong(cellText(cell), 200)).length,
  };
};

/** Finds the header among the first rows; the rows before it are lines of text. */
function decide(context, block) {
  if (block.decided) return;
  block.decided = true;
  const rows = block.head;
  block.head = [];
  let width = 0;
  for (const row of rows) width = Math.max(width, filledCells(row).length);
  const wanted = width < 2 ? 1 : Math.max(2, Math.ceil(width * T.headerShare));
  const at = rows.findIndex((row) => filledCells(row).length >= wanted);
  const cells = at < 0 ? [] : filledCells(rows[at]);
  const labelled =
    cells.length > 0 &&
    cells.every(isLabel) &&
    cells.some((cell) => cell.type === "text");
  const from = labelled ? at + 1 : Math.max(at, 0);
  for (const row of rows.slice(0, Math.max(at, 0))) {
    block.lines.push(lineOf(row));
    settle(context, row.cells);
  }
  if (labelled) {
    block.header = {
      row: rows[at].row,
      cells: new Map(
        cells.map((cell) => [cell.column, plainText(cellText(cell))]),
      ),
    };
    block.cut += cells.filter((cell) => tooLong(cellText(cell), 200)).length;
    settle(context, cells);
    for (const column of block.header.cells.keys())
      columnOf(context, block, column);
  }
  for (const row of rows.slice(from)) wait(context, block, row);
}

/** How many hidden rows lie from `first` to `last`. */
function hiddenBetween(context, first, last) {
  const rows = context.sortedHidden;
  const before = (value) => {
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle] < value) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return before(last + 1) - before(first);
}

/** A cell joining a block beside its body, into its column. */
function intoColumn(context, block, cell) {
  const column = columnOf(context, block, cell.column);
  if (column) addCell(column, cell, context.budget);
  // Above the body the column counts it, but no row of the table shows it: not placed.
  if (!column || cell.row >= block.bodyFirst) settle(context, [cell]);
}

/** A row that joins a block above its first data row: headings, else a line of text. */
function above(context, block, row) {
  let rest = filledCells(row);
  if (row.row === block.header?.row) {
    const labels = rest.filter(
      (cell) => isLabel(cell) && !block.header.cells.has(cell.column),
    );
    for (const cell of labels) {
      block.header.cells.set(cell.column, plainText(cellText(cell)));
      columnOf(context, block, cell.column);
      if (tooLong(cellText(cell), 200)) block.cut += 1;
    }
    settle(context, labels);
    rest = rest.filter((cell) => !labels.includes(cell));
  }
  if (!rest.length) return;
  // From a block that joined: a title, or words of a column beside the table.
  block.lines.push({ ...lineOf({ row: row.row, cells: rest }), joined: true });
  settle(context, rest);
}

/** Puts two blocks into one: the empty column between them turned out not to be empty. */
function absorb(context, first, second) {
  // A decided block takes the other; a skipped one holds nothing to take.
  const swap = first.skip
    ? !second.skip
    : !second.skip && second.decided && !first.decided;
  const [a, b] = swap ? [second, first] : [first, second];
  a.left = Math.min(a.left, b.left);
  a.right = Math.max(a.right, b.right);
  a.top = Math.min(a.top, b.top);
  a.bottom = Math.max(a.bottom, b.bottom);
  if (a.skip || b.skip) {
    // What the skipped one covered is not read.
    if (!a.skip) context.unread += 1;
    return a;
  }
  context.live -= 1;
  a.cut += b.cut;
  if (!a.decided) {
    const rows = new Map(a.head.map((row) => [row.row, row]));
    for (const row of b.head) {
      const own = rows.get(row.row);
      if (own)
        own.cells = [...own.cells, ...row.cells].sort(
          (x, y) => x.column - y.column,
        );
      else rows.set(row.row, row);
    }
    a.head = [...rows.values()].sort((x, y) => x.row - y.row);
    return a;
  }
  if (!b.decided) {
    const first =
      a.bodyFirst ?? a.pending?.row ?? (a.header ? a.header.row + 1 : 0);
    for (const row of b.head)
      if (a.pending && row.row >= a.pending.row) wait(context, a, row);
      else if (row.row < first) above(context, a, row);
      else for (const cell of row.cells) intoColumn(context, a, cell);
    a.lines.sort((x, y) => x.row - y.row);
    return a;
  }
  for (const [index, column] of b.columns)
    if (a.columns.size < TABLE_LIMITS.columns) a.columns.set(index, column);
    else a.dropped.add(index);
  for (const index of b.dropped) a.dropped.add(index);
  if (b.header) {
    a.header ??= { row: b.header.row, cells: new Map() };
    for (const [column, label] of b.header.cells)
      a.header.cells.set(column, label);
  }
  a.lines.push(...b.lines);
  if (b.bodyFirst !== null) {
    a.bodyFirst = Math.min(a.bodyFirst ?? b.bodyFirst, b.bodyFirst);
    a.bodyLast = Math.max(a.bodyLast ?? b.bodyLast, b.bodyLast);
    // Both reach the row before this one without a gap, so their rows are one run.
    a.bodyRows = a.bodyLast - a.bodyFirst + 1;
    a.hiddenRows = hiddenBetween(context, a.bodyFirst, a.bodyLast);
  }
  if (b.pending) wait(context, a, b.pending);
  return a;
}

/** A totals row one empty row below a table it sums. */
function attachTotals(context, row) {
  for (let at = context.blocks.length - 1; at >= 0; at -= 1) {
    const block = context.blocks[at];
    if (block.prose || block.totals) continue;
    if (row.row - block.bottom > 2) continue;
    if (row.cells.some((c) => c.column < block.left || c.column > block.right))
      continue;
    const totals = totalsRow(block, row);
    if (!totals) continue;
    block.totals = totals;
    block.cut += totals.cut;
    block.bottom = row.row;
    settle(context, row.cells);
    context.live -= 1;
    return true;
  }
  return false;
}

function close(context, block) {
  if (block.declared) {
    if (block.pending) addBody(context, block, block.pending);
    block.pending = null;
    return;
  }
  if (block.skip) {
    context.unread += 1;
    return;
  }
  const { head } = block;
  if (!block.decided && (head.length === 1 || isProse(head))) {
    // One row may be the totals that stand a row below their table.
    if (head.length === 1 && attachTotals(context, head[0])) return;
    block.prose = head.map(lineOf);
    for (const row of head) settle(context, row.cells);
    block.head = [];
  } else {
    decide(context, block);
    const last = block.pending;
    block.pending = null;
    if (last) {
      block.totals = totalsRow(block, last);
      if (block.totals) {
        block.cut += block.totals.cut;
        settle(context, last.cells);
      } else addBody(context, block, last);
    }
  }
  context.blocks.push(block);
}

/** The Excel tables that can be trusted: a sound range, none overlapping an earlier one. */
function declaredBlocks(context, tables) {
  const found = [];
  for (const table of tables) {
    const sound = table.top <= table.bottom && table.left <= table.right;
    const overlaps =
      sound &&
      found.some(
        ({ declared: other }) =>
          table.top <= other.bottom &&
          table.bottom >= other.top &&
          table.left <= other.right &&
          table.right >= other.left,
      );
    if (!sound || overlaps) {
      context.refused.push(table);
      continue;
    }
    if (found.length >= T.tablesPerSheet) {
      context.unlisted += 1;
      continue;
    }
    const block = newBlock(table.left, table.right, table.top);
    block.declared = table;
    block.decided = true;
    block.header = {
      row: table.headerRows > 0 ? table.top : null,
      cells: new Map(),
    };
    const width = table.right - table.left + 1;
    for (let at = 0; at < Math.min(width, TABLE_LIMITS.columns); at += 1) {
      block.header.cells.set(
        table.left + at,
        plainText(table.columns[at]?.name),
      );
      columnOf(context, block, table.left + at);
    }
    for (let at = TABLE_LIMITS.columns; at < Math.min(width, 16_384); at += 1)
      block.dropped.add(table.left + at);
    found.push(block);
  }
  return found.sort((a, b) => a.left - b.left || a.top - b.top);
}

function declaredRow(context, block, row) {
  const table = block.declared;
  block.bottom = row.row;
  if (row.row < table.top + table.headerRows) {
    // The headings are the table's own names; a second heading row is nowhere.
    if (row.row === table.top)
      settle(
        context,
        row.cells.filter(
          (cell) =>
            block.dropped.has(cell.column) ||
            table.columns[cell.column - table.left]?.name,
        ),
      );
    return;
  }
  if (table.totalsRows > 0 && row.row > table.bottom - table.totalsRows) {
    block.totals ??= { row: row.row, label: null, columns: [] };
    for (const cell of row.cells) {
      const kind =
        table.columns[cell.column - table.left]?.totalsFunction ?? null;
      // Typed words under a totals function are no total: they are a label or listed.
      const adds = cell.formula || cell.type === "number";
      if (kind && kind !== "none" && adds)
        block.totals.columns.push({
          column: cell.column,
          kind,
          formula: cell.formula?.text ?? null,
          saved: typeof cell.value === "number" ? cell.value : null,
        });
      else if (isBlank(cell)) continue;
      else if (cell.type === "text" && block.totals.label === null) {
        block.totals.label = plainText(cell.value);
        if (tooLong(cell.value, TABLE_LIMITS.label)) block.cut += 1;
      } else {
        // An Excel totals row is no data row, so what else it holds is listed.
        block.extras.count += 1;
        if (block.extras.refs.length < 10)
          block.extras.refs.push(cellName(cell.row, cell.column));
      }
    }
    settle(context, row.cells);
    return;
  }
  if (row.cells.some((cell) => !isBlank(cell))) wait(context, block, row);
}

/** Takes the cells of Excel tables out of a row; they belong to nothing else. */
function takeDeclared(context, row, cells) {
  // Those that cover a row never overlap, so they stand side by side, left to right.
  const active = context.declared.filter(
    ({ declared }) => row >= declared.top && row <= declared.bottom,
  );
  if (!active.length) return cells;
  const loose = [];
  const own = active.map(() => []);
  let at = 0;
  for (const cell of cells) {
    while (at < active.length && active[at].declared.right < cell.column)
      at += 1;
    if (at < active.length && cell.column >= active[at].declared.left)
      own[at].push(cell);
    else loose.push(cell);
  }
  active.forEach((block, index) => {
    if (own[index].length)
      declaredRow(context, block, { row, cells: own[index] });
  });
  return loose;
}

function addRow(context, row, cells) {
  const loose = takeDeclared(context, row, cells);
  const runs = [];
  for (const cell of loose) {
    if (isBlank(cell)) continue;
    const last = runs.at(-1);
    if (last && cell.column === last.right + 1) last.right = cell.column;
    else runs.push({ run: true, left: cell.column, right: cell.column });
  }
  const open = [];
  for (const block of context.open)
    if (block.bottom >= row - 1) open.push(block);
    else close(context, block);
  context.open = open;
  if (!runs.length) return;
  // Open blocks and this row's runs that touch or stand beside each other are one.
  const items = [...open, ...runs].sort((a, b) => a.left - b.left);
  const groups = [];
  for (const item of items) {
    const group = groups.at(-1);
    if (group && item.left <= group.right + 1) {
      group.items.push(item);
      group.right = Math.max(group.right, item.right);
    } else groups.push({ right: item.right, items: [item] });
  }
  const next = [];
  let at = 0;
  for (const { items: group } of groups) {
    const blocks = group.filter((item) => !item.run);
    const found = group.filter((item) => item.run);
    if (!found.length) {
      next.push(...blocks);
      continue;
    }
    const left = found[0].left;
    const right = found.reduce((most, run) => Math.max(most, run.right), left);
    let block = blocks[0];
    if (!block) {
      block = newBlock(left, right, row);
      if (context.live >= T.blocksPerSheet) block.skip = true;
      else context.live += 1;
    }
    for (const other of blocks.slice(1)) block = absorb(context, block, other);
    block.left = Math.min(block.left, left);
    block.right = Math.max(block.right, right);
    block.bottom = row;
    // Empty text, and formulas without a value, go with the block around them.
    while (at < loose.length && loose[at].column < block.left) at += 1;
    const own = [];
    for (; at < loose.length && loose[at].column <= block.right; at += 1)
      own.push(loose[at]);
    // A block past the limit is not read; the entry that counts such blocks covers it.
    if (block.skip) settle(context, own);
    else if (block.decided) wait(context, block, { row, cells: own });
    else {
      block.head.push({ row, cells: own });
      if (block.head.length >= T.headRows) decide(context, block);
    }
    next.push(block);
  }
  context.open = next;
}

/** Cells in column order, one a place: a file may write them otherwise. */
function ordered(cells) {
  for (let at = 1; at < cells.length; at += 1)
    if (cells[at].column <= cells[at - 1].column) {
      const byColumn = new Map();
      for (const cell of cells)
        if (!byColumn.has(cell.column)) byColumn.set(cell.column, cell);
      return [...byColumn.values()].sort((a, b) => a.column - b.column);
    }
  return cells;
}

/**
 * A reader of one sheet. `tables` and `hiddenRows` are the sheet's facts; `listsAt(column)`
 * gives the drop-down lists over a column; `budget.saved` counts saved formula values. `add`
 * takes the reader's row batches; `finish` gives the blocks in reading order, the Excel tables
 * refused, the blocks not read, the rows that came out of order and the filled cells that
 * nothing accounts for (`unplaced`), which should be none.
 */
export function sheetRegions({ tables, hiddenRows, listsAt, budget }) {
  const context = {
    listsAt,
    budget,
    hidden: new Set(hiddenRows),
    sortedHidden: [...new Set(hiddenRows)].sort((a, b) => a - b),
    open: [],
    blocks: [],
    refused: [],
    /** Excel tables past the sheet's limit, and blocks read or being read. */
    unlisted: 0,
    live: 0,
    unread: 0,
    disordered: 0,
    last: -1,
    /**
     * Filled cells not yet placed: only those waiting in a block's first rows or last row,
     * so no larger than what is held anyway, and at the end those that were lost.
     */
    unplaced: new Set(),
  };
  context.declared = declaredBlocks(context, tables);
  return {
    add(rows) {
      for (const { row, cells } of rows) {
        if (!cells.length) continue;
        if (row <= context.last) {
          context.disordered += 1;
          continue;
        }
        context.last = row;
        for (const cell of cells)
          if (!isBlank(cell)) context.unplaced.add(cell);
        addRow(context, row, ordered(cells));
      }
    },
    finish() {
      for (const block of context.open) close(context, block);
      context.open = [];
      for (const block of context.declared) {
        close(context, block);
        block.bottom = block.declared.bottom;
      }
      let first = null;
      for (const cell of context.unplaced)
        if (
          !first ||
          cell.row < first.row ||
          (cell.row === first.row && cell.column < first.column)
        )
          first = cell;
      return {
        unplaced: { count: context.unplaced.size, first },
        blocks: [...context.declared, ...context.blocks].sort(
          (a, b) => a.top - b.top || a.left - b.left,
        ),
        refused: context.refused,
        unlisted: context.unlisted,
        unread: context.unread,
        disordered: context.disordered,
      };
    },
  };
}

/** Every number of the block is added up from elsewhere: a summary, not a table. */
export function isSummary(block) {
  if (block.declared || block.prose) return false;
  let addsUp = false;
  let typed = 0;
  for (const column of block.columns.values()) {
    if (isFormulaColumn(column)) addsUp ||= column.formula.addsUp;
    else if (column.numbers) return false;
    else typed += 1;
  }
  return addsUp && typed <= 1;
}
