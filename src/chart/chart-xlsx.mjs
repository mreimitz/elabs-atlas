/**
 * DG-559 milestone 1: the sheets of an Excel workbook (.xlsx, .xlsm) as grids of text, read in
 * the browser with nothing but the platform: the ZIP container through its central directory,
 * its deflated parts through `DecompressionStream("deflate-raw")`, and the SpreadsheetML parts
 * (workbook, relationships, shared strings, styles, worksheets) as text. No library and no
 * convert service: the deployment's convert service (`server/managed/file-import-services.mjs`)
 * may be absent, and a chart's data never leaves the browser to be read.
 *
 * What a cell becomes: its saved value as the sheet shows it, as text. A number formatted as a
 * date is written `YYYY-MM-DD` (`YYYY-MM` when the format shows no day, `YYYY` when it shows a
 * year only), a time of day `HH:MM`, a length of time (`[h]:mm`) in hours and minutes past 24
 * hours too, a percentage `25%`, a boolean `TRUE` or `FALSE`. A
 * formula cell gives its saved result; one without a saved result, and an error value such as
 * `#DIV/0!`, is left empty and counted. A merged range keeps its value in its first cell, as
 * Excel stores it, and is counted.
 *
 * `readXlsx(bytes)` resolves to `{ sheets, notOffered, error }`: the worksheets that are not
 * hidden, in workbook order, each `{ name, grid, counts }` (`counts`: `formulaWithoutValue`,
 * `errorCells`, `mergedRanges`); how many sheets are hidden or hold no cells (chart sheets);
 * and `error`, a plain sentence, when the file cannot be read (then `sheets` is empty).
 */

/** Inflated bytes allowed for one part of the workbook: a guard against a ZIP bomb. */
export const XLSX_PART_LIMIT = 64 * 1024 * 1024;
/** Sheet rows read at most; rows past it are counted, not stored. */
const ROW_CEILING = 1_048_576;

class ReadError extends Error {}

// ---------------------------------------------------------------- ZIP

const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) +
  bytes[at + 3] * 0x1000000;

/** The entries of a ZIP archive by name, from its central directory. */
function zipEntries(bytes) {
  const floor = Math.max(0, bytes.length - 0xffff - 22);
  let end = -1;
  for (let at = bytes.length - 22; at >= floor; at -= 1)
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  if (end < 0) throw new ReadError("The file is not a readable Excel file.");
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const entries = new Map();
  const names = new TextDecoder("utf-8");
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50)
      throw new ReadError("The file is not a readable Excel file.");
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const packed = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const offset = u32(bytes, at + 42);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { flags, method, packed, size, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflateRaw(data, limit) {
  if (typeof DecompressionStream === "undefined")
    throw new ReadError(
      "This browser cannot open Excel files. Save the sheet as CSV and upload that.",
    );
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ReadError("The workbook is too large to read.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** One entry's text, or null when the archive has no entry of that name. */
async function entryText(bytes, entries, name) {
  const entry = entries.get(name);
  if (!entry) return null;
  if (entry.flags & 1)
    throw new ReadError(
      "The workbook is protected by a password. Remove the password in Excel, then upload it again.",
    );
  const at = entry.offset;
  if (u32(bytes, at) !== 0x04034b50)
    throw new ReadError("The file is not a readable Excel file.");
  const start = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
  const data = bytes.subarray(start, start + entry.packed);
  let raw;
  if (entry.method === 0) raw = data;
  else if (entry.method === 8) raw = await inflateRaw(data, XLSX_PART_LIMIT);
  else
    throw new ReadError("The workbook is packed in a way Atlas cannot read.");
  return new TextDecoder("utf-8").decode(raw);
}

// ---------------------------------------------------------------- XML

/** Without namespace prefixes on elements (`<x:row>` is `<row>`). */
const bare = (xml) =>
  xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");

function attributes(text) {
  const found = {};
  for (const match of text.matchAll(
    /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  ))
    found[match[1]] = decode(match[2] ?? match[3] ?? "");
  return found;
}

function decode(text) {
  return text
    .replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, name) => {
      if (name[0] === "#")
        return String.fromCodePoint(
          name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)),
        );
      return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[name];
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

/** The text of every `<t>` in a string item, without phonetic runs. */
function itemText(xml) {
  let text = "";
  for (const match of xml
    .replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")
    .matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g))
    text += decode(match[1] ?? "");
  return text;
}

function relationships(xml, base) {
  const byId = new Map();
  for (const match of bare(xml ?? "").matchAll(
    /<Relationship\b([^>]*?)\/?>/g,
  )) {
    const { Id, Target, Type = "" } = attributes(match[1] ?? "");
    if (!Id || !Target) continue;
    byId.set(Id, { target: resolve(base, Target), type: Type });
  }
  return byId;
}

function resolve(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

// ---------------------------------------------------------------- formats

const BUILTIN_FORMATS = {
  9: "percent",
  10: "percent",
  14: "day",
  15: "day",
  16: "day",
  17: "month",
  18: "time",
  19: "time",
  20: "time",
  21: "time",
  22: "day",
  45: "time",
  46: "elapsed",
  47: "time",
};
for (let id = 27; id <= 36; id += 1) BUILTIN_FORMATS[id] = "day";
for (let id = 50; id <= 58; id += 1) BUILTIN_FORMATS[id] = "day";

/**
 * What a number format shows: `number`, `percent`, `day`, `month` (a month name alone too),
 * `year`, `time` (of day) or `elapsed` (`[h]:mm`, a length of time).
 */
export function formatKind(id, code) {
  if (code === undefined) return BUILTIN_FORMATS[id] ?? "number";
  const written = code
    .split(";")[0]
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "");
  if (/\[(h+|m+|s+)\]/i.test(written)) return "elapsed";
  const shown = written.replace(/\[[^\]]*\]/g, "").toLowerCase();
  if (shown.includes("%")) return "percent";
  if (/[dy]/.test(shown))
    return /d/.test(shown) ? "day" : /m/.test(shown) ? "month" : "year";
  if (/[hs]/.test(shown)) return "time";
  if (/m/.test(shown)) return "month";
  return "number";
}

function styleKinds(xml) {
  const text = bare(xml ?? "");
  const codes = new Map();
  for (const match of text.matchAll(/<numFmt\b([^>]*?)\/?>/g)) {
    const { numFmtId, formatCode } = attributes(match[1] ?? "");
    if (numFmtId !== undefined && formatCode !== undefined)
      codes.set(Number(numFmtId), formatCode);
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(text)?.[1] ?? "";
  return [...xfs.matchAll(/<xf\b([^>]*?)\/?>/g)].map((match) => {
    const id = Number(attributes(match[1] ?? "").numFmtId ?? 0);
    return formatKind(id, codes.get(id));
  });
}

const pad = (value, width = 2) => String(value).padStart(width, "0");

/** A date serial as the sheet shows it. */
export function serialText(serial, kind, date1904 = false) {
  if (kind === "elapsed") {
    const minutes = Math.round(Math.abs(serial) * 1440);
    return `${serial < 0 ? "-" : ""}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  if (kind === "time") {
    const minutes = Math.round((serial - Math.floor(serial)) * 1440) % 1440;
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  let days = Math.floor(serial);
  // The 1900 system counts a 29 February 1900 that never was.
  if (!date1904 && days < 60) days += 1;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(base + days * 86_400_000);
  const year = pad(date.getUTCFullYear(), 4);
  if (kind === "year") return year;
  const month = `${year}-${pad(date.getUTCMonth() + 1)}`;
  return kind === "month" ? month : `${month}-${pad(date.getUTCDate())}`;
}

/** A number in digits: never with an exponent, which no column of numbers takes. */
export const plainNumber = (value) =>
  value.toLocaleString("en-US", {
    useGrouping: false,
    maximumSignificantDigits: 15,
  });

// ---------------------------------------------------------------- sheets

function columnIndex(reference) {
  const letters = /^[A-Z]+/i.exec(reference)?.[0]?.toUpperCase() ?? "";
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function readSheet(xml, shared, kinds, date1904) {
  const text = bare(xml);
  const counts = { formulaWithoutValue: 0, errorCells: 0, mergedRanges: 0 };
  const grid = [];
  let rowAt = -1;
  for (const row of text.matchAll(
    /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
  )) {
    const number = Number(attributes(row[1] ?? "").r);
    rowAt = Number.isInteger(number) && number > 0 ? number - 1 : rowAt + 1;
    if (rowAt >= ROW_CEILING) break;
    const cells = [];
    let columnAt = -1;
    for (const cell of (row[2] ?? "").matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const { r, t = "n", s } = attributes(cell[1] ?? "");
      columnAt = r ? columnIndex(r) : columnAt + 1;
      if (columnAt < 0 || columnAt > 16_383) continue;
      const inner = cell[2] ?? "";
      const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      const formula = /<f\b/.test(inner);
      let shown = "";
      if (t === "e") {
        counts.errorCells += 1;
      } else if (t === "inlineStr") {
        shown = itemText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "");
      } else if (value === undefined || value === "") {
        if (formula) counts.formulaWithoutValue += 1;
      } else if (t === "s") {
        shown = shared[Number(value)] ?? "";
      } else if (t === "str") {
        shown = decode(value);
      } else if (t === "b") {
        shown = value.trim() === "1" ? "TRUE" : "FALSE";
      } else if (t === "d") {
        shown = decode(value).slice(0, 10);
      } else {
        const number = Number(value);
        const kind = kinds[Number(s ?? 0)] ?? "number";
        if (!Number.isFinite(number)) shown = decode(value);
        else if (kind === "percent") shown = `${plainNumber(number * 100)}%`;
        else if (kind !== "number") shown = serialText(number, kind, date1904);
        else shown = plainNumber(number);
      }
      if (shown !== "") cells[columnAt] = shown;
    }
    if (cells.length > 0) {
      grid[rowAt] = Array.from(cells, (cell) => cell ?? "");
    }
  }
  for (let index = 0; index < grid.length; index += 1)
    if (!grid[index]) grid[index] = [];
  const merges = /<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/.exec(text)?.[1];
  if (merges)
    counts.mergedRanges = [...merges.matchAll(/<mergeCell\b/g)].length;
  return { grid, counts };
}

/** The sheets of a workbook's bytes; see the module comment. */
export async function readXlsx(bytes) {
  try {
    const entries = zipEntries(bytes);
    const root = relationships(
      await entryText(bytes, entries, "_rels/.rels"),
      "",
    );
    const workbookPath =
      [...root.values()].find((item) => item.type.endsWith("/officeDocument"))
        ?.target ?? "xl/workbook.xml";
    const workbookXml = await entryText(bytes, entries, workbookPath);
    if (workbookXml === null)
      throw new ReadError(
        "The file holds no Excel workbook. Atlas reads .xlsx files and CSV.",
      );
    const folder = workbookPath.split("/").slice(0, -1).join("/");
    const name = workbookPath.split("/").at(-1);
    const rels = relationships(
      await entryText(bytes, entries, `${folder}/_rels/${name}.rels`),
      folder,
    );
    const workbook = bare(workbookXml);
    const date1904 = /<workbookPr\b[^>]*date1904\s*=\s*["'](1|true)["']/.test(
      workbook,
    );
    const byType = (suffix) =>
      [...rels.values()].find((item) => item.type.endsWith(suffix))?.target;
    const sharedXml = await entryText(
      bytes,
      entries,
      byType("/sharedStrings") ?? `${folder}/sharedStrings.xml`,
    );
    const shared = [
      ...bare(sharedXml ?? "").matchAll(
        /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g,
      ),
    ].map((match) => itemText(match[1] ?? ""));
    const kinds = styleKinds(
      await entryText(
        bytes,
        entries,
        byType("/styles") ?? `${folder}/styles.xml`,
      ),
    );
    const sheets = [];
    let notOffered = 0;
    for (const match of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
      const found = attributes(match[1] ?? "");
      const rel = rels.get(found["r:id"] ?? found.id ?? "");
      if (
        !rel ||
        !rel.type.endsWith("/worksheet") ||
        (found.state && found.state !== "visible")
      ) {
        notOffered += 1;
        continue;
      }
      const xml = await entryText(bytes, entries, rel.target);
      if (xml === null) {
        notOffered += 1;
        continue;
      }
      sheets.push({
        name: found.name ?? `Sheet ${sheets.length + 1}`,
        ...readSheet(xml, shared, kinds, date1904),
      });
    }
    if (sheets.length === 0)
      throw new ReadError("The workbook has no sheet Atlas can read.");
    return { sheets, notOffered, error: null };
  } catch (failure) {
    if (failure instanceof ReadError)
      return { sheets: [], notOffered: 0, error: failure.message };
    return {
      sheets: [],
      notOffered: 0,
      error: "The file is not a readable Excel file.",
    };
  }
}
