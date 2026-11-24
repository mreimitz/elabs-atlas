/**
 * DG-388 milestone 4: a PDF or Office file imported as a private draft, through the deployment's
 * convert service (`POST /api/v1/folders/{id}/file-imports`). The pure parts: the strict guards
 * of the answers, the type check by name and the report's words. The import itself, which the
 * Create dialog's "Start from: A file" and a file dropped on a folder share, is
 * `file-import-flow.ts`.
 *
 * The report is answered once and not stored: it is shown once, as the import's notice, when the
 * draft opens.
 */
import { array, boolean, integer, shape, string, uuid } from "./guards";

export const FILE_IMPORT_LABELS = {
  /** The "Start from" option of the Create dialog's Document step. */
  startFrom: "A file",
  hint: "PDF, Word, PowerPoint or Excel, converted into a private draft.",
  /** The one sentence an Atlas without a convert service shows in place of the hint. */
  unavailable: "File import is not set up on this Atlas.",
  checking: "Checking whether this Atlas imports files…",
  fileField: "File",
  fileHint: "The draft takes its title from the file.",
  noFile: "Choose a file to import.",
  willWrite:
    "Atlas converts the file when you choose Create; the draft opens with its text.",
  unsupported: "Atlas imports PDF, Word, PowerPoint and Excel files.",
  importing: (name: string) => `Importing ${name}…`,
  imported: (title: string) => `Imported “${title}” as a private draft`,
  failed: "The file was not imported",
  notInCatalog:
    "A document cannot be saved under Catalog; choose another folder.",
} as const;

/** The file types the import accepts, by extension (the server decides by the same rule). */
export const FILE_IMPORT_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
] as const;
export const FILE_IMPORT_ACCEPT = FILE_IMPORT_EXTENSIONS.join(",");

/** Whether `name` ends in an extension the import accepts (any case). */
export function importableFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return FILE_IMPORT_EXTENSIONS.some(
    (extension) => lower.endsWith(extension) && lower.length > extension.length,
  );
}

export interface FileImportReport {
  engine: { name: string; version: string };
  sourceSha256: string;
  pages: number;
  tables: number;
  figures: number;
  uncertainPages: number[];
  headings: number;
  furniture: { removed: number; lines: string[] };
  headingLevelsRebuilt: number;
}

export interface FileImport {
  documentId: string;
  revisionId: string;
  title: string;
  report: FileImportReport;
}

const COUNT_MAX = Number.MAX_SAFE_INTEGER;

/** `GET /api/v1/file-import-service`: `{ available }`. */
export function parseFileImportService(
  value: unknown,
  where = "FileImportService",
): { available: boolean } {
  const v = shape(value, where, ["available"]);
  return { available: boolean(v.available, `${where}.available`) };
}

/** The strict guard of a file import answer: exact keys and the contract's bounds. */
export function parseFileImport(
  value: unknown,
  where = "FileImport",
): FileImport {
  const v = shape(value, where, [
    "documentId",
    "revisionId",
    "title",
    "report",
  ]);
  const r = shape(v.report, `${where}.report`, [
    "engine",
    "sourceSha256",
    "pages",
    "tables",
    "figures",
    "uncertainPages",
    "headings",
    "furniture",
    "headingLevelsRebuilt",
  ]);
  const engine = shape(r.engine, `${where}.report.engine`, ["name", "version"]);
  const furniture = shape(r.furniture, `${where}.report.furniture`, [
    "removed",
    "lines",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    title: string(v.title, `${where}.title`, { min: 1, max: 4096 }),
    report: {
      engine: {
        name: string(engine.name, `${where}.report.engine.name`, {
          min: 1,
          max: 64,
        }),
        version: string(engine.version, `${where}.report.engine.version`, {
          min: 1,
          max: 64,
        }),
      },
      sourceSha256: string(r.sourceSha256, `${where}.report.sourceSha256`, {
        min: 64,
        max: 64,
        pattern: /^[a-f0-9]{64}$/,
      }),
      pages: integer(r.pages, `${where}.report.pages`, 0, 10_000),
      tables: integer(r.tables, `${where}.report.tables`, 0, COUNT_MAX),
      figures: integer(r.figures, `${where}.report.figures`, 0, COUNT_MAX),
      uncertainPages: array(
        r.uncertainPages,
        `${where}.report.uncertainPages`,
        10_000,
        (page, w) => integer(page, w, 1, 10_000),
      ),
      headings: integer(r.headings, `${where}.report.headings`, 0, COUNT_MAX),
      furniture: {
        removed: integer(
          furniture.removed,
          `${where}.report.furniture.removed`,
          0,
          COUNT_MAX,
        ),
        lines: array(
          furniture.lines,
          `${where}.report.furniture.lines`,
          20,
          (line, w) => string(line, w, { max: 120 }),
        ),
      },
      headingLevelsRebuilt: integer(
        r.headingLevelsRebuilt,
        `${where}.report.headingLevelsRebuilt`,
        0,
        COUNT_MAX,
      ),
    },
  };
}

const counted = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "pages 3, 7 and 9", at most 10 named. */
function pageList(pages: readonly number[]): string {
  const shown = pages.slice(0, 10);
  const more = pages.length - shown.length;
  const words = shown.map(String);
  if (more > 0) words.push(`${more} more`);
  const joined =
    words.length > 1
      ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
      : words[0];
  return `${pages.length === 1 ? "page" : "pages"} ${joined}`;
}

/** The report in plain sentences: what came over, what to check, what was left out. */
export function fileImportReportText(report: FileImportReport): string {
  const parts = [
    `${counted(report.pages, "page", "pages")}, ${counted(report.tables, "table", "tables")}, ${counted(report.figures, "picture", "pictures")} and ${counted(report.headings, "heading", "headings")}.`,
  ];
  if (report.uncertainPages.length)
    parts.push(
      `Check ${pageList(report.uncertainPages)}: the converter was unsure there.`,
    );
  if (report.furniture.removed)
    parts.push(
      `${counted(report.furniture.removed, "line", "lines")} of page numbers, headers or footers left out.`,
    );
  if (report.headingLevelsRebuilt)
    parts.push(
      `${counted(report.headingLevelsRebuilt, "heading", "headings")} took ${report.headingLevelsRebuilt === 1 ? "its" : "their"} level from ${report.headingLevelsRebuilt === 1 ? "its" : "their"} section number.`,
    );
  return parts.join(" ");
}
