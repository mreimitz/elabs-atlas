/**
 * DG-592: the Excel formulas of an `analyseWorkbook` plan as Atlas columns. A formula column
 * becomes a formula, a column shown from another table, or a column added up from one; a total
 * becomes the total of its column; a column of an added-up block becomes a column of the table it
 * describes. A formula is written only when Atlas works out the same (excel-expression.mjs);
 * otherwise the saved values stay and the entry says why. The translation is faithful: what is an
 * error in Atlas is not hidden. compare.mjs then holds the result against the saved numbers.
 * Plain JSON in and out, the same for the same plan. The file's words are data. Pure.
 */
import { parse } from "../formula/index.mjs";
import { formulaReads, tableFormulaChecks } from "../table-formula.mjs";
import { TABLE_LIMITS } from "../table-schema.mjs";
import { validateTable } from "../table-source.mjs";
import { shiftFormula } from "../xlsx/formula-text.mjs";
import { cellAt, cellName, rangeOf } from "../xlsx/ranges.mjs";
import { columnKey, unique } from "./columns.mjs";
import { NotTranslated, parseExcelFormula, refuse } from "./excel-formula.mjs";
import { ADDS_UP, atlasFormula, LOOKUPS } from "./excel-expression.mjs";

/** Single cells listed with a formula of their own; the rest are counted. */
export const CELL_ENTRIES_MAX = 500;
const WORDS_MAX = 300;
const PASSES_MAX = 20;
/** Column types whose first column names the rows (`NAME_TYPES`, server/managed/table-links.mjs). */
const NAME_TYPES = new Set(["text", "choice", "number", "date"]);
const CIRCLE =
  "It goes round in a circle, because the result is needed to work out the result.";
const OTHER_FILE = "It reads another file.";

const lower = (text) => String(text).trim().toLowerCase();
/** A reason inside a sentence; one that starts with a table's or column's name stays as it is. */
const lowerFirst = (text) =>
  /^(It|Its|A|An|The|What|Which|One|No) /.test(text)
    ? text.charAt(0).toLowerCase() + text.slice(1)
    : text;
const cut = (text) =>
  text.length > WORDS_MAX ? `${text.slice(0, WORDS_MAX - 1)}…` : text;
const listed = (names) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const kept = (reason, one = false) =>
  `Kept as ${one ? "a value" : "saved values"}: ${lowerFirst(reason)}`.replace(
    /\.$/,
    "",
  );
const isPlace = (node) => ["place", "columns", "name"].includes(node.type);
const isBlankText = (node) => node?.type === "text" && node.value === "";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The one rule of a formula column, `{ text, row }`: the formula of the column's first formula
 * cell, or, when most cells hold another one (the first row is the exception), theirs. `mixed`
 * when most cells follow neither: then no rule speaks for the column.
 */
export function ruleOf(formula) {
  const first = { text: formula.text, row: cellAt(formula.at).row };
  const others = formula.exceptions.cells.filter((cell) => cell.formula);
  // The list of exceptions may have been cut, so the share of formulas in it stands for all.
  const { count, cells } = formula.exceptions;
  const own = (count * others.length) / cells.length;
  if (!others.length || own * 2 <= formula.cells) return first;
  const anchor = Math.max(...others.map((cell) => cellAt(cell.ref).row));
  const groups = new Map();
  for (const cell of others) {
    const { row } = cellAt(cell.ref);
    const moved = shiftFormula(cell.formula, anchor - row, 0);
    const group = groups.get(moved);
    if (group) group.count += 1;
    else groups.set(moved, { count: 1, text: cell.formula, row });
  }
  const [most] = [...groups.values()].sort((a, b) => b.count - a.count);
  return (own * most.count * 2) / others.length > formula.cells
    ? { text: most.text, row: most.row }
    : { ...first, mixed: true };
}

/** The column's rule is the formula of its first formula cell, which the analyser's list goes by. */
const isFirst = ({ text, at }, rule) =>
  rule.text === text && rule.row === cellAt(at).row;
const follows = (cell, rule) =>
  cell.formula === shiftFormula(rule.text, cellAt(cell.ref).row - rule.row, 0);
/** The listed cells of a formula column that do not follow its rule. */
function oddCells({ text, at, exceptions }, rule) {
  if (isFirst({ text, at }, rule)) return exceptions.cells;
  return [{ ref: at, formula: text }, ...exceptions.cells].filter(
    (cell) => !follows(cell, rule),
  );
}
/** How many cells of a formula column follow its rule; null when the list was cut before that is known. */
function followers(formula, rule) {
  const { cells, others, exceptions } = formula;
  if (isFirst(formula, rule)) return cells - others;
  const listed = exceptions.cells.filter((cell) => cell.formula);
  return listed.length < others
    ? null
    : listed.filter((cell) => follows(cell, rule)).length;
}

/** Some place or name of the tree is in another file. */
const usesFile = (node) =>
  Boolean(node.file) ||
  [node.left, node.right, node.operand, ...(node.args ?? [])].some(
    (inner) => inner && usesFile(inner),
  );

/** A table or an added-up block as the formulas see it: its place and its columns. */
function homeOf(item, kind, off) {
  const range = rangeOf(item.range);
  const byIndex = new Map();
  const byLabel = new Map();
  const home = {
    kind,
    key: kind === "table" ? item.key : item.id,
    item,
    title: item.title,
    one: lower(item.one ?? "row"),
    sheetIndex: item.sheetIndex,
    off: kind === "table" && off.has(item.key),
    byIndex,
    byLabel,
    made: new Map(),
    links: new Map(),
    extra: [],
    totals: new Map(),
    /** An added-up block: its columns in the table it describes. */
    target: null,
    mapped: new Map(),
  };
  for (const column of item.columns) {
    const own = { ...column, ref: column.key, home };
    byIndex.set(column.column, own);
    if (!byLabel.has(lower(column.label)))
      byLabel.set(lower(column.label), own);
  }
  if (kind === "table") {
    home.first = item.rows.first ?? -1;
    home.last = item.rows.last ?? -1;
    home.header = item.headerRow;
  } else {
    const at = item.columns
      .filter((column) => column.formula)
      .map((column) => cellAt(column.formula.at).row);
    home.first = Math.min(range.top + 1, ...at);
    home.last = (item.totals?.row ?? range.bottom + 1) - 1;
    home.header = home.first - 1;
  }
  home.name =
    [...byIndex.values()].find(
      (column) => !column.formula && NAME_TYPES.has(column.type),
    ) ?? null;
  return home;
}

function namesOf(names) {
  const found = new Map();
  for (const { name, formula, sheet } of names ?? [])
    found.set(JSON.stringify([sheet, lower(name)]), formula);
  return found;
}

/** One go at the whole plan. `forced`: the columns a check refused before, with the reason. */
function attempt(plan, off, forced) {
  const tables = plan.tables.map((table) => homeOf(table, "table", off));
  const blocks = plan.summaries.map((block) => homeOf(block, "block", off));
  const byKey = new Map(tables.map((home) => [home.key, home]));
  const sheetAt = new Map(
    plan.sheets.map((sheet) => [lower(sheet.name), sheet]),
  );
  const sheetByIndex = new Map(plan.sheets.map((s) => [s.index, s]));
  const names = namesOf(plan.names);
  const connections = [];
  const entries = [];

  /** What a defined name stands for: a fixed place or a number; names in names five deep. */
  function meaning(node, home, depth = 0) {
    if (node.type !== "name") return node;
    if (node.file !== null) refuse(OTHER_FILE);
    const cannot = `It uses the name “${cut(node.name)}”, which Atlas cannot follow.`;
    const sheet = node.sheet ?? home.item.sheet;
    const text =
      names.get(JSON.stringify([sheet, lower(node.name)])) ??
      names.get(JSON.stringify([null, lower(node.name)]));
    if (text === undefined) {
      // An Excel table's own name stands for its rows.
      if (tables.some((t) => lower(t.item.declared ?? "") === lower(node.name)))
        return { type: "columns", table: node.name, part: "data", names: [] };
      refuse(cannot);
    }
    if (depth >= 5) refuse(cannot);
    const meant = parseExcelFormula(text);
    if (meant.type === "name") return meaning(meant, home, depth + 1);
    if (meant.type === "number" || meant.type === "text") return meant;
    if (meant.type === "columns") return meant;
    if (meant.type === "place" && meant.fixed && meant.sheet !== null)
      return meant;
    return refuse(cannot);
  }

  const sheetOf = (place, home) => {
    if (place.file !== null) refuse(OTHER_FILE);
    if (place.sheet === null) return sheetByIndex.get(home.sheetIndex);
    return (
      sheetAt.get(lower(place.sheet)) ??
      refuse(`It reads the sheet “${cut(place.sheet)}”, which is not there.`)
    );
  };
  const onSheet = (home, sheet) => home.sheetIndex === sheet?.index;

  /** The Excel table a bracket reference names. */
  function declared(node, home) {
    if (node.table === null) return home;
    return (
      tables.find((t) => lower(t.item.declared ?? "") === lower(node.table)) ??
      refuse(`It reads “${cut(node.table)}”, which Atlas did not find.`)
    );
  }
  const labelled = (home, name) =>
    home.byLabel.get(lower(name)) ??
    refuse(
      `It reads the column “${cut(name)}”, which is not in ${home.title}.`,
    );
  function span(home, names_) {
    const [from, to = from] = names_.map((name) => labelled(home, name));
    const out = [];
    for (let at = from.column; at <= to.column; at += 1)
      if (home.byIndex.has(at)) out.push(home.byIndex.get(at));
    return out;
  }

  /** The columns of the formula's own row, or null when the place is something else. */
  function ownRow(given, home, row) {
    const node = meaning(given, home);
    if (node.type === "columns") {
      if (node.part !== "this row") return null;
      if (declared(node, home) !== home)
        refuse("It reads a row of another table by its place.");
      return node.names.length
        ? span(home, node.names)
        : [...home.byIndex.values()];
    }
    if (node.type !== "place" || !node.moves) return null;
    if (node.top !== row || node.bottom !== row) return null;
    if (!onSheet(home, sheetOf(node, home))) return null;
    const out = [];
    for (let at = node.left; at <= node.right; at += 1) {
      const column = home.byIndex.get(at);
      if (!column) return null;
      out.push(column);
    }
    return out;
  }

  /**
   * The rows of `home` are all in the place, and what else is in it does not count. A sum reads
   * every number (`strict`), so nothing but the header may be there; a search by name passes over
   * titles, notes and the totals row.
   */
  function covers(home, node, strict) {
    if (node.type === "columns") return node.part === "data";
    if (home.first < 0 || node.top > home.first || node.bottom < home.last)
      return false;
    if (node.top === home.first && node.bottom === home.last) return true;
    const { regions } = sheetByIndex.get(home.sheetIndex) ?? { regions: [] };
    // A list of regions this long may have been cut.
    if (regions.length >= 1000) return false;
    const passed = strict
      ? new Set(["title"])
      : new Set(["title", "note", "totals"]);
    return regions.every((region) => {
      const area = rangeOf(region.range);
      if (
        !area ||
        area.bottom < node.top ||
        area.top > node.bottom ||
        area.right < node.left ||
        area.left > node.right
      )
        return true;
      if (region.table === home.key && region.kind !== "totals") return true;
      // A number beside a title would be added up too.
      return passed.has(region.kind) && !(strict && region.cells?.length);
    });
  }

  /** Whole columns of a table: `{ home, columns }`; refused with the reason when they are not. */
  function wholeColumns(given, home, strict = false) {
    if (!isPlace(given)) refuse("It reads something that is no column.");
    const node = meaning(given, home);
    if (node.type === "columns") {
      const found = declared(node, home);
      if (node.part !== "data")
        refuse("It reads a part of an Excel table that is no column.");
      if (found.off) refuse(`${found.title} is switched off.`);
      return {
        node,
        home: found,
        columns: node.names.length
          ? span(found, node.names)
          : [...found.byIndex.values()],
      };
    }
    if (node.type !== "place") refuse("It reads something that is no column.");
    const sheet = sheetOf(node, home);
    const over = tables.filter(
      (table) =>
        onSheet(table, sheet) &&
        table.byIndex.has(node.left) &&
        table.byIndex.has(node.right) &&
        node.top <= table.last &&
        node.bottom >= table.first,
    );
    if (!over.length) refuse("It reads cells that are in no table here.");
    const found =
      over.length === 1 ? over[0] : over.find((t) => covers(t, node, strict));
    if (!found) refuse("It reads several tables at once.");
    if (found.off) refuse(`${found.title} is switched off.`);
    if (!covers(found, node, strict))
      refuse(
        node.top > found.first || node.bottom < found.last
          ? `It reads only some of the rows of ${found.title}.`
          : `It reads more than the rows of ${found.title}.`,
      );
    const columns = [];
    for (let at = node.left; at <= node.right; at += 1)
      if (found.byIndex.has(at)) columns.push(found.byIndex.get(at));
    return { node, home: found, columns };
  }

  const oneColumn = (node, home) => {
    const found = wholeColumns(node, home);
    if (found.columns.length !== 1)
      refuse("It searches several columns at once.");
    return { ...found, column: found.columns[0] };
  };
  const aligned = (a, b) =>
    (a.node.type === "columns" && b.node.type === "columns") ||
    (a.node.top === b.node.top && a.node.bottom === b.node.bottom) ||
    refuse("Its two ranges do not cover the same rows.");

  /** `column` of `home` as a connection to `target`; written down once the column is made. */
  function connection(home, column, target) {
    const to = home.links.get(column.key);
    if (forced.has(`link:${home.key}.${column.key}`))
      refuse(forced.get(`link:${home.key}.${column.key}`));
    if (to === target.key) return null;
    if (to)
      refuse(`${column.label} is already connected to ${byKey.get(to).title}.`);
    if (column.formula) refuse(`${column.label} is worked out itself.`);
    if (column === home.name)
      refuse(
        `${column.label} names the rows of ${home.title}, so it cannot be a connection.`,
      );
    const family = (type) => (type === "choice" ? "text" : type);
    if (
      family(column.type) !== family(target.name.type) ||
      !["text", "number"].includes(family(column.type)) ||
      column.scale !== 1 ||
      target.name.scale !== 1
    )
      refuse(
        `${column.label} and ${target.name.label} in ${target.title} hold different kinds of values.`,
      );
    return { home, column, target };
  }
  function connect(link, id) {
    if (!link) return "";
    link.home.links.set(link.column.key, link.target.key);
    connections.push({
      from: link.home.key,
      column: link.column.key,
      to: link.target.key,
      because: id,
      words: `${link.column.label} in ${link.home.title} becomes a connection to ${link.target.title}`,
    });
    return `; ${link.column.label} becomes a connection`;
  }

  /** `{ value, search, result }` of an exact lookup, or null when the call is none. */
  function lookupParts(node, home) {
    if (node.type !== "call" || !LOOKUPS.has(node.name)) return null;
    const exact = "It searches for the nearest value, not for the same one.";
    const { args } = node;
    const number = (arg) => (arg?.type === "number" ? arg.value : null);
    if (node.name === "XLOOKUP") {
      const [value, search, result, missing, mode, order] = args;
      if (!result) refuse("It leaves out a value.");
      if (missing && missing.type !== "missing" && !isBlankText(missing))
        refuse("It shows another value when nothing is found.");
      if (mode && mode.type !== "missing" && number(mode) !== 0) refuse(exact);
      if (order && order.type !== "missing" && number(order) !== 1)
        refuse("It searches in another order.");
      return {
        value,
        search: oneColumn(search, home),
        result: oneColumn(result, home),
      };
    }
    if (node.name === "VLOOKUP") {
      const [value, range, at, near] = args;
      const same_ =
        near &&
        (near.type === "missing" ||
          (near.type === "boolean" && !near.value) ||
          number(near) === 0);
      if (!same_) refuse(exact);
      const found = wholeColumns(range, home);
      const index = number(at);
      if (!Number.isInteger(index) || index < 1)
        refuse("Which column it shows is worked out.");
      const left = found.columns[0].column;
      const column = found.home.byIndex.get(left + index - 1);
      if (!found.columns.includes(column))
        refuse("It shows a column outside its range.");
      return {
        value,
        search: { ...found, column: found.columns[0] },
        result: { ...found, column },
      };
    }
    if (
      node.name === "INDEX" &&
      args[1]?.type === "call" &&
      args[1].name === "MATCH"
    ) {
      const [value, search, near] = args[1].args;
      if (!near || !(near.type === "missing" || number(near) === 0))
        refuse(exact);
      const found = wholeColumns(args[0], home);
      let column = found.columns[0];
      if (args.length > 2) {
        const index = number(args[2]);
        column = found.columns[(index ?? 0) - 1];
        if (!column) refuse("Which column it shows is worked out.");
      } else if (found.columns.length > 1)
        refuse("It searches several columns at once.");
      const looked = oneColumn(search, home);
      aligned(looked, found);
      return { value, search: looked, result: { ...found, column } };
    }
    return refuse("Atlas does not follow this kind of search.");
  }

  /** An exact lookup, also in a guard that only turns "nothing found" into an empty cell. */
  function lookupOf(node, home, row) {
    if (node.type !== "call") return null;
    if (["IFERROR", "IFNA"].includes(node.name) && isBlankText(node.args[1])) {
      const inner = lookupParts(node.args[0], home);
      // IFERROR would also hide an error of the column it shows.
      if (inner?.result.column.formula && node.name === "IFERROR") return null;
      return inner;
    }
    if (
      node.name === "IF" &&
      isBlankText(node.args[1]) &&
      node.args.length === 3
    ) {
      const [test, , wanted] = node.args;
      const inner = wanted.type === "call" && LOOKUPS.has(wanted.name);
      if (!inner) return null;
      const asked =
        test.type === "binary" && test.op === "=" && isBlankText(test.right)
          ? test.left
          : test.type === "call" && test.name === "ISBLANK"
            ? test.args[0]
            : null;
      if (!asked || !isPlace(asked)) return null;
      const parts = lookupParts(wanted, home);
      if (!isPlace(parts.value)) return null;
      return ownRow(asked, home, row)?.[0] ===
        ownRow(parts.value, home, row)?.[0]
        ? parts
        : null;
    }
    return lookupParts(node, home);
  }

  /** A column shown from another table, `{ spec, link, words }`. */
  function shownFrom(node, home, row, fills) {
    const parts = lookupOf(node, home, row);
    if (!parts) return null;
    if (home.kind !== "table")
      refuse("An added-up block that looks something up is not followed.");
    const { search, result, value } = parts;
    if (search.home !== result.home) refuse("It reads two tables at once.");
    const target = search.home;
    if (target === home) refuse("It searches its own table.");
    aligned(search, result);
    if (!target.name || search.column !== target.name)
      refuse(
        `It searches ${search.column.label}, which is not what names the rows of ${target.title}.`,
      );
    const via = isPlace(value) ? ownRow(value, home, row) : null;
    if (via?.length !== 1) refuse("What it searches for is worked out.");
    if (fills && fills.scale !== result.column.scale)
      refuse("One side is a percentage and the other is not.");
    return {
      spec: { type: "lookup", via: via[0].key, column: result.column.key },
      link: connection(home, via[0], target),
      target,
      words: `${result.column.label} shown from ${target.title}`,
    };
  }

  /** The conditions of an adding-up call and the column it adds up. */
  function addsUpParts(node) {
    const { name, args } = node;
    if (args.some((arg) => arg.type === "missing"))
      refuse("It leaves out a value.");
    const agg = name.startsWith("SUM")
      ? "sum"
      : name.startsWith("COUNT")
        ? "count"
        : name.startsWith("AVERAGE")
          ? "average"
          : name === "MAXIFS"
            ? "largest"
            : "smallest";
    let source = null;
    let rest = args;
    if (name === "SUMIF" || name === "AVERAGEIF") {
      source = args[2] ?? null;
      if (!source) refuse("It adds up the column it searches.");
      rest = args.slice(0, 2);
    } else if (agg !== "count") {
      source = args[0];
      rest = args.slice(1);
    }
    if (!rest.length || rest.length % 2)
      refuse("Atlas cannot read this formula.");
    const pairs = [];
    for (let at = 0; at < rest.length; at += 2)
      pairs.push([rest[at], rest[at + 1]]);
    return { agg, source, pairs };
  }

  /** The table an added-up block describes: the one its names are rows of. */
  function describes(home, key, from, column) {
    const linked = from.links.get(column.key);
    const found = linked
      ? byKey.get(linked)
      : tables.find(
          (table) =>
            table !== from &&
            !table.off &&
            table.name &&
            lower(table.name.label) === lower(key.label),
        );
    if (!found) refuse(`No table here has one row for each ${key.label}.`);
    if (found.off) refuse(`${found.title} is switched off.`);
    if (home.target && home.target !== found)
      refuse(`The rest of this block describes ${home.target.title}.`);
    return found;
  }

  /** A column added up from the rows of another table, `{ spec, link, words }`. */
  function addedUp(node, home, row, fills) {
    if (node.type !== "call" || !ADDS_UP.has(node.name)) return null;
    const { agg, source, pairs } = addsUpParts(node);
    const conditions = pairs.map(([range, wanted]) => ({
      ...oneColumn(range, home),
      wanted,
      own: isPlace(wanted) ? (ownRow(wanted, home, row)?.[0] ?? null) : null,
    }));
    const from = conditions[0].home;
    const adds = source ? oneColumn(source, home) : null;
    for (const found of [...conditions, adds].filter(Boolean)) {
      if (found.home !== from) refuse("It reads two tables at once.");
      aligned(found, conditions[0]);
    }
    if (from === home) refuse("It adds up rows of its own table.");
    const mine = conditions.filter((condition) => condition.own);
    const fixed = conditions.filter((condition) => !condition.own);
    if (mine.length !== 1)
      refuse(
        mine.length
          ? "It matches several columns at once."
          : "It is not added up for the row it stands in.",
      );
    if (fixed.length > 1) refuse("It has more than one further condition.");
    const [{ column, own }] = mine;
    let target = home;
    if (home.kind === "table") {
      if (!home.name || own !== home.name)
        refuse(
          `It goes by ${own.label}, which is not what names the rows of ${home.title}.`,
        );
    } else {
      if (own.formula) refuse("The names of its rows are worked out.");
      target = describes(home, own, from, column);
      if (target === from) refuse("It adds up rows of its own table.");
    }
    let where = null;
    if (fixed.length) {
      const { column: asked, wanted } = fixed[0];
      const word = wanted.type === "text" ? wanted.value : null;
      if (word === null || /^[=<>]|[*?~]/.test(word) || !word.trim())
        refuse("Its further condition is not one fixed word.");
      // Excel passes over capital letters, Atlas does not; the choices say how it is written.
      const option =
        asked.type === "choice" &&
        asked.options?.find((choice) => lower(choice) === lower(word));
      if (!option || asked.formula)
        refuse(
          `Its further condition is on ${asked.label}, which has no fixed choices.`,
        );
      where = { key: asked.key, value: option };
    }
    if (adds && adds.column.type !== "number")
      refuse(`${adds.column.label} holds no numbers to add up.`);
    if (fills && fills.scale !== (adds ? adds.column.scale : 1))
      refuse("One side is a percentage and the other is not.");
    const what = {
      sum: () => `${adds.column.label} added up from ${from.title}`,
      average: () => `the average of ${adds.column.label} from ${from.title}`,
      largest: () => `the largest ${adds.column.label} from ${from.title}`,
      smallest: () => `the smallest ${adds.column.label} from ${from.title}`,
      count: () => `the number of rows in ${from.title}`,
    }[agg]();
    return {
      spec: {
        type: "rollup",
        table: `ws/${from.key}`,
        link: column.key,
        agg,
        ...(adds ? { column: adds.column.key } : {}),
        ...(where ? { where } : {}),
      },
      link: connection(from, column, target),
      target,
      key: own,
      words: `${what}, for each ${target.one}${where ? `, only where ${fixed[0].column.label} is “${where.value}”` : ""}`,
    };
  }

  const special = (node, home, row, fills) =>
    shownFrom(node, home, row, fills) ?? addedUp(node, home, row, fills);

  /** Why a place that is no column of the own row cannot be read. */
  function elsewhere(given, home, row) {
    const node = meaning(given, home);
    if (node.type === "columns")
      refuse("It reads a whole column where one cell belongs.");
    const sheet = sheetOf(node, home);
    const single = node.top === node.bottom && node.left === node.right;
    if (!single) refuse("It reads a whole range of cells.");
    if (onSheet(home, sheet) && home.byIndex.has(node.left)) {
      if (node.top >= home.first && node.top <= home.last)
        refuse(
          node.top === row
            ? "It always reads the same row."
            : "It reads a cell of another row.",
        );
      if (node.top === home.item.totals?.row) refuse("It reads the total.");
    }
    return refuse(
      `It reads the single cell ${cut(sheet.name)}!${cellName(node.top, node.left)}, which is in no row of this table.`,
    );
  }

  function formulaOf(tree, home, row, fills) {
    const into = home.kind === "table" ? home : home.target;
    const inTarget = (column) => {
      if (home.kind === "table") return column;
      const found = home.mapped.get(column.key);
      return found
        ? { ...column, ref: found }
        : refuse(`It reads ${column.label}, which is not brought in.`);
    };
    return atlasFormula(tree, {
      percent: fills.scale !== 1,
      date: fills.type === "date",
      date1904: Boolean(plan.date1904),
      name: (node) => meaning(node, home),
      own: (node) => ownRow(node, home, row)?.map(inTarget) ?? null,
      whole(node) {
        if (home.kind !== "table" || ownRow(node, home, row)) return null;
        const meant = meaning(node, home);
        if (meant.type === "number" || meant.type === "text") return null;
        const found = wholeColumns(node, home, true);
        if (found.home !== home) refuse("It adds up a whole other table.");
        if (found.columns.length !== 1)
          refuse("It adds up several columns at once.");
        return found.columns[0];
      },
      other: (node) => elsewhere(node, home, row),
      held(node) {
        const { spec } = special(node, home, row, null);
        const found = [...into.made].find(([, made]) => same(made.spec, spec));
        const column =
          found && into.item.columns.find((item) => item.key === found[0]);
        return column
          ? { ...column, ref: column.key }
          : refuse(
              "It looks something up or adds it up inside a longer calculation.",
            );
      },
    });
  }

  /** The Atlas formula as a person reads it: names for columns, `blank(Days)`, ×. */
  function readable(text, home) {
    const labels = new Map(
      [...home.item.columns, ...home.extra].map((c) => [c.key, c]),
    );
    const signs = { "*": "×", "/": "÷", "-": "−" };
    const isHundred = (node) => node.type === "number" && node.value === 100;
    const write = (node, tight) => {
      const inside = (made) => (tight ? `(${made})` : made);
      switch (node.type) {
        case "number":
          return String(node.value);
        case "text":
          return `"${node.value}"`;
        case "boolean":
          return node.value ? "yes" : "no";
        case "ref":
          return labels.get(node.key)?.label ?? node.key;
        case "percent":
          return `${write(node.operand, true)}%`;
        case "unary":
          return `−${write(node.operand, true)}`;
        case "call":
          return `${node.name.toLowerCase()}(${node.args.map((arg) => write(arg, false)).join(", ")})`;
        case "binary": {
          const { op, left, right } = node;
          if (op === "/" && isHundred(right) && left.type === "ref")
            return write(left, tight);
          if (op === "=" && isBlankText(right))
            return `blank(${write(left, false)})`;
          const loose = op === "+" || op === "-";
          return inside(
            `${write(left, !loose || left.type !== "binary" || !["+", "-", "*", "/"].includes(left.op))} ${signs[op] ?? op} ${write(right, !(loose && ["*", "/"].includes(right.op)))}`,
          );
        }
        default:
          return "…";
      }
    };
    const { ast } = parse(text);
    return ast
      ? write(ast, false)
      : refuse("The formula is nested too deeply.");
  }

  /** Runs `make`; a refusal is the entry's reason. */
  const tried = (id, make) => {
    try {
      if (forced.has(id)) refuse(forced.get(id));
      return make();
    } catch (error) {
      if (!(error instanceof NotTranslated)) throw error;
      return { reason: error.message };
    }
  };

  const jobs = [...tables, ...blocks].flatMap((home) =>
    home.off
      ? []
      : [...home.byIndex.values()]
          .filter((column) => column.formula)
          .map((column) => {
            const rule = ruleOf(column.formula);
            const id = `${home.key}.${column.key}`;
            const read = tried(id, () => ({
              tree: rule.mixed
                ? refuse(
                    "Its formulas differ from row to row, so no one rule fits.",
                  )
                : parseExcelFormula(rule.text),
            }));
            return { home, column, rule, id, ...read };
          }),
  );
  const settle = (job, made) => {
    Object.assign(job, made, { done: true });
    if (made.reason || job.home.kind !== "table") return;
    job.home.made.set(job.column.key, { spec: made.spec, id: job.id });
  };
  const freshColumn = (into, column, spec, id) => {
    into.taken ??= new Set(into.item.columns.map((c) => lower(c.label)));
    into.keys ??= new Set(into.item.columns.map((c) => c.key));
    into.counts ??= [new Map(), new Map()];
    const label = unique(column.label, into.taken, into.counts[0]);
    const made = {
      key: columnKey(label, into.keys, into.counts[1]),
      label,
      type: column.type,
      unit: column.unit,
      scale: column.scale,
    };
    into.extra.push(made);
    into.made.set(made.key, { spec, id });
    return made;
  };
  /** A column of an added-up block, in the table it describes: the one there, or a new one. */
  const intoTable = (job, target, spec) => {
    const there = [...target.made].find(([, made]) => same(made.spec, spec));
    const key = there
      ? there[0]
      : freshColumn(target, job.column, spec, job.id).key;
    job.home.target = target;
    job.home.mapped.set(job.column.key, key);
    return { key, there: Boolean(there) };
  };

  // Shown and added-up columns first: they make the connections, and longer formulas and the
  // added-up blocks build on them.
  for (const job of jobs.filter((item) => !item.reason)) {
    const { home, column, rule, tree, id } = job;
    const made = tried(id, () => {
      const found = special(tree, home, rule.row, column);
      if (!found) return null;
      const linked = connect(found.link, id);
      if (home.kind === "table")
        return {
          spec: found.spec,
          words: `${found.spec.type === "rollup" ? `${column.label}: ` : ""}${found.words}${linked}`,
          becomes: found.spec.type === "rollup" ? "added-up" : "shown-from",
        };
      home.mapped.set(found.key.key, found.target.name.key);
      const { key, there } = intoTable(job, found.target, found.spec);
      return {
        spec: found.spec,
        into: { table: found.target.key, column: key },
        becomes: there ? "same" : "added-up",
        words: there
          ? `Already in ${found.target.title}: ${found.words}`
          : `${column.label} in ${found.target.title}: ${found.words}${linked}`,
      };
    });
    if (made) settle(job, made);
  }

  /** `Ordered / SUM(Ordered)` in an added-up block. */
  const shareOf = ({ home, tree, rule }) => {
    if (home.kind !== "block" || tree.type !== "binary" || tree.op !== "/")
      return null;
    const { left, right } = tree;
    if (!isPlace(left)) return null;
    const own = ownRow(left, home, rule.row);
    if (own?.length !== 1) return null;
    const sum = right.type === "call" && right.name === "SUM";
    const whole = sum ? right.args[0] : right;
    if (!whole || (sum && right.args.length !== 1) || !isPlace(whole))
      return null;
    const node = meaning(whole, home);
    if (node.type !== "place" || !node.fixed) return null;
    const column = own[0].column;
    if (node.left !== column || node.right !== column) return null;
    if (!onSheet(home, sheetOf(node, home))) return null;
    const total = home.item.totals?.row;
    const every = sum
      ? node.top === home.first && node.bottom === home.last
      : node.top === total && node.bottom === total;
    return every && home.mapped.has(own[0].key) ? own[0] : null;
  };
  for (const job of jobs.filter((item) => !item.reason && !item.done)) {
    const { home, column, rule, tree, id } = job;
    settle(
      job,
      tried(id, () => {
        const share = shareOf(job);
        if (share)
          return {
            spec: null,
            becomes: "chart",
            words: `Not brought in: the share of each row in all ${share.label}`,
          };
        if (home.kind === "block" && !home.target)
          refuse("Atlas does not know which table this block describes.");
        const text = formulaOf(tree, home, rule.row, column);
        if (text.length > TABLE_LIMITS.formulaLength)
          refuse(
            `The formula is longer than ${TABLE_LIMITS.formulaLength} characters.`,
          );
        const spec = { type: "formula", formula: text };
        const into = home.kind === "table" ? home : home.target;
        const placed =
          home.kind === "table" ? null : intoTable(job, into, spec);
        return {
          spec,
          becomes: placed?.there ? "same" : "formula",
          ...(placed ? { into: { table: into.key, column: placed.key } } : {}),
          words: `${placed?.there ? `Already in ${into.title}: ` : ""}${column.label} = ${readable(text, into)}`,
        };
      }),
    );
  }

  for (const job of jobs) entries.push(...columnEntries(job));
  for (const home of [...tables, ...blocks])
    if (!home.off) entries.push(...totalEntries(home));
  for (const home of blocks)
    if (!home.item.columns.some((column) => column.formula))
      entries.push({
        ...entryAt(home, rangeOf(home.item.range)),
        id: `${home.key}`,
        kind: "block",
        ref: home.item.range,
        words: kept(
          "A pivot table or typed numbers hold no formula to follow.",
        ),
        reason: "A pivot table or typed numbers hold no formula to follow.",
      });
  entries.push(...loneEntries());

  function entryAt(home, { top, left }) {
    return {
      kind: "column",
      table: home.kind === "table" ? home.key : null,
      column: null,
      sheet: home.item.sheet,
      ref: cellName(top, left),
      formula: null,
      ok: false,
      becomes: null,
      into: null,
      reason: null,
      order: [home.sheetIndex, top, left],
    };
  }

  function columnEntries(job) {
    const { home, column, rule, id, reason } = job;
    const { exceptions } = column.formula;
    const following = followers(column.formula, rule);
    const rows =
      home.kind === "table" ? home.item.rows.count : home.last - home.first + 1;
    const head = {
      ...entryAt(home, { top: rule.row, left: column.column }),
      id,
      kind: home.kind === "table" ? "column" : "summary",
      column: column.key,
      formula: `=${rule.text}`,
      ok: !reason,
      becomes: job.becomes ?? null,
      into: job.into ?? null,
      formulaAtlas: job.spec?.type === "formula" ? job.spec.formula : null,
      reason: reason ?? null,
      words: cut(reason ? kept(reason) : job.words),
      // Rows the one rule now also works out: they held nothing, a typed value or another formula.
      ...(reason
        ? { newRows: 0 }
        : following === null
          ? {}
          : { newRows: Math.max(0, rows - following) }),
    };
    if (reason || (home.kind === "block" && !job.into)) return [head];
    const instead =
      job.spec.type === "lookup"
        ? `Atlas takes ${job.words.split(";")[0].replace(" shown from ", " from ")} like in every other row`
        : "Atlas works it out like every other row";
    const odd = oddCells(column.formula, rule);
    // Told on the block itself, because the entries of single cells end at a limit.
    if (home.kind === "block")
      head.odd = {
        cells: odd.map((cell) => cell.ref),
        more:
          exceptions.count === exceptions.cells.length
            ? "no"
            : isFirst(column.formula, rule)
              ? "yes"
              : "maybe",
      };
    return [
      head,
      ...odd.map((cell) => {
        const at = cellAt(cell.ref);
        const why = !cell.formula
          ? "Holds a typed value."
          : reads(cell.formula) === OTHER_FILE
            ? "Reads another file."
            : "Has a formula of its own.";
        return {
          ...entryAt(home, { top: at.row, left: at.column }),
          id: `${id}:${cell.ref}`,
          kind: "cell",
          column: column.key,
          formula: cell.formula ? `=${cell.formula}` : null,
          reason: why,
          words: cut(`${why} ${instead}`),
        };
      }),
    ];
  }

  /** The reason a formula alone gives for not being followed, or null. */
  function reads(text) {
    try {
      const tree = parseExcelFormula(text);
      if (usesFile(tree)) return OTHER_FILE;
      const nothing = () => refuse("");
      atlasFormula(tree, {
        percent: false,
        own: nothing,
        whole: nothing,
        other: nothing,
        held: nothing,
        name: nothing,
      });
      return null;
    } catch (error) {
      if (!(error instanceof NotTranslated)) throw error;
      return error.message || null;
    }
  }

  function totalEntries(home) {
    const { totals } = home.item;
    if (!totals) return [];
    const good = new Map();
    const out = [];
    for (const total of totals.columns) {
      const column = home.item.columns.find((item) => item.key === total.key);
      const id = `total:${home.key}.${total.key}`;
      const place = { top: totals.row, left: column.column };
      const base = {
        ...entryAt(home, place),
        id,
        kind: "total",
        column: total.key,
        columns: [total.key],
        formula: total.formula ? `=${total.formula}` : null,
      };
      const made = tried(id, () => {
        if (total.kind !== "sum" && total.kind !== "average")
          refuse("Atlas shows sums and averages at the bottom.");
        if (total.formula) wholeTotal(total, home, column);
        const into = home.kind === "table" ? home : home.target;
        const key =
          home.kind === "table" ? total.key : home.mapped.get(total.key);
        if (!into || !key) refuse(`${column.label} is not brought in.`);
        const type =
          into.made.get(key)?.spec.type ??
          (into.links.has(key) ? "link" : column.type);
        if (
          column.type !== "number" ||
          !["number", "formula", "rollup"].includes(type)
        )
          refuse(
            type === "lookup"
              ? `${column.label} is shown from another table, which has no total.`
              : `${column.label} holds no numbers to add up.`,
          );
        const there = into.totals.get(key);
        if (there && there !== total.kind)
          refuse(`${column.label} already has another total.`);
        into.totals.set(key, total.kind);
        return { into: { table: into.key, column: key } };
      });
      if (made.reason)
        out.push({
          ...base,
          reason: made.reason,
          words: cut(kept(made.reason, true)),
        });
      else {
        const group = good.get(total.kind);
        if (group) {
          group.columns.push(total.key);
          group.labels.push(column.label);
        } else {
          const entry = {
            ...base,
            ok: true,
            becomes: "total",
            into: made.into,
            labels: [column.label],
          };
          good.set(total.kind, entry);
          out.push(entry);
        }
      }
    }
    for (const [kind, entry] of good) {
      const { labels } = entry;
      delete entry.labels;
      entry.words = cut(
        `${kind === "sum" ? "Sum" : "Average"} at the bottom of ${listed(labels)}`,
      );
    }
    return out;
  }

  /** A total adds up the rows of its own column, all of them and nothing else. */
  function wholeTotal(total, home, column) {
    const tree = parseExcelFormula(total.formula);
    const codes = total.kind === "sum" ? [9, 109] : [1, 101];
    const plain = total.kind === "sum" ? "SUM" : "AVERAGE";
    const at =
      tree.type === "call" && tree.name === plain && tree.args.length === 1
        ? tree.args[0]
        : tree.type === "call" &&
            tree.name === "SUBTOTAL" &&
            tree.args.length === 2 &&
            codes.includes(tree.args[0].value)
          ? tree.args[1]
          : null;
    if (!at || !isPlace(at)) refuse("It is not a plain total of its column.");
    const node = meaning(at, home);
    const right =
      node.type === "columns"
        ? node.part === "data" &&
          declared(node, home) === home &&
          same(node.names.map(lower), [lower(column.label)])
        : node.type === "place" &&
          onSheet(home, sheetOf(node, home)) &&
          node.left === column.column &&
          node.right === column.column &&
          node.top === home.first &&
          node.bottom === home.last;
    if (!right) refuse("It does not add up exactly the rows above it.");
  }

  /** Formulas beside titles and notes, which are in no table. */
  function loneEntries() {
    const out = [];
    for (const sheet of plan.sheets)
      for (const region of sheet.regions)
        for (const cell of region.cells ?? []) {
          if (!cell.formula) continue;
          const at = cellAt(cell.ref);
          const text = String(cell.formula).replace(/^=/, "");
          const reason =
            reads(text) ?? "A cell on its own has no rows to work out.";
          out.push({
            ...entryAt(
              { item: { sheet: sheet.name }, sheetIndex: sheet.index },
              { top: at.row, left: at.column },
            ),
            id: `${sheet.index}:${cell.ref}`,
            kind: "cell",
            formula: `=${text}`,
            reason,
            words: cut(kept(reason, true)),
          });
        }
    return out;
  }

  return { tables, entries, connections };
}

/** A table definition of the table format; it points at another table as `ws/<its key>`. */
function definitionOf(home, badColours) {
  const { item } = home;
  const columns = [...item.columns, ...home.extra].map((column) => {
    const to = home.links.get(column.key);
    const spec = to
      ? { type: "link", table: `ws/${to}` }
      : home.made.get(column.key)?.spec;
    const total = home.totals.get(column.key);
    return {
      key: column.key,
      label: column.label,
      ...(spec ?? {
        type: column.type,
        ...(column.type === "choice" ? { options: [...column.options] } : {}),
      }),
      ...(column.unit && column.type === "number" && !to
        ? { unit: column.unit }
        : {}),
      ...(total ? { total } : {}),
    };
  });
  const hidden = item.columns.filter((c) => c.hidden).map((c) => c.key);
  const colours = item.colours
    .filter((_, at) => !badColours.has(`${home.key}:${at}`))
    .map((colour) => colour.rule);
  return {
    table: 1,
    title: item.title,
    ...(item.one ? { one: item.one } : {}),
    ...(item.about ? { about: item.about } : {}),
    columns,
    views: [
      {
        id: "all",
        name: "All",
        kind: "grid",
        ...(hidden.length ? { hidden } : {}),
      },
    ],
    ...(colours.length ? { colours } : {}),
  };
}

/** The table format takes `ws/<some words>` while a table has no id yet. */
const withPlaceholders = (definition) => ({
  ...definition,
  columns: definition.columns.map((column) =>
    column.table
      ? { ...column, table: column.table.replace(/^ws\/([a-z]+)$/, "ws/<$1>") }
      : column,
  ),
});

/** The calculated columns that go round in a circle, over all the tables. */
export function circlesOf(definitions) {
  const columns = new Map();
  for (const { key, definition } of definitions)
    for (const column of definition.columns)
      columns.set(`${key}.${column.key}`, { key, definition, column });
  const reads = new Map();
  for (const [id, { key, definition, column }] of columns)
    reads.set(
      id,
      readsOf(key, definition, column).filter((to) => columns.has(to)),
    );
  const prune = (edges) => {
    const open = new Map([...edges].map(([id, to]) => [id, to.length]));
    const back = new Map();
    for (const [id, to] of edges)
      for (const one of to) {
        if (!back.has(one)) back.set(one, []);
        back.get(one).push(id);
      }
    const free = [...open].filter(([, count]) => !count).map(([id]) => id);
    for (const id of free)
      for (const by of back.get(id) ?? []) {
        open.set(by, open.get(by) - 1);
        if (open.get(by) === 0) free.push(by);
      }
    const gone = new Set(free);
    return new Set([...open.keys()].filter((id) => !gone.has(id)));
  };
  const left = prune(reads);
  const back = new Map([...left].map((id) => [id, []]));
  for (const id of left)
    for (const to of reads.get(id)) if (left.has(to)) back.get(to).push(id);
  return prune(back);
}

/** The columns a column is worked out from, as `<table key>.<column key>`. */
export function readsOf(key, definition, column) {
  if (column.type === "formula")
    return formulaReads(parse(column.formula).ast ?? null).map(
      (at) => `${key}.${at}`,
    );
  if (column.type === "lookup") {
    const via = definition.columns.find((item) => item.key === column.via);
    return [
      `${key}.${column.via}`,
      `${via?.table?.replace(/^ws\//, "")}.${column.column}`,
    ];
  }
  if (column.type === "rollup") {
    const from = column.table.replace(/^ws\//, "");
    return [column.link, column.column, column.where?.key]
      .filter(Boolean)
      .map((at) => `${from}.${at}`);
  }
  return [];
}

/** What the table format or the other tables refuse, as `{ id, reason }`; `id` null: no column. */
function refusals(made, definitions, badColours) {
  const out = [];
  const homes = new Map(made.tables.map((home) => [home.key, home]));
  const circle = circlesOf(definitions);
  for (const { key, definition } of definitions) {
    const home = homes.get(key);
    const idOf = (column) => home.made.get(column)?.id ?? null;
    // The table format counts each column's formulas, so the last ones give way.
    let formulas = 0;
    for (const column of definition.columns) {
      if (column.type !== "formula") continue;
      formulas += 1;
      if (formulas > TABLE_LIMITS.formulas)
        out.push({
          id: idOf(column.key),
          reason: `A table takes ${TABLE_LIMITS.formulas} calculated columns.`,
        });
    }
    definition.columns.slice(TABLE_LIMITS.columns).forEach((column) =>
      out.push({
        id: idOf(column.key),
        reason: `A table takes ${TABLE_LIMITS.columns} columns.`,
      }),
    );
    for (const column of definition.columns)
      if (circle.has(`${key}.${column.key}`) && idOf(column.key))
        out.push({ id: idOf(column.key), reason: CIRCLE });
    // The first column that can name the rows is the one the connections go by.
    const first = definition.columns.find((c) => NAME_TYPES.has(c.type));
    for (const other of made.tables)
      for (const [column, to] of other.links)
        if (to === key && first?.key !== home.name?.key)
          out.push({
            id: `link:${other.key}.${column}`,
            reason: `${home.title} would take its names from another column.`,
          });
    for (const column of definition.columns) {
      if (column.type !== "lookup") continue;
      const target = homes.get(home.links.get(column.via));
      if (target?.links.has(column.column))
        out.push({
          id: idOf(column.key),
          reason: "It shows a column that is itself a connection.",
        });
    }
    if (out.length) continue;
    const checks = tableFormulaChecks(definition.columns);
    for (const [column, [problem]] of Object.entries(checks))
      if (problem && problem.severity !== "warning")
        out.push({
          id: idOf(column),
          reason: `Atlas cannot work it out: ${problem.message}`,
        });
    if (out.length) continue;
    for (const problem of validateTable(withPlaceholders(definition))) {
      const at = /^(columns|colours)\[(\d+)\]/.exec(problem.path);
      if (at?.[1] === "colours") {
        const shown = home.item.colours
          .map((_, index) => index)
          .filter((index) => !badColours.has(`${key}:${index}`));
        badColours.add(`${key}:${shown[Number(at[2])]}`);
        out.push({ id: "colour", reason: problem.message });
        continue;
      }
      const column = at && definition.columns[Number(at[2])];
      out.push({
        id: column ? idOf(column.key) : null,
        reason: `Atlas does not take the column: ${problem.message}`,
        table: key,
      });
    }
  }
  return out;
}

/**
 * The tables of a plan with their formulas, and what became of each formula. `options.leave`:
 * the keys of tables that are switched off. See `formulas.d.mts`.
 */
export function translatePlan(plan, options = {}) {
  const off = new Set(options.leave ?? []);
  const forced = new Map();
  const badColours = new Set();
  const nothing = {
    tables: [],
    entries: [],
    moreEntries: 0,
    connections: [],
    coloursLeft: [],
    problems: [],
  };
  if (plan.error) return nothing;
  for (let pass = 0; ; pass += 1) {
    const made = attempt(plan, off, forced);
    const definitions = made.tables
      .filter((home) => !home.off)
      .map((home) => ({
        key: home.key,
        definition: definitionOf(home, badColours),
      }));
    const found = refusals(made, definitions, badColours);
    let changed = false;
    for (const { id, reason } of found)
      if (id === "colour") changed = true;
      else if (id && !forced.has(id)) {
        forced.set(id, reason);
        changed = true;
      }
    // Each pass settles at least one column; a plan that needs more gives up its formulas.
    if (changed && pass === PASSES_MAX)
      for (const home of made.tables)
        for (const { id } of home.made.values())
          if (!forced.has(id))
            forced.set(
              id,
              "Its table holds too many formulas that depend on each other.",
            );
    if (changed) continue;
    return finished(plan, made, definitions, found, badColours);
  }
}

function finished(plan, made, definitions, found, badColours) {
  const sorted = made.entries
    .map((entry, at) => ({ entry, at }))
    .sort(
      (a, b) =>
        a.entry.order[0] - b.entry.order[0] ||
        a.entry.order[1] - b.entry.order[1] ||
        a.entry.order[2] - b.entry.order[2] ||
        a.at - b.at,
    )
    .map(({ entry }) => {
      const { order: _order, ...rest } = entry;
      return rest;
    });
  let cells = 0;
  const entries = sorted.filter(
    (entry) => entry.kind !== "cell" || (cells += 1) <= CELL_ENTRIES_MAX,
  );
  return {
    tables: definitions,
    entries,
    moreEntries: sorted.length - entries.length,
    connections: made.connections,
    coloursLeft: plan.tables.flatMap((table) =>
      table.colours
        .filter((_, at) => badColours.has(`${table.key}:${at}`))
        .map((colour) => ({
          table: table.key,
          range: colour.range,
          words: colour.words,
        })),
    ),
    problems: found
      .filter((item) => !item.id)
      .map(({ table, reason }) => ({ table: table ?? null, reason })),
  };
}
