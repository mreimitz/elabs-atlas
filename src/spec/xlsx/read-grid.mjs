/**
 * DG-559 milestone 1 (moved here by DG-592): the sheets of an Excel workbook (.xlsx, .xlsm) as grids of text, read in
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

import { formatKind, plainNumber, serialText } from "./formats.mjs";
import { attributes, bare, decode, itemText, relationships } from "./xml.mjs";
import {
  entryChunks,
  ReadError,
  TOO_LARGE,
  UNREADABLE,
  zipEntries,
} from "./zip.mjs";

export { formatKind, plainNumber, serialText };

/** Inflated bytes allowed for one part of the workbook: a guard against a ZIP bomb. */
export const XLSX_PART_LIMIT = 64 * 1024 * 1024;
/** Sheet rows read at most; rows past it are counted, not stored. */
const ROW_CEILING = 1_048_576;

/** One entry's text, or null when the archive has no entry of that name. */
async function entryText(bytes, entries, name) {
  const entry = entries.get(name);
  if (!entry) return null;
  const decoder = new TextDecoder("utf-8");
  const pieces = [];
  // A stored part is no larger than the file itself; only inflation is bounded.
  const allow = (_, total) => {
    if (entry.method === 8 && total > XLSX_PART_LIMIT)
      throw new ReadError(TOO_LARGE);
  };
  for await (const chunk of entryChunks(bytes, entry, allow))
    pieces.push(decoder.decode(chunk, { stream: true }));
  pieces.push(decoder.decode());
  return pieces.join("");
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
      error: UNREADABLE,
    };
  }
}
