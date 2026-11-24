/**
 * DG-388 milestone 4: a PDF or Office file imported as a private draft, through the deployment's
 * convert service (`POST /api/v1/folders/{id}/file-imports`). The pure parts: the strict guards
 * of the answers, the type check by name, the report's words, and the routing of "Import file…"
 * and of the Create dialog's "Start from: A file" (a YAML file to the YAML import, a PDF or Office
 * file to the convert service). The conversion itself, which both share with a file dropped on a
 * folder, is `file-import-flow.ts`.
 *
 * The report is answered once and not stored: it is shown once, as the import's notice, when the
 * draft opens.
 */
import { array, boolean, integer, shape, string, uuid } from "./guards";

export const FILE_IMPORT_LABELS = {
  /** The "Start from" option of the Create dialog's Document step. */
  startFrom: "A file",
  hint: "YAML, or PDF, Word, PowerPoint or Excel converted into a private draft.",
  /**
   * An Atlas without a convert service: the option's hint (it still takes YAML), and the
   * refusal of a PDF or Office file picked there (nothing is sent).
   */
  yamlOnly:
    "YAML only: converting PDF and Office files is not set up on this Atlas.",
  unavailable: "Converting PDF and Office files is not set up on this Atlas.",
  checking: "Checking whether this Atlas imports files…",
  fileField: "File",
  fileHint: "The draft takes its title from the file.",
  noFile: "Choose a file to import.",
  willWrite:
    "Atlas imports the file when you choose Create; the new document opens.",
  unsupported: "Atlas imports YAML, PDF, Word, PowerPoint and Excel files.",
  importing: (name: string) => `Importing ${name}…`,
  imported: (title: string) => `Imported “${title}” as a private draft`,
  failed: "The file was not imported",
  /** "Import file…" refused files of another type: the title over `unsupported`. */
  refused: (names: readonly string[]) =>
    names.length === 1
      ? `“${names[0]}” was not imported`
      : `${names.length} files were not imported`,
  /** The YAML import's reference review was cancelled from the Create dialog. */
  cancelled: "The import was cancelled; nothing was created.",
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
  return endsIn(name, FILE_IMPORT_EXTENSIONS);
}

/** YAML documents: the extensions the YAML import takes (`import-yaml.ts`). */
export const YAML_IMPORT_EXTENSIONS = [".yaml", ".yml"] as const;

/**
 * "Import file…" (owner requirement 2026-11-24, DG-388): one picker for both kinds. The YAML part
 * is the YAML import's own accept list (`src/io/files.ts` `YAML_ACCEPT`).
 */
export const IMPORT_FILE_ACCEPT = [
  ...YAML_IMPORT_EXTENSIONS,
  "application/yaml",
  "text/yaml",
  ...FILE_IMPORT_EXTENSIONS,
].join(",");

/** How "Import file…" takes a file: the YAML import, the convert service, or not at all. */
export type ImportRoute = "yaml" | "convert" | "unsupported";

function endsIn(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some(
    (extension) => lower.endsWith(extension) && lower.length > extension.length,
  );
}

/** The route of one file, by its name's extension (any case). */
export function importRoute(name: string): ImportRoute {
  if (endsIn(name, YAML_IMPORT_EXTENSIONS)) return "yaml";
  if (importableFileName(name)) return "convert";
  return "unsupported";
}

/** The handlers "Import file…" routes to; the folder actions supply them. */
export interface ImportFileRoutes {
  /** Today's YAML import: one review, one report, nothing opens. */
  yaml(files: File[]): Promise<void>;
  /** Each file converted into a private draft; the last one opens. */
  convert(files: File[]): Promise<void>;
  /** Files of another type: a plain refusal, nothing created. */
  refuse(files: File[]): void;
}

/**
 * Splits a pick or a drop by each file's own type and hands every group to its route: refused
 * files first (at once), then the YAML import, then the conversions, so the last draft opens last.
 */
export async function importFilesByType(
  files: readonly File[],
  routes: ImportFileRoutes,
): Promise<void> {
  const groups: Record<ImportRoute, File[]> = {
    yaml: [],
    convert: [],
    unsupported: [],
  };
  for (const file of files) groups[importRoute(file.name)].push(file);
  if (groups.unsupported.length) routes.refuse(groups.unsupported);
  if (groups.yaml.length) await routes.yaml(groups.yaml);
  if (groups.convert.length) await routes.convert(groups.convert);
}

/** The handlers the Create dialog's "Start from: A file" routes its one file to. */
export interface ImportOneFileRoutes<T> {
  /** The YAML import: the file becomes a document. */
  yaml(file: File): Promise<T>;
  /**
   * The convert service: the file becomes a private draft. Null on an Atlas without one: a PDF
   * or Office file is refused with `unavailable` and nothing is sent.
   */
  convert: ((file: File) => Promise<T>) | null;
}

/**
 * The Create dialog's "Start from: A file" (owner, 2026-11-24: "based on what i pick atlas will
 * handle it the right way"): one file by the same rule as "Import file…" (`importRoute`). A file
 * of another type is refused with the same sentence, and nothing is created; so is a PDF or Office
 * file where this Atlas converts none (the owner's answer of 2026-11-24, via the supervisor).
 */
export function importOneFileByType<T>(
  file: File,
  routes: ImportOneFileRoutes<T>,
): Promise<T> {
  const route = importRoute(file.name);
  if (route === "yaml") return routes.yaml(file);
  if (route === "convert")
    return routes.convert
      ? routes.convert(file)
      : Promise.reject(new Error(FILE_IMPORT_LABELS.unavailable));
  return Promise.reject(new Error(FILE_IMPORT_LABELS.unsupported));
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
