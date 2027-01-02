/**
 * DG-587: the Create window's table: what it starts from, which tables of a template come along,
 * and whether the example rows do. One table is made as a table; two or more as a workbook. The
 * picture and Create read the same text, so that what is shown is what is made. Pure.
 */
import {
  BLANK_TABLE,
  TABLE_TEMPLATES,
  tableTemplate,
  withoutExamples,
  withTitle,
  type ExampleRow,
} from "../../spec/table-templates.mjs";
import {
  gridTable,
  keptKeys,
  startTables,
  type TableStart as Start,
} from "../../spec/table-start.mjs";
import { templateParts, type GivenTable } from "../../spec/table-workbook.mjs";
import { templateHasRows } from "../../managed/tables/table-template-text";
import type { DocumentTemplate } from "../../managed/document-kinds";
import { parseDelimited, readDelimitedText } from "../../spec/delimited.mjs";
import { templateStartId } from "../../whiteboard/create-start";

/** The start whose rows a person brings: copied rows or a CSV file. */
export const SHEET_START = "sheet";
export const SHEET_ACCEPT = ".csv,.tsv,.txt,text/csv";
/** DG-592: the Excel files the workbook import takes. */
export const EXCEL_ACCEPT = ".xlsx,.xlsm";
export const isExcelName = (name: string): boolean => /\.xls[xm]$/i.test(name);
/** What an Excel file becomes: tables that calculate, or its content as text. */
export type ExcelAs = "workbook" | "document";

export interface SheetData {
  from: "paste" | "file";
  yaml: string | null;
  rows: readonly ExampleRow[];
  error: string;
  /** The file's name; "" for copied rows. */
  source: string;
  /** DG-592: an Excel file, which is not read here. */
  excel?: File;
}

export interface TableDraft {
  startId: string;
  rows: "empty" | "examples";
  /** The keys of the template's tables that stay out. */
  leaveOut: readonly string[];
  data: SheetData;
  /** DG-592: what an Excel file is to become. */
  makes: ExcelAs;
}

export const noSheet = (from: SheetData["from"], source = ""): SheetData => ({
  from,
  yaml: null,
  rows: [],
  error: "",
  source,
});

export const initialTable = (startId = BLANK_TABLE.id): TableDraft => ({
  startId,
  rows: "empty",
  leaveOut: [],
  data: noSheet("paste"),
  makes: "workbook",
});

/** What is made: read by the picture, and by the target when it creates. */
export interface TableMake {
  /** The workbook's own text; null for one table, which needs none. */
  workbook: string | null;
  tables: readonly GivenTable[];
  /** Whether the rows shown are made too. */
  withRows: boolean;
  /** The rows a person brought, for the one table made from them. */
  rows: readonly ExampleRow[] | null;
}

export const readTableMake = (text: string): TableMake =>
  JSON.parse(text) as TableMake;

const ownStarts = new WeakMap<DocumentTemplate, Start & { rows: boolean }>();
/** A saved template, or a table kept among the templates; read once. */
function ownStart(own: DocumentTemplate): Start & { rows: boolean } {
  const held = ownStarts.get(own);
  if (held) return held;
  const parts = templateParts(own.text);
  const start = parts
    ? { ...parts, name: own.title, rows: templateHasRows(parts.tables) }
    : {
        name: own.title,
        tables: [{ key: "table", title: own.title, yaml: own.text }],
        rows: false,
      };
  ownStarts.set(own, start);
  return start;
}

/** The start in force; a template that is gone is the blank table. */
export function tableStart(
  draft: TableDraft,
  templates: readonly DocumentTemplate[],
): Start {
  const own = templates.find(
    (template) => templateStartId(template.id) === draft.startId,
  );
  if (own) return ownStart(own);
  return tableTemplate(draft.startId) ?? BLANK_TABLE;
}

/** The tables of the start that are made: at least one, whatever was left out. */
export const keptTables = (start: Start, draft: TableDraft): string[] =>
  keptKeys(start, draft.leaveOut);

/** The draft with the table `key` in or out of those kept. */
export const toggleTable = (
  draft: TableDraft,
  all: readonly { key: string }[],
  kept: readonly string[],
  key: string,
): TableDraft => ({
  ...draft,
  leaveOut: all
    .map((table) => table.key)
    .filter((each) => (each === key) === kept.includes(each)),
});

/** Whether a workbook is made: two or more tables. */
export const makesWorkbook = (
  draft: TableDraft,
  templates: readonly DocumentTemplate[],
): boolean =>
  draft.startId !== SHEET_START &&
  keptTables(tableStart(draft, templates), draft).length > 1;

export function tableText(
  draft: TableDraft,
  templates: readonly DocumentTemplate[],
  name: string,
): { text: string; error: string } {
  const answer = (make: TableMake) => ({
    text: JSON.stringify(make),
    error: "",
  });
  if (draft.startId === SHEET_START) {
    const { yaml, rows, error } = draft.data;
    if (yaml === null) return { text: "", error };
    return answer({
      workbook: null,
      tables: [{ key: "table", yaml: withTitle(yaml, name) }],
      withRows: true,
      rows,
    });
  }
  const start = tableStart(draft, templates);
  return answer({
    ...startTables(start, keptTables(start, draft), name),
    withRows: draft.rows === "examples",
    rows: null,
  });
}

/** Whether the start has rows to show: a blank table has none, a saved template may. */
export function hasExamples(
  draft: TableDraft,
  templates: readonly DocumentTemplate[],
): boolean {
  if (draft.startId === SHEET_START) return false;
  const own = templates.find(({ id }) => templateStartId(id) === draft.startId);
  return own
    ? ownStart(own).rows
    : TABLE_TEMPLATES.some(({ id }) => id === draft.startId);
}

/** `[cells]` with a header row as the table made of them. */
const fromGrid = (grid: string[][], data: SheetData): SheetData => ({
  ...data,
  ...gridTable(grid),
});

export function pastedSheet(text: string): SheetData {
  const data = noSheet("paste");
  return fromGrid(parseDelimited(text, "\t"), data);
}

export async function fileSheet(file: File): Promise<SheetData> {
  const data = noSheet("file", file.name);
  if (!/\.(csv|tsv|txt)$/i.test(file.name))
    return {
      ...data,
      error: "Atlas reads CSV files here. Save the sheet as CSV first.",
    };
  return fromGrid(readDelimitedText(await file.text()).grid, data);
}

/** One table's text as it is stored. */
export const storedTable = (yaml: string): string => withoutExamples(yaml);
