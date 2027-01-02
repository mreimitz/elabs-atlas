/**
 * DG-592: what each part of an Excel workbook is and what table it would become. The workbook is
 * read sheet by sheet in batches, so no cell is held: once for each sheet's facts (tables,
 * drop-down lists, hidden rows, which the file writes after the cells), once for the cells the
 * lists name, and once for the regions. The result is plain JSON, the same for the same file.
 * Every text of the file is data. Formulas are reported here and translated in formulas.mjs. Pure.
 */
import { TABLE_LIMITS } from "../table-schema.mjs";
import { openWorkbook } from "../xlsx/read-workbook.mjs";
import { cellName, columnLetters } from "../xlsx/ranges.mjs";
import {
  cellText,
  columnKey,
  COLUMN_THRESHOLDS,
  finishColumn,
  isBlank,
  plainText,
  unique,
} from "./columns.mjs";
import { isSummary, sheetRegions } from "./regions.mjs";
import {
  asChoices,
  colourRules,
  listSource,
  namesByKey,
  RULE_THRESHOLDS,
  sheetPrefix,
} from "./rules.mjs";

export { importValue } from "./columns.mjs";

export const ANALYSIS_LIMITS = Object.freeze({
  /** Entries of the "not brought in" list; the last one says how many more there are. */
  entries: 500,
  /** Comments, notes and charts kept. */
  items: 1000,
  /** Added-up blocks, and titles, notes, summaries and lists shown on the sheets. */
  summaries: 100,
  /** Defined names kept for the formulas that read them. */
  names: 10_000,
  regions: 1000,
  /** Series of one chart. */
  series: 50,
  /** Ranges of drop-down lists read on one sheet. */
  listRanges: 2000,
});

const BATCH = 1000;

/** The list of what is not brought in, and no longer than a person can read. */
function ledger() {
  const entries = [];
  /** What was cut, with its count: kept even when the list is full. */
  const cuts = [];
  let more = 0;
  const entry = (code, what, why, sheet = null, ref = null) => ({
    code,
    sheet,
    ref,
    what: plainText(what, 300),
    why: why.replace(/\.$/, ""),
  });
  return {
    add(...given) {
      if (entries.length >= ANALYSIS_LIMITS.entries) more += 1;
      else entries.push(entry(...given));
    },
    cut(...given) {
      if (cuts.length >= ANALYSIS_LIMITS.entries / 2) more += 1;
      else cuts.push(entry(...given));
    },
    done() {
      let room = ANALYSIS_LIMITS.entries - cuts.length;
      if (more || entries.length > room) room -= 1;
      more += Math.max(0, entries.length - room);
      const found = [...entries.slice(0, room), ...cuts];
      if (more)
        found.push(
          entry("more", `${more} more`, "The list is too long to show in full"),
        );
      return found;
    },
  };
}

const rangeName = (top, left, bottom, right) =>
  top === bottom && left === right
    ? cellName(top, left)
    : `${cellName(top, left)}:${cellName(bottom, right)}`;

const normal = (range) => ({
  top: Math.min(range.top, range.bottom),
  bottom: Math.max(range.top, range.bottom),
  left: Math.min(range.left, range.right),
  right: Math.max(range.left, range.right),
});
const overlap = (a, b) =>
  a.top <= b.bottom &&
  a.bottom >= b.top &&
  a.left <= b.right &&
  a.right >= b.left;

/** Where each sheet's drop-down lists come from. */
function findLists(book, facts, left) {
  const names = namesByKey(book.names);
  const sources = new Map();
  const uses = facts.map(() => []);
  facts.forEach((sheet, index) => {
    if (!sheet) return;
    const rules = sheet.validations;
    const unread = rules.length - RULE_THRESHOLDS.rulesPerSheet;
    if (unread > 0)
      left.cut(
        "input-rules",
        `${unread} input rules of ${sheet.name}`,
        "Only the first 1,000 of a sheet are read.",
        sheet.name,
      );
    let room = ANALYSIS_LIMITS.listRanges;
    let past = 0;
    for (const rule of rules.slice(0, RULE_THRESHOLDS.rulesPerSheet)) {
      const ranges = rule.ranges
        .slice(0, RULE_THRESHOLDS.rangesPerRule)
        .map(normal);
      if (!ranges.length) continue;
      const ref = rangeName(
        ranges[0].top,
        ranges[0].left,
        ranges[0].bottom,
        ranges[0].right,
      );
      if (rule.ranges.length > ranges.length)
        left.add(
          "input-rules",
          `Input rule on ${sheet.name}!${ref}`,
          "Only the first 20 ranges of a rule are read.",
          sheet.name,
          ref,
        );
      const refuse = (code, why) =>
        left.add(
          code,
          `Input rule on ${sheet.name}!${ref}`,
          why,
          sheet.name,
          ref,
        );
      if (rule.type !== "list") {
        if (rule.type !== "none")
          refuse(
            "input-rule",
            "Atlas checks values by the column's type, not by Excel's input rules.",
          );
        continue;
      }
      let source;
      if (rule.values) source = { key: null, values: rule.values };
      else {
        const area = listSource(
          rule.source ?? rule.formula1 ?? "",
          index,
          book.sheets,
          names,
        );
        if (area.reason) {
          refuse("drop-down", area.reason);
          continue;
        }
        source = sources.get(area.ref);
        if (!source) {
          if (sources.size >= RULE_THRESHOLDS.listSources) {
            refuse("drop-down", "The workbook has too many different lists.");
            continue;
          }
          sources.set(
            area.ref,
            (source = {
              key: area.ref,
              area,
              seen: new Set(),
              folded: new Set(),
              /** Cells that repeat a choice already read. */
              repeats: 0,
              /** Cells that differ from a choice only in capital letters. */
              variants: 0,
              usedBy: [],
            }),
          );
        }
      }
      const taken = ranges.slice(0, room);
      room -= taken.length;
      past += ranges.length - taken.length;
      uses[index].push({ ranges: taken, source, ref });
    }
    if (past)
      left.cut(
        "drop-down",
        `${past} ranges of drop-down lists on ${sheet.name}`,
        "Only the first 2,000 ranges of a sheet are read.",
        sheet.name,
      );
  });
  return { sources: [...sources.values()], uses };
}

/** The values in the cells the lists name. */
async function readLists(book, sources) {
  const bySheet = new Map();
  for (const source of sources) {
    const list = bySheet.get(source.area.sheet) ?? [];
    list.push(source);
    bySheet.set(source.area.sheet, list);
  }
  for (const [sheet, own] of bySheet) {
    const result = await book.readSheet(sheet, {
      batchRows: BATCH,
      onRows(rows) {
        for (const { row, cells } of rows)
          for (const source of own) {
            const { top, bottom, left, right } = source.area;
            if (row < top || row > bottom) continue;
            for (const cell of cells) {
              if (cell.column < left || cell.column > right || isBlank(cell))
                continue;
              const text = cellText(cell).trim();
              const folded = text.toLowerCase();
              if (source.folded.has(folded)) {
                source.repeats += 1;
                if (!source.seen.has(text)) source.variants += 1;
              } else if (source.folded.size <= TABLE_LIMITS.options) {
                // One more than the format holds is enough to refuse the list.
                source.folded.add(folded);
                source.seen.add(text);
              }
            }
          }
      },
    });
    if (result.error) return result.error;
  }
  return null;
}

/** The lists over a sheet's columns, their choices checked. */
function listsOf(uses, sheet, left, crowded) {
  const usable = [];
  for (const use of uses) {
    const { source } = use;
    source.choices ??= asChoices(source.values);
    if (source.choices.reason) {
      left.add(
        "drop-down",
        `Drop-down list on ${sheet.name}!${use.ref}`,
        source.choices.reason,
        sheet.name,
        use.ref,
      );
      continue;
    }
    for (const range of use.ranges)
      usable.push({ ...range, values: source.choices.values, source });
  }
  // A column is asked for once a block; the ranges are gone through once a column.
  const known = new Map();
  return (column) => {
    let found = known.get(column);
    if (found) return found;
    found = [];
    for (const item of usable) {
      if (column < item.left || column > item.right) continue;
      if (found.length >= COLUMN_THRESHOLDS.listsPerColumn) {
        crowded.add(column);
        break;
      }
      found.push(item);
    }
    known.set(column, found);
    return found;
  };
}

/**
 * A block is a list only when each of its columns is the source of a usable drop-down that
 * holds every filled cell of it; otherwise its values would be nowhere, so it is a table.
 */
function listsFed(block, sheetIndex, sources, hidden) {
  if (block.declared || (block.columns.size !== 1 && !hidden)) return null;
  if (block.totals || block.dropped.size) return null;
  const fed = new Set();
  for (const column of block.columns.values()) {
    const source = sources.find(
      ({ area, choices }) =>
        choices.values &&
        area.sheet === sheetIndex &&
        column.column >= area.left &&
        column.column <= area.right &&
        area.top <= (column.firstFilled ?? block.bottom) &&
        area.bottom >= (column.lastFilled ?? block.top),
    );
    if (!source) return null;
    fed.add(source);
  }
  return fed.size ? [...fed] : null;
}

const sentenceOf = (text) => (/[.!?:…]$/.test(text) ? text : `${text}.`);
const about = (lines) =>
  plainText(
    lines
      .filter((line) => line.text)
      .map((line) => sentenceOf(line.text))
      .join(" "),
    TABLE_LIMITS.about,
  );

/** "Projects" is a list of projects. */
function singular(title) {
  // "Suppliers 2" holds suppliers too.
  const lower = title.toLowerCase().replace(/ \d{1,3}$/, "");
  if (/[^aeiou]ies$/.test(lower)) return `${lower.slice(0, -3)}y`;
  if (/[^su]s$/.test(lower)) return lower.slice(0, -1);
  return lower;
}

const lettersOnly = (n) => {
  let text = "";
  for (let rest = n; rest >= 0; rest = Math.floor(rest / 26) - 1)
    text = String.fromCharCode(97 + (rest % 26)) + text;
  return text;
};

const COLUMN_NOTES = new Map([
  [
    "mixed-units",
    "Its numbers carry different units, so the column is brought in without one.",
  ],
  [
    "mixed-percent",
    "Some of its numbers are percentages and some are not, so it has no unit and the percentages are 100 times smaller than Excel shows: 25 % is brought in as 0.25.",
  ],
  [
    "list-cover",
    "Its drop-down list covers less than half of the rows, so the column is not a choice.",
  ],
  [
    "several-lists",
    "It has several drop-down lists; its choices are those of one of them.",
  ],
  [
    "long-text",
    "Text over 10,000 characters is longer than a cell of a table can hold.",
  ],
]);

/** The columns of a block as the result says them. */
function columnsOf(block, sheet, left) {
  const takenLabels = new Set();
  const labelCounts = new Map();
  const takenKeys = new Set();
  const keyCounts = new Map();
  const hidden = new Set(sheet.hiddenColumns);
  const rows = { first: block.bodyFirst, last: block.bodyLast };
  return [...block.columns.values()]
    .sort((a, b) => a.column - b.column)
    .map((column) => {
      const notes = [];
      const facts = finishColumn(column, rows, notes);
      const named = block.header?.cells.get(column.column);
      const label = unique(
        named || `Column ${facts.letter}`,
        takenLabels,
        labelCounts,
      );
      const key = columnKey(label, takenKeys, keyCounts);
      for (const { code } of notes)
        left.add(
          code,
          `Column “${label}” in ${sheet.name}`,
          COLUMN_NOTES.get(code),
          sheet.name,
          facts.letter,
        );
      return { key, label, hidden: hidden.has(column.column), ...facts };
    });
}

/** The colour rules of a table, in the order Excel tries them. */
function coloursOf(table, block, sheet, book, options, left) {
  if (block.bodyFirst === null) return [];
  const found = [];
  const formats = sheet.conditionalFormats
    .slice(0, RULE_THRESHOLDS.rulesPerSheet)
    .map((format, at) => ({ format, at }))
    .sort((a, b) => a.format.priority - b.format.priority || a.at - b.at);
  const target = {
    first: block.bodyFirst,
    last: block.bodyLast,
    columns: table.columns,
  };
  for (const { format, at } of formats) {
    const made = colourRules(format, target, {
      palette: options.palette,
      date1904: book.date1904,
    });
    if (!made) continue;
    sheet.used.add(at);
    let why = made.reason;
    if (!why && found.length + made.rules.length > TABLE_LIMITS.colours)
      why = "A table takes five colour rules.";
    if (why)
      left.add(
        "colour-rule",
        `Colour rule on ${sheet.name}!${made.ref}`,
        why,
        sheet.name,
        made.ref,
      );
    else
      found.push(
        ...made.rules.map((rule) => ({
          ...rule,
          range: made.ref,
          priority: format.priority,
        })),
      );
  }
  return found;
}

function totalsOf(block, columns) {
  if (!block.totals) return null;
  const byColumn = new Map(columns.map((column) => [column.column, column]));
  return {
    row: block.totals.row,
    label: block.totals.label,
    columns: block.totals.columns
      .filter((total) => byColumn.has(total.column))
      .map((total) => {
        const column = byColumn.get(total.column);
        return {
          key: column.key,
          kind: total.kind,
          formula: total.formula,
          saved: total.saved,
          // The table format sums and averages numbers only.
          supported:
            column.type === "number" &&
            (total.kind === "sum" || total.kind === "average"),
        };
      }),
  };
}

/** The first and last column of a block's header. */
function headerSpan(block) {
  const columns = [...(block.header?.cells.keys() ?? [])];
  return columns.length
    ? { first: Math.min(...columns), last: Math.max(...columns) }
    : { first: block.left, last: block.right };
}

/**
 * The lines of a table's own block that describe it: those that start no further right than its
 * header ends. Words a column brought that joined from the side are neither title nor
 * description.
 */
function ownLines(block) {
  const { first, last } = headerSpan(block);
  return block.lines.filter(
    (line) => line.left <= last && !(line.joined && line.left > first),
  );
}

/**
 * The one table a line of a text block describes, or none. It is a table below the line whose
 * header ends at or right of where the line starts: the first in reading order, unless the line
 * starts in the columns of a table beside that one. With several tables below, a line over the
 * columns of none of them has no clear owner and describes none. `tables` is in reading order,
 * `ends` the last header column of each.
 */
function describedBy(line, tables, ends) {
  const under = tables.filter((block) => block.top > line.row);
  const over = (block) => line.left >= block.left && line.left <= block.right;
  if (under.length > 1 && !under.some(over)) return undefined;
  const below = under.filter((block) => line.left <= ends.get(block));
  const [next] = below;
  const beside = below.find(
    (block) =>
      (block.left > next.right || block.right < next.left) && over(block),
  );
  return beside ?? next;
}

function tableTitle(block, sheet, several) {
  const own = block.declared?.displayName;
  if (several && own && !/^(table|tabelle|tableau)_?\d*$/i.test(own))
    return plainText(own);
  const above = several && ownLines(block).at(-1)?.text;
  if (above && above.length <= 60) return above;
  return plainText(sheet.name) || "Table";
}

/** The cells of an Excel totals row that are neither a total nor its label. */
function listExtras(block, where, sheet, left) {
  const { count, refs } = block.extras;
  if (!count) return;
  left.add(
    "totals-row",
    `Cells ${refs.join(", ")}${count > refs.length ? ` and ${count - refs.length} more` : ""} in the totals row of ${where}`,
    "A totals row holds totals and one label.",
    sheet.name,
    refs[0],
  );
}

/** The regions, tables and the rest of one sheet, added to the result. */
function sheetResult(found, sheet, context) {
  const { result, left, book, options, sources, over } = context;
  const regions = [];
  const kinds = new Set();
  const region = (kind, range, more) => regions.push({ kind, range, ...more });
  /** A title, note, summary or list: a workbook shows only so many. */
  const part = (kind, range, more) => {
    kinds.add(kind);
    if (context.parts >= ANALYSIS_LIMITS.regions) over.parts += 1;
    else {
      context.parts += 1;
      region(kind, range, more);
    }
  };
  let moreCells = 0;
  let shortened = 0;
  const textRegion = (line, top) => {
    const range = rangeName(line.row, line.left, line.row, line.right);
    const kind = top ? "title" : "note";
    moreCells += line.more;
    shortened += line.cut;
    part(kind, range, {
      text: line.text,
      ...(line.others.length ? { cells: line.others } : {}),
    });
    if (kind !== "note") return;
    if (result.notes.length >= ANALYSIS_LIMITS.items) over.notes += 1;
    else
      result.notes.push({
        sheet: sheet.name,
        ref: range,
        text: line.text,
        cells: line.others,
        table: null,
      });
  };

  const pivots = sheet.pivotTables
    .filter((pivot) => pivot.location)
    .map((pivot) => normal(pivot.location));
  const blocks = [];
  for (const block of found.blocks) {
    if (block.prose) blocks.push({ block, kind: "text" });
    else {
      const fed = listsFed(block, sheet.index, sources, sheet.hidden);
      const summary =
        !fed &&
        (isSummary(block) || pivots.some((pivot) => overlap(pivot, block)));
      blocks.push({
        block,
        fed,
        kind: fed ? "list" : summary ? "summary" : "table",
      });
    }
  }
  const data = blocks
    .filter((item) => item.kind === "table")
    .map((item) => item.block);
  const several = data.length > 1;
  /** The lines of the text blocks over each table, each given to one at most. */
  const above = new Map(data.map((block) => [block, []]));
  const ends = new Map(data.map((block) => [block, headerSpan(block).last]));
  for (const { block, kind } of blocks)
    if (kind === "text")
      for (const line of block.prose)
        above.get(describedBy(line, data, ends))?.push(line);
  let firstLine = true;
  let tables = 0;
  for (const { block, kind, fed } of blocks) {
    const range = rangeName(block.top, block.left, block.bottom, block.right);
    shortened += block.cut;
    if (kind === "text") {
      for (const line of block.prose) {
        textRegion(line, firstLine && line.row === found.firstRow);
        firstLine = false;
      }
      continue;
    }
    for (const line of block.lines) {
      textRegion(line, firstLine && line.row === found.firstRow);
      firstLine = false;
    }
    firstLine = false;
    const columns = columnsOf(block, sheet, left);
    // Added-up blocks are cut to the same width as tables.
    if (block.dropped.size)
      left.add(
        "columns",
        `${block.dropped.size} columns of ${sheet.name}!${range}`,
        "A table takes 200 columns.",
        sheet.name,
        range,
      );
    if (kind === "list") {
      // The heading is not one of the choices, so the region says it.
      const heading = [...(block.header?.cells.values() ?? [])].join(" · ");
      part("list", range, heading ? { text: heading } : {});
      for (const source of fed) source.listed = true;
      continue;
    }
    if (kind === "summary") {
      listExtras(block, `${sheet.name}!${range}`, sheet, left);
      part("summary", range, {});
      if (result.summaries.length >= ANALYSIS_LIMITS.summaries) {
        over.summaries += 1;
        continue;
      }
      result.summaries.push({
        id: `${sheet.index}:${range}`,
        sheet: sheet.name,
        sheetIndex: sheet.index,
        range,
        title: tableTitle(block, sheet, blocks.length > 1),
        columns,
        totals: totalsOf(block, columns),
      });
      continue;
    }
    if (result.tables.length >= TABLE_LIMITS.tablesPerWorkbook) {
      left.add(
        "table",
        `Table on ${sheet.name}!${range}`,
        "A workbook takes twenty tables.",
        sheet.name,
        range,
      );
      continue;
    }
    tables += 1;
    const title = unique(
      tableTitle(block, sheet, several),
      context.titles,
      context.titleCounts,
    );
    const headerRow = block.header?.row ?? null;
    const table = {
      key: lettersOnly(result.tables.length),
      id: `${sheet.index}:${range}`,
      sheet: sheet.name,
      sheetIndex: sheet.index,
      hidden: sheet.hidden,
      range,
      title,
      one: singular(title),
      about: about([...above.get(block), ...ownLines(block)]),
      declared: block.declared ? plainText(block.declared.displayName) : null,
      headerRow,
      rows: {
        first: block.bodyFirst,
        last: block.bodyLast,
        count: block.bodyRows,
        hidden: block.hiddenRows,
      },
      columns,
      totals: null,
      colours: [],
    };
    table.totals = totalsOf(block, columns);
    table.colours = coloursOf(table, block, sheet, book, options, left);
    for (const column of columns) {
      for (const list of block.columns.get(column.column).lists)
        if (column.type === "choice")
          list.source.usedBy?.push({ table: table.key, column: column.key });
      if (column.hidden)
        left.add(
          "hidden-column",
          `Column “${column.label}” in ${sheet.name}, hidden in Excel`,
          "Brought in, hidden in the view.",
          sheet.name,
          column.letter,
        );
    }
    listExtras(block, title, sheet, left);
    for (const total of table.totals?.columns ?? [])
      if (!total.supported)
        left.add(
          "total",
          `A total in ${title}`,
          "A table adds or averages number columns only.",
          sheet.name,
          range,
        );
    if (block.hiddenRows)
      left.add(
        "hidden-rows",
        `${block.hiddenRows} hidden rows in ${sheet.name}`,
        "Brought in like every other row.",
        sheet.name,
      );
    if (headerRow !== null)
      region(
        "header",
        rangeName(headerRow, block.left, headerRow, block.right),
        {
          table: table.key,
        },
      );
    region("table", range, { table: table.key });
    if (table.totals)
      region(
        "totals",
        rangeName(table.totals.row, block.left, table.totals.row, block.right),
        { table: table.key },
      );
    result.tables.push(table);
  }
  if (moreCells)
    left.cut(
      "text-cells",
      `${moreCells} cells beside titles and notes on ${sheet.name}`,
      "Only the first 20 of a row are kept.",
      sheet.name,
    );
  if (shortened)
    left.cut(
      "long-text",
      `${shortened} headings, titles, notes or total labels on ${sheet.name}`,
      "They are too long and are shortened.",
      sheet.name,
    );
  return { regions, tables, kinds };
}

/** Comments, pictures and the rest a sheet holds beside its cells. */
function besides(sheet, context) {
  const { result, left, over } = context;
  const { name } = sheet;
  for (const comment of sheet.comments) {
    if (result.comments.length >= ANALYSIS_LIMITS.items) {
      over.comments += 1;
      continue;
    }
    if (comment.text.length > TABLE_LIMITS.cellCharacters)
      over.longComments += 1;
    const table = result.tables.find(
      (item) =>
        item.sheetIndex === sheet.index &&
        item.rows.first !== null &&
        comment.row >= item.rows.first &&
        comment.row <= item.rows.last &&
        item.columns.some((column) => column.column === comment.column),
    );
    result.comments.push({
      sheet: name,
      ref: comment.ref,
      table: table?.key ?? null,
      row: table ? comment.row : null,
      author: comment.author === null ? null : plainText(comment.author),
      text: comment.text.slice(0, TABLE_LIMITS.cellCharacters),
    });
    left.add(
      "comment",
      `Comment on ${name}!${comment.ref}`,
      "Atlas does not bring in comments; they stay in your Excel file.",
      name,
      comment.ref,
    );
  }
  for (const chart of sheet.charts) {
    if (result.charts.length >= ANALYSIS_LIMITS.items) {
      over.charts += 1;
      continue;
    }
    over.series += Math.max(0, chart.series.length - ANALYSIS_LIMITS.series);
    result.charts.push({
      sheet: name,
      sheetIndex: sheet.index,
      name: plainText(chart.name),
      title: chart.title === null ? null : plainText(chart.title ?? ""),
      types: chart.types,
      series: chart.series.slice(0, ANALYSIS_LIMITS.series),
    });
    left.add(
      "chart",
      `Chart “${chart.title || chart.name || ""}” on ${name}`,
      "Atlas does not bring in charts; it stays in your Excel file.",
      name,
    );
  }
  for (const pivot of sheet.pivotTables)
    left.add(
      "pivot",
      `Pivot table “${pivot.name ?? ""}” on ${name}`,
      "Atlas does not bring pivot tables in; a grouped view shows the same.",
      name,
    );
  for (const image of sheet.images)
    left.add(
      "picture",
      `Picture “${image.name ?? ""}” on ${name}`,
      "A table holds no pictures laid over its cells.",
      name,
    );
  for (const shape of sheet.shapes)
    left.add(
      "shape",
      `Drawing “${shape.text || shape.name || ""}” on ${name}`,
      "A table holds no drawings.",
      name,
    );
  if (sheet.hyperlinks.length)
    left.add(
      "links",
      `${sheet.hyperlinks.length} links on ${name}`,
      "The text of the cell is brought in, the link is not.",
      name,
    );
  const unread =
    sheet.conditionalFormats.length - RULE_THRESHOLDS.rulesPerSheet;
  if (unread > 0)
    left.cut(
      "colour-rule",
      `${unread} colour rules of ${name}`,
      "Only the first 1,000 of a sheet are read.",
      name,
    );
  sheet.conditionalFormats.forEach((format, at) => {
    if (sheet.used.has(at) || at >= RULE_THRESHOLDS.rulesPerSheet) return;
    left.add(
      "colour-rule",
      `Colour rule on ${name}`,
      "It colours cells outside the tables.",
      name,
    );
  });
}

/** Merged cells that hold more than a title. */
function merged(sheet, regions, left) {
  const texts = regions.filter((r) => r.kind === "title" || r.kind === "note");
  const rows = new Set(texts.map((r) => Number(/\d+/.exec(r.range)[0]) - 1));
  const own = sheet.merged
    .map(normal)
    .filter((range) => !(range.top === range.bottom && rows.has(range.top)));
  if (!own.length) return;
  const ref = rangeName(own[0].top, own[0].left, own[0].bottom, own[0].right);
  left.add(
    "merged",
    own.length === 1
      ? `Merged cells ${sheet.name}!${ref}`
      : `${own.length} merged ranges on ${sheet.name}, the first at ${ref}`,
    "A table has no merged cells; the value stays in the first one.",
    sheet.name,
    ref,
  );
}

/** What the workbook holds that no sheet does. */
function wholeBook(book, facts, left) {
  if (book.macros.length)
    left.add(
      "macros",
      book.macros.length === 1 ? "The macro module" : "The macros",
      "Atlas never runs code from a file.",
    );
  for (const link of book.externalLinks)
    left.add(
      "external-link",
      `Link to “${link.target ?? "another file"}”`,
      "Atlas reads one file; the saved values are kept.",
    );
  if (book.connections)
    left.add(
      "connections",
      "Data connections",
      "Atlas fetches nothing for a file.",
    );
  if (book.embedded.length)
    left.add(
      "embedded",
      `${book.embedded.length} embedded files`,
      "Atlas does not open files inside a file.",
    );
  if (
    facts.some((sheet) => sheet?.printSetup) ||
    book.names.some((item) => String(item.name).startsWith("_xlnm.Print"))
  )
    left.add(
      "print",
      "Print area and page layout",
      "Atlas lays pages out itself.",
    );
  const named = book.names.filter(
    (item) => !item.hidden && !String(item.name).startsWith("_xlnm."),
  );
  if (named.length)
    left.add(
      "names",
      `${named.length} named ranges, such as “${named[0].name}”`,
      "Atlas names columns instead of ranges.",
    );
}

/** "budget-2027.xlsx" is "Budget 2027". */
function workbookName(fileName, tables) {
  const stem = plainText(
    String(fileName ?? "")
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[-_]+/g, " "),
  );
  if (stem) return stem[0].toUpperCase() + stem.slice(1);
  return tables[0]?.title ?? "Workbook";
}

function becomes(head, kinds, tables) {
  if (head.kind === "chartsheet") return "chart";
  if (tables) return tables > 1 ? "tables" : "table";
  if (kinds.has("summary")) return "added-up";
  if (kinds.has("list")) return "choices";
  return kinds.has("title") || kinds.has("note") ? "text" : "nothing";
}

/** What the whole workbook had too much of. */
const OVER = [
  ["notes", "notes", "Only the first 1,000 notes are kept."],
  ["parts", "titles, notes and blocks", "Only the first 1,000 are shown."],
  ["summaries", "added-up blocks", "Only the first 100 are kept."],
  ["comments", "comments", "Only the first 1,000 comments are listed."],
  [
    "longComments",
    "long comments",
    "A comment is shortened to 10,000 characters in this list.",
  ],
  ["charts", "charts", "Only the first 1,000 charts are listed."],
  ["series", "chart series", "Only the first 50 series of a chart are listed."],
];

const failed = (error) => ({
  error,
  name: null,
  sheets: [],
  tables: [],
  summaries: [],
  lists: [],
  notes: [],
  comments: [],
  charts: [],
  notBroughtIn: [],
  date1904: false,
  names: [],
});

/**
 * The plan for a workbook's bytes; see the module comment and `index.d.mts`. `options`:
 * `fileName` for the workbook's name, `palette` (the theme's chart colours) for colour rules,
 * `limits` for the reader, `open` to read the file another way (tests).
 */
export async function analyseWorkbook(bytes, options = {}) {
  const book = await (options.open ?? openWorkbook)(bytes, options.limits);
  if (book.error) return failed(book.error);
  const facts = [];
  for (const head of book.sheets) {
    const read = await book.readSheet(head.index, { batchRows: BATCH });
    if (read.error) return failed(read.error);
    facts.push(read.sheet);
  }
  const left = ledger();
  const { sources, uses } = findLists(book, facts, left);
  const listError = await readLists(book, sources);
  if (listError) return failed(listError);
  // Settled before any block is classed: the sheet that uses a list may come after it.
  for (const source of sources) {
    source.choices = asChoices(source.seen);
    if (source.variants)
      left.cut(
        "drop-down",
        `${source.variants} values of the list ${source.key}`,
        "They differ from a choice only in capital letters, so they are that choice.",
      );
  }

  const result = failed(null);
  // What the formulas need to be read (formulas.mjs): the day count and the workbook's names.
  result.date1904 = Boolean(book.date1904);
  // A longer text cannot be the name of a place or a number.
  result.names = book.names
    .filter(({ formula }) => formula.length <= 1000)
    .slice(0, ANALYSIS_LIMITS.names)
    .map(({ name, formula, sheet, hidden }) => ({
      name,
      formula,
      sheet: sheet ?? null,
      hidden: Boolean(hidden),
    }));
  const context = {
    result,
    left,
    book,
    options,
    sources,
    titles: new Set(),
    titleCounts: new Map(),
    parts: 0,
    over: Object.fromEntries(OVER.map(([key]) => [key, 0])),
  };
  const budget = { saved: 0 };
  for (const head of book.sheets) {
    const sheet = { ...facts[head.index], used: new Set() };
    let found = {
      blocks: [],
      refused: [],
      unlisted: 0,
      unread: 0,
      disordered: 0,
    };
    /** Columns with more drop-down lists than are looked at. */
    const crowded = new Set();
    if (head.kind === "worksheet") {
      const reader = sheetRegions({
        tables: sheet.tables,
        hiddenRows: sheet.hiddenRows,
        listsAt: listsOf(uses[head.index], sheet, left, crowded),
        budget,
      });
      let firstRow = null;
      // Every formula saved without a result, wherever it stands: a count and the first.
      let unsaved = 0;
      let firstUnsaved = null;
      const read = await book.readSheet(head.index, {
        batchRows: BATCH,
        onRows(rows) {
          firstRow ??=
            rows.find((row) => row.cells.some((cell) => !isBlank(cell)))?.row ??
            null;
          for (const row of rows)
            for (const cell of row.cells)
              if (cell.formula && cell.type === "empty") {
                unsaved += 1;
                firstUnsaved ??= cellName(cell.row, cell.column);
              }
          reader.add(rows);
        },
      });
      if (read.error) return failed(read.error);
      found = { ...reader.finish(), firstRow };
      if (unsaved)
        left.cut(
          "unsaved-formulas",
          `${unsaved} formulas saved without a result on ${head.name}, the first at ${firstUnsaved}`,
          "The file holds no value for them, so no saved value is brought in.",
          head.name,
          firstUnsaved,
        );
      // The last word: whatever nothing above accounts for is said, never dropped.
      const { count, first } = found.unplaced;
      if (count)
        left.cut(
          "cells",
          `${count} filled cells on ${head.name}, the first at ${cellName(first.row, first.column)}`,
          "They have no place in the plan, so they are not brought in.",
          head.name,
          cellName(first.row, first.column),
        );
    }
    const { regions, tables, kinds } = sheetResult(found, sheet, context);
    for (const table of found.refused)
      left.add(
        "excel-table",
        `Excel table “${table.displayName}” on ${head.name}`,
        "Its range overlaps another table or cannot be read.",
        head.name,
      );
    if (crowded.size)
      left.cut(
        "drop-down",
        `More than 20 drop-down lists over ${crowded.size} columns of ${head.name}`,
        "Only the first 20 over a column are looked at.",
        head.name,
      );
    if (found.unlisted)
      left.cut(
        "excel-table",
        `${found.unlisted} further Excel tables on ${head.name}`,
        "Only the first 100 Excel tables of a sheet are read.",
        head.name,
      );
    if (found.unread)
      left.cut(
        "blocks",
        `${found.unread} further blocks on ${head.name}`,
        "Only the first 200 blocks of a sheet are read.",
        head.name,
      );
    if (found.disordered)
      left.add(
        "rows",
        `${found.disordered} rows on ${head.name}`,
        "The file holds them out of order.",
        head.name,
      );
    if (head.kind === "other")
      left.add(
        "sheet",
        `Sheet “${head.name}”`,
        "Atlas does not read this kind of sheet.",
        head.name,
      );
    besides(sheet, context);
    merged(sheet, regions, left);
    result.sheets.push({
      index: head.index,
      name: head.name,
      kind: head.kind,
      hidden: head.hidden,
      becomes: becomes(head, kinds, tables),
      hiddenColumns: sheet.hiddenColumns.map(columnLetters),
      regions,
    });
  }
  // A note on a sheet without a table describes the workbook's first table.
  for (const note of result.notes)
    note.table =
      (
        result.tables.find((table) => table.sheet === note.sheet) ??
        result.tables[0]
      )?.key ?? null;
  for (const source of sources) {
    if (!source.choices?.values) continue;
    const { area } = source;
    result.lists.push({
      id: source.key,
      sheet: book.sheets[area.sheet].name,
      range: rangeName(area.top, area.left, area.bottom, area.right),
      prefix: sheetPrefix(book.sheets[area.sheet].name),
      values: [...source.choices.values],
      hidden: book.sheets[area.sheet].hidden,
      usedBy: source.usedBy,
    });
  }
  for (const source of sources)
    if (source.listed && source.repeats)
      left.cut(
        "list-repeats",
        `${source.repeats} repeated rows in the list ${source.key}`,
        "Each value is one choice, so rows with the same value fall together.",
        book.sheets[source.area.sheet].name,
      );
  for (const [key, what, why] of OVER)
    if (context.over[key])
      left.cut(key, `${context.over[key]} further ${what}`, why);
  wholeBook(book, facts, left);
  result.name = workbookName(options.fileName, result.tables);
  result.notBroughtIn = left.done();
  return result;
}
