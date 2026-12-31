/**
 * DG-592: an Excel workbook (.xlsx, .xlsm) as facts: every sheet with its typed cells,
 * formulas and formats, tables, rules, lists, comments, charts and what else it holds. It
 * reports only; what becomes a table is the analyser's question. Runs in Node and in a browser
 * with no library and no DOM parser. A file it cannot read gives a plain sentence in `error`.
 */
import { readChart, readDrawing } from "./drawings.mjs";
import { shownFormula } from "./formula-text.mjs";
import { budget, XLSX_LIMITS } from "./limits.mjs";
import { Package } from "./package.mjs";
import { cellAt, rangeOf } from "./ranges.mjs";
import { readSheetPart } from "./sheet.mjs";
import { readStyles, themeColors } from "./styles.mjs";
import {
  Cursor,
  elements,
  first,
  relationId,
  relationPrefixes,
  stringText,
  textOf,
} from "./xml.mjs";
import { PASSWORD, ReadError, TOO_LARGE, UNREADABLE } from "./zip.mjs";

export { XLSX_LIMITS };

const sentence = (failure) =>
  failure instanceof ReadError ? failure.message : UNREADABLE;
const ofType = (relationships, name) =>
  [...relationships.values()].filter((item) => item.type.endsWith(`/${name}`));
const flag = (value) => value === "1" || value === "true";
/** The parts relationships of one kind name, each once however often it is named. */
const targets = (relationships, name) => [
  ...new Set(ofType(relationships, name).map((item) => item.target)),
];

/**
 * A part belongs to one sheet. Another that names it is refused: Excel writes none such, and
 * reading it again for every sheet is work without end.
 */
function claim(owners, part, owner) {
  if (owners.has(part) && owners.get(part) !== owner)
    throw new ReadError(UNREADABLE);
  owners.set(part, owner);
}

async function sharedStrings(pack, part) {
  const strings = [];
  if (!pack.entries.has(part)) return strings;
  const cursor = new Cursor(pack.chunks(part), pack.limits.maxElementLength);
  let root = await cursor.tag();
  while (root && /^<[?!]/.test(root)) root = await cursor.tag();
  const prefix = /^<([\w.-]+:)?sst\b/.exec(root ?? "")?.[1] ?? "";
  if (!root || !/^<(?:[\w.-]+:)?sst\b/.test(root))
    throw new ReadError(UNREADABLE);
  if (root.endsWith("/>")) return strings;
  for await (const { inner } of cursor.children(prefix, "si", "sst")) {
    if (strings.length >= pack.limits.maxCells) throw new ReadError(TOO_LARGE);
    strings.push(stringText(inner));
  }
  // To its end, so that the part's checksum is verified.
  cursor.limit = pack.limits.maxPartBytes;
  await cursor.remainder();
  return strings;
}

async function externalLinks(pack, workbook, relationships, prefixes, take) {
  const found = [];
  const seen = new Set();
  for (const { attrs } of elements(workbook, "externalReference")) {
    take("maxObjects");
    const part = relationships.get(relationId(attrs, prefixes))?.target;
    const link = { index: found.length + 1, target: null, sheetNames: [] };
    if (part) {
      if (seen.has(part)) throw new ReadError(UNREADABLE);
      seen.add(part);
      const own = await pack.relationships(part);
      link.target = [...own.values()][0]?.target ?? null;
      for (const name of elements(await pack.xml(part), "sheetName")) {
        take("maxNames");
        link.sheetNames.push(name.attrs.val);
      }
    }
    found.push(link);
  }
  return found;
}

function definedNames(workbook, sheets, take) {
  const found = [];
  for (const { attrs, inner } of elements(workbook, "definedName")) {
    take("maxNames");
    found.push({
      name: attrs.name,
      formula: shownFormula(textOf(inner)),
      sheet:
        attrs.localSheetId === undefined
          ? null
          : (sheets[Number(attrs.localSheetId)]?.name ?? null),
      hidden: flag(attrs.hidden),
    });
  }
  return found;
}

/** The people threaded comments name, by id. */
async function people(pack, relationships, take) {
  const found = new Map();
  for (const target of targets(relationships, "person"))
    for (const { attrs } of elements(await pack.xml(target), "person")) {
      take("maxComments");
      found.set(attrs.id, attrs.displayName ?? null);
    }
  return found;
}

/** The parts that are named and never read: macros, data connections, embedded files. */
function unreadParts(pack) {
  const names = [...pack.entries.keys()];
  return {
    macros: names.filter((name) =>
      /(^|\/)(vbaProject\.bin|macrosheets\/[^/]+\.xml)$/i.test(name),
    ),
    connections: names.some((name) => /(^|\/)connections\.xml$/.test(name)),
    embedded: names.filter((name) => /\/embeddings\/[^/]+$/.test(name)),
  };
}

/** The signature of the old binary container, which also wraps a password-protected file. */
const COMPOUND = [0xd0, 0xcf, 0x11, 0xe0];
/** The stream name of an encrypted workbook, as the container's directory writes it. */
const ENCRYPTED = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
const OLD_EXCEL =
  "This is an old Excel file (.xls). Save it as .xlsx in Excel and upload that.";

function holds(bytes, wanted) {
  for (
    let at = bytes.indexOf(wanted[0]);
    at >= 0;
    at = bytes.indexOf(wanted[0], at + 1)
  )
    if (wanted.every((byte, index) => bytes[at + index] === byte)) return true;
  return false;
}

async function open(bytes, options) {
  const limits = { ...XLSX_LIMITS, ...options };
  if (COMPOUND.every((byte, index) => bytes[index] === byte))
    throw new ReadError(holds(bytes, ENCRYPTED) ? PASSWORD : OLD_EXCEL);
  const take = budget(limits);
  const pack = new Package(bytes, limits);
  const root = await pack.relationships("");
  const path = ofType(root, "officeDocument")[0]?.target ?? "xl/workbook.xml";
  if (!pack.entries.has(path))
    throw new ReadError(
      "The file holds no Excel workbook. Atlas reads .xlsx files and CSV.",
    );
  const workbook = await pack.xml(path);
  const relationships = await pack.relationships(path);
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const part = (type, fallback) =>
    ofType(relationships, type)[0]?.target ?? `${folder}${fallback}`;
  const theme = themeColors(await pack.xml(part("theme", "theme/theme1.xml")));
  const styles = readStyles(
    await pack.xml(part("styles", "styles.xml")),
    theme,
    take,
  );
  const shared = await sharedStrings(
    pack,
    part("sharedStrings", "sharedStrings.xml"),
  );
  const prefixes = relationPrefixes(workbook);
  const sheets = [];
  for (const { attrs } of elements(workbook, "sheet")) {
    take("maxSheets");
    const relationship = relationships.get(relationId(attrs, prefixes));
    // A sheet that cannot be found would be missing without a word.
    if (!relationship) throw new ReadError(UNREADABLE);
    const type = relationship.type.split("/").at(-1);
    const state = attrs.state ?? "visible";
    sheets.push({
      name: attrs.name ?? `Sheet ${sheets.length + 1}`,
      index: sheets.length,
      kind: type === "worksheet" || type === "chartsheet" ? type : "other",
      state,
      hidden: state !== "visible",
      part: relationship.target,
    });
  }
  if (new Set(sheets.map((item) => item.part)).size !== sheets.length)
    throw new ReadError(UNREADABLE);
  if (!sheets.length)
    throw new ReadError("The workbook has no sheet Atlas can read.");
  const date1904 = flag(
    /<workbookPr\b[^<>]*?date1904\s*=\s*["'](\w+)/.exec(workbook)?.[1],
  );
  return {
    pack,
    book: { ...styles, theme, shared, date1904, limits },
    take,
    owners: new Map(),
    caches: new Map(),
    people: await people(pack, relationships, take),
    date1904,
    sheets,
    names: definedNames(workbook, sheets, take),
    externalLinks: await externalLinks(
      pack,
      workbook,
      relationships,
      prefixes,
      take,
    ),
    ...unreadParts(pack),
  };
}

// ---------------------------------------------------------------- beside the cells

async function tableFacts(pack, part, take) {
  take("maxObjects");
  const table = first(await pack.xml(part), "table");
  const range = rangeOf(table?.attrs.ref);
  if (!range) throw new ReadError(UNREADABLE);
  const { attrs, inner } = table;
  const formulaOf = (xml, name) => {
    const found = first(xml, name);
    return found ? shownFormula(textOf(found.inner)) : null;
  };
  return {
    name: attrs.name ?? attrs.displayName,
    displayName: attrs.displayName ?? attrs.name,
    ...range,
    headerRows: Number(attrs.headerRowCount ?? 1),
    totalsRows: Number(attrs.totalsRowCount ?? 0),
    autoFilter: /<autoFilter\b/.test(inner),
    columns: Array.from(elements(inner, "tableColumn"), (column) => ({
      name: (take("maxFields"), column.attrs.name ?? ""),
      totalsFunction: column.attrs.totalsRowFunction ?? null,
      totalsLabel: column.attrs.totalsRowLabel ?? null,
      formula: formulaOf(column.inner, "calculatedColumnFormula"),
      totalsFormula: formulaOf(column.inner, "totalsRowFormula"),
    })),
  };
}

async function commentFacts(pack, persons, take, own) {
  const found = new Map();
  const note = (ref, author, text, threaded) => {
    const at = cellAt(ref);
    if (at) found.set(ref, { ref, ...at, author, text, threaded });
  };
  for (const target of own("comments")) {
    const xml = await pack.xml(target);
    const authors = Array.from(elements(xml, "author"), (a) => {
      take("maxComments");
      // `tc={...}` stands in for a thread's writer and is nobody's name.
      const name = textOf(a.inner);
      return name.startsWith("tc=") ? null : name;
    });
    for (const { attrs, inner } of elements(xml, "comment")) {
      take("maxComments");
      note(
        attrs.ref,
        authors[Number(attrs.authorId ?? 0)] ?? null,
        stringText(first(inner, "text")?.inner ?? ""),
        false,
      );
    }
  }
  // A threaded comment also stands as an old-style one; its own words win.
  const threads = new Map();
  for (const target of own("threadedComment"))
    for (const { attrs, inner } of elements(
      await pack.xml(target),
      "threadedComment",
    )) {
      take("maxComments");
      const thread = threads.get(attrs.ref) ?? {
        author: persons.get(attrs.personId) ?? null,
        lines: [],
      };
      thread.lines.push(textOf(first(inner, "text")?.inner ?? ""));
      threads.set(attrs.ref, thread);
    }
  for (const [ref, { author, lines }] of threads)
    note(ref, author ?? found.get(ref)?.author ?? null, lines.join("\n"), true);
  return [...found.values()];
}

/** A pivot cache's source and field names; several pivot tables share one, read once. */
async function pivotCache(pack, part, take, caches) {
  let found = caches.get(part);
  if (!found) {
    const xml = part ? await pack.xml(part) : "";
    found = {
      source: first(xml, "worksheetSource")?.attrs,
      fields: Array.from(
        elements(xml, "cacheField"),
        (field) => (take("maxFields"), field.attrs.name),
      ),
    };
    caches.set(part, found);
  }
  return found;
}

async function pivotFacts(pack, target, take, caches) {
  take("maxObjects");
  const definition = first(await pack.xml(target), "pivotTableDefinition");
  const own = await pack.relationships(target);
  const cache = ofType(own, "pivotCacheDefinition")[0]?.target;
  const { source, fields } = await pivotCache(pack, cache, take, caches);
  const counted = (list) =>
    Array.from(list, (item) => (take("maxFields"), item));
  const inner = definition?.inner ?? "";
  const listed = (list, item) =>
    counted(elements(first(inner, list)?.inner ?? "", item));
  const named = (list, item, key) =>
    listed(list, item)
      .map(({ attrs }) => fields[Number(attrs[key])])
      .filter((name) => name !== undefined);
  return {
    name: definition?.attrs.name ?? null,
    location: rangeOf(first(inner, "location")?.attrs.ref),
    source: source
      ? {
          sheet: source.sheet ?? null,
          ref: source.ref ?? null,
          name: source.name ?? null,
        }
      : null,
    rows: named("rowFields", "field", "x"),
    columns: named("colFields", "field", "x"),
    filters: named("pageFields", "pageField", "fld"),
    values: listed("dataFields", "dataField").map(({ attrs }) => ({
      name: attrs.name ?? null,
      field: fields[Number(attrs.fld)] ?? null,
      summary: attrs.subtotal ?? "sum",
    })),
  };
}

async function drawingFacts(pack, drawings, facts, take, claimed) {
  // A chart drawn several times is read once and counted every time.
  const charts = new Map();
  const chart = async (part) => {
    let found = charts.get(part);
    if (found) take("maxObjects", found.cost);
    else {
      claimed(part);
      let cost = 0;
      const value = readChart(await pack.xml(part), (name, amount = 1) => {
        take(name, amount);
        cost += amount;
      });
      charts.set(part, (found = { value, cost }));
    }
    return found.value;
  };
  for (const target of drawings) {
    const own = await pack.relationships(target);
    for (const item of readDrawing(await pack.xml(target), take)) {
      const { kind, id, name, anchor } = item;
      const to = own.get(id);
      if (kind === "shape")
        facts.shapes.push({ name, anchor, text: item.text });
      else if (kind === "image")
        facts.images.push({
          name,
          anchor,
          target: to?.target ?? null,
          external: to?.external ?? false,
        });
      else if (to)
        facts.charts.push({
          name,
          anchor,
          part: to.target,
          ...(await chart(to.target)),
        });
    }
  }
}

const emptyFacts = ({ name, index, kind, state, hidden }) => ({
  name,
  index,
  kind,
  state,
  hidden,
  used: { rows: 0, columns: 0 },
  frozen: null,
  hiddenRows: [],
  hiddenColumns: [],
  merged: [],
  tables: [],
  autoFilter: null,
  validations: [],
  conditionalFormats: [],
  comments: [],
  hyperlinks: [],
  charts: [],
  pivotTables: [],
  images: [],
  shapes: [],
  printSetup: false,
});

/** One sheet's facts, its rows handed to `onRow`. */
async function sheetFacts(opened, sheet, take, onRow) {
  const { pack, book } = opened;
  const facts = emptyFacts(sheet);
  if (sheet.kind === "other") return facts;
  if (!sheet.part || !pack.entries.has(sheet.part))
    throw new ReadError(UNREADABLE);
  const relationships = await pack.relationships(sheet.part);
  if (sheet.kind === "worksheet")
    await readSheetPart(
      pack.chunks(sheet.part),
      { ...book, links: relationships },
      facts,
      take,
      onRow,
    );
  const claimed = (part) => claim(opened.owners, part, sheet.index);
  const own = (kind) => {
    const found = targets(relationships, kind);
    found.forEach(claimed);
    return found;
  };
  for (const target of own("table"))
    facts.tables.push(await tableFacts(pack, target, take));
  facts.comments = await commentFacts(pack, opened.people, take, own);
  for (const target of own("pivotTable"))
    facts.pivotTables.push(await pivotFacts(pack, target, take, opened.caches));
  await drawingFacts(pack, own("drawing"), facts, take, claimed);
  return facts;
}

const summary = (opened) => ({
  date1904: opened.date1904,
  names: opened.names,
  externalLinks: opened.externalLinks,
  macros: opened.macros,
  connections: opened.connections,
  embedded: opened.embedded,
});

const failed = (failure) => ({
  error: sentence(failure),
  date1904: false,
  sheets: [],
  names: [],
  externalLinks: [],
  macros: [],
  connections: false,
  embedded: [],
});

/** The whole workbook with every cell; see the module comment. */
export async function readWorkbook(bytes, options = {}) {
  try {
    const opened = await open(bytes, options);
    const sheets = [];
    for (const sheet of opened.sheets) {
      const cells = [];
      const facts = await sheetFacts(opened, sheet, opened.take, (row) => {
        for (const cell of row.cells) cells.push(cell);
      });
      sheets.push({ ...facts, cells });
    }
    return { error: null, ...summary(opened), sheets };
  } catch (failure) {
    return failed(failure);
  }
}

/** A failure of the caller's own `onRows`, which is not the file's. */
class CallerFailure {
  constructor(cause) {
    this.cause = cause;
  }
}

/**
 * The workbook without its cells, and `readSheet(index, { batchRows, onRows })`, which hands a
 * sheet's rows over in batches and resolves to `{ error, sheet }`. `onRows` is awaited and may
 * return false to stop; what it throws is thrown on. The limits on inflated bytes and cells
 * count afresh for each sheet read, so one sheet is read at a time.
 *
 * The rows handed over are provisional until `readSheet` resolves with `error: null`: a fault
 * found later, a checksum mismatch too, comes after them. Stopping early skips the checksum.
 */
export async function openWorkbook(bytes, options = {}) {
  let opened;
  try {
    opened = await open(bytes, options);
  } catch (failure) {
    return {
      ...failed(failure),
      readSheet: async () => ({ error: sentence(failure), sheet: null }),
    };
  }
  const spent = opened.pack.spent;
  return {
    error: null,
    ...summary(opened),
    sheets: opened.sheets.map(({ name, index, kind, state, hidden }) => ({
      name,
      index,
      kind,
      state,
      hidden,
    })),
    async readSheet(index, { batchRows = 1000, onRows } = {}) {
      const sheet = opened.sheets[index];
      if (!sheet) return { error: "There is no such sheet.", sheet: null };
      let batch = [];
      let stopped = false;
      const hand = async () => {
        const rows = batch;
        batch = [];
        try {
          stopped = (await onRows?.(rows)) === false;
        } catch (cause) {
          throw new CallerFailure(cause);
        }
        return !stopped;
      };
      try {
        opened.pack.spent = spent;
        const facts = await sheetFacts(
          opened,
          sheet,
          budget(opened.book.limits),
          (row) => {
            batch.push(row);
            return batch.length < batchRows ? true : hand();
          },
        );
        if (!stopped && batch.length) await hand();
        return { error: null, sheet: facts };
      } catch (failure) {
        if (failure instanceof CallerFailure) throw failure.cause;
        return { error: sentence(failure), sheet: null };
      }
    },
  };
}
