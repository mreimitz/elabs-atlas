/**
 * DG-592: one worksheet, read row by row as it is inflated, so a large sheet is never held as
 * cells or as one string unless the caller keeps them. Facts only.
 */
import { serialText, showNumber } from "./formats.mjs";
import {
  compileFormula,
  externalReferences,
  renderFormula,
  shownFormula,
} from "./formula-text.mjs";
import { cellAt, cellName, rangeOf, rangesOf } from "./ranges.mjs";
import { colorOf } from "./styles.mjs";
import {
  bare,
  childElements,
  Cursor,
  decode,
  elements,
  first,
  relationId,
  relationPrefixes,
  stringText,
  textOf,
} from "./xml.mjs";
import { ReadError, TOO_LARGE, UNREADABLE } from "./zip.mjs";

/** Excel's longest formula, as shown; stored, its `_xlfn.` marks make it longer. */
const MAX_FORMULA = 8192;
const MAX_STORED_FORMULA = 8 * MAX_FORMULA;
/** Array formulas and data tables that may stand open at once. */
const MAX_RANGES = 1000;
const flag = (value) => value === "1" || value === "true";
const pad = (value) => String(value).padStart(2, "0");

function clock(serial) {
  const seconds = Math.round((serial - Math.floor(serial)) * 86_400) % 86_400;
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

const DATES = new Set(["date", "datetime", "month", "year", "time"]);

/** A saved number as its format makes it: `{ type, value, shown }`. */
function numberCell(number, format, date1904) {
  const { kind } = format;
  if (kind === "duration")
    return {
      type: "number",
      value: number,
      shown: serialText(number, "elapsed"),
    };
  if (DATES.has(kind) && number >= 0 && number < 2_958_466) {
    // A time that rounds up to midnight belongs to the next day.
    const serial = Math.round(number * 86_400) / 86_400;
    const day = serialText(serial, "day", date1904);
    const time = clock(serial);
    const value =
      kind === "time" ? time : kind === "datetime" ? `${day}T${time}` : day;
    const shown =
      kind === "datetime"
        ? `${day} ${time.slice(0, 5)}`
        : serialText(serial, kind === "date" ? "day" : kind, date1904);
    // A time of day says nothing of the days behind it, so they are handed on.
    const more = kind === "time" && serial >= 1 ? { day } : {};
    return { type: "date", value, shown, serial: number, ...more };
  }
  return { type: "number", value: number, shown: showNumber(number, format) };
}

/** One `<c>`: its saved value, or null when it holds none. */
function savedValue(attrs, inner, book, format) {
  const { t = "n" } = attrs;
  const textCell = (text) => ({ type: "text", value: text, shown: text });
  if (t === "inlineStr") {
    // Without its `<is>` the cell holds nothing; an empty one holds "".
    const own = first(inner, "is");
    return own ? textCell(stringText(own.inner)) : null;
  }
  const value = first(inner, "v")?.inner;
  // An empty saved text is a formula's "" and is a value; an empty number is none.
  if (value === undefined || (value === "" && t !== "str")) return null;
  if (t === "s") {
    const text = book.shared[Number(value)];
    if (text === undefined) throw new ReadError(UNREADABLE);
    return textCell(text);
  }
  if (t === "str") return textCell(textOf(value));
  if (t === "b") {
    const yes = value.trim() === "1";
    return { type: "boolean", value: yes, shown: yes ? "TRUE" : "FALSE" };
  }
  if (t === "e") {
    const code = decode(value);
    return { type: "error", value: code, shown: code };
  }
  if (t === "d") {
    const text = decode(value);
    return { type: "date", value: text, shown: text.slice(0, 10) };
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return textCell(decode(value));
  return numberCell(number, format, book.date1904);
}

/** A stored formula as `{ text, externals? }`. */
function formulaText(element) {
  const stored = textOf(element.inner);
  if (stored.length > MAX_STORED_FORMULA) throw new ReadError(UNREADABLE);
  const text = shownFormula(stored);
  if (text.length > MAX_FORMULA) throw new ReadError(UNREADABLE);
  const externals = externalReferences(stored);
  return externals.length ? { text, externals } : { text };
}

/**
 * The array formulas and data tables whose cells are still to come, kept by their left column.
 * Each is read once, however many cells it covers.
 */
function openRanges() {
  let ranges = [];
  let ends = Infinity;
  /** The place of the first range right of `column`. */
  const after = (column) => {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ranges[middle].left <= column) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  /** Drops the ranges that end above `row`. */
  const expire = (row) => {
    if (row <= ends) return;
    ranges = ranges.filter((range) => range.bottom >= row);
    ends = ranges.reduce(
      (least, range) => Math.min(least, range.bottom),
      Infinity,
    );
  };
  return {
    add(reference, fields, row) {
      const range = rangeOf(reference);
      if (!range || (range.top === range.bottom && range.left === range.right))
        return;
      expire(row);
      if (ranges.length >= MAX_RANGES) throw new ReadError(TOO_LARGE);
      ranges.splice(after(range.left), 0, { ...range, fields });
      ends = Math.min(ends, range.bottom);
    },
    at(row, column) {
      expire(row);
      const found = ranges[after(column) - 1];
      return found && row >= found.top && column <= found.right
        ? found.fields
        : null;
    },
  };
}

/** The formulas of one sheet: shared ones by number, array ones and data tables by range. */
function formulaReader(take) {
  const shared = new Map();
  const ranges = openRanges();
  const read = (element, row, column) => {
    const attrs = element.attrs;
    if (attrs.t === "shared") {
      const own = formulaText(element);
      if (own.text) {
        // Tokenised here, once, for every cell that shares it.
        const parts = compileFormula(own.text);
        shared.set(attrs.si, { ...own, parts, row, column });
        return { ...own, shared: true };
      }
      const master = shared.get(attrs.si);
      if (!master) return { text: "", shared: true };
      const text = renderFormula(
        master.parts,
        row - master.row,
        column - master.column,
      );
      return master.externals
        ? { text, shared: true, externals: master.externals }
        : { text, shared: true };
    }
    if (attrs.t === "array" || attrs.t === "dataTable") {
      const { text, externals } = formulaText(element);
      const fields = { text };
      if (attrs.t === "array")
        fields.array = attrs.ref ?? cellName(row, column);
      else fields.dataTable = attrs.ref ?? true;
      if (externals) fields.externals = externals;
      ranges.add(attrs.ref, fields, row);
      return { ...fields };
    }
    const own = formulaText(element);
    return own.text ? own : null;
  };
  return (element, row, column) => {
    let formula = element ? read(element, row, column) : null;
    if (!formula) {
      const fields = ranges.at(row, column);
      if (fields) formula = { ...fields };
    }
    if (formula) take("maxFormulaChars", formula.text.length);
    return formula;
  };
}

function readRow(inner, row, book, formulaOf, take) {
  const cells = [];
  let column = -1;
  for (const { attrs, inner: body } of elements(inner, "c")) {
    column = attrs.r ? (cellAt(attrs.r)?.column ?? -1) : column + 1;
    if (column < 0 || column > 16_383) throw new ReadError(UNREADABLE);
    const format = book.formats[Number(attrs.s ?? 0)] ?? book.general;
    const formula = formulaOf(first(body, "f"), row, column);
    const saved = savedValue(attrs, body, book, format);
    if (!saved && !formula) continue;
    take("maxCells");
    const cell = {
      row,
      column,
      ...(saved ?? { type: "empty", value: null, shown: "" }),
      format,
    };
    if (formula) cell.formula = formula;
    cells.push(cell);
  }
  return cells;
}

// ---------------------------------------------------------------- around the rows

const FRAME = /<(?:[\w.-]+:)?sheetData\b/;

function headFacts(head, facts, limits) {
  const xml = bare(head);
  const pane = first(xml, "pane")?.attrs;
  if (pane?.state === "frozen" || pane?.state === "frozenSplit")
    facts.frozen = {
      rows: Number(pane.ySplit ?? 0),
      columns: Number(pane.xSplit ?? 0),
    };
  // Rows hidden by default (`<sheetFormatPr zeroHeight>`) are not reported.
  const hidden = new Set();
  let work = 0;
  for (const { attrs } of elements(xml, "col")) {
    if (!flag(attrs.hidden)) continue;
    const from = Math.max(1, Number(attrs.min) || 1);
    const to = Math.min(16_384, Number(attrs.max) || from);
    work += Math.max(0, to - from + 1);
    if (work > 100_000) throw new ReadError(UNREADABLE);
    for (let column = from; column <= to; column += 1) hidden.add(column - 1);
  }
  if (hidden.size > limits.maxHiddenColumns) throw new ReadError(TOO_LARGE);
  facts.hiddenColumns = [...hidden].sort((a, b) => a - b);
}

/** A validation or rule formula as Excel shows it. */
const ruleText = (inner) =>
  shownFormula(textOf(first(inner, "f")?.inner ?? inner));

/** `"a,b,c"` as its values, or null. */
const inlineList = (formula) =>
  /^"(?:[^"]|"")*"$/.test(formula)
    ? formula.slice(1, -1).replace(/""/g, '"').split(",")
    : null;

function validation({ attrs, inner }, take) {
  const rule = () => take("maxRules");
  rule();
  const found = {
    type: attrs.type ?? "any",
    ranges: rangesOf(attrs.sqref ?? first(inner, "sqref")?.inner, rule),
    allowBlank: flag(attrs.allowBlank),
  };
  if (attrs.operator) found.operator = attrs.operator;
  for (const name of ["formula1", "formula2"]) {
    const formula = first(inner, name);
    if (formula) found[name] = ruleText(formula.inner);
  }
  if (found.type === "list" && found.formula1 !== undefined) {
    const values = inlineList(found.formula1);
    if (values) {
      take("maxRules", values.length);
      found.values = values;
    } else found.source = found.formula1;
  }
  return found;
}

/** The steps and colours of a colour scale, data bar or icon set. */
function points(inner, book, take) {
  const stops = [];
  for (const { attrs, inner: body } of elements(inner, "cfvo")) {
    take("maxRules");
    // The newer form writes the value as a formula inside.
    const formula = first(body, "f");
    stops.push({
      type: attrs.type,
      value: attrs.val ?? (formula ? ruleText(formula.inner) : null),
    });
  }
  const colors = [];
  for (const { attrs } of elements(inner, "color")) {
    take("maxRules");
    colors.push(colorOf(attrs, book.theme));
  }
  return { stops, colors };
}

/** One `<cfRule>`; `inside` names the elements its formulas stand in. */
function conditionalFormat({ attrs, inner }, ranges, inside, book, take) {
  take("maxRules");
  const formulas = [];
  for (const formula of elements(inner, inside)) {
    take("maxRules");
    formulas.push(ruleText(formula.inner));
  }
  const item = {
    ranges,
    type: attrs.type ?? "expression",
    priority: Number(attrs.priority ?? 0),
    formulas,
    style:
      attrs.dxfId === undefined
        ? null
        : (book.looks[Number(attrs.dxfId)] ?? null),
  };
  for (const name of ["operator", "text", "timePeriod"])
    if (attrs[name] !== undefined) item[name] = attrs[name];
  if (attrs.rank !== undefined) item.rank = Number(attrs.rank);
  for (const name of ["percent", "bottom", "stopIfTrue"])
    if (flag(attrs[name])) item[name] = true;
  if (attrs.aboveAverage !== undefined)
    item.aboveAverage = flag(attrs.aboveAverage);
  const scale = first(inner, "colorScale");
  if (scale) item.colorScale = points(scale.inner, book, take);
  const bar = first(inner, "dataBar");
  if (bar) item.dataBar = points(bar.inner, book, take);
  const icons = first(inner, "iconSet");
  if (icons)
    item.iconSet = {
      name: icons.attrs.iconSet ?? "3TrafficLights1",
      stops: points(icons.inner, book, take).stops,
    };
  return item;
}

/**
 * The rules of the sheet, then those that stand only in its newer extension (`extension:
 * true`); an extension of a rule already listed names it by id and is left out.
 */
function conditionalFormats(xml, extension, book, take) {
  const rule = () => take("maxRules");
  const found = [];
  const listed = new Set();
  for (const block of elements(xml, "conditionalFormatting")) {
    const ranges = rangesOf(block.attrs.sqref, rule);
    for (const item of elements(block.inner, "cfRule")) {
      const id = first(item.inner, "id");
      if (id) listed.add(textOf(id.inner));
      found.push(conditionalFormat(item, ranges, "formula", book, take));
    }
  }
  for (const block of elements(extension, "conditionalFormatting")) {
    const ranges = rangesOf(first(block.inner, "sqref")?.inner, rule);
    for (const item of elements(block.inner, "cfRule")) {
      if (listed.has(item.attrs.id)) continue;
      const read = conditionalFormat(item, ranges, "f", book, take);
      // The formulas of its steps are no formulas of the rule.
      if (read.colorScale || read.dataBar || read.iconSet) read.formulas = [];
      found.push({ ...read, extension: true });
    }
  }
  return found;
}

/** What follows the rows: merges, rules, lists, links and the filter. */
function tailFacts(tail, prefixes, book, facts, take) {
  let xml = bare(tail);
  xml = xml.slice(0, xml.lastIndexOf("</worksheet>"));
  // The sheet's own extensions repeat element names; they are read apart.
  let extension = "";
  for (const child of childElements(xml))
    if (child.name === "extLst") {
      extension = child.inner;
      xml = xml.slice(0, child.from) + xml.slice(child.to);
      break;
    }
  for (const { attrs } of elements(xml, "mergeCell")) {
    const range = rangeOf(attrs.ref);
    if (!range) continue;
    take("maxMerges");
    facts.merged.push(range);
  }
  const filter = first(xml, "autoFilter");
  const range = filter && rangeOf(filter.attrs.ref);
  if (range)
    facts.autoFilter = {
      ...range,
      filtered: /<filterColumn\b/.test(filter.inner),
    };
  for (const part of [xml, extension])
    for (const item of elements(part, "dataValidation"))
      facts.validations.push(validation(item, take));
  facts.conditionalFormats = conditionalFormats(xml, extension, book, take);
  for (const { attrs } of elements(xml, "hyperlink")) {
    const link = rangeOf(attrs.ref);
    if (!link) continue;
    take("maxHyperlinks");
    facts.hyperlinks.push({
      ...link,
      target: book.links.get(relationId(attrs, prefixes))?.target ?? null,
      location: attrs.location ?? null,
      display: attrs.display ?? null,
      tooltip: attrs.tooltip ?? null,
    });
  }
  facts.printSetup = /<(pageSetup|printOptions|headerFooter|rowBreaks)\b/.test(
    xml,
  );
}

/**
 * Reads a worksheet part. `onRow({ row, hidden, cells })` is awaited for each row with cells or
 * hidden; returning false stops reading (the facts after the rows are then missing).
 * Fills `facts` and returns it.
 */
export async function readSheetPart(chunks, book, facts, take, onRow) {
  const cursor = new Cursor(chunks, book.limits.maxPartBytes);
  const limit = book.limits.maxElementLength;
  const pieces = [];
  let open = null;
  let length = 0;
  while (!open) {
    const text = await cursor.through(">");
    if (text === null) break;
    pieces.push(text);
    length += text.length;
    if (length > limit) throw new ReadError(TOO_LARGE);
    if (FRAME.test(text)) open = text;
  }
  const head = pieces.join("") + (open ? "" : cursor.rest);
  if (!/<(?:[\w.-]+:)?worksheet\b/.test(head)) throw new ReadError(UNREADABLE);
  headFacts(head, facts, book.limits);
  // A worksheet always has its `sheetData`, if an empty one.
  if (!open) throw new ReadError(UNREADABLE);
  const prefix = /<([\w.-]+:)?sheetData\b/.exec(open)?.[1] ?? "";
  const formulaOf = formulaReader(take);
  let rowAt = -1;
  let rows = 0;
  let columns = 0;
  cursor.limit = limit;
  if (!/\/>\s*$/.test(open))
    for await (const { attrs, inner } of cursor.children(
      prefix,
      "row",
      "sheetData",
    )) {
      const number = Number(attrs.r);
      rowAt = Number.isInteger(number) && number > 0 ? number - 1 : rowAt + 1;
      if (rowAt >= 1_048_576) throw new ReadError(UNREADABLE);
      const hidden = flag(attrs.hidden);
      if (hidden) {
        if (facts.hiddenRows.length >= book.limits.maxHiddenRows)
          throw new ReadError(TOO_LARGE);
        facts.hiddenRows.push(rowAt);
      }
      const cells = readRow(inner, rowAt, book, formulaOf, take);
      if (cells.length) {
        rows = Math.max(rows, rowAt + 1);
        columns = Math.max(columns, cells.at(-1).column + 1);
        facts.used = { rows, columns };
      }
      if (!cells.length && !hidden) continue;
      if ((await onRow({ row: rowAt, hidden, cells })) === false) return facts;
    }
  cursor.limit = book.limits.maxPartBytes;
  const tail = await cursor.remainder();
  if (!/<\/(?:[\w.-]+:)?worksheet>\s*$/.test(tail))
    throw new ReadError(UNREADABLE);
  tailFacts(tail, relationPrefixes(head + tail), book, facts, take);
  return facts;
}
